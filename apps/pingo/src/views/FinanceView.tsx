import {
  ArrowsClockwise,
  CaretLeft,
  CaretRight,
  Eye,
  EyeSlash,
  Plugs,
  WarningCircle,
} from '@phosphor-icons/react'
import { motion } from 'motion/react'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import {
  consentState,
  formatBRL,
  localDate,
  monthsIn,
  overviewOf,
  summarizeMonth,
  type Group,
} from '@pingo/core'
import {
  ensureFresh,
  financeErrorText,
  setFinanceHidden,
  setSecureScreen,
  syncNow,
} from '../app/finance'
import { goTab, useApp } from '../app/store'
import { spring, springBouncy } from '../lib/motion'

const MONTHS = [
  'janeiro',
  'fevereiro',
  'março',
  'abril',
  'maio',
  'junho',
  'julho',
  'agosto',
  'setembro',
  'outubro',
  'novembro',
  'dezembro',
]
const BAR_COLORS = ['bg-primary', 'bg-sun', 'bg-mint', 'bg-sky', 'bg-berry']

const monthLabel = (ym: string) => {
  const [y, m] = ym.split('-').map(Number)
  return `${MONTHS[(m ?? 1) - 1]} de ${y}`
}

const shiftMonth = (ym: string, delta: number) => {
  const [y, m] = ym.split('-').map(Number)
  const idx = y! * 12 + (m! - 1) + delta
  return `${Math.floor(idx / 12)}-${String((idx % 12) + 1).padStart(2, '0')}`
}

function ago(iso: string | null, now: Date): string {
  if (!iso) return 'ainda não atualizado'
  const min = Math.max(0, Math.round((now.getTime() - Date.parse(iso)) / 60_000))
  if (min < 1) return 'atualizado agora'
  if (min < 60) return `atualizado há ${min} min`
  const h = Math.round(min / 60)
  if (h < 36) return `atualizado há ${h} h`
  return `atualizado há ${Math.round(h / 24)} dias`
}

export default function FinanceView() {
  const f = useApp((s) => s.finance)
  const tz = useMemo(
    () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/Sao_Paulo',
    [],
  )
  const currentMonth = localDate(new Date(), tz).slice(0, 7)
  const [month, setMonth] = useState(currentMonth)

  // Tela protegida enquanto esta aba está aberta; atualiza sozinho se a leitura está velha.
  useEffect(() => {
    setSecureScreen(true)
    void ensureFresh()
    return () => setSecureScreen(false)
  }, [])

  const summary = useMemo(() => summarizeMonth(f.txs, month), [f.txs, month])
  const overview = useMemo(() => overviewOf(f.accounts), [f.accounts])
  const available = useMemo(() => monthsIn(f.txs), [f.txs])
  const oldest = available[0] ?? currentMonth
  const consent = consentState(f.consentExpiresAt, new Date())
  const money = (cents: number) => (f.hidden ? 'R$ ••••' : formatBRL(cents))

  const groups = useMemo(
    () =>
      (Object.entries(summary.byGroup) as [Group, number][])
        .filter(([, v]) => v > 0)
        .sort((a, b) => b[1] - a[1]),
    [summary],
  )
  const hasData = f.accounts.length > 0 || f.txs.length > 0

  return (
    <div className="scroll-soft h-full overflow-y-auto px-4 pb-6">
      <div className="flex items-end justify-between px-1 pt-2 pb-4">
        <div>
          <h2 className="stretch-title text-[34px] leading-none">finanças</h2>
          <p className="mt-1 font-serif text-[14px] italic text-ink/60">
            só leitura, só neste aparelho
          </p>
        </div>
        <button
          aria-label={f.hidden ? 'Mostrar valores' : 'Esconder valores'}
          aria-pressed={f.hidden}
          onClick={() => void setFinanceHidden(!f.hidden)}
          className="grid size-10 place-items-center rounded-full border border-line bg-surface/70"
        >
          {f.hidden ? (
            <EyeSlash weight="duotone" className="size-5" />
          ) : (
            <Eye weight="duotone" className="size-5" />
          )}
        </button>
      </div>

      {f.loaded && !f.hasCredentials && (
        <Card>
          <div className="flex items-start gap-3">
            <Plugs weight="duotone" className="mt-0.5 size-6 shrink-0 text-primary" />
            <div className="min-w-0">
              <h3 className="font-display text-[18px] font-bold leading-tight">
                Conectar o Meu Pluggy
              </h3>
              <p className="mt-1 text-[13px] text-ink/65">
                Falta digitar o Client ID, o Client Secret e o itemId em Ajustes. Eles ficam no
                cofre do aparelho e o Pingo só lê (nunca paga nem transfere).
              </p>
              <button
                onClick={() => goTab('settings')}
                className="mt-3 rounded-full bg-ink px-4 py-2 text-sm font-semibold text-bg"
              >
                Abrir Ajustes
              </button>
            </div>
          </div>
        </Card>
      )}

      {f.hasCredentials && consent.state === 'expiring' && (
        <Notice tone="warn">
          A autorização do Meu Pluggy vence em {consent.days} {consent.days === 1 ? 'dia' : 'dias'}.
          Renove no Meu Pluggy para não perder a leitura.
        </Notice>
      )}
      {f.hasCredentials && consent.state === 'expired' && (
        <Notice tone="error">{financeErrorText('consent')}</Notice>
      )}
      {f.hasCredentials && f.error && (
        <Notice tone="error">
          {f.error === 'item' && consent.state === 'expired'
            ? financeErrorText('consent')
            : f.error === 'item' && f.itemStatus && f.itemStatus !== 'UPDATED'
              ? 'O banco pediu para reconectar a conta no Meu Pluggy. Os números abaixo são da última leitura.'
              : financeErrorText(f.error)}
          {hasData ? ' Os números abaixo são da última leitura.' : ''}
        </Notice>
      )}

      {f.hasCredentials && !hasData && !f.error && (
        <Card>
          <p className="text-sm text-ink/65">
            {f.syncing
              ? 'Lendo suas contas no Meu Pluggy…'
              : 'Nada lido ainda. Toque em Atualizar.'}
          </p>
        </Card>
      )}

      {hasData && (
        <>
          <Card title="Saldos">
            <Row label="Contas" value={money(overview.accountsCents)} strong />
            {overview.hasCard && (
              <div className="mt-3">
                <Row
                  label="Cartão: limite usado"
                  value={overview.cardLimitKnown ? money(overview.cardUsedCents) : '—'}
                />
                {overview.cardLimitKnown && overview.cardLimitCents > 0 && (
                  <>
                    <Bar
                      pct={(overview.cardUsedCents / overview.cardLimitCents) * 100}
                      color={
                        overview.cardUsedCents / overview.cardLimitCents > 0.85
                          ? 'bg-primary'
                          : overview.cardUsedCents / overview.cardLimitCents > 0.6
                            ? 'bg-sun'
                            : 'bg-mint'
                      }
                    />
                    <p className="mt-1 text-[12px] text-ink/55">
                      Disponível {money(overview.cardAvailableCents)} de{' '}
                      {money(overview.cardLimitCents)}
                    </p>
                  </>
                )}
              </div>
            )}
          </Card>

          <Card>
            <div className="mb-3 flex items-center justify-between">
              <button
                aria-label="Mês anterior"
                disabled={month <= oldest}
                onClick={() => setMonth(shiftMonth(month, -1))}
                className="grid size-9 place-items-center rounded-full border border-line disabled:opacity-30"
              >
                <CaretLeft className="size-4" />
              </button>
              <h3 className="font-display text-[18px] font-bold capitalize">{monthLabel(month)}</h3>
              <button
                aria-label="Próximo mês"
                disabled={month >= currentMonth}
                onClick={() => setMonth(shiftMonth(month, 1))}
                className="grid size-9 place-items-center rounded-full border border-line disabled:opacity-30"
              >
                <CaretRight className="size-4" />
              </button>
            </div>
            <Row label="Entrou" value={money(summary.incomeCents)} />
            <Bar
              pct={flowPct(summary.incomeCents, summary.incomeCents, summary.spendingCents)}
              color="bg-mint"
            />
            <div className="mt-3" />
            <Row label="Saiu" value={money(summary.spendingCents)} />
            <Bar
              pct={flowPct(summary.spendingCents, summary.incomeCents, summary.spendingCents)}
              color="bg-primary"
            />
            <div className="mt-4 flex items-baseline justify-between border-t border-line pt-3">
              <span className="text-sm font-semibold">Resultado do mês</span>
              <span
                className={
                  'font-mono text-[15px] font-semibold tabular-nums ' +
                  (summary.incomeCents - summary.spendingCents < 0 ? 'text-primary' : 'text-ink')
                }
              >
                {money(summary.incomeCents - summary.spendingCents)}
              </span>
            </div>
            {summary.pendingCents > 0 && (
              <p className="mt-2 text-[12px] text-ink/55">
                Inclui {money(summary.pendingCents)} em compras do cartão ainda não confirmadas pelo
                banco.
              </p>
            )}
            {summary.investmentCents > 0 && (
              <p className="mt-1 text-[12px] text-ink/55">
                Rendimentos e resgates ({money(summary.investmentCents)}) não entram como renda nem
                gasto.
              </p>
            )}
          </Card>

          <Card title="Gastos por categoria">
            {groups.length === 0 ? (
              <p className="text-sm text-ink/60">Sem gastos neste mês.</p>
            ) : (
              <ul className="grid gap-3">
                {groups.map(([name, cents], i) => (
                  <li key={name}>
                    <div className="flex items-baseline justify-between gap-3 text-[13px]">
                      <span className="min-w-0 truncate font-semibold">{name}</span>
                      <span className="shrink-0 font-mono tabular-nums text-ink/70">
                        {money(cents)}
                        <span className="ml-2 text-ink/45">
                          {Math.round((cents / Math.max(1, summary.spendingCents)) * 100)}%
                        </span>
                      </span>
                    </div>
                    <Bar
                      pct={(cents / Math.max(1, groups[0]![1])) * 100}
                      color={BAR_COLORS[i % BAR_COLORS.length]!}
                    />
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </>
      )}

      {f.hasCredentials && (
        <div className="mt-1 flex items-center justify-between gap-3 px-1">
          <span className="text-[12px] text-ink/55">{ago(f.lastSyncAt, new Date())}</span>
          <button
            disabled={f.syncing}
            onClick={() => void syncNow()}
            className="flex items-center gap-1.5 rounded-full border border-ink/15 px-4 py-2 text-sm font-semibold disabled:opacity-50"
          >
            <ArrowsClockwise
              weight="bold"
              className={'size-4 ' + (f.syncing ? 'animate-spin' : '')}
            />
            {f.syncing ? 'Atualizando…' : 'Atualizar'}
          </button>
        </div>
      )}

      <p className="mt-5 px-1 text-center text-[11.5px] text-ink/50">
        Informativo, não é consultoria financeira. Confira no app do banco.
      </p>
    </div>
  )
}

/** Barras de entrada e saída na mesma escala: a maior ocupa tudo. */
function flowPct(value: number, a: number, b: number): number {
  const max = Math.max(a, b, 1)
  return (value / max) * 100
}

function Card({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <motion.section
      initial={{ opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0 }}
      transition={spring}
      className="mb-3 rounded-[26px] border border-line bg-surface p-4 shadow-card"
    >
      {title && <h3 className="mb-3 font-display text-[18px] font-bold leading-tight">{title}</h3>}
      {children}
    </motion.section>
  )
}

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <span className="text-[13px] font-semibold text-ink/75">{label}</span>
      <span
        className={
          'font-mono tabular-nums ' +
          (strong ? 'text-[20px] font-semibold' : 'text-[15px] font-semibold')
        }
      >
        {value}
      </span>
    </div>
  )
}

function Bar({ pct, color }: { pct: number; color: string }) {
  return (
    <div className="mt-1.5 h-2.5 overflow-hidden rounded-full bg-ink/10">
      <motion.div
        initial={{ width: 0 }}
        animate={{ width: `${Math.max(0, Math.min(100, pct))}%` }}
        transition={springBouncy}
        className={'h-full rounded-full ' + color}
      />
    </div>
  )
}

function Notice({ tone, children }: { tone: 'warn' | 'error'; children: ReactNode }) {
  return (
    <div
      role="status"
      className={
        'mb-3 flex items-start gap-2 rounded-2xl px-3.5 py-3 text-[13px] ' +
        (tone === 'error' ? 'bg-primary/12 text-ink' : 'bg-sun/30 text-ink')
      }
    >
      <WarningCircle
        weight="fill"
        className={'mt-0.5 size-5 shrink-0 ' + (tone === 'error' ? 'text-primary' : 'text-ink/70')}
      />
      <span>{children}</span>
    </div>
  )
}
