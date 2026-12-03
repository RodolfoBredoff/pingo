// Protótipo F1 (Mac): lê o Meu Pluggy e imprime SÓ A ESTRUTURA dos dados (R15, design §15.7).
// Nada de valores, descrições, saldos, nomes de contas nem identificadores: o objetivo é confirmar
// o formato real (sinal dos valores, categorias, paginação, faturas, transferências, histórico).
// Uso: pnpm finance:probe [--months 3]
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PluggyClient, PluggyError, type PluggyTransaction } from '../../src'
import { getSecret } from './keychain'

const here = dirname(fileURLToPath(import.meta.url))
const args = process.argv.slice(2)
const monthsArg = args.indexOf('--months')
const months = monthsArg >= 0 ? Math.max(1, Math.min(12, Number(args[monthsArg + 1]) || 3)) : 3

const clientId = getSecret('pluggy_client_id')
const clientSecret = getSecret('pluggy_client_secret')
const itemIds = (getSecret('pluggy_item_ids') ?? '').split(',').filter(Boolean)
if (!clientId || !clientSecret || itemIds.length === 0) {
  console.error(
    'Faltam credenciais no Keychain. Rode: pnpm finance:set-secret (e depois --status).',
  )
  process.exit(1)
}

const client = new PluggyClient({ clientId, clientSecret }, (url, init) => fetch(url, init))

const count = (xs: unknown[]) => {
  const m = new Map<string, number>()
  for (const x of xs) m.set(String(x ?? '∅'), (m.get(String(x ?? '∅')) ?? 0) + 1)
  return Object.fromEntries([...m.entries()].sort((a, b) => b[1] - a[1]))
}
/** "2026-11-27T13:05:00.000Z" → "9999-99-99T99:99:99.999Z": o formato sem os valores. */
const shape = (v: unknown) => String(v ?? '').replace(/\d/g, '9')
const daysUntil = (iso?: string | null) =>
  iso ? Math.round((Date.parse(iso) - Date.now()) / 86_400_000) : null

const today = new Date()
const from = new Date(today)
from.setMonth(from.getMonth() - months)
const fromStr = from.toISOString().slice(0, 10)

const report: Record<string, unknown> = {
  geradoEm: today.toISOString().slice(0, 10),
  janela: { desde: fromStr, meses: months },
  conexoes: [] as unknown[],
}

try {
  for (const [n, itemId] of itemIds.entries()) {
    const label = `conexão ${n + 1}`
    console.log(`\n=== ${label} ===`)
    const conn: Record<string, unknown> = { label }
    const item = await client.getItem(itemId).catch((e: unknown) => {
      // GET /items/{id} pode não existir para contas Meu Pluggy; o resto ainda funciona.
      console.log(`  (item: ${e instanceof PluggyError ? e.message : 'indisponível'})`)
      return null
    })
    if (item) {
      const days = daysUntil(item.consentExpiresAt)
      console.log(
        `  banco/conector: ${item.connector?.name ?? '?'} (${item.connector?.type ?? '?'})`,
      )
      console.log(`  status: ${item.status ?? '?'} / execução: ${item.executionStatus ?? '?'}`)
      console.log(
        `  autorização vence em: ${item.consentExpiresAt ? item.consentExpiresAt.slice(0, 10) : 'não informado'}${days !== null ? ` (${days} dias)` : ''}`,
      )
      if (item.error?.code) console.log(`  erro do item: ${item.error.code}`)
      conn.item = {
        conector: item.connector?.name ?? null,
        tipo: item.connector?.type ?? null,
        status: item.status ?? null,
        execucao: item.executionStatus ?? null,
        diasParaVencer: days,
        erro: item.error?.code ?? null,
      }
    }

    const accounts = await client.listAccounts(itemId)
    console.log(`  contas: ${accounts.length}`)
    console.log(
      `  por tipo: ${JSON.stringify(count(accounts.map((a) => `${a.type}/${a.subtype}`)))}`,
    )
    console.log(`  moedas: ${JSON.stringify(count(accounts.map((a) => a.currencyCode)))}`)
    console.log(
      `  com saldo: ${accounts.filter((a) => typeof a.balance === 'number').length}; com limite de crédito: ${accounts.filter((a) => a.creditData && typeof a.creditData.creditLimit === 'number').length}`,
    )
    conn.contas = {
      total: accounts.length,
      porTipo: count(accounts.map((a) => `${a.type}/${a.subtype}`)),
      moedas: count(accounts.map((a) => a.currencyCode)),
    }

    const txReports: unknown[] = []
    for (const [k, acc] of accounts.entries()) {
      const txs: PluggyTransaction[] = await client.listTransactions(acc.id, fromStr)
      const kind = `${acc.type}/${acc.subtype}`
      console.log(`\n  -- conta ${k + 1} (${kind}): ${txs.length} transações desde ${fromStr}`)
      if (txs.length === 0) {
        txReports.push({ tipo: kind, total: 0 })
        continue
      }
      const byMonth = count(txs.map((t) => String(t.date ?? '').slice(0, 7)))
      const amounts = txs.map((t) => t.amount).filter((x): x is number => typeof x === 'number')
      const positives = amounts.filter((x) => x > 0).length
      const negatives = amounts.filter((x) => x < 0).length
      const zeros = amounts.length - positives - negatives
      const types = count(txs.map((t) => t.type))
      // Sinal × tipo: a pergunta que decide a normalização.
      const cross: Record<string, { positivos: number; negativos: number }> = {}
      for (const t of txs) {
        const key = String(t.type ?? '∅')
        cross[key] ??= { positivos: 0, negativos: 0 }
        if (typeof t.amount === 'number') {
          if (t.amount > 0) cross[key]!.positivos++
          else if (t.amount < 0) cross[key]!.negativos++
        }
      }
      const ids = txs.map((t) => t.id)
      const dup = ids.length - new Set(ids).size
      const fields = count(txs.flatMap((t) => Object.keys(t)))
      const cats = count(txs.map((t) => t.category))
      const statuses = count(txs.map((t) => t.status))
      const dateShapes = count(txs.map((t) => shape(t.date)))
      // Cruzamentos que decidem a normalização (só contagens e nomes de categoria/tipo).
      const catXType = count(txs.map((t) => `${t.category ?? '∅'} | ${t.type ?? '∅'}`))
      const opType = count(txs.map((t) => t['operationType']))
      const opInfo = count(txs.map((t) => t['operationTypeAdditionalInfo']))
      const isObj = (v: unknown): v is Record<string, unknown> =>
        typeof v === 'object' && v !== null && !Array.isArray(v)
      const nonNull = (k: string) => txs.filter((t) => t[k] !== null && t[k] !== undefined)
      const keysOf = (k: string) =>
        count(nonNull(k).flatMap((t) => (isObj(t[k]) ? Object.keys(t[k] as object) : [])))
      const merchants = nonNull('merchant').length
      const payments = nonNull('paymentData').length
      const cardMeta = nonNull('creditCardMetadata').length
      const differentCurrency = txs.filter(
        (t) =>
          typeof t['amountInAccountCurrency'] === 'number' &&
          typeof t.amount === 'number' &&
          t['amountInAccountCurrency'] !== t.amount,
      ).length
      // Hora dentro de `date`: se for sempre 00:00 UTC, o dia vale como está (sem converter fuso).
      const timeOfDay = count(txs.map((t) => String(t.date ?? '').slice(11, 24)))
      const statusXType = count(txs.map((t) => `${t.status ?? '∅'} | ${t.type ?? '∅'}`))
      const interesting = Object.keys(cats).filter((c) =>
        /transfer|credit card|invoice|fatura|cart[aã]o|payment|pagamento/i.test(c),
      )

      console.log(`     por mês: ${JSON.stringify(byMonth)}`)
      console.log(
        `     sinal dos valores: ${positives} positivos, ${negatives} negativos, ${zeros} zero`,
      )
      console.log(`     campo "type": ${JSON.stringify(types)}`)
      console.log(`     sinal por type: ${JSON.stringify(cross)}`)
      console.log(`     status: ${JSON.stringify(statuses)}`)
      console.log(`     formato da data: ${JSON.stringify(dateShapes)}`)
      console.log(`     ids repetidos: ${dup}`)
      console.log(`     campos presentes: ${JSON.stringify(fields)}`)
      console.log(`     categorias (${Object.keys(cats).length}): ${JSON.stringify(cats)}`)
      console.log(`     categoria × type: ${JSON.stringify(catXType)}`)
      console.log(`     status × type: ${JSON.stringify(statusXType)}`)
      console.log(`     hora dentro de date: ${JSON.stringify(timeOfDay)}`)
      console.log(`     operationType: ${JSON.stringify(opType)}`)
      console.log(`     operationTypeAdditionalInfo: ${JSON.stringify(opInfo)}`)
      console.log(`     com merchant: ${merchants}; campos: ${JSON.stringify(keysOf('merchant'))}`)
      console.log(
        `     com paymentData: ${payments}; campos: ${JSON.stringify(keysOf('paymentData'))}`,
      )
      console.log(
        `     com creditCardMetadata: ${cardMeta}; campos: ${JSON.stringify(keysOf('creditCardMetadata'))}`,
      )
      console.log(`     valor diferente da moeda da conta: ${differentCurrency}`)
      if (interesting.length)
        console.log(`     categorias que parecem fatura/transferência: ${interesting.join(' | ')}`)
      txReports.push({
        tipo: kind,
        total: txs.length,
        porMes: byMonth,
        sinais: { positivos: positives, negativos: negatives, zero: zeros },
        porType: types,
        sinalPorType: cross,
        status: statuses,
        formatoData: dateShapes,
        idsRepetidos: dup,
        campos: fields,
        categorias: cats,
        categoriasFaturaOuTransferencia: interesting,
        categoriaPorType: catXType,
        statusPorType: statusXType,
        horaDentroDeDate: timeOfDay,
        operationType: opType,
        operationTypeAdditionalInfo: opInfo,
        comMerchant: merchants,
        camposMerchant: keysOf('merchant'),
        comPaymentData: payments,
        camposPaymentData: keysOf('paymentData'),
        comCreditCardMetadata: cardMeta,
        camposCreditCardMetadata: keysOf('creditCardMetadata'),
        valorDiferenteDaMoedaDaConta: differentCurrency,
      })
    }
    conn.transacoes = txReports
    ;(report.conexoes as unknown[]).push(conn)
  }
} catch (e) {
  console.error(
    `\n❌ ${e instanceof PluggyError ? e.message : 'Falha ao ler o Meu Pluggy (rede ou credenciais).'}`,
  )
  if (e instanceof PluggyError && (e.status === 401 || e.status === 403)) {
    console.error('   Confira o Client ID e o Client Secret (pnpm finance:set-secret --status).')
  }
  process.exit(1)
}

// Só a estrutura vai para o arquivo (pasta ignorada pelo Git): serve de base para os dados sintéticos.
const dir = join(here, '../../../../.collected')
mkdirSync(dir, { recursive: true })
const file = join(dir, `finance-probe-${report.geradoEm}.json`)
writeFileSync(file, JSON.stringify(report, null, 2))
console.log(
  `\n✅ Estrutura salva em .collected/finance-probe-${report.geradoEm}.json (sem valores nem descrições).`,
)
