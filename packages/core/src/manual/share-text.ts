import { KIND_EMOJI } from '../channels/wire'
import type { ItemRow } from '../domain/items'
import { localDate, localTime } from '../time'

/**
 * Texto de um item pronto para colar no WhatsApp (R14.3, R14.4). Montado pelo código, sem IA.
 *
 * Regras de privacidade e de clareza:
 * - só campos do item; **nunca** `evidence`, transcrição nem o texto original da mensagem;
 * - data absoluta com dia da semana ("qui., 03/12 às 19:00"), porque quem recebe lê em outro dia;
 * - linha sem informação não aparece (nada de "não informado" para quem recebe).
 */

export const SHARE_LIMITS = { title: 120, summary: 200, location: 120, total: 4000 } as const

export interface ShareContext {
  tz: string
  /** Para mostrar o ano só quando a data não é do ano corrente. */
  now?: Date
  /** Nome do responsável, quando o item tem um. */
  assigneeName?: string | null
}

/** Tira o que quebraria a formatação do WhatsApp (negrito, itálico, riscado) e quebras de linha. */
function plain(s: string | null | undefined, max: number): string {
  return (s ?? '')
    .replace(/[*_~`]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)
}

function dayLabel(iso: string, tz: string, now: Date): string {
  const parts = new Intl.DateTimeFormat('pt-BR', {
    timeZone: tz,
    weekday: 'short',
    day: '2-digit',
    month: '2-digit',
  }).format(new Date(iso))
  const sameYear = localDate(iso, tz).slice(0, 4) === localDate(now, tz).slice(0, 4)
  return sameYear ? parts : `${parts}/${localDate(iso, tz).slice(0, 4)}`
}

function whenLine(item: ItemRow, ctx: ShareContext, now: Date): string | null {
  const ref = item.startsAt ?? item.dueAt
  if (!ref) return null
  const day = dayLabel(ref, ctx.tz, now)
  const prefix = item.startsAt ? '' : 'até '
  if (item.allDay) return `${prefix}${day}`
  const start = localTime(ref, ctx.tz)
  const end =
    item.endsAt && localDate(item.endsAt, ctx.tz) === localDate(ref, ctx.tz)
      ? localTime(item.endsAt, ctx.tz)
      : null
  return `${prefix}${day} às ${start}${end ? ` até ${end}` : ''}`
}

export function renderShareText(item: ItemRow, ctx: ShareContext): string {
  const now = ctx.now ?? new Date()
  const lines: string[] = []
  const title = plain(item.title, SHARE_LIMITS.title) || 'Lembrete'
  lines.push(`${KIND_EMOJI[item.kind] ?? '•'} *${title}*`)
  const when = whenLine(item, ctx, now)
  if (when) lines.push(`🗓 ${when}`)
  const where = plain(item.location, SHARE_LIMITS.location)
  if (where) lines.push(`📍 ${where}`)
  const who = plain(ctx.assigneeName, 60)
  if (who) lines.push(`👤 Responsável: ${who}`)
  const summary = plain(item.summary, SHARE_LIMITS.summary)
  if (summary) lines.push(summary)
  return lines.join('\n').slice(0, SHARE_LIMITS.total)
}

/** Endereço do WhatsApp que abre o aplicativo com o texto pronto, para o dono escolher a conversa. */
export function whatsappShareUrl(text: string): string {
  return `https://wa.me/?text=${encodeURIComponent(text)}`
}
