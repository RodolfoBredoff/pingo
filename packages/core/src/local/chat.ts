import type { Extraction, ExtractedItem } from '../ai/extraction-schema'
import { addDays } from '../domain/reminders'
import { localDate, localTime } from '../time'
import { extractLocally } from './extract'

/**
 * Extração de uma conversa do WhatsApp copiada ou exportada, mensagem a mensagem no tempo
 * (R14.5). "Amanhã" e "sexta" valem em relação ao dia em que a mensagem foi escrita, não a hoje, e o
 * que já passou não vira item. Tudo por regras, sem rede e sem custo.
 */

export interface ChatLine {
  /** Instante da mensagem (ISO UTC). Sem ele, a mensagem vale como "agora". */
  at?: string
  sender: string
  text: string
}

export interface ChatOptions {
  /** Só olha mensagens dos últimos N dias (uma exportação traz o histórico inteiro). */
  windowDays?: number
  /** Máximo de itens devolvidos. */
  maxItems?: number
  /** Tarefa sem data de mensagem mais velha que isto é descartada (já perdeu o sentido). */
  undatedDays?: number
}

const dateOf = (i: ExtractedItem) => (i.start ?? i.due)?.slice(0, 10) ?? null

export function extractChatByDay(
  lines: ChatLine[],
  now: Date,
  tz: string,
  opts: ChatOptions = {},
): Extraction {
  const windowDays = opts.windowDays ?? 45
  const maxItems = opts.maxItems ?? 20
  const undatedDays = opts.undatedDays ?? 3
  const today = localDate(now, tz)
  const oldest = addDays(today, -windowDays)
  const undatedFrom = addDays(today, -undatedDays)

  // Uma conversa por dia local, na ordem em que aconteceu.
  const days = new Map<string, { ref: Date; lines: string[] }>()
  for (const m of lines) {
    const at = m.at ? new Date(m.at) : now
    const day = localDate(at, tz)
    if (day < oldest || at.getTime() > now.getTime() + 60_000) continue
    const g = days.get(day) ?? { ref: at, lines: [] }
    const time = m.at ? ` (${localTime(at, tz)})` : ''
    g.lines.push(`${m.sender}${time}: ${m.text}`)
    days.set(day, g)
  }

  const found = new Map<string, ExtractedItem>()
  for (const [day, g] of [...days.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const seed = [...found.values()].at(-1)
    const out = extractLocally(g.lines.join('\n'), g.ref, tz, { chat: true, seed })
    for (const it of out.items) {
      const d = dateOf(it)
      if (d) {
        if (d < today) continue // já passou
      } else if (day < undatedFrom) continue // tarefa antiga sem data
      // A mensagem mais nova sobre o mesmo assunto vence (o horário pode ter mudado).
      found.set(`${it.kind}|${it.title.toLowerCase()}`, it)
    }
  }

  const items = [...found.values()]
    .sort((a, b) => (dateOf(a) ?? '9999').localeCompare(dateOf(b) ?? '9999'))
    .slice(0, maxItems)
  return { actionable: items.length > 0, transcript: null, items }
}
