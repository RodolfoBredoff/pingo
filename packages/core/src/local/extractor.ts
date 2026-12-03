import type { ItemPatch, Route } from '../ai/extraction-schema'
import type {
  ExtractInput,
  ExtractResult,
  Extractor,
  PatchInput,
  PatchResult,
  RouteInput,
  RouteResult,
} from '../ai/extractor'
import { ExtractionFailedError } from '../ai/extractor'
import { addDays } from '../domain/reminders'
import { localDate } from '../time'
import { findDates, findTimes, fold } from './datetime'
import { extractChatByDay } from './chat'
import { expandNicknames } from './invite'
import { extractLocally } from './extract'

/**
 * Extrator "regras primeiro" (R10.11): entende o texto sem rede, sem chave e sem custo. A IA só
 * entra se estiver ligada e disponível, e apenas quando as regras não têm certeza ou quando o
 * conteúdo é imagem, PDF ou áudio (que regras não leem).
 */

export const LOCAL_MODEL = 'regras-locais'

/** A IA está desligada ou sem chave, mas o conteúdo exigiria IA (imagem, PDF, áudio). */
export class AiUnavailableError extends Error {
  constructor(readonly reason: 'media' | 'unclear') {
    super('Este conteúdo precisa de IA, que está desligada ou sem chave.')
    this.name = 'AiUnavailableError'
  }
}

export interface LocalFirstOptions {
  /** Devolve a IA, ou null quando está desligada ou sem chave. Chamado só quando necessário. */
  ai: () => Promise<Extractor | null>
  /** Cabe mais uma chamada nos tetos de gasto? Sem isso, a IA nunca é consultada. */
  canUseAi?: () => Promise<boolean>
  /** Abaixo disso, o item é considerado incerto e a IA (se houver) é consultada. */
  minConfidence?: number
}

const hasDateOrTime = (text: string, today: string) =>
  findDates(text, today).length > 0 || findTimes(text).length > 0

export class LocalFirstExtractor implements Extractor {
  readonly selfBudgeted = true
  private readonly minConfidence: number
  constructor(private readonly o: LocalFirstOptions) {
    this.minConfidence = o.minConfidence ?? 0.6
  }

  /** A IA, se estiver ligada, com chave e dentro dos tetos; senão null. */
  private async ai(): Promise<Extractor | null> {
    if (this.o.canUseAi && !(await this.o.canUseAi())) return null
    return this.o.ai()
  }

  async extract(input: ExtractInput): Promise<ExtractResult> {
    // Imagem, PDF e áudio: regras não leem. Precisa de IA.
    if (input.media) {
      const ai = await this.ai()
      if (!ai) throw new AiUnavailableError('media')
      return ai.extract(input)
    }

    const text = input.text ?? ''
    // Conversa com data em cada mensagem: "amanhã" vale para o dia em que foi escrita.
    const timed = input.hint === 'chat' && input.chatMessages?.some((m) => m.at)
    const local = timed
      ? extractChatByDay(input.chatMessages!, input.now, input.tz)
      : extractLocally(text, input.now, input.tz, { chat: input.hint === 'chat' })
    const result: ExtractResult = { extraction: local, role: 'text', model: LOCAL_MODEL }

    // Item sem data (tarefa avulsa) tem confiança baixa por natureza e não precisa de IA. Só é
    // incerto o que tem data ou hora mas as regras não firmaram.
    const unsure = local.items.some(
      (i) => i.confidence < this.minConfidence && (i.start !== null || i.due !== null),
    )
    if (local.items.length > 0 && !unsure) return result

    // Sem itens e sem nada que lembre data ou hora: é conversa solta; não vale gastar IA.
    const today = localDate(input.now, input.tz)
    if (local.items.length === 0 && !hasDateOrTime(text, today) && text.length < 240) return result

    const ai = await this.ai()
    if (!ai) return result
    try {
      return await ai.extract(input)
    } catch (e) {
      // A IA falhou: o que as regras entenderam ainda vale mais que nada.
      if (e instanceof ExtractionFailedError && local.items.length > 0) return result
      throw e
    }
  }

  async patch(input: PatchInput): Promise<PatchResult> {
    const local = patchLocally(input.instruction, input.itemJson, input.now, input.tz)
    if (local) return { patch: local, model: LOCAL_MODEL }
    const ai = await this.ai()
    if (!ai) throw new AiUnavailableError('unclear')
    return ai.patch(input)
  }

  async route(input: RouteInput): Promise<RouteResult> {
    return { route: routeLocally(input.text, input.now, input.tz), model: LOCAL_MODEL }
  }
}

// ---------------------------------------------------------------------------------- ajuste

const emptyPatch = (): ItemPatch => ({
  kind: null,
  title: null,
  summary: null,
  start: null,
  end: null,
  all_day: null,
  due: null,
  location: null,
  assignee_hint: null,
  clear: [],
})

interface Snapshot {
  kind: string
  start: string | null
  end: string | null
  due: string | null
  all_day: boolean
}

const dateOf = (v: string | null) => (v ? v.slice(0, 10) : null)
const timeOf = (v: string | null) => (v && v.includes('T') ? v.slice(11, 16) : null)

/**
 * Entende ajustes simples ("muda para 14h", "dia 15/11", "no Teatro Municipal", "sem local",
 * "é para o Renato"). Devolve null se não reconhecer nada; aí o app tenta a IA ou orienta.
 */
export function patchLocally(
  instruction: string,
  itemJson: string,
  now: Date,
  tz: string,
): ItemPatch | null {
  let snap: Snapshot
  try {
    snap = JSON.parse(itemJson) as Snapshot
  } catch {
    return null
  }
  const text = instruction.normalize('NFC')
  const folded = fold(text)
  const today = localDate(now, tz)
  const patch = emptyPatch()
  let changed = false

  const dates = findDates(text, today)
  const times = findTimes(text)
  const wantsNoTime = /\b(sem hora|sem horario|dia todo|dia inteiro|tira (?:a )?hora)\b/.test(
    folded,
  )
  const isEvent = snap.kind === 'event' || (snap.start !== null && snap.due === null)

  const baseDate = dateOf(isEvent ? snap.start : snap.due) ?? dateOf(snap.start) ?? dateOf(snap.due)
  const baseTime = timeOf(isEvent ? snap.start : snap.due)

  const newDate = dates.length > 0 ? dates[dates.length - 1]!.date : baseDate
  const newTime = wantsNoTime ? null : times.length > 0 ? times[times.length - 1]!.time : baseTime

  if (dates.length > 0 || times.length > 0 || wantsNoTime) {
    if (newDate) {
      const value = newTime ? `${newDate}T${newTime}:00` : newDate
      if (isEvent) patch.start = value
      else patch.due = value
      patch.all_day = !newTime
      if (isEvent && times.at(-1)?.endTime) patch.end = `${newDate}T${times.at(-1)!.endTime}:00`
      changed = true
    }
  }

  // Local: "no Teatro Municipal", "na sala 4", "local: X"
  const loc =
    /\b(?:local|lugar)\s*(?:e|:)?\s+(.+)$/i.exec(text) ??
    /\b(?:no|na|em|ao)\s+((?:[A-ZÁÀÂÃÉÊÍÓÔÕÚÇ0-9][^,.;]*))$/.exec(text.trim())
  if (/\b(sem local|tira (?:o )?local|remove (?:o )?local)\b/.test(folded)) {
    patch.clear.push('location')
    changed = true
  } else if (loc?.[1]) {
    patch.location = loc[1].trim().slice(0, 120)
    changed = true
  }

  // Responsável: "é para o Renato", "passa para a Marina"
  const who =
    /\b(?:e para|passa para|passar para|fica com|responsavel(?: e)?)\s+(?:o |a )?([A-ZÁÀÂÃÉÊÍÓÔÕÚÇ][\p{L}]+)/u.exec(
      text.replace(/[éÉ]\s+para/g, 'e para'),
    )
  if (who) {
    patch.assignee_hint = who[1]!
    changed = true
  }

  // Título: "chama de X", "título: X", "renomeia para X"
  const title = /\b(?:titulo|chama(?:r)? de|renomei[ao] para|muda o nome para)\s*:?\s+(.+)$/i.exec(
    text,
  )
  if (title?.[1]) {
    patch.title = title[1].trim().slice(0, 80)
    changed = true
  }

  // Frase curta sem data, hora, local nem pedido ao responsável ("Aniversário do Fred"): quem aperta
  // "Editar" e escreve só isso quer trocar o título.
  const words = text.trim().split(/\s+/)
  if (!changed && words.length <= 4 && text.trim().length <= 60 && !/\d/.test(text)) {
    const t = expandNicknames(text.trim().replace(/[.!?]+$/, ''))
    patch.title = t.charAt(0).toUpperCase() + t.slice(1)
    changed = true
  }

  return changed ? patch : null
}

// ------------------------------------------------------------------------------ perguntas

const QUERY_CUE =
  /\b(o que (?:eu )?tenho|tenho (?:algo|alguma coisa|compromisso)|tem algo|tem alguma coisa|quando (?:e|eh|sera)|que dia (?:e|eh)|o que (?:tem|falta|vence)|compromissos?|minha agenda|agenda d[eoa]|o que preciso)\b/

export function routeLocally(text: string, now: Date, tz: string): Route {
  const folded = fold(text)
  if (!QUERY_CUE.test(folded)) {
    return { intent: 'other', from: null, to: null, scope: 'agenda', keyword: null }
  }
  const today = localDate(now, tz)
  const dates = findDates(text, today)
  let from = today
  let to = addDays(today, 14)
  if (dates.length > 0) {
    from = dates[0]!.date
    to = dates[dates.length - 1]!.date
  } else if (/\bsemana\b/.test(folded)) {
    to = addDays(today, 7)
  } else if (/\bmes\b/.test(folded)) {
    to = addDays(today, 31)
  }
  const scope: Route['scope'] = /\b(pendente|pendentes|aguardando)\b/.test(folded)
    ? 'pending'
    : /\b(feito|feitos|concluid[oa]s?|ja fiz)\b/.test(folded)
      ? 'done'
      : 'agenda'
  // Tema: "quando é o dentista?", "o que falta pagar?"
  const kw =
    /\bquando (?:e|eh|sera)\s+(?:o |a |os |as |minha |meu )?(.+?)\s*\??$/.exec(folded) ??
    /\bo que falta\s+(.+?)\s*\??$/.exec(folded)
  const keyword = kw?.[1] && kw[1].length >= 3 ? kw[1].trim() : null
  // Tema específico sem data: período largo.
  if (keyword && dates.length === 0) to = addDays(today, 90)
  return { intent: 'query', from, to, scope, keyword }
}
