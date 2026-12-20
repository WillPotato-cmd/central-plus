// Campo de quantidade das listas de pedido: número (abre o teclado numérico
// no celular) + seletor da medida (CX, FD, UN, L…).
// O valor continua sendo um texto, ex.: "2 CX", então nada muda no banco nem no PDF.
import { useEffect, useState, type KeyboardEvent, type Ref } from 'react'

export const UNIDADES = ['UN', 'CX', 'FD', 'PCT', 'KG', 'G', 'L', 'ML', 'BD', 'GL', 'FR', 'LATA', 'PÇ', 'SACO', 'RL', 'MIL'] as const

// Como a medida costuma aparecer escrita nas listas e nos pedidos antigos
const SINONIMOS: Record<string, string> = {
  UND: 'UN',
  UNID: 'UN',
  UNIDADE: 'UN',
  U: 'UN',
  CAIXA: 'CX',
  FARDO: 'FD',
  PC: 'PCT',
  PACOTE: 'PCT',
  KILO: 'KG',
  KGS: 'KG',
  LT: 'L',
  LITRO: 'L',
  LITROS: 'L',
  BALDE: 'BD',
  GALAO: 'GL',
  GA: 'GL',
  FRASCO: 'FR',
  PECA: 'PÇ',
  PEÇA: 'PÇ',
  PÇA: 'PÇ',
  ROLO: 'RL',
  MILHEIRO: 'MIL',
}

function normalizarUnidade(texto: string): string {
  const t = texto.trim().toUpperCase().replace(/\.$/, '')
  if (!t) return ''
  return SINONIMOS[t] ?? t
}

/** Medida sugerida a partir da unidade cadastrada no item (ex.: "CX 10 KG" → CX, "Fardo 400 un" → FD) */
export function unidadePadrao(unidadeItem: string | null | undefined): string {
  const primeira = (unidadeItem ?? '').trim().split(/\s+/)[0] ?? ''
  const u = normalizarUnidade(primeira)
  return (UNIDADES as readonly string[]).includes(u) ? u : 'UN'
}

/** Separa "2 cx" / "2cx" / "2" em número e medida */
export function separar(valor: string, padrao: string): { numero: string; unidade: string } {
  const m = valor.trim().match(/^([\d.,]*)\s*(.*)$/)
  if (!m) return { numero: '', unidade: padrao }
  return { numero: m[1].replace('.', ','), unidade: normalizarUnidade(m[2]) || padrao }
}

function limparNumero(texto: string): string {
  let n = texto.replace(/\./g, ',').replace(/[^\d,]/g, '')
  const virgula = n.indexOf(',')
  if (virgula >= 0) n = n.slice(0, virgula + 1) + n.slice(virgula + 1).replace(/,/g, '')
  return n.slice(0, 8)
}

const juntar = (numero: string, unidade: string) => (numero ? `${numero} ${unidade}` : '')

export function CampoQuantidade({
  valor,
  aoMudar,
  unidadeItem,
  rotulo,
  compacto,
  inputRef,
  onKeyDown,
  enterKeyHint,
  placeholder,
}: {
  valor: string
  aoMudar: (v: string) => void
  unidadeItem: string | null | undefined
  rotulo: string
  compacto?: boolean
  inputRef?: Ref<HTMLInputElement>
  onKeyDown?: (e: KeyboardEvent<HTMLInputElement>) => void
  enterKeyHint?: 'next' | 'done'
  placeholder?: string
}) {
  const padrao = unidadePadrao(unidadeItem)
  const inicial = separar(valor, padrao)
  const [unidade, setUnidade] = useState(inicial.unidade)

  // Se o valor mudar por fora (outro item, rascunho carregado), acompanha a medida dele
  useEffect(() => {
    const s = separar(valor, padrao)
    if (s.numero) setUnidade(s.unidade)
  }, [valor, padrao])

  const numero = inicial.numero
  // Medida que veio de um pedido antigo e não está na lista (ex.: "XX") continua visível
  const opcoes = (UNIDADES as readonly string[]).includes(unidade) ? UNIDADES : [...UNIDADES, unidade]

  return (
    <div className={'campo-qtd' + (compacto ? ' compacto' : '')}>
      <input
        ref={inputRef}
        aria-label={rotulo}
        value={numero}
        inputMode="decimal"
        pattern="[0-9]*[,.]?[0-9]*"
        autoComplete="off"
        enterKeyHint={enterKeyHint}
        placeholder={placeholder}
        onChange={(e) => aoMudar(juntar(limparNumero(e.target.value), unidade))}
        onKeyDown={onKeyDown}
      />
      <select
        aria-label={`Medida de ${rotulo.toLowerCase()}`}
        value={unidade}
        onChange={(e) => {
          setUnidade(e.target.value)
          aoMudar(juntar(numero, e.target.value))
        }}
      >
        {opcoes.map((u) => (
          <option key={u} value={u}>
            {u}
          </option>
        ))}
      </select>
    </div>
  )
}
