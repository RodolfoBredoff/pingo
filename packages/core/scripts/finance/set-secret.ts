// Grava as credenciais do Meu Pluggy no Keychain do Mac, com entrada oculta (R15.2).
// Uso:
//   pnpm finance:set-secret            # pede Client ID, Client Secret e itemId(s), sem eco
//   pnpm finance:set-secret --status   # mostra o que está guardado (só tamanhos, nunca os valores)
//   pnpm finance:set-secret --clear    # apaga tudo do Keychain
// Os valores nunca vão em argumento, arquivo, log nem conversa.
import { ACCOUNTS, deleteSecret, getSecret, readHidden, setSecret, validate } from './keychain'

const args = process.argv.slice(2)

if (args.includes('--clear')) {
  for (const a of ACCOUNTS) deleteSecret(a)
  console.log('✅ Credenciais do Meu Pluggy removidas do Keychain.')
  process.exit(0)
}

if (args.includes('--status')) {
  for (const a of ACCOUNTS) {
    const v = getSecret(a)
    const extra =
      a === 'pluggy_item_ids' && v ? ` (${v.split(',').filter(Boolean).length} conexão(ões))` : ''
    console.log(
      `${v ? '✅' : '—'} ${a}${v ? `: ${v.length} caracteres${extra}` : ': não guardado'}`,
    )
  }
  process.exit(0)
}

console.log(
  'Cole cada valor e tecle Enter. Nada aparece na tela e nada é gravado fora do Keychain.\n' +
    'Onde achar: Dashboard da Pluggy → Aplicações (Client ID e Client Secret) e a página Demo\n' +
    '(itemId de cada banco). O Client Secret só aparece uma vez: se perdeu, gere outro.\n',
)

const prompts: [(typeof ACCOUNTS)[number], string][] = [
  ['pluggy_client_id', 'Client ID: '],
  ['pluggy_client_secret', 'Client Secret: '],
  ['pluggy_item_ids', 'itemId(s) (separe por vírgula se forem vários): '],
]
for (const [account, prompt] of prompts) {
  const raw = await readHidden(prompt)
  const value = account === 'pluggy_item_ids' ? raw.replace(/\s+/g, '') : raw
  if (!value) {
    console.log(`— ${account}: vazio, mantive o que já estava guardado.`)
    continue
  }
  if (!validate(value)) {
    console.error(
      `❌ ${account}: formato inesperado (use só letras, números, hífen, vírgula). Nada gravado.`,
    )
    process.exit(1)
  }
  await setSecret(account, value)
  const extra =
    account === 'pluggy_item_ids'
      ? ` (${value.split(',').filter(Boolean).length} conexão(ões))`
      : ''
  console.log(`✅ ${account}: ${value.length} caracteres gravados${extra}`)
}
console.log('\nPróximo passo: pnpm finance:probe')
