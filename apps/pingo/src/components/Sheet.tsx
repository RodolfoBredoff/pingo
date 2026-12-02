import { X } from '@phosphor-icons/react'
import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useId, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { spring } from '../lib/motion'

interface Props {
  open: boolean
  title: string
  onClose: () => void
  children: ReactNode
}

/** Folha que sobe da base da tela. Fecha com Esc, tocando fora ou no X. */
export function Sheet({ open, title, onClose, children }: Props) {
  const titleId = useId()

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0, transition: { duration: 0.14 } }}
          onClick={onClose}
          className="fixed inset-0 z-50 flex items-end justify-center bg-ink/40 backdrop-blur-[2px]"
        >
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            initial={{ y: '100%' }}
            animate={{ y: 0 }}
            exit={{ y: '100%', transition: { duration: 0.18 } }}
            transition={spring}
            onClick={(e) => e.stopPropagation()}
            className="scroll-soft flex max-h-[92%] w-full max-w-[470px] flex-col overflow-y-auto rounded-t-[28px] border border-b-0 border-line bg-surface p-5 shadow-pop"
          >
            <div className="mb-3 flex items-center gap-3">
              <h2 id={titleId} className="stretch-title flex-1 text-[24px] leading-none">
                {title}
              </h2>
              <button
                onClick={onClose}
                aria-label="Fechar"
                className="grid size-10 place-items-center rounded-full bg-ink/8"
              >
                <X weight="bold" className="size-5" />
              </button>
            </div>
            {children}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  )
}
