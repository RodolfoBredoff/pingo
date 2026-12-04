import { GROUPS, type Group } from './categories'
import type { AccountKind, FinTx, FlowKind } from './normalize'
import type { FinAccount } from './sync'

/**
 * Conversão entre o modelo (`FinTx`, `FinAccount`) e as linhas do banco financeiro separado
 * (`pingo-fin.db`). Só colunas e valores; quem abre o banco fica no app. O plugin SQL devolve
 * objetos com os nomes das colunas, então a leitura é por nome.
 */
export const TX_COLUMNS = [
  'id',
  'account_id',
  'account_kind',
  'at',
  'day',
  'cents',
  'flow',
  'internal_reason',
  'grp',
  'category_raw',
  'description',
  'merchant',
  'pending',
  'inst_number',
  'inst_total',
  'operation_type',
] as const

export const ACCOUNT_COLUMNS = [
  'id',
  'item_id',
  'kind',
  'name',
  'balance_cents',
  'limit_cents',
  'available_cents',
] as const

export type SqlValue = string | number | null

export function txToValues(t: FinTx): SqlValue[] {
  return [
    t.id,
    t.accountId,
    t.accountKind,
    t.at,
    t.day,
    t.cents,
    t.flow,
    t.internalReason ?? null,
    t.group,
    t.categoryRaw,
    t.description,
    t.merchant,
    t.pending ? 1 : 0,
    t.installment?.number ?? null,
    t.installment?.total ?? null,
    t.operationType,
  ]
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '')
const strOrNull = (v: unknown): string | null => (typeof v === 'string' ? v : null)
const numOrNull = (v: unknown): number | null => (typeof v === 'number' ? v : null)

const FLOWS: FlowKind[] = ['spending', 'income', 'refund', 'internal']
const KINDS: AccountKind[] = ['bank', 'card', 'other']
const REASONS = ['card_payment', 'own_transfer', 'investment', 'reserved_balance'] as const

export function txFromRow(r: Record<string, unknown>): FinTx {
  const flow = FLOWS.includes(r.flow as FlowKind) ? (r.flow as FlowKind) : 'spending'
  const kind = KINDS.includes(r.account_kind as AccountKind)
    ? (r.account_kind as AccountKind)
    : 'other'
  const grp = (GROUPS as readonly string[]).includes(str(r.grp)) ? (r.grp as Group) : 'Outros'
  const reason = REASONS.find((x) => x === r.internal_reason)
  const n = numOrNull(r.inst_number)
  const total = numOrNull(r.inst_total)
  return {
    id: str(r.id),
    accountId: str(r.account_id),
    accountKind: kind,
    at: str(r.at),
    day: str(r.day),
    cents: typeof r.cents === 'number' ? r.cents : 0,
    flow,
    ...(reason ? { internalReason: reason } : {}),
    group: grp,
    categoryRaw: strOrNull(r.category_raw),
    description: str(r.description),
    merchant: strOrNull(r.merchant),
    pending: r.pending === 1 || r.pending === true,
    ...(n !== null && total !== null ? { installment: { number: n, total } } : {}),
    operationType: strOrNull(r.operation_type),
  }
}

export function accountToValues(a: FinAccount): SqlValue[] {
  return [a.id, a.itemId, a.kind, a.name, a.balanceCents, a.limitCents, a.availableCents]
}

export function accountFromRow(r: Record<string, unknown>): FinAccount {
  const kind = KINDS.includes(r.kind as AccountKind) ? (r.kind as AccountKind) : 'other'
  return {
    id: str(r.id),
    itemId: str(r.item_id),
    kind,
    name: str(r.name),
    balanceCents: typeof r.balance_cents === 'number' ? r.balance_cents : 0,
    limitCents: numOrNull(r.limit_cents),
    availableCents: numOrNull(r.available_cents),
  }
}
