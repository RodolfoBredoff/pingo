import { create } from 'zustand'
import type { ContactRow, FinAccount, FinTx, ItemRow, ItemStatus } from '@pingo/core'
import type { ChatEntry } from '../chat/types'

export type Tab = 'chat' | 'agenda' | 'finance' | 'settings'
export type ThemeMode = 'auto' | 'light' | 'dark'

export interface FxEvent {
  id: string
  kind: 'confetti' | 'fly'
  x: number
  y: number
  toX?: number
  toY?: number
  color?: string
}

export interface Toast {
  id: string
  text: string
  tone: 'ok' | 'warn' | 'error'
}

export interface LastRun {
  at: string
  role: string
  model: string
  json: string
}

export type WhatsAppStatus = 'off' | 'connecting' | 'online' | 'offline' | 'unauthorized'

export interface WhatsAppState {
  /** Endereço do relay na AWS (não é segredo). */
  url: string | null
  /** Há token no cofre do sistema. */
  paired: boolean
  status: WhatsAppStatus
  /** O dono já informou um WhatsApp de verdade (sem isso o relay não tem a quem responder). */
  ownerPhone: string | null
  busy: boolean
}

export interface BackupState {
  /** Pasta escolhida para o backup automático. */
  dir: string | null
  auto: boolean
  everyDays: 1 | 7
  lastAt: string | null
  lastError: string | null
  busy: boolean
}

/** Falhas da leitura de finanças, sem detalhes (nada de conteúdo em tela nem em log). */
export type FinanceError = 'auth' | 'network' | 'item' | 'consent' | 'other'

/** Finanças pessoais (R15, só no build pessoal). Dados lidos de `pingo-fin.db`. */
export interface FinanceState {
  loaded: boolean
  /** Client ID, Client Secret e itemId(s) estão no cofre do sistema. */
  hasCredentials: boolean
  syncing: boolean
  accounts: FinAccount[]
  txs: FinTx[]
  lastSyncAt: string | null
  consentExpiresAt: string | null
  itemStatus: string | null
  error: FinanceError | null
  /** Esconde valores na tela (preferência do dono). */
  hidden: boolean
}

interface AppState {
  phase: 'loading' | 'onboarding' | 'consent' | 'ready' | 'error'
  error: string | null
  tab: Tab
  /** Direção da última troca de aba (para a animação de deslize). */
  direction: 1 | -1
  ownerName: string
  consentAt: string | null
  backup: BackupState
  whatsapp: WhatsAppState
  finance: FinanceState
  entries: ChatEntry[]
  typing: boolean
  statuses: Record<string, ItemStatus>
  agenda: ItemRow[]
  contacts: ContactRow[]
  /** Iniciar com o computador (null = ainda não consultado ou indisponível). */
  autostart: boolean | null
  hasKey: boolean | null
  /** O dono permitiu usar IA (padrão: desligada). Sem isso, só regras locais, de graça. */
  aiEnabled: boolean
  theme: ThemeMode
  reduceMotion: boolean
  toast: Toast | null
  fx: FxEvent[]
  devOpen: boolean
  /** Item cujo texto está aberto na folha de compartilhar (R14.3). */
  shareItemId: string | null
  /** Folha "Novo lembrete" aberta (R14.1). */
  newReminderOpen: boolean
  clockOffsetMs: number
  spend: { today: number; month: number }
  lastRun: LastRun | null
}

export const useApp = create<AppState>(() => ({
  phase: 'loading',
  error: null,
  tab: 'chat',
  direction: 1,
  ownerName: '',
  consentAt: null,
  whatsapp: { url: null, paired: false, status: 'off', ownerPhone: null, busy: false },
  backup: { dir: null, auto: false, everyDays: 1, lastAt: null, lastError: null, busy: false },
  finance: {
    loaded: false,
    hasCredentials: false,
    syncing: false,
    accounts: [],
    txs: [],
    lastSyncAt: null,
    consentExpiresAt: null,
    itemStatus: null,
    error: null,
    hidden: false,
  },
  entries: [],
  typing: false,
  statuses: {},
  agenda: [],
  contacts: [],
  autostart: null,
  hasKey: null,
  aiEnabled: false,
  theme: 'auto',
  reduceMotion: false,
  toast: null,
  fx: [],
  devOpen: false,
  shareItemId: null,
  newReminderOpen: false,
  clockOffsetMs: 0,
  spend: { today: 0, month: 0 },
  lastRun: null,
}))

export const setApp = useApp.setState
export const getApp = useApp.getState

const TAB_ORDER: Tab[] = ['chat', 'agenda', 'finance', 'settings']

export function goTab(tab: Tab) {
  const cur = getApp().tab
  if (cur === tab) return
  setApp({ tab, direction: TAB_ORDER.indexOf(tab) > TAB_ORDER.indexOf(cur) ? 1 : -1 })
}

let toastTimer: ReturnType<typeof setTimeout> | undefined
export function showToast(text: string, tone: Toast['tone'] = 'ok') {
  clearTimeout(toastTimer)
  setApp({ toast: { id: crypto.randomUUID(), text, tone } })
  toastTimer = setTimeout(() => setApp({ toast: null }), 3200)
}

export function pushFx(e: Omit<FxEvent, 'id'>) {
  setApp((s) => ({ fx: [...s.fx, { ...e, id: crypto.randomUUID() }] }))
}
export function dropFx(id: string) {
  setApp((s) => ({ fx: s.fx.filter((f) => f.id !== id) }))
}
