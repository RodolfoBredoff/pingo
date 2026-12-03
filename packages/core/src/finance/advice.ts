import { GROUPS, type Group } from './categories'
import {
  baselineFor,
  daysInMonth,
  findRecurring,
  installmentCommitments,
  merchantKey,
  monthOf,
  projectMonth,
  summarizeMonth,
  windowStart,
  type Baseline,
  type MonthSummary,
} from './analytics'
import type { FinTx } from './normalize'

/**
 * Recomendações por regras (R15.9). Cada uma traz valor, período e justificativa que dá para
 * conferir nas transações; o texto é montado pelo código, sem IA, e nenhum número é inventado.
 * Informativo: não é consultoria financeira (R15.15).
 */

export type Severity = 'info' | 'atencao' | 'alerta'

export interface Recommendation {
  id: string
  kind:
    | 'categoria_acima_da_media'
    | 'assinaturas'
    | 'tarifas_e_juros'
    | 'concentracao'
    | 'cartao_limite'
    | 'parcelas'
    | 'gasto_maior_que_renda'
  severity: Severity
  title: string
  text: string
  amountCents?: number
  group?: Group
  period: string
}

export interface AdviceOptions {
  /** Hoje, "YYYY-MM-DD" no fuso do dono. */
  today: string
  /** Uso do limite do cartão (0 a 1), se a API informou o limite. */
  cardUtilization?: number | null
  /** Quanto acima da média vira alerta (padrão 1,5×) e a diferença mínima (padrão R$ 100). */
  factor?: number
  minDiffCents?: number
}

const NBSP = '\u00a0'
/** 123456 → "R$ 1.234,56". */
export function formatBRL(cents: number): string {
  const neg = cents < 0
  const abs = Math.abs(Math.round(cents))
  const reais = Math.floor(abs / 100)
  const cent = String(abs % 100).padStart(2, '0')
  const grouped = String(reais).replace(/\B(?=(\d{3})+(?!\d))/g, '.')
  return `${neg ? '-' : ''}R$${NBSP}${grouped},${cent}`
}

/** Sem centavos quando é valor redondo, para textos curtos: R$ 1.230 ou R$ 1.230,50. */
export function formatBRLShort(cents: number): string {
  return cents % 100 === 0 ? formatBRL(cents).replace(/,00$/, '') : formatBRL(cents)
}

export function elevatedGroups(
  projected: MonthSummary,
  base: Baseline,
  factor: number,
  minDiffCents: number,
): { group: Group; projectedCents: number; avgCents: number }[] {
  if (base.months.length === 0) return []
  const out: { group: Group; projectedCents: number; avgCents: number }[] = []
  for (const g of GROUPS) {
    const avg = base.avgByGroup[g]
    const now = projected.byGroup[g]
    if (avg > 0 && now >= avg * factor && now - avg >= minDiffCents) {
      out.push({ group: g, projectedCents: now, avgCents: avg })
    }
  }
  return out.sort((a, b) => b.projectedCents - b.avgCents - (a.projectedCents - a.avgCents))
}

export function buildAdvice(txs: FinTx[], opts: AdviceOptions): Recommendation[] {
  if (txs.length === 0) return []
  const out: Recommendation[] = []
  const month = monthOf(opts.today)
  const coverageFrom = windowStart(txs)
  const current = summarizeMonth(txs, month)
  const projected = projectMonth(current, opts.today)
  const base = baselineFor(txs, month, coverageFrom, 3)
  const factor = opts.factor ?? 1.5
  const minDiff = opts.minDiffCents ?? 10_000
  const dayOfMonth = Number(opts.today.slice(8, 10))

  // 1) Categoria acima da média dos 3 meses anteriores
  for (const e of elevatedGroups(projected, base, factor, minDiff)) {
    const spent = current.byGroup[e.group]
    const pct = Math.round((e.projectedCents / e.avgCents - 1) * 100)
    out.push({
      id: `acima:${e.group}:${month}`,
      kind: 'categoria_acima_da_media',
      severity: pct >= 100 ? 'alerta' : 'atencao',
      title: `${e.group}: acima do seu normal`,
      text: `Em ${e.group} você já gastou ${formatBRLShort(spent)} em ${dayOfMonth} dias. Nesse ritmo o mês fecha perto de ${formatBRLShort(e.projectedCents)}, ${pct}% acima da sua média dos últimos ${base.months.length} meses (${formatBRLShort(e.avgCents)}). Vale conferir se foi algo pontual.`,
      amountCents: e.projectedCents - e.avgCents,
      group: e.group,
      period: month,
    })
  }

  // 2) Assinaturas recorrentes
  const recurring = findRecurring(txs)
  if (recurring.length > 0) {
    const total = recurring.reduce((s, r) => s + r.cents, 0)
    out.push({
      id: `assinaturas:${month}`,
      kind: 'assinaturas',
      severity: 'info',
      title: `${recurring.length} cobrança${recurring.length > 1 ? 's' : ''} que se repete${recurring.length > 1 ? 'm' : ''} todo mês`,
      text: `Encontrei ${recurring.length} cobrança${recurring.length > 1 ? 's' : ''} com o mesmo valor por 3 meses seguidos ou mais, somando ${formatBRLShort(total)} por mês (${formatBRLShort(total * 12)} por ano). Reveja se todas ainda fazem sentido.`,
      amountCents: total,
      period: month,
    })
  }

  // 3) Tarifas e juros no mês
  const fees = current.byGroup['Impostos e tarifas']
  if (fees > 0) {
    out.push({
      id: `tarifas:${month}`,
      kind: 'tarifas_e_juros',
      severity: fees >= 5_000 ? 'atencao' : 'info',
      title: 'Tarifas, impostos ou juros neste mês',
      text: `Neste mês já saíram ${formatBRLShort(fees)} em tarifas, impostos ou juros. Se for tarifa bancária, pode valer negociar ou trocar de pacote.`,
      amountCents: fees,
      group: 'Impostos e tarifas',
      period: month,
    })
  }

  // 4) Concentração: poucos estabelecimentos dominam uma categoria
  for (const g of GROUPS) {
    const total = current.byGroup[g]
    if (total < 20_000 || g === 'Transferências' || g === 'Rendimentos') continue
    const byMerchant = new Map<string, number>()
    for (const t of txs) {
      if (monthOf(t.day) !== month || t.flow !== 'spending' || t.group !== g) continue
      const k = merchantKey(t) || 'outros'
      byMerchant.set(k, (byMerchant.get(k) ?? 0) + -t.cents)
    }
    const top = [...byMerchant.values()].sort((a, b) => b - a).slice(0, 3)
    const share = top.reduce((s, v) => s + v, 0) / total
    if (byMerchant.size >= 4 && share >= 0.7) {
      out.push({
        id: `concentracao:${g}:${month}`,
        kind: 'concentracao',
        severity: 'info',
        title: `${g}: gasto concentrado`,
        text: `${Math.round(share * 100)}% do que você gastou em ${g} neste mês (${formatBRLShort(total)}) foi em apenas 3 lugares. Se algum deles tem alternativa mais barata, é onde a economia é mais fácil.`,
        amountCents: total,
        group: g,
        period: month,
      })
    }
  }

  // 5) Limite do cartão
  if (opts.cardUtilization != null && opts.cardUtilization >= 0.8) {
    out.push({
      id: `limite:${month}`,
      kind: 'cartao_limite',
      severity: opts.cardUtilization >= 0.95 ? 'alerta' : 'atencao',
      title: 'Limite do cartão quase no fim',
      text: `Você está usando ${Math.round(opts.cardUtilization * 100)}% do limite do cartão. Passar disso pode gerar recusas e juros.`,
      period: month,
    })
  }

  // 6) Parcelas ainda por vir
  const commits = installmentCommitments(txs)
  if (commits.length > 0) {
    const monthly = commits.reduce((s, c) => s + c.cents, 0)
    const future = commits.reduce((s, c) => s + c.cents * c.remaining, 0)
    out.push({
      id: `parcelas:${month}`,
      kind: 'parcelas',
      severity: 'info',
      title: 'Compras parceladas a pagar',
      text: `Você tem ${commits.length} compra${commits.length > 1 ? 's' : ''} parcelada${commits.length > 1 ? 's' : ''} no cartão: ${formatBRLShort(monthly)} por mês, e ainda faltam ${formatBRLShort(future)} no total.`,
      amountCents: future,
      period: month,
    })
  }

  // 7) Gasto maior que a renda no mês fechado mais recente
  const closed = base.months.at(-1)
  if (closed) {
    const s = summarizeMonth(txs, closed)
    if (s.incomeCents > 0 && s.spendingCents > s.incomeCents) {
      out.push({
        id: `gasto_renda:${closed}`,
        kind: 'gasto_maior_que_renda',
        severity: 'atencao',
        title: 'Em um mês você gastou mais do que recebeu',
        text: `Em ${closed.slice(5)}/${closed.slice(0, 4)}, os gastos (${formatBRLShort(s.spendingCents)}) passaram do que entrou (${formatBRLShort(s.incomeCents)}). Se foi uma exceção, tudo bem; se virou rotina, vale rever as categorias maiores.`,
        amountCents: s.spendingCents - s.incomeCents,
        period: closed,
      })
    }
  }

  const order: Record<Severity, number> = { alerta: 0, atencao: 1, info: 2 }
  return out.sort((a, b) => order[a.severity] - order[b.severity])
}

export { daysInMonth }
