import { Eye, EyeSlash, Trash } from '@phosphor-icons/react'
import { useState } from 'react'
import { showToast, useApp } from '../app/store'
import { eraseFinanceData, financeErrorText, saveCredentials, syncNow } from '../app/finance'

const pill =
  'flex items-center gap-1.5 rounded-full px-4 py-2 text-sm font-semibold disabled:opacity-40'

/** Ajustes → Finanças (R15.2). Só existe no build pessoal; é carregada sob demanda. */
export default function FinanceSettings() {
  const f = useApp((s) => s.finance)
  const [clientId, setClientId] = useState('')
  const [clientSecret, setClientSecret] = useState('')
  const [itemIds, setItemIds] = useState('')
  const [show, setShow] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [armed, setArmed] = useState<'data' | 'all' | null>(null)

  const filled = clientId.trim() && clientSecret.trim() && itemIds.trim()

  async function save() {
    setBusy(true)
    setMessage(null)
    const r = await saveCredentials({ clientId, clientSecret, itemIds })
    setBusy(false)
    if (r.ok) {
      // O texto digitado não fica na tela nem na memória do componente.
      setClientId('')
      setClientSecret('')
      setItemIds('')
      showToast('Conectado. Finanças atualizadas.')
    } else {
      setMessage(r.message)
    }
  }

  function arm(kind: 'data' | 'all') {
    if (armed === kind) {
      setArmed(null)
      void (async () => {
        try {
          await eraseFinanceData({ credentials: kind === 'all' })
          showToast(
            kind === 'all' ? 'Dados e credenciais apagados.' : 'Dados financeiros apagados.',
          )
        } catch {
          showToast('Não consegui apagar os dados financeiros.', 'error')
        }
      })()
      return
    }
    setArmed(kind)
    setTimeout(() => setArmed(null), 3500)
  }

  const field = (label: string, value: string, set: (v: string) => void, placeholder: string) => (
    <label className="mb-2 block text-[12px] font-semibold text-ink/65">
      {label}
      <input
        type={show ? 'text' : 'password'}
        value={value}
        onChange={(e) => set(e.target.value)}
        placeholder={f.hasCredentials ? '•••••••• (já guardado)' : placeholder}
        autoComplete="off"
        autoCapitalize="off"
        spellCheck={false}
        className="mt-1 h-11 w-full rounded-2xl border border-line bg-surface-2/60 px-3 font-mono text-sm text-ink outline-none placeholder:text-ink/35"
      />
    </label>
  )

  return (
    <div>
      <p className="mb-3 text-[12.5px] text-ink/60">
        {f.hasCredentials
          ? 'Credenciais guardadas no cofre do aparelho. Para trocar, digite as três de novo.'
          : 'Digite aqui (nunca por conversa). O Pingo só lê suas contas; não paga nem transfere.'}
      </p>
      {field('Client ID', clientId, setClientId, 'Client ID do Meu Pluggy')}
      {field('Client Secret', clientSecret, setClientSecret, 'Client Secret')}
      {field('itemId (vários: separe por vírgula)', itemIds, setItemIds, 'ex.: 3f2a…-…')}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button
          disabled={!filled || busy}
          onClick={() => void save()}
          className={pill + ' bg-ink text-bg'}
        >
          {busy ? 'Testando…' : 'Salvar e testar'}
        </button>
        <button
          aria-label={show ? 'Esconder o que digitei' : 'Mostrar o que digitei'}
          onClick={() => setShow((v) => !v)}
          className="p-2 text-ink/60"
        >
          {show ? <EyeSlash className="size-5" /> : <Eye className="size-5" />}
        </button>
      </div>
      {message && <p className="mt-2 text-[12.5px] text-primary">{message}</p>}
      {f.hasCredentials && f.error && !message && (
        <p className="mt-2 text-[12.5px] text-primary">{financeErrorText(f.error)}</p>
      )}

      {f.hasCredentials && (
        <div className="mt-4 flex flex-wrap gap-2 border-t border-line pt-4">
          <button
            disabled={f.syncing}
            onClick={() => void syncNow()}
            className={pill + ' border border-ink/15'}
          >
            {f.syncing ? 'Atualizando…' : 'Atualizar agora'}
          </button>
          <button
            onClick={() => arm('data')}
            className={pill + ' border border-primary/40 text-primary'}
          >
            <Trash weight="duotone" className="size-4" />
            {armed === 'data' ? 'Tem certeza? Toque de novo' : 'Apagar dados financeiros'}
          </button>
          <button
            onClick={() => arm('all')}
            className={pill + ' border border-primary/40 text-primary'}
          >
            <Trash weight="duotone" className="size-4" />
            {armed === 'all' ? 'Tem certeza? Toque de novo' : 'Remover credenciais e dados'}
          </button>
        </div>
      )}
      <p className="mt-3 text-[11.5px] text-ink/50">
        Os dados financeiros ficam em um arquivo separado, fora do backup automático e da exportação
        do Pingo. A IA, se ligada, só recebe totais por categoria.
      </p>
    </div>
  )
}
