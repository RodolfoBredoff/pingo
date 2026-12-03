import type { ExtractedItem } from '../ai/extraction-schema'
import { findDates, findTimes, fold } from './datetime'

/**
 * Convite "em linhas": cada informação numa linha, como nos convites de WhatsApp e Instagram.
 *
 *   Niver do Fred
 *   Será uma alegria ter você compartilhando esse momento!
 *   Sexta-feira, dia 04 de dezembro
 *   19:00 hs
 *   Cantim Buritis
 *   Rua Henrique Badaró Portugal, 418 Loja44 Buritis -Belo Horizonte/MG
 *
 * Vira UM item: título (primeira linha), data, hora, e o lugar com o endereço. Sem IA.
 */

const ADDRESS =
  /\b(rua|r\.|av|av\.|avenida|alameda|travessa|praca|rodovia|estrada|largo|beco|quadra|setor)\b|\d{2,}\s*(?:,|-|$)|\/[a-z]{2}\b/i
const PLACE_LEAD =
  /^(sala|salao|buffet|clinica|teatro|escola|colegio|casa|ginasio|quadra|igreja|clube|restaurante|bar|espaco|auditorio|biblioteca|parque|sitio|chacara|apartamento|predio|unidade|ubs|laboratorio|patio)\b/
const TIME_ONLY =
  /^\s*(?:as\s+|a partir das\s+)?\d{1,2}\s*(?:[:h]\s*\d{0,2})?\s*(?:hs?|horas?)?\s*$/
const NICK: [RegExp, string][] = [
  [/\bniver\b/gi, 'Aniversário'],
  [/\bnivers\b/gi, 'Aniversários'],
]

export interface InviteResult {
  item: ExtractedItem
  /** Quantas linhas o convite ocupou (a partir da primeira linha do bloco). */
  lines: number
}

function cleanLine(l: string): string {
  return l
    .replace(/(?:https?:\/\/|www\.)\S+/gi, ' ')
    .replace(/[\p{Extended_Pictographic}\uFE0F\u200d]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Ex.: "Niver do Fred" → "Aniversário do Fred". */
export function expandNicknames(t: string): string {
  let out = t
  for (const [re, to] of NICK) out = out.replace(re, to)
  return out
}

export function parseInvite(lines: string[], today: string): InviteResult | null {
  const L = lines.map(cleanLine).filter((l) => l.length > 0)
  if (L.length < 3 || L.length > 12) return null
  if (L.some((l) => l.length > 90)) return null

  // A linha da data é quase só data ("Sexta-feira, dia 04 de dezembro"), não uma frase.
  const onlyDate = (l: string) => {
    const hits = findDates(l, today)
    if (hits.length === 0 || l.length > 60) return false
    let rest = fold(l)
    for (const h of [...hits].sort((a, b) => b.start - a.start)) {
      rest = `${rest.slice(0, h.start)} ${rest.slice(h.end)}`
    }
    rest = rest
      .replace(/\b(dia|feira|de|no|na|em|as|a partir das|hs?|horas?)\b/g, ' ')
      .replace(/[^a-z]+/g, ' ')
      .trim()
    return rest.length <= 14
  }
  const dateIdx = L.findIndex(onlyDate)
  if (dateIdx < 1) return null // o título vem antes da data
  const dateLine = L[dateIdx]!
  const date = findDates(dateLine, today)[0]!.date

  // Hora: linha só com hora (19:00 hs, 19h30) ou, na falta, hora dentro da linha da data.
  let timeIdx = L.findIndex(
    (l, i) => i !== dateIdx && TIME_ONLY.test(fold(l)) && findTimes(l).length > 0,
  )
  const time = timeIdx >= 0 ? findTimes(L[timeIdx]!)[0]! : (findTimes(dateLine)[0] ?? null)
  if (timeIdx < 0 && time) timeIdx = dateIdx

  const used = new Set<number>([dateIdx])
  if (timeIdx >= 0) used.add(timeIdx)

  // Título: primeira linha que não é data, hora, endereço nem frase de efeito.
  const titleIdx = L.findIndex(
    (l, i) => i < dateIdx && !used.has(i) && !/[!?]$/.test(l) && !ADDRESS.test(fold(l)),
  )
  if (titleIdx < 0) return null
  used.add(titleIdx)

  // Local: nome do lugar e endereço, depois da data/hora (ou "Sala 4" antes dela).
  const after = L.map((l, i) => ({ l, i })).filter(
    ({ i }) => !used.has(i) && i > Math.max(dateIdx, timeIdx) && !/[!?]$/.test(L[i]!),
  )
  const before = L.map((l, i) => ({ l, i })).filter(
    ({ l, i }) => !used.has(i) && i < dateIdx && PLACE_LEAD.test(fold(l)) && !/[!?]$/.test(l),
  )
  const place = [...before, ...after].map(({ l }) => l)
  const location = place.length > 0 ? place.slice(0, 2).join(', ').slice(0, 120) : null

  const title = expandNicknames(L[titleIdx]!)
    .replace(/[.:;,]+$/, '')
    .slice(0, 60)
  const hm = time?.time ?? null
  const item: ExtractedItem = {
    kind: 'event',
    title: title.charAt(0).toUpperCase() + title.slice(1),
    summary: null,
    start: hm ? `${date}T${hm}:00` : date,
    end: time?.endTime ? `${date}T${time.endTime}:00` : null,
    all_day: !hm,
    due: null,
    location,
    assignee_hint: null,
    missing: location ? [] : ['where'],
    confidence: hm && location ? 0.9 : 0.78,
    evidence: L.slice(0, 6).join(' / ').slice(0, 300),
  }
  return { item, lines: L.length }
}
