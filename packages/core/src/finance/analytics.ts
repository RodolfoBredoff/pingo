import { addDays } from '../domain/reminders'
import { GROUPS, type Group } from './categories'
import type { FinTx } from './normalize'

/**
 * Análises do painel (R15.6), tudo em centavos inteiros e por regras: nada aqui chama IA nem
 * rede. Pagamento de fatura, transferência entre contas próprias e movimento de investimento
 * (`flow = internal`) ficam de fora de gasto e de renda (R15.7).
 */

export type ByGroup = Record<Group, number>

export const emptyByGroup = (): ByGroup => Object.fromEntries(GROUPS.map((g) => [g, 0])) as ByGroup

export interface MonthSummary {
  /** "YYYY-MM". */
  month: string
  /** Gasto líquido (compras menos estornos), em centavos positivos. */
  spendingCents: number
  /** Dinheiro que entrou (salário, Pix recebido…), sem rendimento e sem transferência própria. */
  incomeCents: number
  /** Parte do gasto que ainda está pendente no cartão. */
  pendingCents: number
  byGroup: ByGroup
  /** Resgates e rendimentos de investimento (informativo; não é renda nem gasto). */
  investmentCents: number
  txCount: number
}

export const monthOf = (day: string) => day.slice(0, 7)

export function summarizeMonth(txs: FinTx[], month: string): MonthSummary {
  const byGroup = emptyByGroup()
  let income = 0
  let pending = 0
  let investment = 0
  let n = 0
  for (const t of txs) {
    if (monthOf(t.day) !== month) continue
    n++
    if (t.flow === 'internal') {
      if (t.internalReason === 'investment' && t.cents > 0) investment += t.cents
      continue
    }
    if (t.flow === 'income') {
      income += t.cents
    } else {
      // gasto soma, estorno (refund, cents > 0) abate do mesmo grupo
      byGroup[t.group] += -t.cents
      if (t.pending && t.cents < 0) pending += -t.cents
    }
  }
  let spending = 0
  for (const g of GROUPS) {
    byGroup[g] = Math.max(0, byGroup[g])
    spending += byGroup[g]
  }
  return {
    month,
    spendingCents: spending,
    incomeCents: income,
    pendingCents: pending,
    byGroup,
    investmentCents: investment,
    txCount: n,
  }
}

export function monthsIn(txs: FinTx[]): string[] {
  return [...new Set(txs.map((t) => monthOf(t.day)))].sort()
}

const firstDayOf = (month: string) => `${month}-01`

/** Meses completos anteriores a `month` presentes nos dados (o mais antigo pode ser parcial). */
export function previousFullMonths(
  txs: FinTx[],
  month: string,
  coverageFrom: string,
  n = 3,
): string[] {
  return monthsIn(txs)
    .filter((m) => m < month && firstDayOf(m) >= coverageFrom)
    .slice(-n)
}

export interface Baseline {
  months: string[]
  /** Média mensal de gasto por grupo, em centavos. */
  avgByGroup: ByGroup
  avgSpendingCents: number
}

export function baselineFor(txs: FinTx[], month: string, coverageFrom: string, n = 3): Baseline {
  const months = previousFullMonths(txs, month, coverageFrom, n)
  const avg = emptyByGroup()
  let total = 0
  if (months.length > 0) {
    for (const m of months) {
      const s = summarizeMonth(txs, m)
      for (const g of GROUPS) avg[g] += s.byGroup[g]
      total += s.spendingCents
    }
    for (const g of GROUPS) avg[g] = Math.round(avg[g] / months.length)
    total = Math.round(total / months.length)
  }
  return { months, avgByGroup: avg, avgSpendingCents: total }
}

export function daysInMonth(month: string): number {
  const [y, m] = month.split('-').map(Number)
  return new Date(Date.UTC(y!, m!, 0)).getUTCDate()
}

/** Projeção do mês corrente (proporcional aos dias passados). Mês fechado: o próprio valor. */
export function projectMonth(summary: MonthSummary, today: string): MonthSummary {
  if (monthOf(today) !== summary.month) return summary
  const day = Number(today.slice(8, 10))
  const total = daysInMonth(summary.month)
  // Nos primeiros dias a projeção é só ruído.
  if (day < 7) return summary
  const k = total / day
  const byGroup = emptyByGroup()
  for (const g of GROUPS) byGroup[g] = Math.round(summary.byGroup[g] * k)
  return { ...summary, byGroup, spendingCents: Math.round(summary.spendingCents * k) }
}

// ----------------------------------------------------------------------------- assinaturas

export interface Recurring {
  /** Rótulo para exibir (fica no aparelho). */
  label: string
  group: Group
  /** Valor típico mensal, em centavos. */
  cents: number
  months: number
  lastDay: string
}

/** "NETFLIX 12/12 *1234" → "netflix": descarta números, datas e símbolos. */
export function merchantKey(t: Pick<FinTx, 'merchant' | 'description'>): string {
  const raw = (t.merchant ?? t.description ?? '').toLowerCase()
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\d+/g, ' ')
    .replace(/[^a-z ]+/g, ' ')
    .replace(/\b(compra|cartao|pagamento|pix|debito|credito|parcela|ltda|sa|me|eireli)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 40)
}

const ym = (month: string, delta: number) => {
  const [y, m] = month.split('-').map(Number)
  const d = new Date(Date.UTC(y!, m! - 1 + delta, 1))
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`
}

/** Categorias em que repetição não indica assinatura (compra de rotina). */
const NOT_SUBSCRIPTION: Group[] = [
  'Mercado',
  'Restaurantes',
  'Transporte',
  'Compras',
  'Lazer e viagens',
]

/**
 * Mesmo estabelecimento, valor parecido (±5%), em 3 meses seguidos ou mais, com **uma cobrança por
 * mês**: quem compra várias vezes no mês (mercado, restaurante) não é assinatura.
 */
export function findRecurring(txs: FinTx[], minMonths = 3): Recurring[] {
  const spend = txs.filter(
    (t) =>
      t.flow === 'spending' && t.cents < 0 && !t.installment && !NOT_SUBSCRIPTION.includes(t.group),
  )
  const byKey = new Map<string, FinTx[]>()
  for (const t of spend) {
    const k = merchantKey(t)
    if (k.length < 3) continue
    byKey.set(k, [...(byKey.get(k) ?? []), t])
  }
  const out: Recurring[] = []
  for (const [key, list] of byKey) {
    const byMonth = new Map<string, FinTx>()
    let repeatsInAMonth = false
    for (const t of list) {
      const m = monthOf(t.day)
      const cur = byMonth.get(m)
      if (cur) repeatsInAMonth = true
      if (!cur || Math.abs(t.cents) > Math.abs(cur.cents)) byMonth.set(m, t)
    }
    if (repeatsInAMonth) continue
    const months = [...byMonth.keys()].sort()
    // maior sequência de meses seguidos com valor dentro de 5% do anterior
    let run: string[] = []
    let best: string[] = []
    for (const m of months) {
      const prev = run[run.length - 1]
      const ok =
        prev !== undefined &&
        ym(prev, 1) === m &&
        Math.abs(Math.abs(byMonth.get(m)!.cents) - Math.abs(byMonth.get(prev)!.cents)) <=
          Math.abs(byMonth.get(prev)!.cents) * 0.05
      run = ok ? [...run, m] : [m]
      if (run.length > best.length) best = run
    }
    if (best.length >= minMonths) {
      const last = byMonth.get(best[best.length - 1]!)!
      out.push({
        label: key,
        group: last.group,
        cents: Math.abs(last.cents),
        months: best.length,
        lastDay: last.day,
      })
    }
  }
  return out.sort((a, b) => b.cents - a.cents)
}

// -------------------------------------------------------------------------------- parcelas

export interface InstallmentCommitment {
  label: string
  /** Valor de cada parcela, em centavos. */
  cents: number
  /** Parcelas que ainda faltam depois da atual. */
  remaining: number
}

/** Compras parceladas no cartão: quanto ainda vai ser cobrado nos próximos meses. */
export function installmentCommitments(txs: FinTx[]): InstallmentCommitment[] {
  const latest = new Map<string, FinTx>()
  for (const t of txs) {
    if (!t.installment || t.cents >= 0) continue
    const key = `${merchantKey(t)}|${Math.abs(t.cents)}|${t.installment.total}`
    const cur = latest.get(key)
    if (!cur || t.installment.number > (cur.installment?.number ?? 0)) latest.set(key, t)
  }
  return [...latest.values()]
    .map((t) => ({
      label: merchantKey(t) || 'compra parcelada',
      cents: Math.abs(t.cents),
      remaining: t.installment!.total - t.installment!.number,
    }))
    .filter((c) => c.remaining > 0)
    .sort((a, b) => b.cents * b.remaining - a.cents * a.remaining)
}

export function windowStart(txs: FinTx[]): string {
  return txs.reduce((min, t) => (t.day < min ? t.day : min), txs[0]?.day ?? '9999-99-99')
}

export { addDays }
