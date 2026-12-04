import { localDate } from '../time'
import type { FinRule } from './categories'
import { accountKindOf, normalizeAll, type AccountKind, type FinTx } from './normalize'
import type { PluggyAccount, PluggyClient } from './pluggy-client'

/**
 * Sincronização de finanças (R15.3, R15.7): lê itens, contas e transações do Meu Pluggy (só GET),
 * normaliza e devolve tudo pronto para o aparelho gravar. É puro: não grava nada nem guarda
 * segredo. Se qualquer chamada falhar, a exceção sobe e quem chamou mantém os dados antigos.
 */
export interface FinAccount {
  id: string
  itemId: string
  kind: AccountKind
  name: string
  /** Centavos. Em cartão, o que a API chama de saldo (fatura); o painel usa o limite usado. */
  balanceCents: number
  limitCents: number | null
  availableCents: number | null
}

export interface SyncResult {
  accounts: FinAccount[]
  txs: FinTx[]
  /** Menor data de vencimento da autorização entre os itens (ISO), se a API informou. */
  consentExpiresAt: string | null
  /** Pior status entre os itens (ex.: "UPDATED", "LOGIN_ERROR"). */
  itemStatus: string
  /** Primeiro dia coberto ("YYYY-MM-DD"). */
  windowFrom: string
  syncedAt: string
}

export interface SyncOptions {
  /** Dia local de hoje ("YYYY-MM-DD"). */
  today: string
  tz: string
  /** Meses cobertos, contando o atual (padrão 6). */
  months?: number
  rules?: FinRule[]
  now?: () => Date
}

type ReadOnlyClient = Pick<PluggyClient, 'getItem' | 'listAccounts' | 'listTransactions'>

/** Primeiro dia do mês, `months - 1` meses antes do mês de `today`. */
export function windowFromFor(today: string, months: number): string {
  const [y, m] = today.split('-').map(Number)
  const idx = y! * 12 + (m! - 1) - (Math.max(1, months) - 1)
  const yy = Math.floor(idx / 12)
  const mm = (idx % 12) + 1
  return `${yy}-${String(mm).padStart(2, '0')}-01`
}

const toCents = (n: unknown): number =>
  typeof n === 'number' && isFinite(n) ? Math.round(n * 100) : 0
const centsOrNull = (n: unknown): number | null =>
  typeof n === 'number' && isFinite(n) ? Math.round(n * 100) : null

/** Pior primeiro: erro de login e desatualizado pesam mais que "UPDATED". */
const STATUS_WEIGHT: Record<string, number> = {
  LOGIN_ERROR: 5,
  OUTDATED: 4,
  ERROR: 4,
  WAITING_USER_INPUT: 3,
  UPDATING: 1,
  UPDATED: 0,
}

function accountOf(a: PluggyAccount, itemId: string): FinAccount {
  return {
    id: a.id,
    itemId,
    kind: accountKindOf(a),
    // O nome do produto ("Conta Corrente", "Cartão ...") nunca o número da conta.
    name: (a.name ?? '').toString().slice(0, 60) || (a.type === 'CREDIT' ? 'Cartão' : 'Conta'),
    balanceCents: toCents(a.balance),
    limitCents: centsOrNull(a.creditData?.creditLimit),
    availableCents: centsOrNull(a.creditData?.availableCreditLimit),
  }
}

export async function syncFinance(
  client: ReadOnlyClient,
  itemIds: string[],
  opts: SyncOptions,
): Promise<SyncResult> {
  const months = opts.months ?? 6
  const windowFrom = windowFromFor(opts.today, months)
  const accounts: FinAccount[] = []
  const rawAccounts: PluggyAccount[] = []
  const txsByAccount: Record<string, Awaited<ReturnType<ReadOnlyClient['listTransactions']>>> = {}
  let consent: string | null = null
  let status = 'UPDATED'

  for (const itemId of itemIds) {
    const item = await client.getItem(itemId)
    if (item.consentExpiresAt && (!consent || item.consentExpiresAt < consent)) {
      consent = item.consentExpiresAt
    }
    const st = item.status ?? 'UPDATED'
    if ((STATUS_WEIGHT[st] ?? 2) > (STATUS_WEIGHT[status] ?? 2)) status = st

    for (const acc of await client.listAccounts(itemId)) {
      if (accounts.some((a) => a.id === acc.id)) continue
      rawAccounts.push(acc)
      accounts.push(accountOf(acc, itemId))
      txsByAccount[acc.id] = await client.listTransactions(acc.id, windowFrom)
    }
  }

  const txs = normalizeAll(rawAccounts, txsByAccount, opts.tz, opts.rules ?? []).filter(
    (t) => t.day >= windowFrom,
  )
  return {
    accounts,
    txs,
    consentExpiresAt: consent,
    itemStatus: status,
    windowFrom,
    syncedAt: (opts.now?.() ?? new Date()).toISOString(),
  }
}

/** Dia local de hoje, para quem não quer importar `localDate`. */
export const todayIn = (tz: string, now: Date = new Date()): string => localDate(now, tz)
