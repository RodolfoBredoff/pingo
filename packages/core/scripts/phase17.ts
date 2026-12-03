// Verificação determinística da Fase 17 (sem IA, sem custo): lembrete manual, texto de
// compartilhamento e limpeza de conversas do WhatsApp (R14).
// Uso: pnpm --filter @pingo/core phase17
import { eq } from 'drizzle-orm'
import {
  MemoryChannel,
  Orchestrator,
  calendarEventFor,
  cleanWhatsAppChat,
  extractChatByDay,
  createManualItem,
  renderShareText,
  reminderTimesForPreset,
  schema,
  whatsappShareUrl,
  type ExtractInput,
  type ExtractResult,
  type Extractor,
  type ManualItemInput,
} from '../src'
import { openNodeDb } from './lib/node-db'

const tz = 'America/Sao_Paulo'
// Sábado, 28/11/2026, 21:00 (Brasília).
const now = new Date('2026-11-28T21:00:00-03:00')
const OWNER = '+5511999990000'

let fails = 0
const section = (t: string) => console.log(`\n--- ${t}`)
const check = (ok: boolean, what: string, extra?: string) => {
  if (!ok) fails++
  console.log(`  ${ok ? '✅' : '❌'} ${what}${!ok && extra ? `\n      ↳ ${extra}` : ''}`)
}

const db = await openNodeDb()
const base = (over: Partial<ManualItemInput> = {}): ManualItemInput => ({
  kind: 'event',
  title: 'Reunião de pais',
  date: '2026-12-03',
  time: '19:00',
  reminder: 'default',
  ...over,
})
const local = (iso: string) =>
  new Intl.DateTimeFormat('sv-SE', {
    timeZone: tz,
    dateStyle: 'short',
    timeStyle: 'short',
  }).format(new Date(iso))

// ---------------------------------------------------------------------------
section('1) Novo lembrete: evento com data e hora')
const ev = await createManualItem(db, base({ location: 'Escola, sala 12' }), { now, tz })
check(ev.ok, 'cria o evento')
if (ev.ok) {
  check(ev.item.status === 'confirmed', 'nasce confirmado (salvar é a ação do dono)')
  check(ev.item.sourceMessageId === null, 'sem mensagem de origem')
  check(ev.item.startsAt !== null && ev.item.dueAt === null, 'evento usa startsAt')
  check(!ev.item.allDay, 'com hora não é dia inteiro')
  check(ev.item.confidence === 1, 'confiança 1')
  check(
    JSON.stringify(ev.reminders.map(local)) ===
      JSON.stringify(['2026-12-02 20:00', '2026-12-03 18:00']),
    'lembretes padrão do evento: véspera 20h e 1 h antes',
    JSON.stringify(ev.reminders.map(local)),
  )
  const stored = await db
    .select()
    .from(schema.reminders)
    .where(eq(schema.reminders.itemId, ev.item.id))
  check(stored.length === 2 && stored.every((r) => r.status === 'pending'), 'lembretes gravados')
}

section('2) Presets de aviso')
const timeOf = (preset: ManualItemInput['reminder'], over: Partial<ManualItemInput> = {}) =>
  createManualItem(db, base({ reminder: preset, ...over }), { now, tz }).then((r) =>
    r.ok ? r.reminders.map(local) : ['erro'],
  )
check(
  JSON.stringify(await timeOf('at_time')) === JSON.stringify(['2026-12-03 19:00']),
  'no horário',
)
check(
  JSON.stringify(await timeOf('1h_before')) === JSON.stringify(['2026-12-03 18:00']),
  '1 h antes',
)
check(
  JSON.stringify(await timeOf('1d_before')) === JSON.stringify(['2026-12-02 09:00']),
  '1 dia antes às 9h',
)
check(JSON.stringify(await timeOf('none')) === '[]', 'nenhum')
check(
  JSON.stringify(await timeOf('at_time', { time: null })) === JSON.stringify(['2026-12-03 08:00']),
  'dia inteiro, no horário: 8h do dia',
)
check(
  JSON.stringify(await timeOf('1h_before', { time: null })) ===
    JSON.stringify(['2026-12-03 07:00']),
  'dia inteiro, 1 h antes: 7h do dia',
)

section('3) Prazo e tarefa')
const dl = await createManualItem(
  db,
  base({ kind: 'deadline', title: 'Pagar a escola', time: null }),
  {
    now,
    tz,
  },
)
check(dl.ok && dl.item.dueAt !== null && dl.item.startsAt === null, 'prazo usa dueAt')
check(dl.ok && dl.item.allDay, 'sem hora = dia inteiro')
check(
  dl.ok &&
    JSON.stringify(dl.reminders.map(local)) ===
      JSON.stringify(['2026-12-01 09:00', '2026-12-03 08:00']),
  'prazo: 2 dias antes às 9h e no dia às 8h',
  dl.ok ? JSON.stringify(dl.reminders.map(local)) : '',
)
const tk = await createManualItem(
  db,
  base({ kind: 'task', title: 'Comprar presente', date: null, time: null }),
  {
    now,
    tz,
  },
)
check(tk.ok && tk.item.dueAt === null && tk.item.startsAt === null, 'tarefa sem data é aceita')
check(tk.ok && tk.reminders.length === 0, 'tarefa sem data não gera lembrete')
check(tk.ok && tk.warnings.length > 0, 'e avisa que não há o que lembrar')

section('4) Validações')
const bad = async (over: Partial<ManualItemInput>, field: string, what: string) => {
  const r = await createManualItem(db, base(over), { now, tz })
  check(!r.ok && field in r.errors, what, JSON.stringify(r))
}
await bad({ title: '   ' }, 'title', 'título vazio')
await bad({ title: 'x'.repeat(121) }, 'title', 'título longo demais')
await bad({ date: null }, 'date', 'evento sem data')
await bad({ kind: 'deadline', date: null }, 'date', 'prazo sem data')
await bad({ date: '2026-02-30' }, 'date', 'data inexistente')
await bad({ date: '03/12/2026' }, 'date', 'formato de data errado')
await bad({ time: '25:00' }, 'time', 'hora inválida')
await bad({ date: null, kind: 'task', time: '10:00' }, 'time', 'hora sem dia')
await bad({ endTime: '18:00' }, 'endTime', 'término antes do início')
await bad({ kind: 'deadline', endTime: '20:00' }, 'endTime', 'término só em evento')
await bad({ assigneeContactId: 'nao-existe' }, 'assignee', 'contato inexistente')
const before = (await db.select().from(schema.items)).length
await createManualItem(db, base({ title: '' }), { now, tz })
check((await db.select().from(schema.items)).length === before, 'erro de validação não grava nada')

section('5) Data no passado')
const past = await createManualItem(db, base({ date: '2026-11-01' }), { now, tz })
check(past.ok && past.reminders.length === 0, 'evento passado: salva, sem lembretes')
check(past.ok && past.warnings.some((w) => w.includes('passou')), 'e avisa que a data já passou')

section('6) Aviso "no horário" não é descartado como vencido')
// Item com hora: o lembrete exatamente na hora marcada tem de valer.
const exact = reminderTimesForPreset(
  { kind: 'event', startsAt: '2026-12-03T22:00:00.000Z', dueAt: null, allDay: false },
  'at_time',
  tz,
  now,
)
check(exact.length === 1, 'preset no horário é aceito para item com hora')

section('7) Contato como responsável')
const contactId = crypto.randomUUID()
await db.insert(schema.contacts).values({ id: contactId, name: 'Renato', phone: '+5511988887777' })
const withWho = await createManualItem(db, base({ assigneeContactId: contactId }), { now, tz })
check(withWho.ok && withWho.item.assigneeContactId === contactId, 'responsável gravado')

// ---------------------------------------------------------------------------
section('8) Texto de compartilhamento')
if (ev.ok) {
  const withSecrets = {
    ...ev.item,
    summary: 'Levar a *autorização* assinada.',
    evidence: 'TEXTO ORIGINAL SECRETO da mensagem',
  }
  const text = renderShareText(withSecrets, { tz, now, assigneeName: 'Renato' })
  console.log(
    text
      .split('\n')
      .map((l) => `      │ ${l}`)
      .join('\n'),
  )
  check(text.startsWith('📅 *Reunião de pais*'), 'título em negrito com emoji do tipo')
  check(text.includes('🗓 qui., 03/12 às 19:00'), 'data absoluta com dia da semana')
  check(text.includes('📍 Escola, sala 12'), 'local')
  check(text.includes('👤 Responsável: Renato'), 'responsável')
  check(!text.includes('SECRETO'), 'não vaza a evidência (texto original)')
  check(!/amanh|hoje/i.test(text), 'sem "hoje" nem "amanhã"')
  check(
    text.includes('Levar a autorização assinada.') && !text.includes('*autorização*'),
    'tira marcas de formatação do resumo',
  )
}
if (dl.ok) {
  const t = renderShareText(dl.item, { tz, now })
  check(
    t.includes('🗓 até qui., 03/12') && !t.includes(' às '),
    'prazo de dia inteiro: "até qui., 03/12"',
  )
  check(!t.includes('📍') && !t.includes('👤'), 'linhas vazias não aparecem')
}
if (tk.ok) {
  const t = renderShareText(tk.item, { tz, now })
  check(t === '✅ *Comprar presente*', 'tarefa sem data: só o título', t)
}
const ranged = await createManualItem(db, base({ endTime: '21:00' }), { now, tz })
check(
  ranged.ok && renderShareText(ranged.item, { tz, now }).includes('às 19:00 até 21:00'),
  'evento com término',
)
const nextYear = await createManualItem(db, base({ date: '2027-01-10' }), { now, tz })
check(
  nextYear.ok && renderShareText(nextYear.item, { tz, now }).includes('/2027'),
  'ano aparece quando não é o corrente',
)
if (ev.ok) {
  const long = {
    ...ev.item,
    title: 'T'.repeat(500),
    summary: 'S'.repeat(900),
    location: 'L'.repeat(500),
  }
  check(renderShareText(long, { tz, now }).length <= 4000, 'respeita o limite de tamanho')
  const url = whatsappShareUrl('olá *teste*\nlinha 2')
  check(
    url.startsWith('https://wa.me/?text=') && !url.includes('\n') && !url.includes(' '),
    'endereço do WhatsApp com texto codificado',
    url,
  )
}

// ---------------------------------------------------------------------------
section('9) Limpeza de conversas do WhatsApp')
const androidExport = [
  '12/11/2026 14:03 - Ana: Pessoal, reunião de pais dia 3/12 às 19h',
  'na sala 12. Quem puder confirmar?',
  '12/11/2026 14:05 - Pedro: <Mídia oculta>',
  '12/11/2026 14:06 - Pedro: confirmo',
  '12/11/2026 14:06 - Pedro: levo o lanche',
  '12/11/2026 14:07 - Carla: 👍',
  '12/11/2026 14:08 - Ana: Esta mensagem foi apagada',
].join('\n')
const c1 = cleanWhatsAppChat(androidExport)
check(c1.isChat, 'reconhece exportação do Android')
check(
  c1.messages.length === 3,
  'descarta mídia, emoji solto e mensagem apagada',
  String(c1.messages.length),
)
check(c1.dropped === 3, 'conta 3 descartes', String(c1.dropped))
check(
  c1.text.startsWith('Ana (14:03): Pessoal, reunião de pais dia 3/12 às 19h\nna sala 12.'),
  'mensagem de várias linhas fica inteira',
)
check(
  c1.text.includes('Pedro (14:06): confirmo\nlevo o lanche'),
  'mensagens seguidas do mesmo remetente viram um bloco',
  c1.text,
)
check(
  !c1.text.includes('12/11/2026') && !c1.text.includes('Mídia'),
  'sem carimbo de data nem ruído',
)

const ios =
  '[12/11/2026 14:03:05] Ana: Dentista amanhã às 8h\n[12/11/2026 14:04:10] Ana: IMG-2026.jpg (arquivo anexado)'
const c2 = cleanWhatsAppChat(ios)
check(
  c2.isChat && c2.messages.length === 1 && c2.text === 'Ana (14:03): Dentista amanhã às 8h',
  'formato do iPhone; descarta arquivo anexado',
  c2.text,
)

const copied =
  '[14:03, 12/11/2026] Ana: Prazo da autorização é quarta\n[14:04, 12/11/2026] Pedro: ok, assino hoje <Esta mensagem foi editada>'
const c3 = cleanWhatsAppChat(copied)
check(c3.isChat && c3.messages.length === 2, 'formato de mensagens copiadas ([hora, data])')
check(
  c3.text.includes('Pedro (14:04): ok, assino hoje') && !c3.text.includes('editada'),
  'tira "mensagem editada"',
)

const pm = cleanWhatsAppChat('12/11/2026, 2:03 PM - Ana: reunião sexta')
check(pm.messages[0]?.time === '14:03', 'hora em AM/PM vira 24 h', String(pm.messages[0]?.time))

const plainText = 'Reunião de pais dia 3/12 às 19h. Ana: levar o lanche.'
const c4 = cleanWhatsAppChat(plainText)
check(!c4.isChat && c4.text === plainText, 'texto comum volta igual e não é tratado como conversa')

const onlyNoise = cleanWhatsAppChat(
  '12/11/2026 14:05 - Pedro: <Mídia oculta>\n12/11/2026 14:06 - Ana: 👍',
)
check(
  onlyNoise.isChat && onlyNoise.text === '',
  'conversa só com ruído: texto vazio (o app não chama a IA)',
)

const sys = cleanWhatsAppChat(
  '12/11/2026 14:00 - As mensagens e ligações são protegidas com a criptografia de ponta a ponta.\n12/11/2026 14:03 - Ana: reunião sexta às 10h',
)
check(
  sys.text === 'Ana (14:03): reunião sexta às 10h',
  'ignora a linha de sistema (criptografia)',
  sys.text,
)

// ---------------------------------------------------------------------------
section('10) Orquestrador: conversa limpa antes da IA (sem chamar o modelo)')
let received: ExtractInput | null = null
let calls = 0
const extractor: Extractor = {
  async extract(input) {
    calls++
    received = input
    return {
      extraction: { actionable: false, transcript: null, items: [] },
      role: 'text',
      model: 'stub',
    } satisfies ExtractResult
  },
  async patch() {
    throw new Error('patch não esperado')
  },
  async route() {
    throw new Error('route não esperado')
  },
}
const channel = new MemoryChannel()
const orchDb = await openNodeDb()
const orch = new Orchestrator({
  db: orchDb,
  channel,
  extractor,
  owner: { phone: OWNER, name: 'Rodolfo', tz },
  budget: { dailyUsd: 100, monthlyUsd: 100 },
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
await say(androidExport)
const got = received as ExtractInput | null
check(calls === 1, 'a conversa chega ao extrator uma vez')
check(got?.hint === 'chat', 'com a dica "chat"')
check(
  !!got?.text && !got.text.includes('14:03 - ') && got.text.startsWith('Ana (14:03):'),
  'e já limpa',
)
await say('Dentista amanhã às 9h')
check((received as ExtractInput | null)?.hint === undefined, 'texto comum segue sem dica')
const callsBefore = calls
await say('12/11/2026 14:05 - Pedro: <Mídia oculta>\n12/11/2026 14:06 - Ana: 👍')
check(calls === callsBefore, 'conversa só com ruído não gasta IA')

// ---------------------------------------------------------------------------
section('11) Conversa copiada ou exportada: cada mensagem vale no seu dia')
// "Hoje" é sábado 28/11/2026, 21:00.
const exportTxt = [
  '01/09/2026 10:00 - As mensagens e ligações são protegidas com a criptografia de ponta a ponta.',
  '01/09/2026 10:01 - Ana: Reunião de pais amanhã às 19h na escola',
  '03/11/2026 09:00 - Pedro: Pagar a mensalidade até dia 10/11',
  '25/11/2026 08:00 - Ana: Dentista da Bia amanhã às 14h',
  '26/11/2026 18:30 - Ana: Reunião de pais dia 03/12 às 19h, sala 12',
  '27/11/2026 12:00 - Ana: Atenção: a reunião passou para as 20h',
  '27/11/2026 12:05 - Pedro: bom dia gente kkkk',
  '27/11/2026 13:00 - Carla: Festa junina dia 05/12 às 10h',
  '28/11/2026 20:00 - Ana: Comprar presente para a professora',
].join('\n')
const parsed = cleanWhatsAppChat(exportTxt)
check(
  parsed.isChat && parsed.messages.every((m) => !!m.at),
  'cada mensagem guarda o instante (data e hora)',
)
check(
  parsed.messages[0]?.at === '2026-09-01T13:01:00.000Z',
  'instante em UTC a partir de 01/09/2026 10:01 (Brasília)',
  parsed.messages[0]?.at,
)
const byDay = extractChatByDay(
  parsed.messages.map((m) => ({ at: m.at, sender: m.sender, text: m.text })),
  now,
  tz,
)
const titles = byDay.items.map((i) => `${(i.start ?? i.due)?.slice(0, 16) ?? '-'} ${i.title}`)
console.log(titles.map((t) => `      │ ${t}`).join('\n'))
check(
  !byDay.items.some((i) => /mensalidade/i.test(i.title)),
  'mensalidade com prazo 10/11 já passou: fora',
)
check(
  !byDay.items.some((i) => (i.start ?? '').startsWith('2026-09')),
  'mensagem de setembro (fora da janela de 45 dias): ignorada',
)
check(
  !byDay.items.some((i) => /dentista/i.test(i.title)),
  '"dentista amanhã" dito em 25/11 era 26/11: já passou',
)
const reuniao = byDay.items.filter((i) => /reuni/i.test(i.title))
check(
  reuniao.length === 1,
  'a reunião aparece uma vez, apesar de duas mensagens',
  String(reuniao.length),
)
check(
  reuniao[0]?.start === '2026-12-03T20:00:00',
  'reunião de 03/12 às 19h e depois "passou para as 20h": vale 20h',
  reuniao[0]?.start ?? '',
)
check(
  byDay.items.some((i) => (i.start ?? '').startsWith('2026-12-05T10:00')),
  'festa junina de 05/12 entra',
)
check(
  byDay.items.some((i) => /presente/i.test(i.title) && !i.start && !i.due),
  'tarefa sem data de hoje entra',
)
check(byDay.items.length <= 20, 'no máximo 20 itens')

// "Amanhã" com data da mensagem, copiado de uma conversa com carimbo.
const pasted = cleanWhatsAppChat('[26/11/2026 18:30] Ana: Reunião amanhã às 10h', tz)
const pastedOut = extractChatByDay(
  pasted.messages.map((m) => ({ at: m.at, sender: m.sender, text: m.text })),
  now,
  tz,
)
check(
  pastedOut.items.length === 0,
  '"amanhã" copiado em 26/11 é 27/11, que já passou: não vira item',
  JSON.stringify(pastedOut.items.map((i) => i.start)),
)
const fresh = cleanWhatsAppChat('[28/11/2026 20:00] Ana: Reunião amanhã às 10h', tz)
const freshOut = extractChatByDay(
  fresh.messages.map((m) => ({ at: m.at, sender: m.sender, text: m.text })),
  now,
  tz,
)
check(
  freshOut.items[0]?.start === '2026-11-29T10:00:00',
  '"amanhã" escrito hoje às 20h é 29/11',
  JSON.stringify(freshOut.items.map((i) => i.start)),
)

// ---------------------------------------------------------------------------
section('12) Evento de calendário a partir de um item')
if (ev.ok) {
  const e = calendarEventFor(
    { ...ev.item, summary: 'Levar a autorização.', evidence: 'TEXTO SECRETO' },
    tz,
    {
      assigneeName: 'Renato',
    },
  )
  check(!!e && e.title === 'Reunião de pais', 'título do item')
  check(e?.beginMs === Date.parse('2026-12-03T19:00:00-03:00'), 'início: 03/12 às 19h de Brasília')
  check(e?.endMs === Date.parse('2026-12-03T20:00:00-03:00'), 'sem término: dura 1 h')
  check(e?.allDay === false, 'com hora não é dia inteiro')
  check(e?.location === 'Escola, sala 12', 'local')
  check(
    !!e?.description &&
      e.description.includes('Levar a autorização.') &&
      e.description.includes('Responsável: Renato'),
    'descrição: resumo e responsável',
  )
  check(!JSON.stringify(e).includes('SECRETO'), 'nunca leva a evidência (texto original)')
}
if (ranged.ok) {
  const e = calendarEventFor(ranged.item, tz)
  check(e?.endMs === Date.parse('2026-12-03T21:00:00-03:00'), 'com término: usa as 21h')
}
if (dl.ok) {
  const e = calendarEventFor(dl.item, tz)
  check(e?.allDay === true, 'prazo de dia inteiro vira evento de dia inteiro')
  check(
    e?.beginMs === Date.UTC(2026, 11, 3) && e?.endMs === Date.UTC(2026, 11, 4),
    'dia inteiro: meia-noite UTC do dia 03 ao 04',
  )
}
const timedDeadline = await createManualItem(
  db,
  base({ kind: 'deadline', title: 'Entrega', time: '17:00' }),
  { now, tz },
)
if (timedDeadline.ok) {
  const e = calendarEventFor(timedDeadline.item, tz)
  check(
    e?.beginMs === Date.parse('2026-12-03T17:00:00-03:00') &&
      e?.endMs === Date.parse('2026-12-03T17:30:00-03:00'),
    'prazo com hora: evento de 30 min',
  )
}
if (tk.ok)
  check(calendarEventFor(tk.item, tz) === null, 'tarefa sem data: nada a pôr no calendário')

console.log(fails === 0 ? '\n✅ Fase 17 (core) ok.' : `\n❌ ${fails} verificação(ões) falharam.`)
process.exit(fails === 0 ? 0 : 1)
