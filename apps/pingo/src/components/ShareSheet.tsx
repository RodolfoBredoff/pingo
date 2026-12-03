import { CalendarPlus, Copy, ShareNetwork, WhatsappLogo } from '@phosphor-icons/react'
import { motion } from 'motion/react'
import { useEffect, useState } from 'react'
import type { CalendarEventData } from '@pingo/core'
import {
  addToCalendar,
  calendarEventOf,
  copyText,
  shareSystem,
  shareTextFor,
  shareWhatsApp,
} from '../app/controller'
import { setApp, useApp } from '../app/store'
import { springBouncy } from '../lib/motion'
import { Sheet } from './Sheet'

/**
 * Folha de compartilhar (R14.3). Mostra o texto exatamente como vai sair e deixa o dono escolher:
 * menu do sistema, WhatsApp direto ou copiar. O Pingo não envia nada sozinho.
 */
export function ShareSheet() {
  const itemId = useApp((s) => s.shareItemId)
  // O texto é guardado junto do id a que pertence: ao trocar de item, o antigo deixa de valer.
  const [loaded, setLoaded] = useState<{
    id: string
    text: string | null
    event: CalendarEventData | null
  } | null>(null)
  const text = loaded && loaded.id === itemId ? loaded.text : null
  const event = loaded && loaded.id === itemId ? loaded.event : null

  useEffect(() => {
    if (!itemId) return
    let alive = true
    void Promise.all([shareTextFor(itemId), calendarEventOf(itemId)]).then(
      ([t, e]) => alive && setLoaded({ id: itemId, text: t, event: e }),
    )
    return () => {
      alive = false
    }
  }, [itemId])

  const close = () => setApp({ shareItemId: null })

  const act = (fn: (t: string) => Promise<void>) => async () => {
    if (!text) return
    await fn(text)
    close()
  }

  return (
    <Sheet open={itemId !== null} title="Compartilhar" onClose={close}>
      <p className="mb-2 font-serif text-[14px] italic text-ink/60">
        Assim o texto vai sair. Você escolhe para quem enviar.
      </p>
      <pre className="mb-4 max-h-[34vh] overflow-y-auto whitespace-pre-wrap rounded-2xl border border-line bg-surface-2/60 p-3.5 font-sans text-[14px] leading-snug">
        {text ?? 'Montando o texto…'}
      </pre>
      <div className="grid gap-2">
        {event && (
          <Action
            Icon={CalendarPlus}
            label="Adicionar ao calendário"
            primary
            onClick={async () => {
              await addToCalendar(event)
              close()
            }}
          />
        )}
        <Action
          Icon={WhatsappLogo}
          label="Enviar pelo WhatsApp"
          primary={!event}
          disabled={!text}
          onClick={act(shareWhatsApp)}
        />
        <Action
          Icon={ShareNetwork}
          label="Compartilhar…"
          disabled={!text}
          onClick={act(shareSystem)}
        />
        <Action Icon={Copy} label="Copiar texto" disabled={!text} onClick={act(copyText)} />
      </div>
    </Sheet>
  )
}

function Action({
  Icon,
  label,
  primary,
  disabled,
  onClick,
}: {
  Icon: typeof Copy
  label: string
  primary?: boolean
  disabled?: boolean
  onClick: () => void
}) {
  return (
    <motion.button
      onClick={onClick}
      disabled={disabled}
      whileTap={{ scale: 0.97 }}
      transition={springBouncy}
      className={
        'flex h-12 items-center justify-center gap-2 rounded-2xl font-semibold disabled:opacity-40 ' +
        (primary ? 'bg-ink text-bg' : 'border border-ink/15')
      }
    >
      <Icon weight="bold" className="size-5" />
      {label}
    </motion.button>
  )
}
