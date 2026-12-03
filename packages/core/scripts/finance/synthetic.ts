// Dados SINTÉTICOS no formato real que o probe do Meu Pluggy mostrou (03/12/2026). Nenhum valor
// aqui vem de conta de verdade. Serve de base para testar normalização, análises e recomendações.
import type { PluggyAccount, PluggyTransaction } from '../../src'

export const TODAY = '2026-12-20'
export const BANK: PluggyAccount = {
  id: 'acc-bank',
  type: 'BANK',
  subtype: 'CHECKING_ACCOUNT',
  balance: 5000,
}
export const CARD: PluggyAccount = {
  id: 'acc-card',
  type: 'CREDIT',
  subtype: 'CREDIT_CARD',
  balance: 8500,
  creditData: { creditLimit: 10000, availableCreditLimit: 1500 },
}

let seq = 0
const id = () => `tx-${++seq}`

/** Conta corrente: o `date` vem às ~05h UTC (hora de Brasília + 3 h); saída negativa. */
function bank(
  day: string,
  amount: number,
  type: 'CREDIT' | 'DEBIT',
  category: string,
  description: string,
  operationType: string,
  extra: Partial<PluggyTransaction> = {},
): PluggyTransaction {
  return {
    id: id(),
    description,
    descriptionRaw: description,
    amount: type === 'DEBIT' ? -Math.abs(amount) : Math.abs(amount),
    date: `${day}T05:30:00.000Z`,
    category,
    type,
    status: 'POSTED',
    operationType,
    merchant: null,
    creditCardMetadata: null,
    ...extra,
  }
}

/** Cartão: sinal INVERTIDO (compra DEBIT positiva, pagamento de fatura CREDIT negativo). */
function card(
  dateIso: string,
  amount: number,
  type: 'CREDIT' | 'DEBIT',
  category: string,
  description: string,
  extra: Partial<PluggyTransaction> = {},
): PluggyTransaction {
  return {
    id: id(),
    description,
    descriptionRaw: description,
    amount: type === 'DEBIT' ? Math.abs(amount) : -Math.abs(amount),
    date: dateIso,
    category,
    type,
    status: 'POSTED',
    operationType: type === 'CREDIT' ? 'PAGAMENTO_FATURA' : 'PAGAMENTO',
    merchant: null,
    creditCardMetadata: {},
    ...extra,
  }
}
const at = (day: string) => `${day}T03:00:00.000Z` // meia-noite de Brasília

export function syntheticPluggy(): Record<string, PluggyTransaction[]> {
  seq = 0
  const b: PluggyTransaction[] = []
  const c: PluggyTransaction[] = []

  // Rendimento diário (ruído que domina a conta real): 1/9 a 19/12.
  for (
    let d = new Date('2026-09-01T00:00:00Z');
    d <= new Date('2026-12-19T00:00:00Z');
    d = new Date(d.getTime() + 86_400_000)
  ) {
    b.push(
      bank(
        d.toISOString().slice(0, 10),
        3.5,
        'CREDIT',
        'Proceeds interests and dividends',
        'RESGATE RENDIMENTO',
        'RESGATE_APLIC_FINANCEIRA',
      ),
    )
  }

  for (const [m, last] of [
    ['09', 'Sep'],
    ['10', 'Oct'],
    ['11', 'Nov'],
    ['12', 'Dec'],
  ] as const) {
    void last
    const mm = `2026-${m}`
    // Renda: Pix recebido todo dia 5.
    b.push(bank(`${mm}-05`, 4200, 'CREDIT', 'Transfers', 'PIX RECEBIDO CLIENTE', 'PIX'))
    // Mesma titularidade: sai e volta (fora de gasto e de renda).
    b.push(
      bank(
        `${mm}-06`,
        1000,
        'DEBIT',
        'Same person transfer',
        'TRANSF PARA MIM',
        'TRANSFERENCIA_SALDO_RESERVADO',
      ),
    )
    b.push(bank(`${mm}-06`, 1000, 'CREDIT', 'Same person transfer', 'TRANSF DE MIM', 'OUTROS'))
    // Assinatura recorrente na conta (categoria "Services").
    b.push(bank(`${mm}-08`, 89.9, 'DEBIT', 'Services', 'INTERNET FIBRA 0042', 'BOLETO'))
    // Assinaturas no cartão.
    c.push(card(at(`${mm}-03`), 55.9, 'DEBIT', 'Digital services', 'NETFLIX.COM 1234'))
    c.push(card(at(`${mm}-04`), 21.9, 'DEBIT', 'Digital services', 'SPOTIFY 5678'))
    c.push(
      card(at(`${mm}-07`), 119.9, 'DEBIT', 'Gyms and fitness centers', 'SMART FIT ACADEMIA 0042'),
    )
  }

  // Mercado (cartão): set–nov 4 compras por mês = 1100; dezembro 3 de 700 (acima do normal).
  for (const mm of ['2026-09', '2026-10', '2026-11']) {
    for (const [dd, v] of [
      ['02', 300],
      ['09', 250],
      ['16', 280],
      ['23', 270],
    ] as const) {
      c.push(card(at(`${mm}-${dd}`), v, 'DEBIT', 'Groceries', 'MERCADO SOL'))
    }
    c.push(card(at(`${mm}-12`), 120, 'DEBIT', 'Eating out', 'RESTAURANTE LUA'))
    c.push(card(at(`${mm}-20`), 120, 'DEBIT', 'Eating out', 'LANCHONETE SOL'))
  }
  // 23h30 do último dia de outubro em Brasília = 02:30Z de 1/11: pertence a OUTUBRO.
  c.push(card('2026-11-01T02:30:00.000Z', 100, 'DEBIT', 'Groceries', 'MERCADO SOL'))
  for (const dd of ['03', '10', '17'])
    c.push(card(at(`2026-12-${dd}`), 700, 'DEBIT', 'Groceries', 'MERCADO SOL'))
  c.push(card(at('2026-12-12'), 120, 'DEBIT', 'Eating out', 'RESTAURANTE LUA'))

  // Parcelado: 200 por mês, parcela 1/6 em outubro, 2/6 em novembro, 3/6 em dezembro.
  for (const [mm, n] of [
    ['2026-10', 1],
    ['2026-11', 2],
    ['2026-12', 3],
  ] as const) {
    c.push(
      card(at(`${mm}-14`), 200, 'DEBIT', 'Shopping', 'LOJA MODA PARC', {
        creditCardMetadata: { installmentNumber: n, totalInstallments: 6 },
      }),
    )
  }
  // Pendentes (ainda não postadas) em dezembro.
  c.push(card(at('2026-12-18'), 150, 'DEBIT', 'Shopping', 'LOJA ELETRO', { status: 'PENDING' }))
  c.push(card(at('2026-12-19'), 90, 'DEBIT', 'Shopping', 'LOJA PRESENTES', { status: 'PENDING' }))

  // Fatura: dia 10 paga o mês anterior. A conta corrente tem a saída de valor igual,
  // com categoria ENGANOSA ("Services") para provar que o pareamento não depende dela.
  for (const [mm, paid] of [
    ['2026-10', 1537.7],
    ['2026-11', 1837.7],
    ['2026-12', 1737.7],
  ] as const) {
    c.push(card(at(`${mm}-10`), paid, 'CREDIT', 'Credit card payment', 'PAGAMENTO FATURA'))
    b.push(bank(`${mm}-11`, paid, 'DEBIT', 'Services', 'PAGAMENTO BOLETO CARTAO', 'BOLETO'))
  }

  return { [BANK.id]: b, [CARD.id]: c }
}
