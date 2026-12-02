import { eq } from 'drizzle-orm'
import type { PingoDb } from '../db/client'
import { contacts, items, reminders } from '../db/schema'
import { addDays, itemTiming, defaultReminderTimes } from '../domain/reminders'
import type { ItemRow } from '../domain/items'
import { localDate, localToUtcIso } from '../time'

/**
 * Lembrete criado pelo dono, sem mensagem de origem (R14.1, R14.2).
 * Salvar é a ação do dono, então o item nasce **confirmado**. Sem IA e sem rede.
 */

export type ManualKind = 'event' | 'deadline' | 'task'

/** Quando avisar. `default` usa as regras do tipo (R5.1); os demais são escolhas do dono. */
export type ManualReminderPreset = 'default' | 'at_time' | '1h_before' | '1d_before' | 'none'

export interface ManualItemInput {
  kind: ManualKind
  title: string
  summary?: string | null
  /** Data local "YYYY-MM-DD". Obrigatória para evento e prazo; opcional para tarefa. */
  date?: string | null
  /** Hora local "HH:mm". Sem hora, o item é de dia inteiro. */
  time?: string | null
  /** Só para evento: hora local de término "HH:mm", no mesmo dia. */
  endTime?: string | null
  location?: string | null
  assigneeContactId?: string | null
  reminder: ManualReminderPreset
}

export type ManualField =
  'title' | 'summary' | 'date' | 'time' | 'endTime' | 'location' | 'assignee'

export type ManualItemResult =
  | { ok: true; item: ItemRow; reminders: string[]; warnings: string[] }
  | { ok: false; errors: Partial<Record<ManualField, string>> }

export const MANUAL_LIMITS = { title: 120, summary: 200, location: 120 } as const

const MIN = 60_000
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/
/** Quanto antes do horário o aviso é aceito: nada de aviso nos próximos segundos. */
const MIN_LEAD_MS = 30_000

function clean(s: string | null | undefined, max: number): string | null {
  const t = s?.replace(/\s+/g, ' ').trim()
  return t ? t.slice(0, max) : null
}

/**
 * Horários (UTC) em que o item deve avisar, conforme a escolha do dono.
 * Só entram horários futuros e que ainda fazem sentido (antes de o item vencer).
 */
export function reminderTimesForPreset(
  item: Pick<ItemRow, 'kind' | 'startsAt' | 'dueAt' | 'allDay'>,
  preset: ManualReminderPreset,
  tz: string,
  now: Date,
): string[] {
  if (preset === 'none') return []
  if (preset === 'default') return defaultReminderTimes(item, tz, now)
  const timing = itemTiming(item)
  if (!timing || item.kind === 'info') return []
  const { ref, expiresAt } = timing
  const day = localDate(ref, tz)
  const at = (d: string, hhmm: string) => localToUtcIso(`${d}T${hhmm}:00`, tz)
  const timed = !item.allDay
  let candidate: string | null
  if (preset === 'at_time') candidate = timed ? ref : at(day, '08:00')
  else if (preset === '1h_before')
    candidate = timed
      ? new Date(new Date(ref).getTime() - 60 * MIN).toISOString()
      : at(day, '07:00')
  else candidate = at(addDays(day, -1), '09:00')
  if (!candidate) return []
  const t = new Date(candidate).getTime()
  return t > now.getTime() + MIN_LEAD_MS && t <= expiresAt ? [candidate] : []
}

export async function createManualItem(
  db: PingoDb,
  input: ManualItemInput,
  ctx: { now: Date; tz: string },
): Promise<ManualItemResult> {
  const errors: Partial<Record<ManualField, string>> = {}
  const warnings: string[] = []

  const title = clean(input.title, MANUAL_LIMITS.title)
  if (!title) errors.title = 'Dê um título ao lembrete.'
  if ((input.title ?? '').replace(/\s+/g, ' ').trim().length > MANUAL_LIMITS.title)
    errors.title = `O título pode ter até ${MANUAL_LIMITS.title} caracteres.`
  const summary = clean(input.summary, MANUAL_LIMITS.summary)
  if ((input.summary ?? '').trim().length > MANUAL_LIMITS.summary)
    errors.summary = `A observação pode ter até ${MANUAL_LIMITS.summary} caracteres.`
  const location = clean(input.location, MANUAL_LIMITS.location)
  if ((input.location ?? '').trim().length > MANUAL_LIMITS.location)
    errors.location = `O local pode ter até ${MANUAL_LIMITS.location} caracteres.`

  const date = input.date?.trim() || null
  const time = input.time?.trim() || null
  const endTime = input.endTime?.trim() || null
  const needsDate = input.kind === 'event' || input.kind === 'deadline'

  let dayUtc: string | null = null
  if (date) {
    dayUtc = DATE_RE.test(date) ? localToUtcIso(date, ctx.tz) : null
    if (!dayUtc) errors.date = 'Essa data não existe.'
  } else if (needsDate) {
    errors.date = input.kind === 'event' ? 'Escolha o dia do evento.' : 'Escolha o dia do prazo.'
  }
  if (time && !date && !errors.date) errors.time = 'Escolha também o dia.'
  if (time && !TIME_RE.test(time)) errors.time = 'Hora inválida. Use o formato 14:30.'
  if (endTime) {
    if (input.kind !== 'event') errors.endTime = 'Só eventos têm hora de término.'
    else if (!time) errors.endTime = 'Para ter término, informe também a hora de início.'
    else if (!TIME_RE.test(endTime)) errors.endTime = 'Hora inválida. Use o formato 16:00.'
    else if (endTime <= time) errors.endTime = 'O término precisa ser depois do início.'
  }

  let assigneeContactId: string | null = null
  if (input.assigneeContactId) {
    const c = await db.select().from(contacts).where(eq(contacts.id, input.assigneeContactId)).get()
    if (!c) errors.assignee = 'Esse contato não existe mais.'
    else assigneeContactId = c.id
  }

  if (Object.keys(errors).length > 0) return { ok: false, errors }

  const allDay = !!date && !time
  const when = date ? (time ? localToUtcIso(`${date}T${time}:00`, ctx.tz) : dayUtc) : null
  const endsAt =
    input.kind === 'event' && date && time && endTime
      ? localToUtcIso(`${date}T${endTime}:00`, ctx.tz)
      : null

  const nowIso = ctx.now.toISOString()
  const id = crypto.randomUUID()
  const row: ItemRow = {
    id,
    sourceMessageId: null,
    kind: input.kind,
    title: title!,
    summary,
    startsAt: input.kind === 'event' ? when : null,
    endsAt,
    allDay,
    dueAt: input.kind === 'event' ? null : when,
    location,
    assigneeContactId,
    status: 'confirmed',
    confidence: 1,
    // O dono escolheu os campos: nada a marcar como "não informado".
    missingFields: [],
    evidence: null,
    createdAt: nowIso,
    updatedAt: nowIso,
  }

  const times = reminderTimesForPreset(row, input.reminder, ctx.tz, ctx.now)

  if (when && (input.kind === 'event' ? row.startsAt : row.dueAt)) {
    const timing = itemTiming(row)
    if (timing && timing.expiresAt < ctx.now.getTime()) {
      warnings.push('Essa data já passou, então não vou avisar.')
    }
  }
  if (!date && input.reminder !== 'none') {
    warnings.push('Sem data, não há o que avisar.')
  } else if (date && input.reminder !== 'none' && times.length === 0 && warnings.length === 0) {
    warnings.push('Não sobrou horário futuro para avisar.')
  }

  await db.insert(items).values(row)
  for (const remindAt of times) {
    await db.insert(reminders).values({ id: crypto.randomUUID(), itemId: id, remindAt })
  }
  return { ok: true, item: row, reminders: times, warnings }
}
