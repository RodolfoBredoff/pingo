import Database from '@tauri-apps/plugin-sql'
import {
  ACCOUNT_COLUMNS,
  TX_COLUMNS,
  accountFromRow,
  accountToValues,
  txFromRow,
  txToValues,
  type FinAccount,
  type FinTx,
  type SyncResult,
} from '@pingo/core'

/**
 * Banco financeiro SEPARADO (R15.4): `pingo-fin.db`. Fica fora do banco principal para que o
 * backup automático do Android (res/xml/*_rules.xml), a exportação do Pingo e o "apagar tudo"
 * normal nunca o misturem com o resto. SQL direto, sem Drizzle nem migrations: o conteúdo é
 * sempre uma cópia da última leitura do Meu Pluggy e pode ser refeito a qualquer momento.
 *
 * Nada aqui escreve em log. Valores, descrições e ids de conta ficam só neste arquivo.
 */
const DB_URL = 'sqlite:pingo-fin.db'

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS fin_account (
    id TEXT PRIMARY KEY, item_id TEXT NOT NULL, kind TEXT NOT NULL, name TEXT NOT NULL,
    balance_cents INTEGER NOT NULL, limit_cents INTEGER, available_cents INTEGER, gen TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS fin_tx (
    id TEXT PRIMARY KEY, account_id TEXT NOT NULL, account_kind TEXT NOT NULL, at TEXT NOT NULL,
    day TEXT NOT NULL, cents INTEGER NOT NULL, flow TEXT NOT NULL, internal_reason TEXT,
    grp TEXT NOT NULL, category_raw TEXT, description TEXT NOT NULL, merchant TEXT,
    pending INTEGER NOT NULL, inst_number INTEGER, inst_total INTEGER, operation_type TEXT,
    gen TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS fin_tx_day ON fin_tx (day)`,
  `CREATE TABLE IF NOT EXISTS fin_meta (k TEXT PRIMARY KEY, v TEXT NOT NULL)`,
]

let opening: Promise<Database> | null = null

function open(): Promise<Database> {
  opening ??= (async () => {
    const conn = await Database.load(DB_URL)
    for (const sql of SCHEMA) await conn.execute(sql)
    return conn
  })().catch((e) => {
    opening = null
    throw e
  })
  return opening
}

export interface FinStored {
  accounts: FinAccount[]
  txs: FinTx[]
  meta: Record<string, string>
}

export async function finLoad(): Promise<FinStored> {
  const conn = await open()
  const [accounts, txs, meta] = await Promise.all([
    conn.select<Record<string, unknown>[]>('SELECT * FROM fin_account ORDER BY kind, name'),
    conn.select<Record<string, unknown>[]>('SELECT * FROM fin_tx ORDER BY at DESC'),
    conn.select<{ k: string; v: string }[]>('SELECT k, v FROM fin_meta'),
  ])
  return {
    accounts: accounts.map(accountFromRow),
    txs: txs.map(txFromRow),
    meta: Object.fromEntries(meta.map((m) => [m.k, m.v])),
  }
}

/** Linhas por INSERT: 16 colunas + gen por linha, abaixo do limite de parâmetros do SQLite. */
const CHUNK = 40

async function insertAll(
  conn: Database,
  table: string,
  columns: readonly string[],
  rows: (string | number | null)[][],
  gen: string,
) {
  const cols = [...columns, 'gen']
  const one = `(${cols.map(() => '?').join(',')})`
  for (let i = 0; i < rows.length; i += CHUNK) {
    const part = rows.slice(i, i + CHUNK)
    await conn.execute(
      `INSERT OR REPLACE INTO ${table} (${cols.join(',')}) VALUES ${part.map(() => one).join(',')}`,
      part.flatMap((r) => [...r, gen]),
    )
  }
}

/**
 * Troca o conteúdo pela leitura nova. Grava tudo marcado com uma "geração" e só depois apaga o
 * que ficou da anterior: se algo falhar no meio, nenhuma linha antiga some antes da hora e a
 * próxima atualização completa o que faltou (a pareagem de fatura é refeita em cada leitura).
 */
export async function finReplace(r: SyncResult): Promise<void> {
  const conn = await open()
  const gen = r.syncedAt
  await insertAll(conn, 'fin_account', ACCOUNT_COLUMNS, r.accounts.map(accountToValues), gen)
  await insertAll(conn, 'fin_tx', TX_COLUMNS, r.txs.map(txToValues), gen)
  await conn.execute('DELETE FROM fin_tx WHERE gen <> ?', [gen])
  await conn.execute('DELETE FROM fin_account WHERE gen <> ?', [gen])
  await finSetMeta({
    last_sync_at: r.syncedAt,
    window_from: r.windowFrom,
    item_status: r.itemStatus,
    consent_expires_at: r.consentExpiresAt ?? '',
  })
}

export async function finSetMeta(values: Record<string, string>): Promise<void> {
  const conn = await open()
  for (const [k, v] of Object.entries(values)) {
    await conn.execute('INSERT OR REPLACE INTO fin_meta (k, v) VALUES (?, ?)', [k, v])
  }
}

/** Apaga tudo do banco financeiro e compacta o arquivo (VACUUM) para não sobrar rastro. */
export async function finErase(): Promise<void> {
  const conn = await open()
  for (const t of ['fin_tx', 'fin_account', 'fin_meta'])
    await conn.execute(`DROP TABLE IF EXISTS ${t}`)
  await conn.execute('VACUUM')
  for (const sql of SCHEMA) await conn.execute(sql)
}
