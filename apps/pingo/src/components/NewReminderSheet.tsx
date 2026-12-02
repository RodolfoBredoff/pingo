import { motion } from 'motion/react'
import { useId, useState, type ReactNode } from 'react'
import {
  MANUAL_LIMITS,
  describeDefaultReminder,
  localDate,
  type ManualField,
  type ManualKind,
  type ManualReminderPreset,
} from '@pingo/core'
import { createReminder, ownerTz, virtualNow } from '../app/controller'
import { goTab, setApp, useApp } from '../app/store'
import { KIND_META } from '../lib/kinds'
import { haptic, springBouncy } from '../lib/motion'
import { Sheet } from './Sheet'

const KINDS: ManualKind[] = ['event', 'deadline', 'task']

const PRESETS: { id: ManualReminderPreset; label: string }[] = [
  { id: 'default', label: 'Padrão' },
  { id: 'at_time', label: 'No horário' },
  { id: '1h_before', label: '1 h antes' },
  { id: '1d_before', label: '1 dia antes' },
  { id: 'none', label: 'Não avisar' },
]

interface Form {
  kind: ManualKind
  title: string
  date: string
  time: string
  endTime: string
  location: string
  summary: string
  assignee: string
  reminder: ManualReminderPreset
}

const empty = (): Form => ({
  kind: 'event',
  title: '',
  date: localDate(virtualNow(), ownerTz()),
  time: '',
  endTime: '',
  location: '',
  summary: '',
  assignee: '',
  reminder: 'default',
})

/**
 * "Novo lembrete" (R14.1): cria um item sem mensagem de origem. Salvar é a ação do dono, então o
 * item já entra na agenda confirmado. Sem IA, sem custo, funciona sem internet.
 */
export function NewReminderSheet() {
  const open = useApp((s) => s.newReminderOpen)
  const close = () => setApp({ newReminderOpen: false })
  return (
    <Sheet open={open} title="Novo lembrete" onClose={close}>
      {/* O formulário só existe enquanto a folha está aberta: cada abertura começa do zero. */}
      <ReminderForm onDone={close} />
    </Sheet>
  )
}

function ReminderForm({ onDone }: { onDone: () => void }) {
  const contacts = useApp((s) => s.contacts)
  const [f, setF] = useState<Form>(empty)
  const [errors, setErrors] = useState<Partial<Record<ManualField, string>>>({})
  const [busy, setBusy] = useState(false)

  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF((cur) => ({ ...cur, [k]: v }))
  async function save() {
    if (busy) return
    setBusy(true)
    try {
      const r = await createReminder({
        kind: f.kind,
        title: f.title,
        summary: f.summary || null,
        date: f.date || null,
        time: f.time || null,
        endTime: f.kind === 'event' ? f.endTime || null : null,
        location: f.location || null,
        assigneeContactId: f.assignee || null,
        reminder: f.reminder,
      })
      if (!r.ok) {
        setErrors(r.errors)
        haptic(12)
        return
      }
      haptic(18)
      onDone()
      goTab('agenda')
    } finally {
      setBusy(false)
    }
  }

  const hasDate = !!f.date
  const hasTime = !!f.time

  return (
    <div className="grid gap-4">
      <div role="radiogroup" aria-label="Tipo" className="relative flex rounded-full bg-ink/8 p-1">
        {KINDS.map((k) => {
          const meta = KIND_META[k]
          const on = f.kind === k
          return (
            <button
              key={k}
              role="radio"
              aria-checked={on}
              onClick={() => set('kind', k)}
              className="relative flex flex-1 items-center justify-center gap-1.5 rounded-full py-2 text-[13px] font-semibold"
            >
              {on && (
                <motion.span
                  layoutId="manual-kind"
                  transition={springBouncy}
                  className="absolute inset-0 rounded-full bg-surface shadow-card"
                />
              )}
              <span className="relative flex items-center gap-1.5">
                <meta.Icon weight="fill" className="size-4" style={{ color: meta.color }} />
                {meta.label}
              </span>
            </button>
          )
        })}
      </div>

      <Field label="O que é?" error={errors.title}>
        {(id) => (
          <input
            id={id}
            value={f.title}
            onChange={(e) => set('title', e.target.value)}
            maxLength={MANUAL_LIMITS.title + 20}
            placeholder="Reunião de pais, pagar a escola…"
            autoComplete="off"
            className={INPUT}
          />
        )}
      </Field>

      <div className="grid grid-cols-2 gap-3">
        <Field label="Dia" error={errors.date}>
          {(id) => (
            <input
              id={id}
              type="date"
              value={f.date}
              onChange={(e) => set('date', e.target.value)}
              className={INPUT}
            />
          )}
        </Field>
        <Field label="Hora (opcional)" error={errors.time}>
          {(id) => (
            <input
              id={id}
              type="time"
              value={f.time}
              onChange={(e) => set('time', e.target.value)}
              className={INPUT}
            />
          )}
        </Field>
      </div>
      <p className="-mt-2 text-[12px] text-ink/55">Sem hora, vale o dia todo.</p>

      {f.kind === 'event' && hasTime && (
        <Field label="Termina às (opcional)" error={errors.endTime}>
          {(id) => (
            <input
              id={id}
              type="time"
              value={f.endTime}
              onChange={(e) => set('endTime', e.target.value)}
              className={INPUT}
            />
          )}
        </Field>
      )}

      <Field label="Onde (opcional)" error={errors.location}>
        {(id) => (
          <input
            id={id}
            value={f.location}
            onChange={(e) => set('location', e.target.value)}
            placeholder="Escola, sala 12"
            autoComplete="off"
            className={INPUT}
          />
        )}
      </Field>

      <Field label="Responsável" error={errors.assignee}>
        {(id) => (
          <select
            id={id}
            value={f.assignee}
            onChange={(e) => set('assignee', e.target.value)}
            className={INPUT}
          >
            <option value="">Eu</option>
            {contacts.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        )}
      </Field>

      <Field label="Observação (opcional)" error={errors.summary}>
        {(id) => (
          <textarea
            id={id}
            value={f.summary}
            onChange={(e) => set('summary', e.target.value)}
            rows={2}
            placeholder="Levar a autorização assinada."
            className={INPUT + ' h-auto resize-none py-2'}
          />
        )}
      </Field>

      <div>
        <span className="mb-1.5 block text-[12.5px] font-semibold text-ink/65">Avisar</span>
        <div role="radiogroup" aria-label="Avisar" className="flex flex-wrap gap-1.5">
          {PRESETS.map((p) => (
            <button
              key={p.id}
              role="radio"
              aria-checked={f.reminder === p.id}
              onClick={() => set('reminder', p.id)}
              className={
                'rounded-full border px-3 py-1.5 text-[13px] font-semibold ' +
                (f.reminder === p.id ? 'border-ink bg-ink text-bg' : 'border-ink/15')
              }
            >
              {p.label}
            </button>
          ))}
        </div>
        <p className="mt-1.5 text-[12px] text-ink/55">
          {f.reminder === 'default'
            ? describeDefaultReminder(f.kind, hasDate, hasTime)
            : f.reminder === 'none'
              ? 'Entra na agenda, sem notificação.'
              : 'A hora do aviso é aproximada (alguns minutos).'}
        </p>
      </div>

      <motion.button
        onClick={() => void save()}
        disabled={busy}
        whileTap={{ scale: 0.97 }}
        transition={springBouncy}
        className="h-12 rounded-2xl bg-ink font-semibold text-bg disabled:opacity-50"
      >
        {busy ? 'Salvando…' : 'Salvar na agenda'}
      </motion.button>
    </div>
  )
}

const INPUT =
  'h-11 w-full rounded-2xl border border-line bg-surface-2/60 px-3 text-[15px] text-ink outline-none focus:border-primary'

function Field({
  label,
  error,
  children,
}: {
  label: string
  error?: string
  children: (id: string) => ReactNode
}) {
  const id = useId()
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-[12.5px] font-semibold text-ink/65">
        {label}
      </label>
      {children(id)}
      {error && (
        <p role="alert" className="mt-1 text-[12.5px] font-semibold text-primary">
          {error}
        </p>
      )}
    </div>
  )
}
