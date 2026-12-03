// Nota do extrator por regras (sem IA, sem rede, sem custo) no conjunto de referência.
// Só os casos de texto: imagem, PDF e áudio exigem outros recursos (OCR, voz) e ficam de fora.
// Uso: pnpm --filter @pingo/core local:eval [--holdout] [--holdout2] [--holdout3] [--verbose] [--only id1,id2]
//   --holdout: casos novos escritos DEPOIS das regras, para medir de verdade (sem ajuste prévio).
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { cleanWhatsAppChat, extractLocally } from '../src'
import { evaluate, type Expectation } from './lib/evaluate'

const here = dirname(fileURLToPath(import.meta.url))

interface Fixture {
  id: string
  now?: string
  input: { text?: string; media?: unknown }
  expect: Expectation
  note?: string
  /** Título esperado do primeiro item (comparado sem acento e sem diferença de maiúsculas). */
  title?: string
}
const holdoutName = process.argv.includes('--holdout6')
  ? 'messages-holdout6'
  : process.argv.includes('--holdout5')
    ? 'messages-holdout5'
    : process.argv.includes('--holdout4')
      ? 'messages-holdout4'
      : process.argv.includes('--holdout3')
        ? 'messages-holdout3'
        : process.argv.includes('--holdout2')
          ? 'messages-holdout2'
          : process.argv.includes('--holdout')
            ? 'messages-holdout'
            : 'messages'
const file = JSON.parse(readFileSync(join(here, `../fixtures/${holdoutName}.json`), 'utf8')) as {
  defaultNow: string
  tz: string
  fixtures: Fixture[]
}

const args = process.argv.slice(2)
const verbose = args.includes('--verbose')
const onlyArg = args.indexOf('--only')
const only = onlyArg >= 0 ? (args[onlyArg + 1] ?? '').split(',') : null

const cases = file.fixtures.filter(
  (f) => f.input.text !== undefined && !f.input.media && (!only || only.includes(f.id)),
)

let pass = 0
const failed: string[] = []
for (const f of cases) {
  const chat = cleanWhatsAppChat(f.input.text!)
  const text = chat.isChat ? chat.text : f.input.text!
  const out = extractLocally(text, new Date(f.now ?? file.defaultNow), file.tz, {
    chat: chat.isChat,
  })
  const v = evaluate(out, f.expect, file.tz)
  if (f.title) {
    const norm = (t: string) =>
      t
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .trim()
    const got = out.items[0]?.title ?? ''
    if (norm(got) !== norm(f.title)) v.reasons.push(`título "${got}", esperado "${f.title}"`)
    if (norm(got) !== norm(f.title)) v.pass = false
  }
  if (v.pass) pass++
  else failed.push(f.id)
  console.log(`${v.pass ? '✅' : '❌'} ${f.id}${v.pass ? '' : `\n      ↳ ${v.reasons.join('; ')}`}`)
  if (verbose && !v.pass) console.log(JSON.stringify(out.items, null, 1))
}
console.log(`\nRegras: ${pass}/${cases.length} casos de texto (custo: US$ 0,00)`)
if (failed.length) console.log(`Falharam: ${failed.join(', ')}`)
