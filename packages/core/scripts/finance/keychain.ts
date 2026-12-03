// Cofre do protótipo F1 (Mac): Keychain do macOS pela ferramenta `security`.
// Os valores NUNCA aparecem em argumento de processo, histórico do terminal, arquivo ou log:
// entram por stdin (`security -i`) e saem por stdout (`-w`), sem eco na tela.
import { execFileSync, spawn } from 'node:child_process'

export const SERVICE = 'br.com.pingo.finance'
export const ACCOUNTS = ['pluggy_client_id', 'pluggy_client_secret', 'pluggy_item_ids'] as const
export type Account = (typeof ACCOUNTS)[number]

/** Só caracteres de identificadores e credenciais da Pluggy; barra injeção no `security -i`. */
const SAFE = /^[A-Za-z0-9_.,:-]{4,200}$/

export function validate(value: string): boolean {
  return SAFE.test(value)
}

export async function setSecret(account: Account, value: string): Promise<void> {
  if (!validate(value)) throw new Error('Valor com formato inesperado; nada foi gravado.')
  await new Promise<void>((resolve, reject) => {
    const p = spawn('security', ['-i'], { stdio: ['pipe', 'ignore', 'pipe'] })
    let err = ''
    p.stderr.on('data', (d: Buffer) => (err += d.toString()))
    p.on('close', (code) =>
      code === 0 && !/error|could not/i.test(err)
        ? resolve()
        : reject(new Error('O Keychain recusou a gravação.')),
    )
    p.stdin.write(`add-generic-password -U -a ${account} -s ${SERVICE} -w "${value}"\n`)
    p.stdin.end()
  })
}

export function getSecret(account: Account): string | null {
  try {
    return execFileSync('security', ['find-generic-password', '-a', account, '-s', SERVICE, '-w'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim()
  } catch {
    return null
  }
}

export function deleteSecret(account: Account): void {
  try {
    execFileSync('security', ['delete-generic-password', '-a', account, '-s', SERVICE], {
      stdio: 'ignore',
    })
  } catch {
    /* já não existia */
  }
}

/** Lê um valor sem eco. Precisa de terminal interativo. */
export async function readHidden(prompt: string): Promise<string> {
  if (!process.stdin.isTTY) throw new Error('Rode num terminal interativo (a entrada é oculta).')
  process.stdout.write(prompt)
  process.stdin.setRawMode(true)
  process.stdin.resume()
  process.stdin.setEncoding('utf8')
  return new Promise((resolve) => {
    let buf = ''
    const onData = (ch: string) => {
      for (const c of ch) {
        if (c === '\r' || c === '\n' || c === '\u0004') {
          process.stdin.setRawMode(false)
          process.stdin.pause()
          process.stdin.off('data', onData)
          process.stdout.write('\n')
          return resolve(buf.trim())
        }
        if (c === '\u0003') process.exit(130)
        if (c === '\u007f') buf = buf.slice(0, -1)
        else buf += c
      }
    }
    process.stdin.on('data', onData)
  })
}
