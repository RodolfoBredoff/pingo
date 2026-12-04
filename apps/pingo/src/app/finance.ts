import { invoke } from '@tauri-apps/api/core'
import { fetch as tauriFetch } from '@tauri-apps/plugin-http'
import {
  PluggyClient,
  PluggyError,
  createLogger,
  shouldSync,
  syncFinance,
  todayIn,
  type FetchLike,
} from '@pingo/core'
import { finErase, finLoad, finReplace, finSetMeta } from '../db/fin-db'
import { secrets } from '../db/secrets'
import { getApp, setApp, showToast, type FinanceError } from './store'

/**
 * Finanças pessoais (R15), só no build pessoal do dono. Somente leitura: a única rede é a API da
 * Pluggy (capability `finance`) e nenhum método grava, paga ou transfere. Credenciais ficam no
 * Keystore e nunca passam pela tela de volta, pelo banco, por log ou pelo chat. O log tem só o
 * tipo da falha, nunca valores, descrições nem ids.
 */
const log = createLogger({ scope: 'finance' })

const tz = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/Sao_Paulo'

export function parseItemIds(text: string): string[] {
  return [...new Set(text.split(/[\s,;]+/).filter(Boolean))]
}

async function readCredentials() {
  const [clientId, clientSecret, items] = await Promise.all([
    secrets.get('pluggy_client_id'),
    secrets.get('pluggy_client_secret'),
    secrets.get('pluggy_item_ids'),
  ])
  const itemIds = parseItemIds(items ?? '')
  if (!clientId || !clientSecret || itemIds.length === 0) return null
  return { clientId, clientSecret, itemIds }
}

async function hasCredentials(): Promise<boolean> {
  return (await readCredentials()) !== null
}

const patch = (p: Partial<ReturnType<typeof getApp>['finance']>) =>
  setApp((s) => ({ finance: { ...s.finance, ...p } }))

/** Abre o banco financeiro e, se já há credenciais e a leitura está velha, atualiza sozinho. */
export async function loadFinance(): Promise<void> {
  try {
    const stored = await finLoad()
    patch({
      loaded: true,
      accounts: stored.accounts,
      txs: stored.txs,
      lastSyncAt: stored.meta['last_sync_at'] ?? null,
      consentExpiresAt: stored.meta['consent_expires_at'] || null,
      itemStatus: stored.meta['item_status'] ?? null,
      hidden: stored.meta['hidden'] === '1',
      hasCredentials: await hasCredentials(),
    })
  } catch {
    log.warn('não consegui abrir o banco financeiro')
    patch({ loaded: true, error: 'other' })
    return
  }
  await ensureFresh()
}

/** Atualiza só se a última leitura tem mais de 6 horas. */
export async function ensureFresh(): Promise<void> {
  const f = getApp().finance
  if (!f.hasCredentials || f.syncing) return
  if (shouldSync(f.lastSyncAt, new Date())) await syncNow()
}

function classify(e: unknown): FinanceError {
  if (e instanceof PluggyError) {
    if (e.status === 401 || e.status === 403) return 'auth'
    if (e.status === 404) return 'item'
    return 'other'
  }
  return 'network'
}

/** Lê o Meu Pluggy e troca o conteúdo do banco financeiro. Devolve o tipo da falha, se houver. */
export async function syncNow(): Promise<FinanceError | null> {
  if (getApp().finance.syncing) return null
  patch({ syncing: true, error: null })
  try {
    const cred = await readCredentials()
    if (!cred) {
      patch({ syncing: false, hasCredentials: false })
      return null
    }
    const client = new PluggyClient(
      { clientId: cred.clientId, clientSecret: cred.clientSecret },
      tauriFetch as unknown as FetchLike,
    )
    const zone = tz()
    const r = await syncFinance(client, cred.itemIds, { today: todayIn(zone), tz: zone })
    // Sem contas = o item não devolveu nada (autorização vencida ou conexão quebrada).
    // Não apaga o que já está guardado.
    if (r.accounts.length === 0) {
      patch({ syncing: false, error: 'item' })
      return 'item'
    }
    await finReplace(r)
    const stored = await finLoad()
    patch({
      syncing: false,
      hasCredentials: true,
      accounts: stored.accounts,
      txs: stored.txs,
      lastSyncAt: r.syncedAt,
      consentExpiresAt: r.consentExpiresAt,
      itemStatus: r.itemStatus,
      error: r.itemStatus === 'LOGIN_ERROR' || r.itemStatus === 'OUTDATED' ? 'item' : null,
    })
    return null
  } catch (e) {
    const kind = classify(e)
    // Só o tipo: a mensagem da Pluggy pode citar o item.
    log.warn('leitura de finanças falhou', { kind })
    patch({ syncing: false, error: kind })
    return kind
  }
}

export type SaveCredentialsResult = { ok: true } | { ok: false; message: string }

const ERROR_TEXT: Record<FinanceError, string> = {
  auth: 'A Pluggy não aceitou o Client ID ou o Client Secret. Confira e digite de novo.',
  network:
    'Sem conexão com a Pluggy agora. As credenciais foram guardadas; toque em Atualizar depois.',
  item: 'A Pluggy não encontrou esse itemId. Confira o código do item.',
  consent: 'A autorização do Meu Pluggy venceu. Refaça a conexão no Meu Pluggy.',
  other: 'A Pluggy respondeu com erro. Tente de novo em instantes.',
}

export const financeErrorText = (e: FinanceError) => ERROR_TEXT[e]

/**
 * Guarda as credenciais no cofre (o texto digitado não fica em nenhum outro lugar) e testa
 * lendo uma vez. Se o teste falhar por credencial ou item, apaga o que acabou de guardar.
 */
export async function saveCredentials(input: {
  clientId: string
  clientSecret: string
  itemIds: string
}): Promise<SaveCredentialsResult> {
  const clientId = input.clientId.trim()
  const clientSecret = input.clientSecret.trim()
  const ids = parseItemIds(input.itemIds)
  if (!clientId || !clientSecret || ids.length === 0) {
    return { ok: false, message: 'Preencha o Client ID, o Client Secret e ao menos um itemId.' }
  }
  await secrets.set('pluggy_client_id', clientId)
  await secrets.set('pluggy_client_secret', clientSecret)
  await secrets.set('pluggy_item_ids', ids.join(','))
  patch({ hasCredentials: true })
  const err = await syncNow()
  if (err === 'auth' || err === 'item') {
    await clearCredentials()
    return { ok: false, message: ERROR_TEXT[err] }
  }
  if (err) return { ok: false, message: ERROR_TEXT[err] }
  return { ok: true }
}

export async function clearCredentials(): Promise<void> {
  await Promise.all([
    secrets.delete('pluggy_client_id'),
    secrets.delete('pluggy_client_secret'),
    secrets.delete('pluggy_item_ids'),
  ])
  patch({ hasCredentials: false, error: null })
}

/** "Apagar dados financeiros": esvazia o banco financeiro; com `credentials`, tira também o acesso. */
export async function eraseFinanceData(opts: { credentials: boolean }): Promise<void> {
  await finErase()
  if (opts.credentials) await clearCredentials()
  patch({
    accounts: [],
    txs: [],
    lastSyncAt: null,
    consentExpiresAt: null,
    itemStatus: null,
    error: null,
  })
}

export async function setFinanceHidden(hidden: boolean): Promise<void> {
  patch({ hidden })
  try {
    await finSetMeta({ hidden: hidden ? '1' : '0' })
  } catch {
    showToast('Não consegui guardar essa preferência.', 'warn')
  }
}

/** Bloqueia captura de tela e a prévia no "Recentes" enquanto a aba está aberta (Android). */
export function setSecureScreen(on: boolean): void {
  void invoke('set_secure_screen', { on }).catch(() => undefined)
}
