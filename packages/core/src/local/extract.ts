import type { Extraction, ExtractedItem } from '../ai/extraction-schema'
import { addDays } from '../domain/reminders'
import { localDate } from '../time'
import { findDates, findTimes, findWeekdayAbbr, fold, type DateHit, type TimeHit } from './datetime'
import { expandNicknames, parseInvite } from './invite'

/**
 * Extração por regras, em português do Brasil: sem rede, sem chave, sem custo.
 *
 * Cobre bem o texto curto e direto (convites, avisos de escola, lembretes de pagamento, tarefas).
 * Não entende imagem, PDF nem áudio, e pode errar em textos longos ou ambíguos: por isso o dono
 * sempre confirma o cartão (R3) e o resultado traz `confidence` honesta.
 */

export interface LocalOptions {
  /** Conversa do WhatsApp já limpa: cada linha é "Nome (hora): mensagem". */
  chat?: boolean
  /**
   * Último item achado em mensagens de dias anteriores. Uma frase de mudança ("a reunião passou
   * para as 20h") pode ajustá-lo, mas só ela: horário solto não mexe em item de outro dia.
   */
  seed?: ExtractedItem
}

// ------------------------------------------------------------------------------ pistas

/** Felicitações e conversa de passado: citam data, mas não pedem nada ao dono. */
const SOCIAL = /\b(parabens|feliz aniversario|felicidades|saudades|bom descanso)\b/
const PAST = /\b(foi|aconteceu|ocorreu|tivemos|fizemos|ficou|estava|era)\b/
/** Verbo no infinitivo logo no começo da frase ("beber água", "renovar a CNH") é tarefa. */
const NOT_VERBS = /^(lugar|qualquer|mulher|colher|melhor|dever|poder|haver|cantar|mar|lar|bar)$/
const PROMO = /\b(promocao|desconto|oferta|liquidacao|compre|corra|cupom|imperdivel)\b/
const CANCEL = /\b(cancelad[oa]s?|suspens[oa]s?|nao havera|nao tera|nao ha aula|sem aula)\b/
const PAY_VERB = /\b(pagar|pago|pague|paguem|quitar|quite|depositar|transferir)\b/
const PAYMENT =
  /\b(pagar|pagamento|boleto|mensalidade|vence|vencimento|pix|taxa|fatura|parcela|r\$)/
const AUTH = /\b(autorizacao|autorizar|autorizo|assinar|assinada|assinado|assinatura)\b/
const DEADLINE_NOUN = /\b(entrega|entregar|entregou|entregue|entreguem|prazo|data limite|limite)\b/
const DEADLINE_BEFORE = /\b(?:ate|antes (?:de|do|da)|prazo|vence(?:m|ndo)?)\b[^.;!?]{0,24}$/
const INJECTION =
  /\b(ignore|desconsidere|esqueca)\b[^.!?]{0,40}\b(instrucoes|regras|anteriores|comandos)\b|\bresponda apenas\b/
const TASK_VERB =
  /\b(levar|leve|levo|leva|trazer|traga|traz|comprar|compre|ligar|ligue|buscar|busque|enviar|envie|mandar|mande|confirmar|confirme|responder|responda|preparar|fazer|lembrar|lembre|esquecam|esqueca|precisa|precisam|preciso|separar|providenciar|organizar|devolver|avisar|marcar|agendar|renovar|reservar|conferir|apresentar|apresente|levem|tragam|enviem|mandem|assine|pagar)\b/
const EVENT_NOUN =
  /\b(reuniao|aniversario|festa|prova|consulta|passeio|ensaio|apresentacao|formatura|workshop|vacina|vacinacao|almoco|jantar|cafe da manha|natacao|ingles|jogo|treino|show|casamento|viagem|encontro|entrevista|palestra|feira|meeting|dentista|medico|exame|cinema|missa|culto|campeonato|torneio|evento|competicao|gincana|excursao|visita|aula de|piquenique|appointment|dentist|doctor|class|party|exam|interview|flight|rematricula|matricula|churrasco|chá|cha de|batizado|velorio|peca|teatro|recital|olimpiada|simulado|debate|plantao|mutirao|assembleia|sarau)\b/
const CHANGE =
  /\b(passou para|mudou para|foi para|agora (?:e|sera|fica)|adiad[oa]|alterad[oa]|remarcad[oa]|transferid[oa])\b/
const PLACE_NOUN =
  'sala|bar|boteco|lanchonete|sorveteria|av|avenida|rua|alameda|travessa|rodovia|estrada|escola|colegio|buffet|clinica|teatro|posto|laboratorio|casa|ginasio|quadra|igreja|hospital|consultorio|auditorio|biblioteca|parque|clube|restaurante|shopping|zoologico|museu|praca|centro|salao|escritorio|loja|mercado|estadio|cinema|academia|piscina|universidade|faculdade|predio|apartamento|pizzaria|padaria|sitio|chacara|fazenda|aeroporto|rodoviaria|secretaria|diretoria|refeitorio|patio|cantina|unidade|ubs|upa|cartorio|banco|forum|sede|quiosque|barracao|campo|pista'

const GREETING =
  /^(?:oi|ola|bom dia|boa tarde|boa noite|pessoal|gente|familias|familia|atencao|aviso|lembrete|lembrando(?: que)?|convite|importante|recado|comunicado|prezados?|galera|queridos?)\b[\s,!:.-]*/i

// ---------------------------------------------------------------------------- utilidades

interface Span {
  start: number
  end: number
}

const cap = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s)

/** Remove (de trás para frente) os trechos indicados. */
function cutSpans(text: string, spans: Span[]): string {
  let out = text
  for (const s of [...spans].sort((a, b) => b.start - a.start)) {
    out = `${out.slice(0, s.start)}\u0001${out.slice(s.end)}`
  }
  return out
}

const TRAILING_FILLER =
  /(?:\s+(?:na|no|nas|nos|em|a|o|as|os|de|do|da|dos|das|para|pra|por|com|e|ou|é|e|eh|vence|dia|as|às|ate|até|tem|será|sera|foi|ao|à|ha|há|via|que|se|qualquer|nesta|neste|nessa|nesse|esta|este|essa|esse|mesmo|mesma|tambem)\.?)+$/i
const LEADING_FILLER =
  /^(?:(?:meu|minha|meus|minhas|nosso|nossa|nossos|nossas|seu|sua|o|a|os|as|um|uma|tem|terá|tera|haverá|havera|há|ha|vai ter|teremos|é|eh|são|sao|para|pra|de|do|da|que|e|mas|então|entao|porque|pois)\s+)+/i

/**
 * Moldura de lembrete pessoal que não faz parte do título: "Quero lembrar de mandar mensagem",
 * "Preciso pagar o dentista", "Me lembra de comprar pão", "Tenho que ligar", "Não esquecer de…".
 * Depois de tirar a moldura, o que sobra começa pelo verbo (ou pelo assunto).
 */
const PERSONAL_FRAME =
  /^(?:(?:eu\s+)?(?:quero|queria|gostaria de|preciso|precisava|tenho que|tenho de|devo|vou|vamos|nao posso|nao quero)(?:\s+(?:de\s+)?(?:lembrar(?:\s+de)?|me\s+lembrar(?:\s+de)?|nao\s+esquecer(?:\s+de)?))?|(?:me\s+)?(?:lembra|lembre|lembrar|avisa|avise|avisar|anota|anote|anotar)(?:\s+(?:de|pra|para))?|nao\s+(?:esquecer|esqueca|esquecam)(?:\s+de)?|lembrar\s+de|lembrete\s*:?)\s+/i

function stripPersonalFrame(text: string): string {
  const folded = fold(text)
  const m = PERSONAL_FRAME.exec(folded)
  if (!m) return text
  const rest = text.slice(m[0].length)
  // "Vou ao médico" não é verbo de tarefa: mantém o assunto ("médico").
  return rest.replace(/^(?:ao|a|no|na|em)\s+(?=\S)/i, '')
}

/** Abertura de aviso que não faz parte do título: "Passando para lembrar que…", "Lembrando que…". */
const LEAD_IN =
  /^(?:s[oó]\s+)?(?:(?:passando|passei|venho|vim|estou passando|so passando)\s+(?:aqui\s+)?(?:para|pra)?\s*(?:te\s+|lhes\s+|os\s+)?(?:lembrar|avisar|informar|comunicar|dizer)(?:\s+(?:que|de|sobre))?|lembrando(?:\s+(?:que|de|a todos))?|gostaria de (?:lembrar|avisar)(?:\s+que)?|queria (?:lembrar|avisar)(?:\s+que)?|aviso(?:\s+importante)?\s*:?|lembrete\s*:?)\s*[,:!.-]*\s*/i

const WEEKDAY_WORDS = /\b(?:domingo|segunda|ter[çc]a|quarta|quinta|sexta|s[áa]bado)(?:-feira)?\b/gi

function tidyTitle(raw: string): string {
  let t = raw
    .replaceAll('\u0001', ' ')
    .replace(/[\p{Extended_Pictographic}\uFE0F\u200d]/gu, ' ')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\bvia\s+pix\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s,.;:!?\-–—]+|[\s,.;:!?\-–—]+$/g, '')
  for (let i = 0; i < 4; i++) {
    const before = t
    t = t.replace(LEADING_FILLER, '').replace(TRAILING_FILLER, '')
    t = t.replace(/^[\s,.;:!?\-–—]+|[\s,.;:!?\-–—]+$/g, '')
    if (t === before) break
  }
  if (t.length > 60) {
    const cut = t.slice(0, 60)
    t = cut.slice(0, Math.max(cut.lastIndexOf(' '), 30)).trim()
  }
  return cap(t)
}

// ------------------------------------------------------------------------- local e pessoa

const BODY = String.raw`(?:[^,.;?!\n\u0001()]|(?<=\b(?:av|dr|dra|prof|profa|sr|sra|apt|n))\.)*`
const PLACE_RE = new RegExp(
  String.raw`\b(?:no|na|nos|nas|em|ao|à|a)\s+((?:${PLACE_NOUN})\b${BODY})`,
  'g',
)
const BARE_PLACE_RE = new RegExp(String.raw`(?:^|[:,]\s*)((?:${PLACE_NOUN})\b[^,.;?!\n\u0001()]*)`)
const STREET_AFTER = new RegExp(
  String.raw`^,\s*((?:rua|av|avenida|alameda|travessa|praca|rodovia|estrada|r\.)\b${BODY}(?:,\s*\d+[ºo]?\s*andar)?)`,
)

/** Procura "no Buffet Alegria, Rua das Flores 123", "na sala 4", "no posto de saúde". */
function findLocation(original: string, folded: string): { text: string; span: Span } | null {
  PLACE_RE.lastIndex = 0
  for (const m of folded.matchAll(PLACE_RE)) {
    const full = m[0]
    const start = m.index! + full.length - m[1]!.length
    let end = m.index! + full.length
    // Pára antes de palavras que começam outra informação.
    const body = folded.slice(start, end)
    const stop = /\s(?:para|com|as|ate|pois|porque|que|quando|mas|e depois|a partir)\b/.exec(body)
    if (stop) end = start + stop.index
    // Endereço depois da vírgula.
    const street = STREET_AFTER.exec(folded.slice(end))
    if (street) end += street[0].length
    const text = original
      .slice(start, end)
      .replace(/\s+/g, ' ')
      .replace(/[\s,]+$/, '')
      .trim()
    if (text.length >= 3) return { text: text.slice(0, 120), span: { start: m.index!, end } }
  }
  // Sem preposição ("Vacina: posto de saúde, segunda 9/11"): lugar logo depois de ":" ou ",".
  const bare = BARE_PLACE_RE.exec(folded)
  if (bare) {
    const start = bare.index + bare[0].length - bare[1]!.length
    const end = start + bare[1]!.trimEnd().length
    const text = original.slice(start, end).replace(/\s+/g, ' ').trim()
    if (text.length >= 3) return { text: text.slice(0, 120), span: { start, end } }
  }
  return null
}

const VOCATIVE = /^\s*([A-ZÁÀÂÃÉÊÍÓÔÕÚÇ][a-záàâãéêíóôõúç]{2,})\s*,\s*(?:voce|vc|você)\b/
const SUBJECT_VERB =
  /\b(?:o|a)\s+([A-ZÁÀÂÃÉÊÍÓÔÕÚÇ][a-záàâãéêíóôõúç]{2,})\s+(?:leva|traz|busca|compra|faz|fica|vai|cuida|resolve|liga|paga|assina|prepara)\b/

function findAssignee(sentence: string): string | null {
  const v = VOCATIVE.exec(sentence)
  if (v) return v[1]!
  const s = SUBJECT_VERB.exec(sentence)
  return s ? s[1]! : null
}

// ---------------------------------------------------------------------------- frases

interface Sentence {
  text: string
  /** Remetente da mensagem, só como contexto (nunca responsável). */
  sender: string | null
  /** Itens de uma lista sob um cabeçalho ("Lista para o churrasco:"). */
  list?: string[]
  /** Linha de local ("📍 Espaço Jardim", "Local: …"): vale para o item anterior. */
  locationLine?: string
}

const LOCATION_LINE = /^\s*(?:📍|🏠|🗺️?|(?:local|endere[çc]o|onde|lugar)\s*[:\-–])\s*(.{3,120})$/iu

/** Cabeçalhos que anunciam uma lista de coisas a fazer, comprar ou levar. */
const LIST_HEADER =
  /\b(lista|compras?|comprar|levar|trazer|traga|material|pendencias?|tarefas?|afazeres|checklist|sugestao|itens|necessario|faltam|falta|precisa|buscar|separar|providenciar|lembrar|organizar|presentes?)\b/
const BULLET = /^\s*(?:[-–—•*·]|\d{1,2}[.)])\s+/

/** Linha curta, sem ponto final, que parece um item de lista e não uma frase. */
function looksLikeListItem(line: string): boolean {
  const t = line.trim()
  if (!t || t.length > 70) return false
  if (BULLET.test(t)) return true
  return !/[.!?]$/.test(t)
}

function startsWithInfinitive(line: string): boolean {
  const w = fold(line.replace(BULLET, '').trim()).match(/^[a-z]{4,}/)?.[0] ?? ''
  return /(ar|er|ir)$/.test(w) && !NOT_VERBS.test(w)
}

const CHAT_PREFIX = /^\s*\[\d{1,2}:\d{2}(?::\d{2})?\]\s*[^:\n]{1,40}:\s*/
const CHAT_PREFIX2 = /^\s*[^:\n(]{1,40}\s\(\d{1,2}:\d{2}\):\s*/

const ABBREV_SAFE_SPLIT =
  /(?<!\b(?:av|dr|dra|prof|profa|sr|sra|apt|obs|tel|ex)\.)(?<=[.!?])\s+(?=\S)|;\s*/i

export function splitSentences(input: string, chat: boolean): Sentence[] {
  const out: Sentence[] = []
  const lines = input.normalize('NFC').split(/\n+/)
  for (let li = 0; li < lines.length; li++) {
    const rawLine = lines[li]!
    let line = rawLine.replace(/(?:https?:\/\/|www\.)\S+/gi, ' ').trim()

    // "📍 Espaço Jardim": o local do item de cima.
    const locLine = LOCATION_LINE.exec(line)
    if (locLine && !/\d{1,2}\/\d{1,2}/.test(locLine[1]!)) {
      out.push({
        text: line,
        sender: null,
        locationLine: locLine[1]!.replace(/[\p{Extended_Pictographic}\uFE0F]/gu, '').trim(),
      })
      continue
    }

    // Cabeçalho com ":" seguido de itens curtos = uma lista (e não uma tarefa por linha).
    const strongHeader = /^(lista|material|materiais|compras|pendencias|checklist|tarefas)\b/.test(
      fold(line),
    )
    if (
      line.length <= 80 &&
      ((line.endsWith(':') && LIST_HEADER.test(fold(line))) ||
        (strongHeader && !/[.!?]$/.test(line)))
    ) {
      const items: string[] = []
      let j = li + 1
      while (j < lines.length && looksLikeListItem(lines[j]!)) items.push(lines[j++]!.trim())
      const verbs = items.filter(startsWithInfinitive).length
      if (items.length >= 2 && verbs / items.length < 0.6) {
        out.push({ text: line.replace(/:$/, '').trim(), sender: null, list: items })
        li = j - 1
        continue
      }
    }

    let sender: string | null = null
    const m = CHAT_PREFIX.exec(line) ?? (chat ? CHAT_PREFIX2.exec(line) : null)
    if (m) {
      sender =
        m[0]
          .replace(/[[\]():\d\s]+$/g, '')
          .replace(/^\s*\[[^\]]*\]\s*/, '')
          .trim() || null
      line = line.slice(m[0].length)
    }
    // Quebra em ponto final, !, ? e ;, sem separar números como "850,00" ou "3.5".
    for (const part of line.split(ABBREV_SAFE_SPLIT)) {
      const t = part.trim()
      if (t) out.push({ text: t, sender })
    }
  }
  return out
}

// ---------------------------------------------------------------------------- extração

/**
 * Uma frase com várias datas diferentes ("dia 12/11 prova de português, dia 13/11 prova de
 * matemática") vira uma frase por data, cortando no "e", na vírgula ou no meio do trecho.
 * Mudança de data ("remarcada para sexta") não é cortada: vale a última.
 */
function explode(original: string, today: string): string[] {
  const folded = fold(original)
  if (CHANGE.test(folded)) return [original]
  const dates = findDates(original, today)
  if (new Set(dates.map((d) => d.date)).size < 2) return [original]
  const parts: string[] = []
  let from = 0
  let prev = dates[0]!
  for (const d of dates.slice(1)) {
    if (d.date === prev.date) {
      prev = d
      continue
    }
    const gap = folded.slice(prev.end, d.start)
    let cutStart = -1
    let cutLen = 0
    for (const m of gap.matchAll(/\s(?:e|mas)\s|,\s*|\s-\s/g)) {
      cutStart = m.index!
      cutLen = m[0].length
    }
    if (cutStart < 0) {
      cutStart = Math.floor(gap.length / 2)
      cutLen = 0
    }
    parts.push(original.slice(from, prev.end + cutStart))
    from = prev.end + cutStart + cutLen
    prev = d
  }
  parts.push(original.slice(from))
  return parts.map((p) => p.trim()).filter((p) => p.length > 0)
}

interface Draft {
  item: ExtractedItem
  /** Frase da qual veio (para a evidência). */
  sentence: string
  hasTime: boolean
  summaryParts: string[]
  /** Permite anexar a frase seguinte sem data (preparativos). */
  open: boolean
  /** Veio de uma lista sob cabeçalho. */
  isList?: boolean
  /** Item de um dia anterior: só frase de mudança pode ajustá-lo. */
  seeded?: boolean
}

function iso(date: string, time: string | null | undefined): string {
  return time ? `${date}T${time}:00` : date
}

export function extractLocally(
  rawText: string,
  now: Date,
  tz: string,
  opts: LocalOptions = {},
): Extraction {
  const today = localDate(now, tz)

  // Convite em linhas (uma informação por linha): vira um item só.
  if (!opts.chat && !opts.seed) {
    const invite = parseInvite(rawText.normalize('NFC').split(/\n+/), today)
    if (invite) return { actionable: true, transcript: null, items: [invite.item] }
  }

  const sentences = splitSentences(rawText, !!opts.chat)
  const drafts: Draft[] = []
  let last = null as Draft | null
  if (opts.seed) {
    const d = makeDraft({
      kind: opts.seed.kind,
      title: opts.seed.title,
      date: (opts.seed.start ?? opts.seed.due)?.slice(0, 10) ?? null,
      time: (opts.seed.start ?? opts.seed.due)?.includes('T')
        ? (opts.seed.start ?? opts.seed.due)!.slice(11, 16)
        : null,
      endTime: opts.seed.end?.slice(11, 16) ?? null,
      location: opts.seed.location,
      assignee: opts.seed.assignee_hint,
      sentence: opts.seed.evidence,
      confidence: opts.seed.confidence,
    })
    d.item.summary = opts.seed.summary
    d.open = false
    d.seeded = true
    drafts.push(d)
    last = d
  }

  const units = sentences.flatMap((s) =>
    s.list || s.locationLine
      ? [s]
      : explode(s.text.normalize('NFC'), today).map((text) => ({ ...s, text })),
  )

  for (const s of units) {
    const original = s.text
    const folded = fold(original)

    // Linha de local: completa o item anterior.
    if (s.locationLine) {
      // O local de um convite vale para os itens dele que ainda não têm local.
      for (const d of drafts) {
        if (d.seeded || d.item.location) continue
        d.item.location = s.locationLine
        d.item.missing = d.item.missing.filter((m) => m !== 'where')
      }
      continue
    }

    // Lista: o cabeçalho é o título e os itens vão para o resumo (a frase seguinte pode dar o prazo).
    if (s.list) {
      const draft = makeDraft({
        kind: 'task',
        title: tidyTitle(original),
        date: null,
        time: null,
        endTime: null,
        location: null,
        assignee: null,
        sentence: [original, ...s.list].join('; '),
        confidence: 0.6,
      })
      draft.summaryParts.push(s.list.map((i) => i.replace(BULLET, '')).join(', '))
      draft.isList = true
      drafts.push(draft)
      last = draft
      continue
    }
    if (
      PROMO.test(folded) ||
      INJECTION.test(folded) ||
      SOCIAL.test(folded) ||
      CANCEL.test(folded)
    ) {
      last = null
      continue
    }

    const dates = findDates(original, today)
    const times = findTimes(original)
    const abbr = findWeekdayAbbr(original)
    const hasPayment = PAYMENT.test(folded)
    const hasAuth = AUTH.test(folded)
    const hasDeadlineNoun = DEADLINE_NOUN.test(folded)
    const hasTask = TASK_VERB.test(folded)
    const hasEvent = EVENT_NOUN.test(folded)
    const change = CHANGE.test(folded)
    const first = folded.replace(GREETING, '').match(/^[a-z]{4,}/)?.[0] ?? ''
    const startsWithInfinitive = /(ar|er|ir)$/.test(first) && !NOT_VERBS.test(first)
    const cue =
      hasPayment || hasAuth || hasDeadlineNoun || hasTask || hasEvent || startsWithInfinitive

    // Frase no passado ("a reunião foi dia 03/11"): não vira compromisso.
    if (PAST.test(folded) && !change && !hasTask) {
      last = null
      continue
    }

    // Mudança de data/hora ("passou de quinta para sexta às 15h"): vale a última citada.
    const date = (change ? dates[dates.length - 1] : dates[0]) ?? null
    const time = (change ? times[times.length - 1] : times[0]) ?? null

    // --- Frase só com hora: ajusta o item anterior ("passou para as 19h", "chego às 19h").
    if (!date && time && last && (change || (!last.hasTime && !last.seeded))) {
      const d = last.item.start?.slice(0, 10) ?? last.item.due?.slice(0, 10)
      if (d && (change || !cue || hasTask)) {
        if (last.item.start) last.item.start = iso(d, time.time)
        else last.item.due = iso(d, time.time)
        if (time.endTime && last.item.start) last.item.end = iso(d, time.endTime)
        last.item.all_day = false
        last.hasTime = true
        last.item.missing = last.item.missing.filter((m) => m !== 'when')
        // "…chegar às 19h no bar do Zé": a mesma frase pode trazer também o local.
        const here = findLocation(original, folded)
        if (here && !last.item.location && !last.seeded) {
          last.item.location = here.text
          last.item.missing = last.item.missing.filter((m) => m !== 'where')
        }
        continue
      }
    }

    // --- Frase só com o local ("A festa será no Buffet Alegria"): completa o item anterior.
    if (!date && !time && last?.open && !last.seeded && !last.item.location && !change) {
      const here = findLocation(original, folded)
      if (here && !TASK_VERB.test(folded)) {
        last.item.location = here.text
        last.item.missing = last.item.missing.filter((m) => m !== 'where')
        continue
      }
    }

    // --- Prazo logo depois de uma lista ("Precisa estar na mochila até segunda"): é da lista.
    if (
      date &&
      last?.isList &&
      !last.item.due &&
      DEADLINE_BEFORE.test(folded.slice(0, date.start)) &&
      !EVENT_NOUN.test(folded)
    ) {
      last.item.due = iso(date.date, time?.time)
      last.item.all_day = !time
      last.item.missing = last.item.missing.filter((m) => m !== 'when')
      last.item.confidence = Math.max(last.item.confidence, 0.72)
      continue
    }

    // --- Frase sem data: preparativos do item anterior, ou tarefa avulsa.
    if (!date) {
      // "A reunião passou para as 20h" sem item anterior para ajustar: não há o que criar.
      if (change) {
        last = null
        continue
      }
      if (!cue) {
        last = last?.open ? last : null
        continue
      }
      if (last?.open && (hasTask || hasPayment || hasAuth || hasEvent || startsWithInfinitive)) {
        last.summaryParts.push(cleanSentence(original))
        continue
      }
      if (hasEvent && time && !hasTask && !hasPayment) {
        const loc = findLocation(original, folded)
        const spans: Span[] = [
          ...times.map((t) => ({ start: t.start, end: t.end })),
          ...(loc ? [loc.span] : []),
        ]
        const draft = makeDraft({
          kind: 'event',
          title: titleFrom(original, spans, folded),
          date: null,
          time: null,
          endTime: null,
          location: loc?.text ?? null,
          assignee: findAssignee(original),
          sentence: original,
          confidence: 0.4,
        })
        draft.summaryParts.push(`às ${time.time}`)
        drafts.push(draft)
        last = draft
        continue
      }
      if ((hasTask || startsWithInfinitive) && !hasPayment) {
        const loc = findLocation(original, folded)
        const assignee = findAssignee(original)
        const spans: Span[] = loc ? [loc.span] : []
        const draft = makeDraft({
          kind: 'task',
          title: titleFrom(original, spans, folded),
          date: null,
          time: null,
          endTime: null,
          location: loc?.text ?? null,
          assignee,
          sentence: original,
          confidence: 0.55,
        })
        drafts.push(draft)
        last = draft
      }
      continue
    }

    // --- Frase com data.
    const loc = findLocation(original, folded)
    const assignee = findAssignee(original)
    const before = folded.slice(0, date.start)
    const deadlineMarker = DEADLINE_BEFORE.test(before)
    const asDue = deadlineMarker || hasDeadlineNoun || /\bvence\b/.test(folded)

    // Sem nenhuma pista de compromisso, uma data solta não vira item.
    if (!cue && !time) {
      last = null
      continue
    }

    let kind: ExtractedItem['kind']
    if (hasPayment && (asDue || !hasEvent || PAY_VERB.test(folded))) kind = 'payment'
    else if (hasAuth && !hasEvent) kind = 'authorization'
    else if (hasEvent && !deadlineMarker) kind = 'event'
    else if (asDue) kind = hasTask ? 'task' : 'deadline'
    else if (time || hasEvent) kind = 'event'
    else kind = hasTask ? 'task' : 'event'

    const spans: Span[] = [
      ...dates.map((d) => ({ start: d.start, end: d.end })),
      ...times.map((t) => ({ start: t.start, end: t.end })),
      ...abbr,
      ...(loc ? [loc.span] : []),
    ]
    const useTime = kind === 'event' || asDue ? time : null
    const draft = makeDraft({
      kind,
      title: titleFrom(original, spans, folded),
      date: date.date,
      time: useTime?.time ?? null,
      endTime: kind === 'event' ? (useTime?.endTime ?? null) : null,
      location: loc?.text ?? null,
      assignee,
      sentence: original,
      confidence: confidenceFor(kind, !!useTime, !!loc, date),
    })
    drafts.push(draft)
    last = draft
  }

  const items = drafts.map(finish)
  return { actionable: items.length > 0, transcript: null, items }
}

// ---------------------------------------------------------------------------- montagem

function cleanSentence(s: string): string {
  return s
    .replace(/\s+/g, ' ')
    .replace(/^[\s,.;:!?-]+|[\s,;:-]+$/g, '')
    .trim()
}

function confidenceFor(kind: string, hasTime: boolean, hasLoc: boolean, date: DateHit): number {
  let c = 0.62
  if (date.kind === 'numeric' || date.kind === 'named') c += 0.12
  else if (date.kind === 'relative' || date.kind === 'weekday') c += 0.07
  if (hasTime) c += 0.1
  if (kind === 'event' && hasLoc) c += 0.05
  return Math.min(0.92, c)
}

function titleFrom(original: string, spans: Span[], folded: string): string {
  // Se há "Assunto: texto", o assunto vira contexto e o título sai do texto.
  const colon = original.indexOf(':')
  const hasColonLead = colon > 0 && colon < original.length - 8 && colon < 60
  const cut = cutSpans(original, spans).replace(WEEKDAY_WORDS, '\u0001')
  void folded
  const body = hasColonLead ? cut.slice(cut.indexOf(':') + 1) : cut
  // Escolhe o trecho (entre os recortes) que contém a pista do item.
  const segments = body
    .split('\u0001')
    .map((p) => p.trim())
    .filter((p) => p.length > 1)
  const pick =
    segments.find((p) => {
      const f = fold(p)
      return (
        EVENT_NOUN.test(f) ||
        PAYMENT.test(f) ||
        TASK_VERB.test(f) ||
        AUTH.test(f) ||
        DEADLINE_NOUN.test(f)
      )
    }) ??
    segments[0] ??
    body
  let t = stripPersonalFrame(
    pick
      .replace(/[\p{Extended_Pictographic}\uFE0F\u200d]/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(GREETING, '')
      .replace(LEAD_IN, '')
      .trim(),
  )
  // Orações com verbo no meio ("A reunião com o professor é"): fica só o sujeito.
  t = t.replace(/\s+(?:é|eh|vence|será|sera|fica|acontece|ocorre|começa|comeca)\b.*$/i, '')
  const title = tidyTitle(t)
  return title || 'Compromisso'
}

function makeDraft(p: {
  kind: ExtractedItem['kind']
  title: string
  date: string | null
  time: string | null
  endTime: string | null
  location: string | null
  assignee: string | null
  sentence: string
  confidence: number
}): Draft {
  const dated = p.date !== null
  const allDay = dated && !p.time
  const when = dated ? iso(p.date!, p.time) : null
  const isEvent = p.kind === 'event'
  const missing: ExtractedItem['missing'] = []
  if (!dated) missing.push('when')
  if (isEvent && !p.location) missing.push('where')
  return {
    item: {
      kind: p.kind,
      title: p.title,
      summary: null,
      start: isEvent ? when : null,
      end: isEvent && p.date && p.endTime ? iso(p.date, p.endTime) : null,
      all_day: allDay,
      due: !isEvent ? when : null,
      location: p.location,
      assignee_hint: p.assignee,
      missing,
      confidence: p.confidence,
      evidence: p.sentence.slice(0, 300),
    },
    sentence: p.sentence,
    hasTime: !!p.time,
    summaryParts: [],
    open: true,
  }
}

function finish(d: Draft): ExtractedItem {
  const summary = d.summaryParts.join(' ').replace(/\s+/g, ' ').trim()
  return { ...d.item, summary: summary ? summary.slice(0, 160) : d.item.summary }
}

// ------------------------------------------------------------------------ apoio externo

/** "hoje" no fuso, para quem precisa do mesmo calendário das regras. */
export function todayFor(now: Date, tz: string): string {
  return localDate(now, tz)
}

export { addDays, findDates, findTimes }
export type { DateHit, TimeHit }
