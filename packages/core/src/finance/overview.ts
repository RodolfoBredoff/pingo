import type { FinAccount } from './sync'

/** Resumo de saldos para o topo do painel. Só soma; não decide nada. */
export interface Overview {
  /** Soma das contas correntes e demais contas que não são cartão. */
  accountsCents: number
  /** Limite já usado nos cartões (limite menos disponível), quando a API informou. */
  cardUsedCents: number
  cardLimitCents: number
  cardAvailableCents: number
  /** Algum cartão não trouxe o limite. */
  cardLimitKnown: boolean
  hasCard: boolean
}

export function overviewOf(accounts: FinAccount[]): Overview {
  const o: Overview = {
    accountsCents: 0,
    cardUsedCents: 0,
    cardLimitCents: 0,
    cardAvailableCents: 0,
    cardLimitKnown: true,
    hasCard: false,
  }
  for (const a of accounts) {
    if (a.kind !== 'card') {
      o.accountsCents += a.balanceCents
      continue
    }
    o.hasCard = true
    if (a.limitCents === null || a.availableCents === null) {
      o.cardLimitKnown = false
      continue
    }
    o.cardLimitCents += a.limitCents
    o.cardAvailableCents += a.availableCents
    o.cardUsedCents += Math.max(0, a.limitCents - a.availableCents)
  }
  return o
}

export type ConsentState = 'ok' | 'expiring' | 'expired' | 'unknown'

/** A autorização do Meu Pluggy vale 1 ano. Avisa com 30 dias de antecedência (R15.3). */
export function consentState(
  expiresAt: string | null,
  now: Date,
): { state: ConsentState; days: number | null } {
  if (!expiresAt) return { state: 'unknown', days: null }
  const t = Date.parse(expiresAt)
  if (!isFinite(t)) return { state: 'unknown', days: null }
  const days = Math.floor((t - now.getTime()) / 86_400_000)
  if (days < 0) return { state: 'expired', days }
  return { state: days <= 30 ? 'expiring' : 'ok', days }
}

/** Atualiza sozinho só se a última leitura tem mais de `hours` horas (ou nunca houve). */
export function shouldSync(lastSyncAt: string | null, now: Date, hours = 6): boolean {
  if (!lastSyncAt) return true
  const t = Date.parse(lastSyncAt)
  if (!isFinite(t)) return true
  return now.getTime() - t > hours * 3_600_000
}
