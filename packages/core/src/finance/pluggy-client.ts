/**
 * Cliente mínimo da API da Pluggy (Meu Pluggy, uso pessoal) para LER contas e transações (R15.3).
 * Só leitura: nenhum método grava, paga ou transfere. O `fetch` é injetado (plugin HTTP do Tauri no
 * app, `fetch` normal nos scripts). A chave de API fica só em memória e vale 2 horas.
 *
 * Os tipos abaixo descrevem só o que o Pingo usa e tudo é opcional: o formato real é confirmado
 * pelo protótipo F1 (`pnpm finance:probe`) antes de normalizar (tarefa 18.2).
 */

export const PLUGGY_BASE = 'https://api.pluggy.ai'

export interface PluggyItem {
  id: string
  status?: string
  executionStatus?: string
  /** Quando a autorização do Meu Pluggy vence (1 ano). */
  consentExpiresAt?: string | null
  connector?: { id?: number; name?: string; type?: string }
  error?: { code?: string; message?: string } | null
}

export interface PluggyAccount {
  id: string
  type?: string
  subtype?: string
  name?: string
  balance?: number
  currencyCode?: string
  creditData?: { creditLimit?: number; availableCreditLimit?: number } | null
}

export interface PluggyTransaction {
  id: string
  description?: string
  amount?: number
  date?: string
  category?: string | null
  categoryId?: string | null
  status?: string
  type?: string
  currencyCode?: string
  [key: string]: unknown
}

export interface PluggyPage<T> {
  total: number
  totalPages: number
  page: number
  results: T[]
}

/** `GET /v2/transactions`: paginação por cursor. `next` é a query string pronta da próxima página. */
export interface PluggyCursorPage<T> {
  results: T[]
  next: string | null
}

export type FetchLike = (
  url: string,
  init?: { method?: string; headers?: Record<string, string>; body?: string },
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>

/** Erro da API sem dados da pessoa: só o código HTTP e a mensagem curta da Pluggy. */
export class PluggyError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message)
    this.name = 'PluggyError'
  }
}

export interface PluggyCredentials {
  clientId: string
  clientSecret: string
}

export class PluggyClient {
  private apiKey: string | null = null
  private apiKeyAt = 0

  constructor(
    private readonly cred: PluggyCredentials,
    private readonly fetchFn: FetchLike,
    private readonly clock: () => number = Date.now,
  ) {}

  private async call<T>(
    path: string,
    init: { method?: string; body?: unknown; auth?: boolean } = {},
  ): Promise<T> {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' }
    if (init.auth !== false) headers['X-API-KEY'] = await this.key()
    const res = await this.fetchFn(`${PLUGGY_BASE}${path}`, {
      method: init.method ?? 'GET',
      headers,
      body: init.body ? JSON.stringify(init.body) : undefined,
    })
    const json = (await res.json().catch(() => null)) as Record<string, unknown> | null
    if (!res.ok) {
      // Nunca repassa o corpo inteiro: só a mensagem curta da Pluggy.
      const msg = typeof json?.message === 'string' ? json.message.slice(0, 160) : 'erro na API'
      throw new PluggyError(res.status, `Pluggy ${res.status}: ${msg}`)
    }
    return json as T
  }

  /** A chave vale 2 h; renova com folga de 10 min. */
  private async key(): Promise<string> {
    if (this.apiKey && this.clock() - this.apiKeyAt < 110 * 60_000) return this.apiKey
    const r = await this.call<{ apiKey?: string }>('/auth', {
      method: 'POST',
      auth: false,
      body: { clientId: this.cred.clientId, clientSecret: this.cred.clientSecret },
    })
    if (!r.apiKey) throw new PluggyError(500, 'Pluggy: resposta de autenticação sem chave')
    this.apiKey = r.apiKey
    this.apiKeyAt = this.clock()
    return r.apiKey
  }

  getItem(itemId: string): Promise<PluggyItem> {
    return this.call<PluggyItem>(`/items/${encodeURIComponent(itemId)}`)
  }

  async listAccounts(itemId: string): Promise<PluggyAccount[]> {
    const r = await this.call<PluggyPage<PluggyAccount>>(
      `/accounts?itemId=${encodeURIComponent(itemId)}`,
    )
    return r.results ?? []
  }

  /**
   * Todas as transações da conta desde `from` ("YYYY-MM-DD"), por `GET /v2/transactions` (o
   * `GET /transactions` antigo foi aposentado e devolve 410). Segue o cursor `next` até acabar.
   */
  async listTransactions(
    accountId: string,
    from: string,
    to?: string,
    maxPages = 60,
  ): Promise<PluggyTransaction[]> {
    const out: PluggyTransaction[] = []
    const q = new URLSearchParams({ accountId, dateFrom: from })
    if (to) q.set('dateTo', to)
    let query = `?${q.toString()}`
    for (let page = 1; page <= maxPages; page++) {
      const r = await this.call<PluggyCursorPage<PluggyTransaction>>(`/v2/transactions${query}`)
      out.push(...(r.results ?? []))
      if (!r.next) break
      // `next` já é a query string completa ("?accountId=…&after=…"): anexa como veio.
      query = r.next.startsWith('?') ? r.next : `?${r.next}`
    }
    return out
  }
}
