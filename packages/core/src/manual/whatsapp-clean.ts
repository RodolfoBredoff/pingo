import { localToUtcIso } from '../time'

/**
 * Limpeza de conversas do WhatsApp compartilhadas com o Pingo (R14.5). Roda **antes** da IA, em
 * código: reduz tokens e evita que carimbos, nomes e ruído virem itens ou responsáveis.
 *
 * Formatos reconhecidos (a validar com mensagens reais no aparelho; ver design §14.3):
 *   12/11/2026 14:03 - Ana: texto            (exportar conversa, Android)
 *   [12/11/2026 14:03:05] Ana: texto         (exportar conversa, iPhone)
 *   [12/11/2026, 14:03] Ana: texto
 *   [14:03, 12/11/2026] Ana: texto           (copiar mensagens selecionadas)
 * Se nada casar, o texto volta como veio (nunca se perde conteúdo).
 */

export interface WhatsAppMessage {
  /** Instante da mensagem (ISO UTC), quando o carimbo trouxe data e hora. */
  at?: string
  /** "HH:mm", quando o carimbo trouxe hora. */
  time: string | null
  sender: string
  text: string
}

export interface CleanedChat {
  /** True quando pelo menos uma linha tem o formato de conversa. */
  isChat: boolean
  /** Texto para a IA: "Ana (14:03): ..." por remetente; igual ao original se não for conversa. */
  text: string
  messages: WhatsAppMessage[]
  /** Quantas mensagens foram descartadas como ruído. */
  dropped: number
}

const TIME = String.raw`(\d{1,2}:\d{2}(?::\d{2})?(?:\s?[AaPp]\.?[Mm]\.?)?)`
const DATE = String.raw`\d{1,2}\/\d{1,2}\/\d{2,4}`
// "12/11/2026 14:03 - Ana: x", "[12/11/2026, 14:03:05] Ana: x"
const LINE_DATE_FIRST = new RegExp(
  String.raw`^\u200e?\[?(${DATE}),?\s+${TIME}\]?\s*(?:-\s*)?([^:\n]{1,60}?):\s(.*)$`,
)
// "[14:03, 12/11/2026] Ana: x"
const LINE_TIME_FIRST = new RegExp(
  String.raw`^\u200e?\[${TIME},?\s+(${DATE})\]\s*([^:\n]{1,60}?):\s(.*)$`,
)

const NOISE_WHOLE = [
  /^<?\s*m[ií]dia oculta\s*>?$/i,
  /^<?\s*(imagem|v[ií]deo|[aá]udio|figurinha|gif|documento|contato|arquivo)s?\s+omitid[oa]s?\s*>?$/i,
  /^(esta mensagem foi apagada|voc[eê] apagou esta mensagem|mensagem apagada)\.?$/i,
  /^aguardando mensagem\b.*$/i,
  /^<?\s*mensagem editada\s*>?$/i,
]
// Pedaços que sobram no fim de uma mensagem boa.
const NOISE_TAIL = [
  /\s*<\s*(esta )?mensagem (foi )?editada\s*>\s*$/i,
  /\s*\(arquivo anexado\)\s*$/i,
]
const LOOKS_LIKE_FILENAME = /^\S+\.(jpe?g|png|gif|webp|pdf|opus|ogg|mp3|m4a|mp4|docx?|xlsx?|vcf)$/i

function isNoise(text: string): boolean {
  if (!text) return true
  if (NOISE_WHOLE.some((r) => r.test(text))) return true
  // Só emoji, símbolos ou pontuação: não há o que organizar.
  if (!/[\p{L}\p{N}]/u.test(text)) return true
  return false
}

function tidy(raw: string): string {
  let t = raw.replace(/\u200e/g, '').trim()
  for (const r of NOISE_TAIL) t = t.replace(r, '')
  t = t.trim()
  return LOOKS_LIKE_FILENAME.test(t) ? '' : t
}

export function cleanWhatsAppChat(input: string, tz = 'America/Sao_Paulo'): CleanedChat {
  const original = input.trim()
  const lines = input.replace(/\r\n?/g, '\n').split('\n')
  const raw: { time: string | null; date: string | null; sender: string; lines: string[] }[] = []
  let matched = 0

  for (const line of lines) {
    const a = LINE_DATE_FIRST.exec(line)
    const b = a ? null : LINE_TIME_FIRST.exec(line)
    if (a) {
      raw.push({ time: normTime(a[2]!), date: a[1]!, sender: a[3]!.trim(), lines: [a[4]!] })
      matched++
    } else if (b) {
      raw.push({ time: normTime(b[1]!), date: b[2]!, sender: b[3]!.trim(), lines: [b[4]!] })
      matched++
    } else if (raw.length > 0) {
      // Continuação de mensagem com várias linhas.
      raw[raw.length - 1]!.lines.push(line)
    }
    // Linhas antes da primeira mensagem (cabeçalho do arquivo) são descartadas.
  }

  if (matched === 0) return { isChat: false, text: original, messages: [], dropped: 0 }

  const messages: WhatsAppMessage[] = []
  let dropped = 0
  for (const m of raw) {
    const text = tidy(m.lines.join('\n'))
    if (isNoise(text)) {
      dropped++
      continue
    }
    messages.push({ time: m.time, at: toInstant(m.date, m.time, tz), sender: m.sender, text })
  }

  // Mensagens seguidas do mesmo remetente viram um bloco só.
  const blocks: { time: string | null; sender: string; texts: string[] }[] = []
  for (const m of messages) {
    const last = blocks[blocks.length - 1]
    if (last && last.sender === m.sender) last.texts.push(m.text)
    else blocks.push({ time: m.time, sender: m.sender, texts: [m.text] })
  }
  const text = blocks
    .map((b) => `${b.sender}${b.time ? ` (${b.time})` : ''}: ${b.texts.join('\n')}`)
    .join('\n')
  return { isChat: true, text, messages, dropped }
}

/** "12/11/2026" + "14:03" no fuso → ISO UTC. Ano com 2 dígitos vale 20xx; dia/mês como no Brasil. */
function toInstant(date: string | null, time: string | null, tz: string): string | undefined {
  if (!date || !time) return undefined
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/.exec(date)
  if (!m) return undefined
  const year = m[3]!.length === 2 ? 2000 + Number(m[3]) : Number(m[3])
  const day = `${year}-${m[2]!.padStart(2, '0')}-${m[1]!.padStart(2, '0')}`
  return localToUtcIso(`${day}T${time}:00`, tz) ?? undefined
}

/** "2:03 PM" → "14:03"; "14:03:05" → "14:03". */
function normTime(raw: string): string {
  const m = /^(\d{1,2}):(\d{2})(?::\d{2})?(?:\s?([AaPp])\.?[Mm]\.?)?$/.exec(raw.trim())
  if (!m) return raw
  let h = Number(m[1])
  const suffix = m[3]?.toLowerCase()
  if (suffix === 'p' && h < 12) h += 12
  if (suffix === 'a' && h === 12) h = 0
  return `${String(h).padStart(2, '0')}:${m[2]}`
}
