/**
 * Categorias do painel de finanças (R15.8). A Pluggy devolve categorias em inglês (poucas por
 * conta); aqui viram ~14 grupos em português. O dono pode reclassificar um estabelecimento: a
 * escolha vira uma regra local (`FinRule`) que vale antes do mapa.
 */

export const GROUPS = [
  'Moradia',
  'Mercado',
  'Restaurantes',
  'Transporte',
  'Saúde',
  'Educação',
  'Lazer e viagens',
  'Compras',
  'Serviços e assinaturas',
  'Impostos e tarifas',
  'Seguros',
  'Transferências',
  'Rendimentos',
  'Outros',
] as const
export type Group = (typeof GROUPS)[number]

/** Regra do dono: descrição ou estabelecimento que contém `match` vai para `group`. */
export interface FinRule {
  match: string
  group: Group
}

const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()

/** Ordem importa: a primeira que casa vale. Termos em inglês da Pluggy e alguns em português. */
const MAP: [RegExp, Group][] = [
  [/proceeds|interest|dividend|rendimento/, 'Rendimentos'],
  [/same person transfer|credit card payment/, 'Transferências'],
  [/transfer/, 'Transferências'],
  [/groceries|supermarket|mercado|hortifruti|butcher|bakery|padaria/, 'Mercado'],
  [
    /eating out|restaurant|food delivery|bar\b|cafe|coffee|fast food|lanchonete|delivery/,
    'Restaurantes',
  ],
  [
    /gym|fitness|pharmacy|drugstore|health|medical|doctor|dental|hospital|clinic|wellness|farmacia|saude/,
    'Saúde',
  ],
  [
    /automotive|fuel|gas station|parking|toll|taxi|ride|public transport|transport|uber|combustivel|estacionamento|pedagio/,
    'Transporte',
  ],
  [
    /rent|housing|utilities|electricity|water|energy|condominium|condominio|aluguel|houseware|furniture|home/,
    'Moradia',
  ],
  [/education|school|college|university|course|bookstore|escola|curso|livraria/, 'Educação'],
  [/insurance|seguro/, 'Seguros'],
  [/tax|fee|tarifa|iof|imposto|loan|late|juros/, 'Impostos e tarifas'],
  [
    /digital services|streaming|subscription|software|telecom|internet|mobile|phone|services|assinatura|servico/,
    'Serviços e assinaturas',
  ],
  [
    /leisure|entertainment|travel|hotel|airline|cinema|games|tourism|lazer|viagem/,
    'Lazer e viagens',
  ],
  [
    /shopping|clothing|apparel|electronics|department store|retail|cosmetic|beauty|gift|pet|toys|compras|vestuario/,
    'Compras',
  ],
]

/** Grupo de uma transação: regra do dono primeiro, depois o mapa, senão "Outros". */
export function groupOf(
  categoryRaw: string | null | undefined,
  text: string | null | undefined,
  rules: FinRule[] = [],
): Group {
  const hay = norm(text ?? '')
  for (const r of rules) if (r.match && hay.includes(norm(r.match))) return r.group
  const cat = norm(categoryRaw ?? '')
  if (!cat) return 'Outros'
  for (const [re, group] of MAP) if (re.test(cat)) return group
  return 'Outros'
}
