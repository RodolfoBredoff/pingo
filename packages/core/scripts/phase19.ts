// Verificação determinística da Fase 19 (sem IA, sem rede, sem custo): "regras primeiro".
// O app entende texto, ajustes e perguntas sem chave; imagem, PDF e áudio pedem IA.
// Uso: pnpm --filter @pingo/core phase19
import type { OutgoingMessage } from '@pingo/shared'
import {
  AiUnavailableError,
  ExtractionFailedError,
  LocalFirstExtractor,
  LOCAL_MODEL,
  MemoryChannel,
  Orchestrator,
  patchLocally,
  routeLocally,
  schema,
  type ExtractInput,
  type ExtractResult,
  type Extractor,
} from '../src'
import { openNodeDb } from './lib/node-db'

const tz = 'America/Sao_Paulo'
const now = new Date('2026-11-07T21:00:00-03:00') // sábado
const OWNER = '+5511999990000'

let fails = 0
const section = (t: string) => console.log(`\n--- ${t}`)
const check = (ok: boolean, what: string, extra?: string) => {
  if (!ok) fails++
  console.log(`  ${ok ? '✅' : '❌'} ${what}${!ok && extra ? `\n      ↳ ${extra}` : ''}`)
}

/** IA falsa que conta as chamadas. Se alguma coisa chamar a IA sem querer, o teste percebe. */
let aiCalls = 0
let aiFails = false
const fakeAi: Extractor = {
  async extract(): Promise<ExtractResult> {
    aiCalls++
    if (aiFails) throw new ExtractionFailedError('ia fora do ar')
    return {
      extraction: { actionable: false, transcript: null, items: [] },
      role: 'text',
      model: 'ia-falsa',
    }
  },
  async patch() {
    aiCalls++
    throw new ExtractionFailedError('ia fora do ar')
  },
  async route() {
    aiCalls++
    throw new ExtractionFailedError('ia fora do ar')
  },
}
const noAi = new LocalFirstExtractor({ ai: async () => null })
const withAi = new LocalFirstExtractor({ ai: async () => fakeAi })
const input = (text: string): ExtractInput => ({ text, now, tz })

section('1) Texto sem IA: as regras bastam')
let r = await noAi.extract(input('Reunião de pais na terça (10/11) às 18h30 na sala 4.'))
check(r.model === LOCAL_MODEL, 'o modelo registrado é "regras-locais"')
check(r.extraction.actionable && r.extraction.items.length === 1, 'um item extraído')
check(r.extraction.items[0]?.start === '2026-11-10T18:30:00', 'data e hora certas')
check(r.extraction.items[0]?.location === 'sala 4', 'local')

r = await noAi.extract(input('Bom dia, pessoal! Bom final de semana a todos 🌞'))
check(!r.extraction.actionable && r.extraction.items.length === 0, 'conversa solta: sem item')

section('2) A IA só é chamada quando precisa')
aiCalls = 0
await withAi.extract(input('Reunião de pais na terça (10/11) às 18h30 na sala 4.'))
check(aiCalls === 0, 'texto claro não chama a IA')
await withAi.extract(input('Bom dia, pessoal! Bom final de semana a todos 🌞'))
check(aiCalls === 0, 'conversa solta (sem data nem hora) não chama a IA')
await withAi.extract(
  input('Gente, anotem aí: no dia da formatura levem uma lembrancinha, combinado?'),
)
check(aiCalls === 0, 'texto curto sem data nem hora não gasta IA')
await withAi.extract(
  input('Vai ter uma coisa importante lá pelas 8h mas ainda não sei o dia direito'),
)
check(aiCalls === 1, 'tem hora mas as regras não entendem: consulta a IA', String(aiCalls))

section('3) IA fora do ar')
aiFails = true
aiCalls = 0
let threw: unknown
try {
  await withAi.extract(
    input('Vai ter uma coisa importante lá pelas 8h mas ainda não sei o dia direito'),
  )
} catch (e) {
  threw = e
}
check(
  threw instanceof ExtractionFailedError,
  'sem item das regras e IA fora do ar: avisa a pessoa (o conteúdo fica guardado)',
)
r = await withAi.extract(input('Reunião às 18h.'))
check(
  r.extraction.items.length === 1 && r.model === LOCAL_MODEL,
  'item incerto das regras e IA fora do ar: vale o que as regras entenderam',
)
aiFails = false

section('4) Imagem, PDF e áudio exigem IA')
const media = (kind: 'image' | 'pdf' | 'audio') =>
  ({
    media: { kind, mimeType: 'application/octet-stream', data: new Uint8Array(4) },
    now,
    tz,
  }) as ExtractInput
for (const kind of ['image', 'pdf', 'audio'] as const) {
  let err: unknown
  try {
    await noAi.extract(media(kind))
  } catch (e) {
    err = e
  }
  check(err instanceof AiUnavailableError, `${kind} sem IA: erro claro`, String(err))
}
aiCalls = 0
await withAi.extract(media('image'))
check(aiCalls === 1, 'imagem com IA ligada: usa a IA')

section('5) Ajustes por regras')
const snap = JSON.stringify({
  kind: 'event',
  title: 'Reunião',
  summary: null,
  start: '2026-11-10T18:30:00',
  end: null,
  due: null,
  all_day: false,
  location: 'sala 4',
  assignee: null,
})
const p = (t: string) => patchLocally(t, snap, now, tz)
check(p('muda para 14h')?.start === '2026-11-10T14:00:00', '"muda para 14h" troca só a hora')
check(p('dia 15/11')?.start === '2026-11-15T18:30:00', '"dia 15/11" troca só o dia')
check(p('quinta às 9h')?.start === '2026-11-12T09:00:00', '"quinta às 9h" troca dia e hora')
check(p('no Teatro Municipal')?.location === 'Teatro Municipal', 'novo local')
check(p('sem local')?.clear.includes('location') === true, '"sem local" limpa o local')
check(p('é para o Renato')?.assignee_hint === 'Renato', 'responsável')
check(
  p('sem hora')?.all_day === true && p('sem hora')?.start === '2026-11-10',
  '"sem hora" vira dia inteiro',
)
check(
  p('faz uma coisa bem diferente aí') === null,
  'instrução incompreensível: null (o app orienta)',
)
const dueSnap = JSON.stringify({
  kind: 'deadline',
  title: 'Entrega',
  summary: null,
  start: null,
  end: null,
  due: '2026-11-11',
  all_day: true,
  location: null,
  assignee: null,
})
check(
  patchLocally('até 20/11', dueSnap, now, tz)?.due === '2026-11-20',
  'prazo: troca a data de "due"',
)

section('6) Perguntas à agenda por regras')
let q = routeLocally('o que tenho sexta?', now, tz)
check(
  q.intent === 'query' && q.from === '2026-11-13' && q.to === '2026-11-13',
  '"o que tenho sexta?"',
)
q = routeLocally('quando é o dentista?', now, tz)
check(
  q.intent === 'query' && q.keyword === 'dentista',
  '"quando é o dentista?" traz o tema',
  JSON.stringify(q),
)
q = routeLocally('o que tenho essa semana', now, tz)
check(q.intent === 'query' && q.to === '2026-11-14', '"essa semana"', JSON.stringify(q))
q = routeLocally('Reunião de pais na terça às 18h', now, tz)
check(q.intent === 'other', 'um recado não é pergunta')

// ---------------------------------------------------------------------------
section('7) O app inteiro sem IA (orquestrador)')
const db = await openNodeDb()
const channel = new MemoryChannel()
aiCalls = 0
const orch = new Orchestrator({
  db,
  channel,
  extractor: noAi,
  owner: { phone: OWNER, name: 'Rodolfo', tz },
  budget: { dailyUsd: 0, monthlyUsd: 0 }, // teto zero: qualquer gasto de IA seria barrado
  clock: () => now,
})
let seq = 0
const say = (text: string) =>
  orch.handle({
    type: 'message',
    channel: 'simulator',
    channelMsgId: `m${++seq}`,
    fromPhone: OWNER,
    receivedAt: now.toISOString(),
    text,
  })
const flat = (m: OutgoingMessage): string =>
  m.type === 'text' ? m.text : m.type === 'buttons' ? m.text : m.type === 'card' ? m.card.title : ''
const heard = () =>
  channel
    .drain()
    .map((s) => flat(s.message))
    .join('\n')

await say('Reunião de pais dia 12/11 às 19h na escola. Levar a autorização assinada.')
const cardOut = channel.drain()
const card = cardOut.find((s) => s.message.type === 'card')?.message
check(!!card, 'a mensagem vira um cartão, mesmo com teto de IA zerado e sem chave')
const all = await db.select().from(schema.items)
check(all.length >= 1 && all[0]!.status === 'proposed', 'o item fica proposto até o dono confirmar')
check(all[0]?.startsAt === '2026-11-12T22:00:00.000Z', 'horário certo (19h em Brasília)')
const usage = await db.select().from(schema.usage)
check(usage.length === 0, 'nenhum custo registrado (usage vazio)')

if (card?.type === 'card') {
  const confirm = card.card.actions.find((a) => a.id.startsWith('confirm:'))!
  await orch.handle({
    type: 'button',
    channel: 'simulator',
    channelMsgId: `b${++seq}`,
    fromPhone: OWNER,
    receivedAt: now.toISOString(),
    buttonId: confirm.id,
  })
  channel.drain()
  const confirmed = await db.select().from(schema.items)
  check(confirmed[0]?.status === 'confirmed', 'confirmar funciona')
  const rem = await db.select().from(schema.reminders)
  check(rem.length > 0, 'e agenda os lembretes')
}

// Edição pelo cartão: "Editar" → instrução → ajuste por regras.
await say('o que tenho dia 12/11?')
check((await heard()).includes('Reunião'), 'pergunta à agenda respondida sem IA')

// Mensagem só com imagem.
channel.putMedia('img1', new Uint8Array(4))
await orch.handle({
  type: 'message',
  channel: 'simulator',
  channelMsgId: `m${++seq}`,
  fromPhone: OWNER,
  receivedAt: now.toISOString(),
  media: { kind: 'image', mimeType: 'image/png', sizeBytes: 4, ref: 'img1' },
})
check(
  (await heard()).includes('preciso da IA'),
  'imagem sem IA: resposta clara em vez de erro, e nada fica travado',
)

// Edição pelo cartão: "Editar" → instrução → ajuste por regras, sem IA.
await say('Dentista dia 20/11 às 9h.')
const prop = channel.drain().find((s) => s.message.type === 'card')?.message
if (prop?.type === 'card') {
  const itemId = prop.card.itemId
  const press = (buttonId: string) =>
    orch.handle({
      type: 'button',
      channel: 'simulator',
      channelMsgId: `b${++seq}`,
      fromPhone: OWNER,
      receivedAt: now.toISOString(),
      buttonId,
    })
  await press(`edit:${itemId}`)
  channel.drain()
  await say('muda para 14h')
  const after = await db.select().from(schema.items)
  const edited = after.find((i) => i.id === itemId)
  check(
    edited?.startsAt === '2026-11-20T17:00:00.000Z',
    'edição "muda para 14h" aplicada por regras',
    edited?.startsAt ?? '',
  )
  channel.drain()
  await press(`edit:${itemId}`)
  channel.drain()
  await say('faz uma coisa bem diferente aí')
  check(
    (await heard()).includes('Não entendi esse ajuste'),
    'ajuste incompreensível: orienta, sem travar',
  )
} else {
  check(false, 'o dentista deveria virar um cartão')
}

const finalUsage = await db.select().from(schema.usage)
check(finalUsage.length === 0, 'ao final, nenhum custo de IA foi registrado')
check(aiCalls === 0, 'e a IA nem foi chamada neste cenário')

console.log(fails === 0 ? '\n✅ Fase 19 (core) ok.' : `\n❌ ${fails} verificação(ões) falharam.`)
process.exit(fails === 0 ? 0 : 1)
