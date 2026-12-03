import type { ItemRow } from '../domain/items'
import { localDate } from '../time'

/**
 * Evento de calendário a partir de um item do Pingo (R14.8). O Android abre o app de calendário
 * do próprio aparelho (Google Agenda, Samsung Calendar, Outlook…) já preenchido; o dono só toca
 * em salvar. Sem permissão de calendário e sem enviar nada a servidor.
 *
 * Privacidade: só campos do item (título, quando, local, resumo, responsável). Nunca a
 * evidência, a transcrição nem o texto original da mensagem.
 */

export interface CalendarEventData {
  title: string
  /** Início em milissegundos desde 1970 (UTC). Dia inteiro: meia-noite UTC do dia local. */
  beginMs: number
  endMs: number
  allDay: boolean
  location: string | null
  description: string | null
}

const HOUR = 3_600_000
const DAY = 24 * HOUR

/** Duração padrão quando o item não tem término: eventos 1 h; prazos e tarefas 30 min. */
const DEFAULT_MS = { event: HOUR, other: HOUR / 2 }

export function calendarEventFor(
  item: ItemRow,
  tz: string,
  opts: { assigneeName?: string | null } = {},
): CalendarEventData | null {
  const ref = item.startsAt ?? item.dueAt
  if (!ref) return null // sem data não há o que pôr no calendário

  const isEvent = item.startsAt !== null
  const title = item.title.replace(/\s+/g, ' ').trim().slice(0, 120) || 'Compromisso'
  const location = item.location?.replace(/\s+/g, ' ').trim().slice(0, 200) || null

  const parts: string[] = []
  if (item.summary) parts.push(item.summary.replace(/\s+/g, ' ').trim().slice(0, 400))
  if (opts.assigneeName) parts.push(`Responsável: ${opts.assigneeName}`)
  const description = parts.length > 0 ? parts.join('\n') : null

  if (item.allDay) {
    // O Android espera meia-noite UTC para eventos de dia inteiro.
    const [y, m, d] = localDate(ref, tz).split('-').map(Number)
    const begin = Date.UTC(y!, m! - 1, d!)
    return { title, beginMs: begin, endMs: begin + DAY, allDay: true, location, description }
  }

  const begin = new Date(ref).getTime()
  let end = item.endsAt
    ? new Date(item.endsAt).getTime()
    : begin + (isEvent ? DEFAULT_MS.event : DEFAULT_MS.other)
  if (end <= begin) end = begin + (isEvent ? DEFAULT_MS.event : DEFAULT_MS.other)
  return { title, beginMs: begin, endMs: end, allDay: false, location, description }
}
