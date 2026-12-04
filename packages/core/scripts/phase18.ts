// Verificação determinística da Fase 18 até aqui (sem rede, sem dados reais, sem custo):
// o cliente da Pluggy (autenticação, renovação da chave, paginação, erros) com `fetch` simulado.
// Uso: pnpm --filter @pingo/core phase18
import { BANK, CARD, TODAY, syntheticPluggy } from './finance/synthetic'
import { deepStrictEqual } from 'node:assert'
import {
  PAYLOAD_KEYS,
  TX_COLUMNS,
  ACCOUNT_COLUMNS,
  accountFromRow,
  accountToValues,
  consentState,
  overviewOf,
  shouldSync,
  syncFinance,
  txFromRow,
  txToValues,
  windowFromFor,
  PLUGGY_BASE,
  PluggyClient,
  PluggyError,
  baselineFor,
  buildAdvice,
  buildSummaryPayload,
  cardUtilization,
  findRecurring,
  formatBRL,
  formatBRLShort,
  installmentCommitments,
  isSummaryTextSafe,
  normalizeAll,
  projectMonth,
  summarizeMonth,
  summaryMessages,
  windowStart,
  type FetchLike,
} from '../src'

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

// =============================================================================================
// Núcleo de finanças com dados SINTÉTICOS no formato real (probe de 03/12/2026)
// =============================================================================================
const tz = 'America/Sao_Paulo'
const accounts = [BANK, CARD]
const fin = normalizeAll(accounts, syntheticPluggy(), tz)
const R = (c: number) => c / 100

/** Saída na conta de valor parecido com uma fatura, mas sem pagamento correspondente no cartão. */
function strangerOutflow() {
  const extra = syntheticPluggy()
  extra[BANK.id]!.push({
    id: 'sem-par',
    description: 'PAGAMENTO BOLETO OUTRO',
    amount: -999.99,
    date: '2026-12-11T05:30:00.000Z',
    category: 'Services',
    type: 'DEBIT',
    status: 'POSTED',
    operationType: 'BOLETO',
  })
  return normalizeAll(accounts, extra, tz).find((t) => t.id === 'sem-par')!
}

section('6) Normalização: sinal, fuso e fluxos')
const netflix = fin.find((t) => /NETFLIX/.test(t.description) && t.day.startsWith('2026-12'))!
check(
  netflix.cents === -5590 && netflix.flow === 'spending',
  'compra no cartão (DEBIT positivo na API) vira saída negativa',
  String(netflix.cents),
)
const salario = fin.find((t) => /PIX RECEBIDO/.test(t.description))!
check(
  salario.cents === 420000 && salario.flow === 'income',
  'Pix recebido na conta (CREDIT) vira entrada positiva',
)
const yieldTx = fin.find((t) => t.operationType === 'RESGATE_APLIC_FINANCEIRA')!
check(
  yieldTx.flow === 'internal' && yieldTx.internalReason === 'investment',
  'rendimento diário de investimento não é renda nem gasto',
)
const own = fin.filter((t) => t.internalReason === 'own_transfer')
check(
  own.length === 8 && own.every((t) => t.flow === 'internal'),
  'transferência entre contas próprias: fora (8 lançamentos "Same person transfer")',
  String(own.length),
)
const reserved = fin.filter((t) => t.internalReason === 'reserved_balance')
check(
  reserved.every((t) => t.flow === 'internal'),
  'dinheiro reservado também fica fora',
)
const lateNight = fin.find((t) => t.at === '2026-11-01T02:30:00.000Z')!
check(
  lateNight.day === '2026-10-31',
  'compra às 23h30 de 31/10 em Brasília (02:30Z de 01/11) cai no dia 31/10',
  lateNight.day,
)
const midnight = fin.find((t) => t.at === '2026-12-03T03:00:00.000Z')!
check(midnight.day === '2026-12-03', 'cartão com 03:00Z é meia-noite de Brasília: o dia certo')
const pend = fin.filter((t) => t.pending)
check(
  pend.length === 2 && pend.every((t) => t.flow === 'spending'),
  'compras pendentes contam como gasto e ficam marcadas (2)',
)
const inst = fin.filter((t) => t.installment)
check(
  inst.length === 3 && inst.at(-1)?.installment?.number === 3,
  'parcelas lidas do creditCardMetadata (1/6, 2/6, 3/6)',
)
const cardList = syntheticPluggy()[CARD.id]!
const dupIn = normalizeAll(
  accounts,
  { ...syntheticPluggy(), [CARD.id]: [...cardList, ...cardList] },
  tz,
)
check(
  new Set(dupIn.map((t) => t.id)).size === dupIn.length,
  'leitura repetida da mesma transação não duplica (id único)',
)
check(
  fin.every((t) => Number.isInteger(t.cents)),
  'tudo em centavos inteiros',
)

section('7) Fatura do cartão não conta duas vezes')
const cardPays = fin.filter((t) => t.accountKind === 'card' && t.internalReason === 'card_payment')
check(
  cardPays.length === 3 && cardPays.every((t) => t.flow === 'internal'),
  'pagamento da fatura no cartão: fora (3)',
)
const bankPays = fin.filter((t) => t.accountKind === 'bank' && t.internalReason === 'card_payment')
check(
  bankPays.length === 3 && bankPays.every((t) => t.group === 'Serviços e assinaturas'),
  'a saída igual na conta corrente também sai, mesmo com a categoria enganosa "Services" (pareada pelo valor)',
  String(bankPays.length),
)
check(
  strangerOutflow().flow === 'spending',
  'saída de valor parecido SEM par no cartão continua sendo gasto',
)

section('8) Totais do mês, média e projeção')
const nov = summarizeMonth(fin, '2026-11')
console.log(
  `      │ novembro: gasto R$ ${R(nov.spendingCents).toFixed(2)}, renda R$ ${R(nov.incomeCents).toFixed(2)}, mercado R$ ${R(nov.byGroup['Mercado']).toFixed(2)}`,
)
check(
  nov.incomeCents === 420000,
  'renda de novembro: só o Pix (sem rendimento nem transferência própria)',
)
check(
  nov.byGroup['Mercado'] === 110000,
  'mercado de novembro: R$ 1.100 em 4 compras (a de R$ 100 às 23h30 de 31/10 já é de outubro)',
  String(nov.byGroup['Mercado']),
)
check(
  nov.byGroup['Rendimentos'] === 0 && nov.investmentCents > 0,
  'rendimento aparece à parte (informativo), não no gasto',
)
const dec = summarizeMonth(fin, '2026-12')
check(
  dec.pendingCents === 24000,
  'pendente de dezembro: R$ 240 (150 + 90)',
  String(dec.pendingCents),
)
const base = baselineFor(fin, '2026-12', windowStart(fin), 3)
check(
  base.months.join() === '2026-09,2026-10,2026-11',
  'média dos 3 meses completos anteriores',
  base.months.join(),
)
const proj = projectMonth(dec, TODAY)
check(
  proj.byGroup['Mercado'] > dec.byGroup['Mercado'],
  'a projeção do mês corrente é maior que o gasto até agora',
)
check(projectMonth(dec, '2026-12-03') === dec, 'nos primeiros dias a projeção não se aplica')

section('9) Assinaturas e parcelas')
const rec = findRecurring(fin)
const labels = rec.map((r) => r.label).join('|')
check(
  /netflix/.test(labels) &&
    /spotify/.test(labels) &&
    /smart fit/.test(labels) &&
    /internet fibra/.test(labels),
  'acha Netflix, Spotify, academia e internet',
  labels,
)
check(
  !/mercado|restaurante|lanchonete/.test(labels),
  'mercado e restaurante não são assinatura (várias compras no mês)',
)
check(!/loja moda/.test(labels), 'compra parcelada não é assinatura')
const commits = installmentCommitments(fin)
check(
  commits.length === 1 && commits[0]!.remaining === 3 && commits[0]!.cents === 20000,
  'parcelas: R$ 200 por mês, faltam 3',
  JSON.stringify(commits),
)

section('10) Recomendações (por regras, sem IA)')
const advice = buildAdvice(fin, { today: TODAY, cardUtilization: cardUtilization(CARD) })
for (const r of advice) console.log(`      │ [${r.severity}] ${r.title}`)
const kinds = advice.map((r) => r.kind)
const mercado = advice.find((r) => r.kind === 'categoria_acima_da_media' && r.group === 'Mercado')
check(!!mercado, 'mercado acima da média em dezembro')
check(
  !!mercado && mercado.text.includes('R$') && mercado.text.includes('média'),
  'o texto traz valores em reais e cita a média',
)
check(kinds.includes('assinaturas'), 'assinaturas recorrentes')
check(kinds.includes('parcelas'), 'compras parceladas a pagar')
check(
  cardUtilization(CARD) === 0.85 && kinds.includes('cartao_limite'),
  'limite do cartão a 85%: avisa',
)
check(
  advice.every((r) => !/(sempre|garantid|vai render|invista)/i.test(r.text)),
  'nenhuma promessa nem conselho de investimento',
)
check(
  formatBRL(123456) === 'R$\u00a01.234,56' && formatBRLShort(123000) === 'R$\u00a01.230',
  'formatação em reais',
)

section('11) Resumo com IA: só totais por categoria')
const payload = buildSummaryPayload(fin, TODAY)
const json = JSON.stringify(payload)
check(
  Object.keys(payload).every((k) => (PAYLOAD_KEYS.raiz as readonly string[]).includes(k)),
  'campos do topo só os permitidos',
)
check(
  payload.categorias.every((c) =>
    Object.keys(c).every((k) => (PAYLOAD_KEYS.categoria as readonly string[]).includes(k)),
  ),
  'campos de categoria só os permitidos',
)
check(
  payload.alertas.every((a) =>
    Object.keys(a).every((k) => (PAYLOAD_KEYS.alerta as readonly string[]).includes(k)),
  ),
  'campos de alerta só os permitidos',
)
const forbidden = [
  'NETFLIX',
  'SPOTIFY',
  'MERCADO SOL',
  'RESTAURANTE',
  'SMART FIT',
  'PIX RECEBIDO',
  'acc-bank',
  'acc-card',
  'tx-',
  'INTERNET',
  'LOJA',
]
check(
  forbidden.every((f) => !json.includes(f)),
  'nada de descrição, estabelecimento, conta nem id de transação no payload',
  json.slice(0, 200),
)
check(
  !/Rendimentos|Transferências/.test(json),
  'rendimento e transferência própria não vão (não são consumo)',
)
check(
  payload.categorias.some((c) => c.nome === 'Mercado' && c.total_centavos > c.media_3m_centavos),
  'o total e a média de mercado vão como números agregados',
)
const msgs = summaryMessages(payload)
check(
  msgs.user.includes(json) && !msgs.user.includes('NETFLIX'),
  'a mensagem ao modelo leva só o payload',
)

section('12) A IA não pode inventar número')
check(
  isSummaryTextSafe(
    'Neste mês você gastou mais em Mercado do que a média. Considere 3 ajustes simples.',
    payload,
  ),
  'texto sem números novos: vale',
)
const mercadoCat = payload.categorias.find((c) => c.nome === 'Mercado')!
const reaisMercado = Math.round(mercadoCat.total_centavos / 100).toLocaleString('pt-BR')
check(
  isSummaryTextSafe(`Você gastou R$ ${reaisMercado} em Mercado.`, payload),
  'número que existe nos dados: vale',
)
check(
  !isSummaryTextSafe('Você gastou R$ 9.876 em Mercado e R$ 4.321 em Lazer.', payload),
  'número inventado: o resumo é descartado',
)
check(
  !isSummaryTextSafe('Seu saldo é de R$ 54.321,00.', payload),
  'saldo que não foi enviado: descartado',
)

// =============================================================================================
// Instalação 1 da aba: sincronização, linhas do banco, visão geral e avisos (dados SINTÉTICOS)
// =============================================================================================
section('13) Sincronização (cliente falso)')
check(
  windowFromFor('2026-12-20', 6) === '2026-07-01',
  'janela de 6 meses começa no dia 1 do 6º mês',
)
check(windowFromFor('2026-02-10', 3) === '2025-12-01', 'janela atravessa a virada do ano')
const synth = syntheticPluggy()
let txCalls2 = 0
const expiries: Record<string, string> = {
  itemA: '2027-11-30T00:00:00.000Z',
  itemB: '2027-02-01T00:00:00.000Z',
}
const fakeClient = {
  getItem: async (id: string) => ({
    id,
    status: id === 'itemB' ? 'LOGIN_ERROR' : 'UPDATED',
    consentExpiresAt: expiries[id] ?? null,
  }),
  listAccounts: async (id: string) => (id === 'itemA' ? [BANK, CARD] : [BANK]),
  listTransactions: async (accId: string, from: string) => {
    txCalls2++
    return (synth[accId] ?? []).filter((t) => (t.date ?? '') >= from)
  },
}
const r4 = await syncFinance(fakeClient, ['itemA'], { today: TODAY, tz, months: 4 })
const direct = normalizeAll([BANK, CARD], synth, tz)
check(r4.accounts.length === 2 && txCalls2 === 2, 'lê as duas contas, uma vez cada')
check(
  r4.txs.length === direct.length && r4.txs.length > 0,
  'mesmas transações da normalização direta',
)
const card = r4.accounts.find((a) => a.kind === 'card')!
check(
  card.limitCents === 1_000_000 && card.availableCents === 150_000,
  'cartão com limite e disponível em centavos',
)
check(r4.windowFrom === '2026-09-01' && r4.itemStatus === 'UPDATED', 'janela e status do item')
const r2 = await syncFinance(fakeClient, ['itemA'], { today: TODAY, tz, months: 2 })
check(
  r2.txs.length < r4.txs.length && r2.txs.every((t) => t.day >= '2026-11-01'),
  'janela menor: nada anterior ao primeiro dia',
)
txCalls2 = 0
const rAB = await syncFinance(fakeClient, ['itemA', 'itemB'], { today: TODAY, tz, months: 4 })
check(rAB.accounts.length === 2 && txCalls2 === 2, 'conta repetida em dois itens entra uma vez só')
check(
  rAB.consentExpiresAt === '2027-02-01T00:00:00.000Z',
  'vencimento da autorização: o mais próximo entre os itens',
)
check(rAB.itemStatus === 'LOGIN_ERROR', 'status: o pior entre os itens')
let syncErr: unknown
try {
  await syncFinance(
    { ...fakeClient, listTransactions: async () => Promise.reject(new PluggyError(500, 'x')) },
    ['itemA'],
    { today: TODAY, tz },
  )
} catch (e) {
  syncErr = e
}
check(syncErr instanceof PluggyError, 'falha numa chamada sobe o erro (dados antigos ficam)')

section('14) Linhas do banco financeiro')
let rt = true
for (const t of r4.txs) {
  const vals = txToValues(t)
  const row = Object.fromEntries(TX_COLUMNS.map((c, i) => [c, vals[i]]))
  try {
    deepStrictEqual(JSON.parse(JSON.stringify(txFromRow(row))), JSON.parse(JSON.stringify(t)))
  } catch {
    rt = false
  }
}
check(rt && TX_COLUMNS.length === txToValues(r4.txs[0]!).length, 'transação: ida e volta sem perda')
let rtA = true
for (const a of r4.accounts) {
  const vals = accountToValues(a)
  const row = Object.fromEntries(ACCOUNT_COLUMNS.map((c, i) => [c, vals[i]]))
  try {
    deepStrictEqual(accountFromRow(row), a)
  } catch {
    rtA = false
  }
}
check(rtA, 'conta: ida e volta sem perda')
const back = r4.txs.map((t) => {
  const vals = txToValues(t)
  return txFromRow(Object.fromEntries(TX_COLUMNS.map((c, i) => [c, vals[i]])))
})
deepStrictEqual(summarizeMonth(back, '2026-11'), summarizeMonth(r4.txs, '2026-11'))
check(true, 'o resumo do mês é igual antes e depois de gravar')
check(
  txFromRow({ id: 'x', flow: 'zzz', grp: 'inventado', account_kind: '?' }).group === 'Outros',
  'valores inválidos no banco viram padrões seguros',
)

section('15) Visão geral, autorização e frequência')
const ov = overviewOf(r4.accounts)
check(ov.accountsCents === 500_000, 'saldo das contas (cartão fora)')
check(
  ov.cardUsedCents === 850_000 &&
    ov.cardLimitCents === 1_000_000 &&
    ov.cardAvailableCents === 150_000,
  'cartão: usado = limite − disponível',
)
check(
  !overviewOf([{ ...card, limitCents: null, availableCents: null }]).cardLimitKnown,
  'cartão sem limite informado é sinalizado',
)
const nowD = new Date('2026-12-20T12:00:00Z')
check(consentState('2027-12-01T00:00:00Z', nowD).state === 'ok', 'autorização longe de vencer')
check(consentState('2027-01-05T00:00:00Z', nowD).state === 'expiring', 'vence em ≤ 30 dias: avisa')
check(consentState('2026-12-01T00:00:00Z', nowD).state === 'expired', 'vencida')
check(consentState(null, nowD).state === 'unknown', 'sem data: desconhecido')
check(shouldSync(null, nowD), 'nunca atualizou: atualiza')
check(!shouldSync('2026-12-20T09:00:00Z', nowD), 'atualizou há 3 h: não repete')
check(shouldSync('2026-12-20T05:00:00Z', nowD), 'atualizou há 7 h: atualiza')

console.log(
  fails === 0
    ? '\n✅ Fase 18 (cliente e núcleo de finanças) ok.'
    : `\n❌ ${fails} verificação(ões) falharam.`,
)
process.exit(fails === 0 ? 0 : 1)
