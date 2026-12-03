import { localDate } from '../time'
import { groupOf, type FinRule, type Group } from './categories'
import type { PluggyAccount, PluggyTransaction } from './pluggy-client'

/**
 * Normalização das transações da Pluggy para o modelo do Pingo (R15.7), com base no que o
 * probe real mostrou (03/12/2026):
 *  - o sinal do `amount` depende do tipo de conta (no cartão a compra é positiva), então o sinal
 *    final vem do campo `type`: DEBIT é saída (negativo) e CREDIT é entrada (positivo), sempre;
 *  - `date` tem hora real em UTC, então o dia é o dia local no fuso do dono;
 *  - pagamento de fatura, transferência entre contas próprias e movimentos de investimento ou de
 *    "dinheiro reservado" **não são gasto nem renda** (`internal`);
 *  - dinheiro em centavos inteiros.
 */

export type FlowKind = 'spending' | 'income' | 'refund' | 'internal'

export type AccountKind = 'bank' | 'card' | 'other'

export interface FinTx {
  id: string
  accountId: string
  accountKind: AccountKind
  /** Instante original (ISO UTC). */
  at: string
  /** Dia local "YYYY-MM-DD". */
  day: string
  /** Centavos: saída negativa, entrada positiva. */
  cents: number
  flow: FlowKind
  /** Por que é `internal`, quando for. */
  internalReason?: 'card_payment' | 'own_transfer' | 'investment' | 'reserved_balance'
  group: Group
  categoryRaw: string | null
  description: string
  merchant: string | null
  /** Compra ainda não postada. */
  pending: boolean
  installment?: { number: number; total: number }
  operationType: string | null
}

/** Uso do limite do cartão (0 a 1), ou null se a API não informou o limite. */
export function cardUtilization(a: PluggyAccount): number | null {
  const limit = a.creditData?.creditLimit
  const available = a.creditData?.availableCreditLimit
  if (typeof limit !== 'number' || limit <= 0 || typeof available !== 'number') return null
  return Math.min(1, Math.max(0, (limit - available) / limit))
}

export function accountKindOf(a: Pick<PluggyAccount, 'type'>): AccountKind {
  if (a.type === 'CREDIT') return 'card'
  if (a.type === 'BANK') return 'bank'
  return 'other'
}

const toCents = (n: number) => Math.round(Math.abs(n) * 100)

function installmentOf(t: PluggyTransaction): FinTx['installment'] {
  const meta = t['creditCardMetadata']
  if (typeof meta !== 'object' || meta === null) return undefined
  const m = meta as Record<string, unknown>
  const number = Number(m['installmentNumber'])
  const total = Number(m['totalInstallments'])
  return Number.isFinite(number) && Number.isFinite(total) && total > 1
    ? { number, total }
    : undefined
}

export function normalizeTransaction(
  t: PluggyTransaction,
  account: Pick<PluggyAccount, 'id' | 'type'>,
  tz: string,
  rules: FinRule[] = [],
): FinTx | null {
  if (typeof t.amount !== 'number' || !t.date) return null
  const kind = accountKindOf(account)
  const out =
    t.type === 'DEBIT' || (t.type === undefined && (kind === 'card' ? t.amount > 0 : t.amount < 0))
  const cents = out ? -toCents(t.amount) : toCents(t.amount)
  const op = typeof t['operationType'] === 'string' ? (t['operationType'] as string) : null
  const category = typeof t.category === 'string' ? t.category : null
  const description = (t.description ?? '').toString()
  const merchantRaw = t['merchant']
  const merchant =
    typeof merchantRaw === 'object' && merchantRaw !== null
      ? (((merchantRaw as Record<string, unknown>)['name'] as string | undefined) ??
        ((merchantRaw as Record<string, unknown>)['businessName'] as string | undefined) ??
        null)
      : null

  let flow: FlowKind = out ? 'spending' : kind === 'card' ? 'refund' : 'income'
  let internalReason: FinTx['internalReason']
  const catN = (category ?? '').toLowerCase()
  if (op === 'PAGAMENTO_FATURA' || catN === 'credit card payment') {
    flow = 'internal'
    internalReason = 'card_payment'
  } else if (catN.startsWith('same person transfer')) {
    flow = 'internal'
    internalReason = 'own_transfer'
  } else if (op && /RESGATE_APLIC|APLICACAO|APLIC_FINANC/.test(op)) {
    flow = 'internal'
    internalReason = 'investment'
  } else if (op === 'TRANSFERENCIA_SALDO_RESERVADO') {
    flow = 'internal'
    internalReason = 'reserved_balance'
  }

  return {
    id: t.id,
    accountId: account.id,
    accountKind: kind,
    at: t.date,
    day: localDate(t.date, tz),
    cents,
    flow,
    internalReason,
    group: groupOf(category, `${merchant ?? ''} ${description}`, rules),
    categoryRaw: category,
    description,
    merchant,
    pending: t.status === 'PENDING',
    installment: installmentOf(t),
    operationType: op,
  }
}

export function normalizeAll(
  accounts: Pick<PluggyAccount, 'id' | 'type'>[],
  txsByAccount: Record<string, PluggyTransaction[]>,
  tz: string,
  rules: FinRule[] = [],
): FinTx[] {
  const out: FinTx[] = []
  const seen = new Set<string>()
  for (const acc of accounts) {
    for (const t of txsByAccount[acc.id] ?? []) {
      if (seen.has(t.id)) continue // idempotente: a mesma transação nunca entra duas vezes
      const n = normalizeTransaction(t, acc, tz, rules)
      if (n) {
        seen.add(t.id)
        out.push(n)
      }
    }
  }
  return pairCardPayments(out)
}

const DAY_MS = 86_400_000

/**
 * O pagamento da fatura aparece no cartão (entrada) e na conta corrente (saída de valor igual,
 * poucos dias antes ou depois). Casa os pares pelo valor e marca a saída da conta como interna,
 * senão o mesmo dinheiro contaria duas vezes (R15.7). Não depende da categoria que o banco dá.
 */
export function pairCardPayments(txs: FinTx[], windowDays = 7): FinTx[] {
  const payments = txs.filter(
    (t) => t.internalReason === 'card_payment' && t.accountKind === 'card',
  )
  const used = new Set<string>()
  const byId = new Map(txs.map((t) => [t.id, t]))
  for (const p of payments) {
    const want = Math.abs(p.cents)
    const pt = Date.parse(p.at)
    let best: FinTx | null = null
    for (const t of txs) {
      if (t.accountKind !== 'bank' || t.cents >= 0 || used.has(t.id)) continue
      if (Math.abs(t.cents) !== want) continue
      if (Math.abs(Date.parse(t.at) - pt) > windowDays * DAY_MS) continue
      if (!best || Math.abs(Date.parse(t.at) - pt) < Math.abs(Date.parse(best.at) - pt)) best = t
    }
    if (best) {
      used.add(best.id)
      const target = byId.get(best.id)!
      target.flow = 'internal'
      target.internalReason = 'card_payment'
    }
  }
  return txs
}
