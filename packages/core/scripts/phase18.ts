// Verificação determinística da Fase 18 até aqui (sem rede, sem dados reais, sem custo):
// o cliente da Pluggy (autenticação, renovação da chave, paginação, erros) com `fetch` simulado.
// Uso: pnpm --filter @pingo/core phase18
import { PLUGGY_BASE, PluggyClient, PluggyError, type FetchLike } from '../src'

let fails = 0
const section = (t: string) => console.log(`\n--- ${t}`)
const check = (ok: boolean, what: string, extra?: string) => {
  if (!ok) fails++
  console.log(`  ${ok ? '✅' : '❌'} ${what}${!ok && extra ? `\n      ↳ ${extra}` : ''}`)
}

interface Call {
  url: string
  method: string
  key: string | undefined
  body: string | undefined
}
const calls: Call[] = []
let authCount = 0
let failAuth = false

/** API falsa: /auth devolve uma chave por chamada; /v2/transactions tem 3 páginas de 2 (cursor). */
const fake: FetchLike = async (url, init) => {
  calls.push({
    url,
    method: init?.method ?? 'GET',
    key: init?.headers?.['X-API-KEY'],
    body: init?.body,
  })
  const path = url.slice(PLUGGY_BASE.length)
  const reply = (status: number, body: unknown) => ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  })
  if (path === '/auth') {
    if (failAuth) return reply(401, { message: 'CLIENT_ID or CLIENT_SECRET invalid' })
    authCount++
    return reply(200, { apiKey: `chave-${authCount}` })
  }
  if (path.startsWith('/items/')) {
    if (path === '/items/sumiu') return reply(404, { message: 'Item not found' })
    return reply(200, {
      id: 'item1',
      status: 'UPDATED',
      consentExpiresAt: '2027-12-01T00:00:00.000Z',
    })
  }
  if (path.startsWith('/accounts')) {
    return reply(200, {
      total: 1,
      totalPages: 1,
      page: 1,
      results: [{ id: 'conta1', type: 'BANK' }],
    })
  }
  if (path.startsWith('/transactions'))
    return reply(410, { message: 'This endpoint is deprecated.' })
  if (path.startsWith('/v2/transactions')) {
    const q = new URL(url).searchParams
    const after = q.get('after')
    const page = after ? Number(after.replace('cursor-', '')) : 1
    return reply(200, {
      results: [{ id: `t${page}a` }, { id: `t${page}b` }],
      next: page < 3 ? `?accountId=${q.get('accountId')}&after=cursor-${page + 1}` : null,
    })
  }
  return reply(404, { message: 'rota inesperada' })
}

let now = 1_000_000
const client = new PluggyClient(
  { clientId: 'ID-FALSO', clientSecret: 'SEGREDO-FALSO' },
  fake,
  () => now,
)

section('1) Autenticação')
await client.listAccounts('item1')
check(
  calls[0]?.url === `${PLUGGY_BASE}/auth` && calls[0]?.method === 'POST',
  'primeiro chama /auth (POST)',
)
check(
  JSON.parse(calls[0]!.body!).clientId === 'ID-FALSO' && calls[0]?.key === undefined,
  'envia as credenciais no corpo e sem X-API-KEY',
)
check(calls[1]?.key === 'chave-1', 'a chamada seguinte usa a chave devolvida (X-API-KEY)')
check(!!calls[1]?.url.includes('/accounts?itemId=item1'), 'lista as contas do item')

section('2) A chave é reaproveitada e renovada')
await client.listAccounts('item1')
check(authCount === 1, 'duas leituras seguidas usam a mesma chave (um só /auth)')
now += 111 * 60_000
await client.listAccounts('item1')
check(
  authCount === 2 && calls.at(-1)?.key === 'chave-2',
  'depois de ~110 min renova a chave antes de vencer',
)

section('3) Paginação de transações')
const before = calls.length
const txs = await client.listTransactions('conta1', '2026-09-01')
check(
  txs.length === 6 && txs.map((t) => t.id).join() === 't1a,t1b,t2a,t2b,t3a,t3b',
  'junta as 3 páginas, na ordem',
)
const txCalls = calls.slice(before).filter((c) => c.url.includes('/transactions'))
check(
  txCalls.length === 3 && txCalls.every((c) => c.url.includes('/v2/transactions')),
  'usa só /v2/transactions (o /transactions antigo devolve 410)',
)
check(
  txCalls[0]!.url.includes('accountId=conta1') && txCalls[0]!.url.includes('dateFrom=2026-09-01'),
  'a primeira página pede a conta e dateFrom',
)
check(
  txCalls[1]!.url.includes('after=cursor-2') && txCalls[2]!.url.includes('after=cursor-3'),
  'as páginas seguintes seguem o cursor `next` devolvido pela API',
)
check(
  txCalls.every((c) => c.method === 'GET'),
  'só leitura: tudo GET',
)

section('4) Só leitura')
check(
  calls.filter((c) => c.url !== `${PLUGGY_BASE}/auth`).every((c) => c.method === 'GET'),
  'nenhuma chamada além de /auth muda dados (POST só no /auth)',
)

section('5) Erros')
let err: unknown
try {
  await client.getItem('sumiu')
} catch (e) {
  err = e
}
check(err instanceof PluggyError && err.status === 404, 'item inexistente: PluggyError 404')
check(
  err instanceof Error && !err.message.includes('SEGREDO-FALSO') && !err.message.includes('chave-'),
  'a mensagem de erro nunca traz segredo nem chave',
)
failAuth = true
const bad = new PluggyClient({ clientId: 'x', clientSecret: 'y' }, fake, () => now)
err = undefined
try {
  await bad.listAccounts('item1')
} catch (e) {
  err = e
}
check(err instanceof PluggyError && err.status === 401, 'credenciais erradas: PluggyError 401')

console.log(
  fails === 0 ? '\n✅ Fase 18 (cliente da Pluggy) ok.' : `\n❌ ${fails} verificação(ões) falharam.`,
)
process.exit(fails === 0 ? 0 : 1)
