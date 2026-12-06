import { useEffect, useMemo, useState, type Dispatch, type SetStateAction } from 'react'
import { Abas, Vazio, useAcao } from '../components/ui'
import { PRODUTOS, listaDaLoja, type ItemGuia, type ProdutoCompra } from '../lib/pedidoCompras'

// Monta o pedido de compras da loja passando pela lista item a item (Guia)
// ou buscando no catálogo, e gera a folha em PDF com código, nome e quantidade.
// O rascunho fica salvo neste aparelho, separado por loja.

interface Rascunho {
  q: Record<string, number> // quantidade por código
  x: Record<number, number> // itens da lista sem código (índice no guia da loja)
  e: Record<number, number> // estoque anotado por item do guia
  v: Record<number, 1> // itens do guia já conferidos
  gi: number // item do guia aberto
}

const VAZIO: Rascunho = { q: {}, x: {}, e: {}, v: {}, gi: 0 }
const chave = (loja: string) => 'central-plus:pedido:' + loja
const PM = Object.fromEntries(PRODUTOS.map((p) => [p.codigo, p]))

const CATEGORIAS: [string, string][] = [
  ['1.00', 'Carnes e proteínas'],
  ['1.10', 'Hortifruti e batatas'],
  ['1.15.05', 'Conservas'],
  ['1.15.10', 'Consumo funcionários'],
  ['1.15.15', 'Laticínios'],
  ['1.15.2', 'Mercearia'],
  ['1.15.30', 'Temperos'],
  ['6.', 'Produção (pré-preparos)'],
  ['2.00', 'Embalagens e descartáveis'],
  ['2.05', 'Limpeza'],
  ['3.00', 'Escritório'],
  ['4.00', 'Utensílios'],
  ['8.05', 'Bebidas'],
  ['9.15', 'Bebidas (culinária)'],
  ['', 'Outros'],
]
const categoria = (c: string) => CATEGORIAS.find(([p]) => c.startsWith(p))![1]
const semAcento = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
const textoBusca = (p: ProdutoCompra) => semAcento([p.nome, p.codigo, p.codigo.replace(/\./g, ''), p.apelido ?? ''].join(' '))

const fmtQtd = (n: number) => n.toLocaleString('pt-BR', { maximumFractionDigits: 3 })
const fmtR = (n: number) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
function lerNumero(v: string): number {
  const n = parseFloat(v.replace(/\./g, '').replace(',', '.'))
  return isNaN(n) || n < 0 ? 0 : Math.round(n * 1000) / 1000
}
function hoje() {
  const d = new Date()
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`
}

async function copiar(texto: string) {
  try {
    await navigator.clipboard.writeText(texto)
  } catch {
    const a = document.createElement('textarea')
    a.value = texto
    document.body.appendChild(a)
    a.select()
    document.execCommand('copy')
    a.remove()
  }
}

function carregar(loja: string): Rascunho {
  try {
    return { ...VAZIO, ...JSON.parse(localStorage.getItem(chave(loja)) ?? '{}') }
  } catch {
    return VAZIO
  }
}

const SEM_ANTERIORES: Record<string, Record<string, number>> = {}

export function PedidoCompras({ loja }: { loja: string }) {
  const lista = useMemo(() => listaDaLoja(loja), [loja])
  const guia = lista?.guia ?? []
  const [r, setR] = useState<Rascunho>(() => carregar(loja))
  const [modo, setModo] = useState<'guia' | 'catalogo'>(lista ? 'guia' : 'catalogo')
  const [aviso, setAviso] = useState('')

  useEffect(() => {
    try {
      localStorage.setItem(chave(loja), JSON.stringify(r))
    } catch {
      /* sem armazenamento: o pedido vale só enquanto a tela estiver aberta */
    }
  }, [r, loja])

  useEffect(() => {
    if (!aviso) return
    const t = setTimeout(() => setAviso(''), 1800)
    return () => clearTimeout(t)
  }, [aviso])

  const setQtd = (codigo: string, v: number) =>
    setR((s) => {
      const q = { ...s.q }
      if (v > 0) q[codigo] = v
      else delete q[codigo]
      return { ...s, q }
    })
  const setSemCodigo = (i: number, v: number) =>
    setR((s) => {
      const x = { ...s.x }
      if (v > 0) x[i] = v
      else delete x[i]
      return { ...s, x }
    })
  const copiarCodigo = (c: string) => void copiar(c).then(() => setAviso(`Código ${c} copiado`))

  return (
    <div className="pedido">
      <Abas
        ativa={modo}
        onChange={setModo}
        abas={[
          { id: 'guia', rotulo: lista ? `Guia · ${lista.nome}` : 'Guia da lista' },
          { id: 'catalogo', rotulo: 'Catálogo completo' },
        ]}
      />
      <div className="pedido-grid">
        <section>
          {modo === 'guia' && !lista ? (
            <Vazio>
              Esta loja ainda não tem lista cadastrada. Use o Catálogo completo para montar o pedido e envie a lista da loja para o
              responsável pelo Central+ incluir o guia.
            </Vazio>
          ) : modo === 'guia' ? (
            <Guia guia={guia} r={r} setR={setR} setQtd={setQtd} setSemCodigo={setSemCodigo} copiarCodigo={copiarCodigo} />
          ) : (
            <Catalogo q={r.q} setQtd={setQtd} copiarCodigo={copiarCodigo} />
          )}
        </section>
        <Resumo
          loja={loja}
          guia={guia}
          anteriores={lista?.pedidosAnteriores ?? SEM_ANTERIORES}
          r={r}
          setR={setR}
          setAviso={setAviso}
          copiarCodigo={copiarCodigo}
        />
      </div>
      {aviso && <div className="pedido-toast">{aviso}</div>}
    </div>
  )
}

// ---------------------------------------------------------------- seletor de quantidade

function Passo({ valor, un, onChange }: { valor: number; un: string; onChange: (v: number) => void }) {
  const [texto, setTexto] = useState(valor ? fmtQtd(valor) : '')
  useEffect(() => setTexto(valor ? fmtQtd(valor) : ''), [valor])
  const somar = (d: number) => onChange(Math.max(0, Math.round((valor + d) * 1000) / 1000))
  return (
    <div className="pedido-passo">
      <button type="button" aria-label="Diminuir" onClick={() => somar(-1)}>
        −
      </button>
      <input
        inputMode="decimal"
        placeholder="0"
        value={texto}
        onChange={(e) => setTexto(e.target.value)}
        onBlur={() => onChange(lerNumero(texto))}
        onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
      />
      <button type="button" aria-label="Aumentar" onClick={() => somar(1)}>
        +
      </button>
      <span className="pedido-un">{un}</span>
    </div>
  )
}

function LinhaProduto({
  p,
  qtd,
  onChange,
  copiarCodigo,
  nota,
}: {
  p: ProdutoCompra
  qtd: number
  onChange: (v: number) => void
  copiarCodigo: (c: string) => void
  nota?: string
}) {
  return (
    <div className={'pedido-linha' + (qtd ? ' sel' : '')}>
      <div className="pedido-info">
        <div className="pedido-nome">{p.nome}</div>
        <div className="pedido-meta">
          <button type="button" className="pedido-codigo" title="Copiar código" onClick={() => copiarCodigo(p.codigo)}>
            {p.codigo}
          </button>
          {p.custo != null && (
            <span>
              {' '}
              · {fmtR(p.custo)}/{p.un}
            </span>
          )}
          {nota && <i> · {nota}</i>}
        </div>
      </div>
      <Passo valor={qtd} un={p.un} onChange={onChange} />
    </div>
  )
}

// ---------------------------------------------------------------- guia

function Guia({
  guia,
  r,
  setR,
  setQtd,
  setSemCodigo,
  copiarCodigo,
}: {
  guia: ItemGuia[]
  r: Rascunho
  setR: Dispatch<SetStateAction<Rascunho>>
  setQtd: (c: string, v: number) => void
  setSemCodigo: (i: number, v: number) => void
  copiarCodigo: (c: string) => void
}) {
  const secoes = useMemo(() => [...new Set(guia.map((g) => g.secao))], [guia])
  const gi = Math.min(r.gi, guia.length - 1)
  const g = guia[gi]
  const daSecao = guia.map((x, i) => [x, i] as const).filter(([x]) => x.secao === g.secao)
  const conferidos = Object.keys(r.v).length

  useEffect(() => {
    if (!r.v[gi]) setR((s) => ({ ...s, v: { ...s.v, [gi]: 1 } }))
  }, [gi, r.v, setR])

  const ir = (i: number) => {
    setR((s) => ({ ...s, gi: i }))
    window.scrollTo({ top: 0 })
  }

  return (
    <>
      <div className="pedido-progresso">
        <select value={g.secao} onChange={(e) => ir(guia.findIndex((x) => x.secao === e.target.value))}>
          {secoes.map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
        <span className="suave">
          {gi + 1} de {guia.length} · {conferidos} conferidos
        </span>
        <div className="pedido-barra">
          <div style={{ width: `${(conferidos / guia.length) * 100}%` }} />
        </div>
      </div>

      <div className="card">
        <div className="suave">
          {g.secao} · item {daSecao.findIndex(([, i]) => i === gi) + 1} de {daSecao.length}
        </div>
        <h2 className="pedido-titulo">{g.nome}</h2>
        <div className="pedido-ref">
          {g.un && (
            <span>
              Unidade na lista: <b>{g.un}</b>
            </span>
          )}
          {g.min != null && (
            <span>
              Mín. <b>{g.min}</b>
            </span>
          )}
          {g.max != null && (
            <span>
              Máx. <b>{g.max}</b>
            </span>
          )}
        </div>
        {g.obs && g.codigos.length > 0 && <div className="pedido-obs">{g.obs}</div>}
        <label className="pedido-estoque">
          Estoque atual
          <input
            key={gi}
            inputMode="decimal"
            placeholder="—"
            defaultValue={r.e[gi] != null ? fmtQtd(r.e[gi]) : ''}
            onBlur={(e) => {
              const t = e.target.value.trim()
              setR((s) => {
                const est = { ...s.e }
                if (t === '') delete est[gi]
                else est[gi] = lerNumero(t)
                return { ...s, e: est }
              })
            }}
          />
        </label>

        {g.codigos.length ? (
          g.codigos.map((c, k) => (
            <div key={c}>
              {k === 1 && <div className="pedido-outras">Outras apresentações no sistema</div>}
              <LinhaProduto
                p={PM[c]}
                qtd={r.q[c] ?? 0}
                onChange={(v) => setQtd(c, v)}
                copiarCodigo={copiarCodigo}
                nota={k === 0 && g.codigos.length > 1 && PM[c].custo != null ? 'usado nas últimas solicitações' : undefined}
              />
            </div>
          ))
        ) : (
          <>
            <div className="pedido-obs">Este item não tem código no Central Mais. Anote a quantidade aqui e lance à parte.</div>
            <div className={'pedido-linha' + (r.x[gi] ? ' sel' : '')}>
              <div className="pedido-info">
                <div className="pedido-nome">{g.nome}</div>
                <div className="pedido-meta">sem código</div>
              </div>
              <Passo valor={r.x[gi] ?? 0} un={g.un ?? ''} onChange={(v) => setSemCodigo(gi, v)} />
            </div>
          </>
        )}

        <div className="pedido-nav">
          <button type="button" className="submit-btn secundario" disabled={gi === 0} onClick={() => ir(gi - 1)}>
            ← Anterior
          </button>
          <button type="button" className="submit-btn" disabled={gi >= guia.length - 1} onClick={() => ir(gi + 1)}>
            {gi < guia.length - 1 ? 'Próximo →' : 'Lista conferida'}
          </button>
        </div>

        <div className="pedido-chips">
          {daSecao.map(([x, i]) => {
            const temPedido = x.codigos.some((c) => r.q[c]) || r.x[i]
            return (
              <button
                type="button"
                key={i}
                className={(temPedido ? 'com-pedido' : r.v[i] ? 'visto' : '') + (i === gi ? ' atual' : '')}
                onClick={() => ir(i)}
              >
                {x.nome}
              </button>
            )
          })}
        </div>
      </div>
    </>
  )
}

// ---------------------------------------------------------------- catálogo

function Catalogo({
  q,
  setQtd,
  copiarCodigo,
}: {
  q: Record<string, number>
  setQtd: (c: string, v: number) => void
  copiarCodigo: (c: string) => void
}) {
  const [busca, setBusca] = useState('')
  const [cat, setCat] = useState('Todos')
  const [soSelecionados, setSoSelecionados] = useState(false)
  const cats = useMemo(() => ['Todos', ...CATEGORIAS.map(([, n]) => n).filter((n) => PRODUTOS.some((p) => categoria(p.codigo) === n))], [])

  const termos = semAcento(busca).split(/\s+/).filter(Boolean)
  const lista = PRODUTOS.filter(
    (p) =>
      (cat === 'Todos' || categoria(p.codigo) === cat) &&
      (!soSelecionados || q[p.codigo]) &&
      termos.every((t) => textoBusca(p).includes(t)),
  )

  return (
    <>
      <div className="filter-row">
        <input
          type="search"
          placeholder="Buscar por nome, código ou nome da lista…"
          value={busca}
          onChange={(e) => setBusca(e.target.value)}
          style={{ flex: 1, minWidth: 200 }}
        />
        <select value={cat} onChange={(e) => setCat(e.target.value)}>
          {cats.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
        <label className="checkbox-item">
          <input type="checkbox" checked={soSelecionados} onChange={(e) => setSoSelecionados(e.target.checked)} /> Só selecionados
        </label>
      </div>
      {lista.length ? (
        CATEGORIAS.map(([, nome]) => {
          const itens = lista.filter((p) => categoria(p.codigo) === nome)
          if (!itens.length) return null
          return (
            <div key={nome}>
              <div className="pedido-grupo">{nome}</div>
              {itens.map((p) => (
                <LinhaProduto
                  key={p.codigo}
                  p={p}
                  qtd={q[p.codigo] ?? 0}
                  onChange={(v) => setQtd(p.codigo, v)}
                  copiarCodigo={copiarCodigo}
                />
              ))}
            </div>
          )
        })
      ) : (
        <Vazio>Nenhum produto encontrado.</Vazio>
      )}
    </>
  )
}

// ---------------------------------------------------------------- resumo + PDF

function Resumo({
  loja,
  guia,
  anteriores,
  r,
  setR,
  setAviso,
  copiarCodigo,
}: {
  loja: string
  guia: ItemGuia[]
  anteriores: Record<string, Record<string, number>>
  r: Rascunho
  setR: Dispatch<SetStateAction<Rascunho>>
  setAviso: (s: string) => void
  copiarCodigo: (c: string) => void
}) {
  const { ocupado, executar } = useAcao()
  const [confirmarLimpar, setConfirmarLimpar] = useState(false)
  const itens = PRODUTOS.filter((p) => r.q[p.codigo]).sort((a, b) => a.nome.localeCompare(b.nome, 'pt'))
  const semCodigo = guia.map((g, i) => [g, r.x[i]] as const).filter(([g, v]) => g && v)
  const total = itens.reduce((s, p) => s + (p.custo ?? 0) * r.q[p.codigo], 0)
  const vazio = !itens.length && !semCodigo.length

  useEffect(() => {
    if (!confirmarLimpar) return
    const t = setTimeout(() => setConfirmarLimpar(false), 3000)
    return () => clearTimeout(t)
  }, [confirmarLimpar])

  async function gerarPdf() {
    // Carrega o gerador só quando precisa, para não pesar a abertura do app
    const { montarPdf, entregarPdf } = await import('../lib/pdfPedido')
    const data = hoje()
    const doc = montarPdf({
      loja,
      data,
      comCodigo: itens.map((p) => ({ codigo: p.codigo, nome: p.nome, qtde: fmtQtd(r.q[p.codigo]), un: p.un })),
      semCodigo: semCodigo.map(([g, v]) => ({ nome: g.nome, qtde: fmtQtd(v), un: g.un ?? '' })),
    })
    const [d, m, a] = data.split('/')
    await entregarPdf(doc, `Pedido ${loja.replace(/[^\p{L}\p{N} _.-]/gu, '')} ${a}-${m}-${d}.pdf`)
  }

  return (
    <aside className="card pedido-resumo">
      <h2>Pedido</h2>
      <div className="suave">
        {itens.length ? `${itens.length} ite${itens.length > 1 ? 'ns' : 'm'}` : 'Nenhum item'}
        {semCodigo.length ? ` + ${semCodigo.length} sem código` : ''}
      </div>
      {Object.keys(anteriores).length > 0 && (
        <select
          className="pedido-anterior"
          value=""
          onChange={(e) => {
            const k = e.target.value
            if (!k) return
            setR((s) => ({ ...s, q: { ...anteriores[k] } }))
            setAviso('Pedido carregado: ' + k)
          }}
        >
          <option value="">Repetir pedido anterior…</option>
          {Object.keys(anteriores).map((k) => (
            <option key={k}>{k}</option>
          ))}
        </select>
      )}

      {vazio ? (
        <p className="suave">Use os botões + e − ou digite a quantidade.</p>
      ) : (
        <table className="pedido-tabela">
          <tbody>
            {itens.map((p) => (
              <tr key={p.codigo}>
                <td>
                  <button type="button" className="pedido-codigo" onClick={() => copiarCodigo(p.codigo)}>
                    {p.codigo}
                  </button>
                </td>
                <td>{p.nome}</td>
                <td className="q">
                  {fmtQtd(r.q[p.codigo])} {p.un}
                </td>
              </tr>
            ))}
            {semCodigo.length > 0 && (
              <tr>
                <td colSpan={3} className="pedido-sub">
                  Sem código (lançar à parte)
                </td>
              </tr>
            )}
            {semCodigo.map(([g, v]) => (
              <tr key={g.nome}>
                <td>—</td>
                <td>{g.nome}</td>
                <td className="q">
                  {fmtQtd(v)} {g.un}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <div className="pedido-total">
        <span>Custo estimado</span>
        <strong>{fmtR(total)}</strong>
      </div>

      <button type="button" className="submit-btn" disabled={vazio || ocupado} onClick={() => void executar(gerarPdf)}>
        {ocupado ? 'Gerando…' : 'Gerar PDF do pedido'}
      </button>
      <button
        type="button"
        className="submit-btn secundario"
        disabled={!itens.length}
        onClick={() =>
          void copiar(itens.map((p) => `${p.codigo}\t${fmtQtd(r.q[p.codigo])}`).join('\n')).then(() => setAviso('Pedido copiado'))
        }
      >
        Copiar códigos e quantidades
      </button>
      <button
        type="button"
        className="submit-btn secundario"
        disabled={vazio}
        onClick={() => {
          if (!confirmarLimpar) return setConfirmarLimpar(true)
          setConfirmarLimpar(false)
          setR(VAZIO)
          setAviso('Pedido limpo')
        }}
      >
        {confirmarLimpar ? 'Toque de novo para limpar' : 'Limpar pedido'}
      </button>
      <p className="suave pedido-nota">
        Custo estimado pelo último valor unitário das solicitações de 29/11 a 05/12. O rascunho fica salvo neste aparelho.
      </p>
    </aside>
  )
}
