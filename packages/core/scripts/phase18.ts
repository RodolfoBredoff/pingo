// Verificação determinística da Fase 18 até aqui (sem rede, sem dados reais, sem custo):
// o cliente da Pluggy (autenticação, renovação da chave, paginação, erros) com `fetch` simulado.
// Uso: pnpm --filter @pingo/core phase18
import { BANK, CARD, TODAY, syntheticPluggy } from './finance/synthetic'
import {
  PAYLOAD_KEYS,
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

console.log(
  fails === 0
    ? '\n✅ Fase 18 (cliente e núcleo de finanças) ok.'
    : `\n❌ ${fails} verificação(ões) falharam.`,
)
process.exit(fails === 0 ? 0 : 1)
