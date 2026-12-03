import { addDays } from '../domain/reminders'

/**
 * Leitor de datas e horas em português do Brasil (e o básico em inglês), sem rede e sem IA.
 * Trabalha sobre uma cópia sem acentos e em minúsculas, com os mesmos índices do texto original.
 */

export type DateKind = 'numeric' | 'named' | 'dayonly' | 'relative' | 'weekday'

export interface DateHit {
  start: number
  end: number
  /** "YYYY-MM-DD" (calendário local). */
  date: string
  kind: DateKind
}

export interface TimeHit {
  start: number
  end: number
  /** "HH:mm". */
  time: string
  /** Fim de uma faixa ("das 9h às 12h"). */
  endTime?: string
}

/** Minúsculas e sem acentos, mantendo o mesmo tamanho do texto (entrada em NFC). */
export function fold(text: string): string {
  return text
    .normalize('NFC')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
}

const pad = (n: number) => String(n).padStart(2, '0')
const ymd = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`

function validDate(y: number, m: number, d: number): boolean {
  if (m < 1 || m > 12 || d < 1 || d > 31) return false
  const t = new Date(Date.UTC(y, m - 1, d))
  return t.getUTCMonth() === m - 1 && t.getUTCDate() === d
}

export function weekdayOf(date: string): number {
  const [y, m, d] = date.split('-').map(Number)
  return new Date(Date.UTC(y!, m! - 1, d!)).getUTCDay()
}

const MONTHS: Record<string, number> = {
  janeiro: 1,
  fevereiro: 2,
  marco: 3,
  abril: 4,
  maio: 5,
  junho: 6,
  julho: 7,
  agosto: 8,
  setembro: 9,
  outubro: 10,
  novembro: 11,
  dezembro: 12,
}
const MONTHS_EN: Record<string, number> = {
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  oct: 10,
  nov: 11,
  dec: 12,
}
const WEEKDAYS: Record<string, number> = {
  domingo: 0,
  segunda: 1,
  terca: 2,
  quarta: 3,
  quinta: 4,
  sexta: 5,
  sabado: 6,
  sunday: 0,
  monday: 1,
  tuesday: 2,
  wednesday: 3,
  thursday: 4,
  friday: 5,
  saturday: 6,
}
const WEEKDAYS_ABBR: Record<string, number> = {
  dom: 0,
  seg: 1,
  ter: 2,
  qua: 3,
  qui: 4,
  sex: 5,
  sab: 6,
}

/** Próxima ocorrência (a partir de hoje, inclusive) de dia/mês sem ano. */
function nextYearFor(today: string, month: number, day: number): string | null {
  const [ty] = today.split('-').map(Number)
  for (const y of [ty!, ty! + 1, ty! + 2]) {
    if (!validDate(y, month, day)) continue
    const d = ymd(y, month, day)
    if (d >= today) return d
  }
  return null
}

function fullYear(raw: string): number {
  const y = Number(raw)
  return raw.length === 2 ? 2000 + y : y
}

/** Próxima vez que cai uma segunda, terça… (a partir de amanhã). */
function nextWeekday(today: string, wd: number, forceNextWeek: boolean): string {
  const cur = weekdayOf(today)
  let diff = (wd - cur + 7) % 7 || 7
  // "próxima sexta" dita no meio da semana: se a sexta ainda cai nesta semana (domingo a sábado),
  // vale a da semana seguinte.
  if (forceNextWeek && cur + diff <= 6) diff += 7
  return addDays(today, diff)
}

const overlaps = (a: { start: number; end: number }, list: { start: number; end: number }[]) =>
  list.some((b) => a.start < b.end && b.start < a.end)

export function findDates(text: string, today: string): DateHit[] {
  const n = fold(text)
  const hits: DateHit[] = []
  const [ty] = today.split('-').map(Number)

  // 12/11/2026, 9/11, 3/2
  for (const m of n.matchAll(/(?<![\d/])(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?(?![\d/])/g)) {
    const d = Number(m[1])
    const mo = Number(m[2])
    const date = m[3] ? validYmd(fullYear(m[3]), mo, d) : nextYearFor(today, mo, d)
    if (date) hits.push({ start: m.index!, end: m.index! + m[0].length, date, kind: 'numeric' })
  }

  // 20 de novembro, dia 3 de fevereiro de 2027
  const monthRe = Object.keys(MONTHS).join('|')
  for (const m of n.matchAll(
    new RegExp(String.raw`(?:\bdia\s+)?\b(\d{1,2})\s+de\s+(${monthRe})(?:\s+de\s+(\d{4}))?\b`, 'g'),
  )) {
    const mo = MONTHS[m[2]!]!
    const d = Number(m[1])
    const date = m[3] ? validYmd(Number(m[3]), mo, d) : nextYearFor(today, mo, d)
    const r = { start: m.index!, end: m.index! + m[0].length }
    if (date && !overlaps(r, hits)) hits.push({ ...r, date, kind: 'named' })
  }

  // Nov 12  (inglês)
  for (const m of n.matchAll(
    /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?\b/g,
  )) {
    const mo = MONTHS_EN[m[1]!]!
    const d = Number(m[2])
    const date = nextYearFor(today, mo, d)
    const r = { start: m.index!, end: m.index! + m[0].length }
    if (date && !overlaps(r, hits)) hits.push({ ...r, date, kind: 'named' })
  }

  // dia 14 (sem mês): este mês, ou o próximo se já passou
  for (const m of n.matchAll(/\bdia\s+(\d{1,2})\b(?!\s*(?:\/|de\s+[a-z]))/g)) {
    const r = { start: m.index!, end: m.index! + m[0].length }
    if (overlaps(r, hits)) continue
    const d = Number(m[1])
    if (d < 1 || d > 31) continue
    const [, tm] = today.split('-').map(Number)
    let date: string | null = null
    for (let k = 0; k < 13 && !date; k++) {
      const total = ty! * 12 + (tm! - 1) + k
      const y = Math.floor(total / 12)
      const mo = (total % 12) + 1
      if (validDate(y, mo, d) && ymd(y, mo, d) >= today) date = ymd(y, mo, d)
    }
    if (date) hits.push({ ...r, date, kind: 'dayonly' })
  }

  // hoje, amanhã, depois de amanhã
  for (const m of n.matchAll(/\b(depois de amanha|amanha|hoje|tomorrow|today)\b/g)) {
    const r = { start: m.index!, end: m.index! + m[0].length }
    const word = m[1]!
    const date =
      word === 'hoje' || word === 'today'
        ? today
        : addDays(today, word === 'amanha' || word === 'tomorrow' ? 1 : 2)
    hits.push({ ...r, date, kind: 'relative' })
  }

  // Dias da semana: o dia exato citado ao lado vence ("terça (10/11)")
  const wdRe = Object.keys(WEEKDAYS).join('|')
  for (const m of n.matchAll(
    new RegExp(
      String.raw`\b(?:(proxima|proximo|esta|essa|nesta|nessa|neste|nesse)\s+)?(${wdRe})(?:-feira)?\b`,
      'g',
    ),
  )) {
    const wd = WEEKDAYS[m[2]!]!
    const r = { start: m.index!, end: m.index! + m[0].length }
    if (nearAnyDate(r, hits)) continue
    hits.push({
      ...r,
      date: nextWeekday(today, wd, m[1] === 'proxima' || m[1] === 'proximo'),
      kind: 'weekday',
    })
  }
  // "seg 9/11": a abreviação só vale junto de uma data numérica (que já vence)
  void WEEKDAYS_ABBR

  return hits.sort((a, b) => a.start - b.start)
}

function validYmd(y: number, m: number, d: number): string | null {
  return validDate(y, m, d) ? ymd(y, m, d) : null
}

/** Existe outra data a poucos caracteres? Então a explícita vale mais que o dia da semana. */
function nearAnyDate(r: { start: number; end: number }, hits: DateHit[]): boolean {
  return hits.some((h) => h.kind !== 'weekday' && h.start < r.end + 14 && h.end > r.start - 14)
}

/** Abreviações de dia ("seg", "qua", "sex") coladas a uma data numérica, para limpar o título. */
export function findWeekdayAbbr(text: string): { start: number; end: number }[] {
  const n = fold(text)
  const out: { start: number; end: number }[] = []
  for (const m of n.matchAll(/\b(dom|seg|ter|qua|qui|sex|sab)\.?(?=\s+\d{1,2}\/\d{1,2})/g)) {
    out.push({ start: m.index!, end: m.index! + m[0].length })
  }
  return out
}

// ---------------------------------------------------------------------------- horas

function toHm(h: number, m: number): string | null {
  return h >= 0 && h <= 23 && m >= 0 && m <= 59 ? `${pad(h)}:${pad(m)}` : null
}

function applyPeriod(h: number, period: string | undefined): number {
  if (!period) return h
  if ((period === 'tarde' || period === 'noite') && h >= 1 && h <= 11) return h + 12
  if (period === 'madrugada' && h === 12) return 0
  return h
}

export function findTimes(text: string): TimeHit[] {
  const n = fold(text)
  const hits: TimeHit[] = []
  const add = (h: TimeHit) => {
    if (!overlaps(h, hits)) hits.push(h)
  }

  // das 9h às 12h, 9h30 às 11h, 14:00 as 16:00
  for (const m of n.matchAll(
    /(?:\bdas?\s+)?\b(\d{1,2})(?:h(\d{2})?|:(\d{2}))\s*(?:as|a|ate|-)\s*(?:as\s+)?(\d{1,2})(?:h(\d{2})?|:(\d{2}))\b/g,
  )) {
    const a = toHm(Number(m[1]), Number(m[2] ?? m[3] ?? 0))
    const b = toHm(Number(m[4]), Number(m[5] ?? m[6] ?? 0))
    if (a && b) add({ start: m.index!, end: m.index! + m[0].length, time: a, endTime: b })
  }

  // 8 da noite, 3 da tarde
  for (const m of n.matchAll(/\b(\d{1,2})\s*(?:horas?\s+)?da\s+(manha|tarde|noite|madrugada)\b/g)) {
    const t = toHm(applyPeriod(Number(m[1]), m[2]), 0)
    if (t) add({ start: m.index!, end: m.index! + m[0].length, time: t })
  }

  // às 14 horas, pelas 9 horas (sem confundir com duração: "2 horas de aula")
  for (const m of n.matchAll(/\b(?:as|pelas|das|a partir das)\s+(\d{1,2})\s*horas?\b/g)) {
    const t = toHm(Number(m[1]), 0)
    if (t) add({ start: m.index!, end: m.index! + m[0].length, time: t })
  }

  // 6pm, 6:30 pm
  for (const m of n.matchAll(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/g)) {
    let h = Number(m[1])
    if (m[3] === 'pm' && h < 12) h += 12
    if (m[3] === 'am' && h === 12) h = 0
    const t = toHm(h, Number(m[2] ?? 0))
    if (t) add({ start: m.index!, end: m.index! + m[0].length, time: t })
  }

  // 19h, 18h30, 7h30
  for (const m of n.matchAll(/(?<![\d,.])\b(\d{1,2})h(\d{2})?\b/g)) {
    const t = toHm(Number(m[1]), Number(m[2] ?? 0))
    if (t) add({ start: m.index!, end: m.index! + m[0].length, time: t })
  }

  // 14:30
  for (const m of n.matchAll(/(?<![\d:/])\b(\d{1,2}):(\d{2})\b(?!:\d)/g)) {
    const t = toHm(Number(m[1]), Number(m[2]))
    if (t) add({ start: m.index!, end: m.index! + m[0].length, time: t })
  }

  // meio-dia, meia-noite
  for (const m of n.matchAll(/\b(meio[- ]dia|meia[- ]noite)\b/g)) {
    add({
      start: m.index!,
      end: m.index! + m[0].length,
      time: m[1]!.startsWith('meio') ? '12:00' : '00:00',
    })
  }

  return hits.sort((a, b) => a.start - b.start)
}
