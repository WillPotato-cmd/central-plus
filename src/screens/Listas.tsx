// Listas de pedido (Compras e Depósito)
//   • PreencherListas: o líder escolhe a lista e preenche item por item
//     (estoque e pedido); no fim revisa, envia e recebe o PDF.
//   • ListasRecebidas: Compras e Diretoria veem as listas das lojas.
//   • EditarListas: Diretoria e Compras ajustam itens, ordem e códigos.
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { CampoQuantidade } from '../components/CampoQuantidade'
import { Campo, Vazio, useAcao } from '../components/ui'
import { useAuth } from '../context/AuthContext'
import { useData } from '../context/DataContext'
import {
  abrirPdf,
  apagarRascunho,
  enviarLista,
  excluirItem,
  guardarRascunho,
  lerRascunho,
  listarEnviadas,
  listarModelos,
  marcarVista,
  modelosDaLoja,
  nomeArquivoPdf,
  salvarItem,
  salvarModelo,
  trocarOrdem,
  type ItemPreenchido,
  type ListaEnviada,
  type ListaItem,
  type ListaModelo,
  type TipoLista,
} from '../lib/listas'
import { supabase } from '../lib/supabase'
import type { Grupo, Usuario } from '../lib/types'

const fmtData = (iso: string) =>
  new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })

const ICONE: Record<TipoLista, string> = { compras: '🛒', deposito: '📦' }

/** Diretoria, Supervisão administrativa e quem atende Compras editam as listas e veem as recebidas */
export function podeEditarListas(u: Usuario | null): boolean {
  if (!u || u.ativo === false) return false
  return (
    u.tag === 'Diretoria' ||
    (u.tag === 'Supervisão' && u.tipo_supervisao === 'administrativa') ||
    (u.tag === 'Central' && (u.setores_acesso ?? []).includes('Compras'))
  )
}

function useModelos() {
  const [modelos, setModelos] = useState<ListaModelo[]>([])
  const [carregando, setCarregando] = useState(true)
  const [erro, setErro] = useState('')
  const recarregar = useCallback(async () => {
    try {
      setModelos(await listarModelos())
      setErro('')
    } catch (e) {
      setErro((e as Error).message)
    } finally {
      setCarregando(false)
    }
  }, [])
  useEffect(() => {
    void recarregar()
  }, [recarregar])
  return { modelos, carregando, erro, recarregar }
}

// ================================================================ preencher (líder)

export function PreencherListas({ loja }: { loja: string }) {
  const { lojas } = useData()
  const grupo = lojas.find((l) => l.nome === loja)?.grupo
  const { modelos, carregando, erro } = useModelos()
  const [aberta, setAberta] = useState<ListaModelo | null>(null)
  const [enviadas, setEnviadas] = useState<ListaEnviada[]>([])
  const { ocupado, executar } = useAcao()

  const carregarEnviadas = useCallback(async () => {
    try {
      setEnviadas(await listarEnviadas(loja))
    } catch {
      setEnviadas([])
    }
  }, [loja])
  useEffect(() => {
    void carregarEnviadas()
    setAberta(null)
  }, [carregarEnviadas])

  const daLoja = modelosDaLoja(modelos, grupo)

  if (aberta)
    return (
      <Checklist
        key={aberta.id + loja}
        modelo={aberta}
        loja={loja}
        aoSair={() => {
          setAberta(null)
          void carregarEnviadas()
        }}
      />
    )
  if (carregando) return <div className="loading">Carregando listas…</div>
  if (erro) return <Vazio>{erro}</Vazio>
  if (!daLoja.length) return <Vazio>Nenhuma lista de pedido cadastrada para esta loja.</Vazio>

  return (
    <>
      <div className="listas-cards">
        {daLoja.map((m) => {
          const ativos = m.itens.filter((i) => i.ativo)
          const rasc = lerRascunho(loja, m.id)
          const preenchidos = rasc ? Object.values(rasc.valores).filter((v) => v.estoque || v.pedido).length : 0
          const ultima = enviadas.find((e) => e.modelo_id === m.id)
          return (
            <section key={m.id} className="card lista-card">
              <div className="lista-card-icone" aria-hidden="true">
                {ICONE[m.tipo]}
              </div>
              <h3>{m.nome}</h3>
              <p className="suave">
                {ativos.length} itens · {loja}
              </p>
              {ultima && (
                <p className="suave lista-ultima">
                  Última enviada em {fmtData(ultima.criado_em)}
                  {ultima.autor_nome ? ` por ${ultima.autor_nome}` : ''}
                </p>
              )}
              {rasc && (
                <p className="lista-rascunho">
                  Em andamento: item {Math.min(rasc.posicao + 1, ativos.length)} de {ativos.length}
                  {preenchidos ? ` · ${preenchidos} preenchido(s)` : ''}
                </p>
              )}
              <button type="button" className="submit-btn" onClick={() => setAberta(m)} disabled={!ativos.length}>
                {rasc ? 'Continuar' : 'Começar'}
              </button>
              {rasc && (
                <button
                  type="button"
                  className="btn-sm descartar"
                  onClick={() => {
                    if (window.confirm('Descartar o preenchimento em andamento desta lista?')) {
                      apagarRascunho(loja, m.id)
                      setEnviadas((e) => [...e]) // redesenha
                    }
                  }}
                >
                  Descartar e começar do zero
                </button>
              )}
            </section>
          )
        })}
      </div>

      <h2 className="titulo-secao">Listas enviadas · {loja}</h2>
      {enviadas.length ? (
        <div className="lista-enviadas">
          {enviadas.slice(0, 20).map((e) => (
            <div key={e.id} className="card enviada-linha">
              <div>
                <strong>
                  {ICONE[e.tipo]} {e.modelo_nome}
                </strong>
                <small className="suave">
                  {fmtData(e.criado_em)}
                  {e.autor_nome ? ` · ${e.autor_nome}` : ''} · {e.itens_pedidos} itens pedidos
                </small>
              </div>
              <div className="enviada-acoes">
                {e.visto_em ? <span className="ciente">✓ Visto por Compras</span> : <span className="tag">Enviada</span>}
                <button
                  type="button"
                  className="btn-sm"
                  disabled={ocupado || !e.pdf_caminho}
                  onClick={() => void executar(() => abrirPdf(null, e.pdf_caminho, nomeArquivoPdf(e)))}
                >
                  📄 PDF
                </button>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <Vazio>Nenhuma lista enviada ainda.</Vazio>
      )}
    </>
  )
}

// ---------------------------------------------------------------- checklist item a item

function Checklist({ modelo, loja, aoSair }: { modelo: ListaModelo; loja: string; aoSair: () => void }) {
  const { usuario } = useAuth()
  const itens = useMemo(() => modelo.itens.filter((i) => i.ativo), [modelo])
  const inicial = useMemo(() => lerRascunho(loja, modelo.id), [loja, modelo.id])
  const [valores, setValores] = useState<Record<string, { estoque: string; pedido: string }>>(inicial?.valores ?? {})
  const [pos, setPos] = useState(Math.min(inicial?.posicao ?? 0, Math.max(itens.length - 1, 0)))
  const [observacao, setObservacao] = useState(inicial?.observacao ?? '')
  const [etapa, setEtapa] = useState<'itens' | 'revisao' | 'enviada'>('itens')
  const [enviada, setEnviada] = useState<{ blob: Blob; caminho: string; nome: string } | null>(null)
  const { ocupado, executar } = useAcao()
  const refEstoque = useRef<HTMLInputElement>(null)
  const refPedido = useRef<HTMLInputElement>(null)

  // Guarda no aparelho a cada mudança (não perde se fechar o app no meio)
  useEffect(() => {
    if (etapa !== 'enviada') guardarRascunho(loja, modelo.id, { valores, posicao: pos, observacao })
  }, [valores, pos, observacao, loja, modelo.id, etapa])

  useEffect(() => {
    if (etapa === 'itens') refEstoque.current?.focus()
  }, [pos, etapa])

  const item = itens[pos]
  const v = (id: string) => valores[id] ?? { estoque: '', pedido: '' }
  const mudar = (id: string, campo: 'estoque' | 'pedido', valor: string) =>
    setValores((atual) => ({ ...atual, [id]: { ...v(id), ...atual[id], [campo]: valor.slice(0, 30) } }))

  const proximo = () => (pos < itens.length - 1 ? setPos(pos + 1) : setEtapa('revisao'))
  const anterior = () => pos > 0 && setPos(pos - 1)

  const preenchidos = (): ItemPreenchido[] =>
    itens.map((i) => ({
      secao: i.secao,
      nome: i.nome,
      unidade: i.unidade,
      codigo: i.codigo,
      estoque: v(i.id).estoque.trim(),
      pedido: v(i.id).pedido.trim(),
    }))
  const totalPedidos = itens.filter((i) => v(i.id).pedido.trim()).length
  const secoes = useMemo(() => {
    const s: { nome: string; pos: number }[] = []
    itens.forEach((i, idx) => {
      if (i.secao && !s.some((x) => x.nome === i.secao)) s.push({ nome: i.secao, pos: idx })
    })
    return s
  }, [itens])

  function enviar() {
    if (!usuario) return
    if (!totalPedidos && !window.confirm('Nenhum item tem pedido. Enviar mesmo assim (só com o estoque)?')) return
    void executar(async () => {
      const r = await enviarLista({
        modelo,
        loja,
        itens: preenchidos(),
        observacao,
        userId: usuario.id,
        autorNome: usuario.nome ?? null,
      })
      apagarRascunho(loja, modelo.id)
      setEnviada(r)
      setEtapa('enviada')
      await abrirPdf(r.blob, r.caminho, r.nome)
    })
  }

  const topo = (
    <div className="checklist-topo">
      <button type="button" className="btn-sm" onClick={aoSair}>
        ← Sair
      </button>
      <div>
        <strong>
          {ICONE[modelo.tipo]} {modelo.nome}
        </strong>
        <small className="suave"> · {loja}</small>
      </div>
    </div>
  )

  // ---- enviada
  if (etapa === 'enviada' && enviada)
    return (
      <div className="checklist">
        {topo}
        <section className="card checklist-fim">
          <div className="fim-icone" aria-hidden="true">
            ✓
          </div>
          <h2>Lista enviada</h2>
          <p>
            {totalPedidos} {totalPedidos === 1 ? 'item pedido' : 'itens pedidos'}. O setor Compras foi avisado.
          </p>
          <button type="button" className="submit-btn" disabled={ocupado} onClick={() => void executar(() => abrirPdf(enviada.blob, enviada.caminho, enviada.nome))}>
            📄 Abrir o PDF
          </button>
          <button type="button" className="btn-sm" onClick={aoSair}>
            Voltar às listas
          </button>
        </section>
      </div>
    )

  // ---- revisão
  if (etapa === 'revisao')
    return (
      <div className="checklist">
        {topo}
        <section className="card">
          <div className="revisao-topo">
            <h2>Revisar antes de enviar</h2>
            <span className="tag">
              {totalPedidos} de {itens.length} com pedido
            </span>
          </div>
          <p className="suave">Confira os valores. Dá para corrigir aqui mesmo ou tocar no nome para voltar ao item.</p>
          <div className="table-responsive">
            <table className="table-list tabela-revisao">
              <thead>
                <tr>
                  <th>MATERIAL</th>
                  <th>ESTOQUE</th>
                  <th>PEDIDO</th>
                </tr>
              </thead>
              <tbody>
                {itens.map((i, idx) => {
                  const nova = i.secao && (idx === 0 || itens[idx - 1].secao !== i.secao)
                  return (
                    <FragmentoLinha
                      key={i.id}
                      secao={nova ? i.secao : null}
                      item={i}
                      valor={v(i.id)}
                      aoMudar={mudar}
                      aoIr={() => {
                        setPos(idx)
                        setEtapa('itens')
                      }}
                    />
                  )
                })}
              </tbody>
            </table>
          </div>
          <Campo rotulo="Observação para Compras (opcional)">
            <textarea rows={3} maxLength={1000} value={observacao} onChange={(e) => setObservacao(e.target.value)} />
          </Campo>
          <div className="revisao-acoes">
            <button type="button" className="btn-sm" onClick={() => setEtapa('itens')}>
              ← Voltar ao item a item
            </button>
            <button type="button" className="submit-btn" disabled={ocupado} onClick={enviar}>
              {ocupado ? 'Enviando…' : 'Enviar e gerar PDF'}
            </button>
          </div>
        </section>
      </div>
    )

  // ---- item a item
  if (!item) return <Vazio>Esta lista não tem itens.</Vazio>
  const val = v(item.id)
  const limites = [item.estoque_min != null ? `mín. ${item.estoque_min}` : '', item.estoque_max != null ? `máx. ${item.estoque_max}` : '']
    .filter(Boolean)
    .join(' · ')
  const aoTeclar = (campo: 'estoque' | 'pedido') => (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return
    e.preventDefault()
    if (campo === 'estoque') refPedido.current?.focus()
    else proximo()
  }

  return (
    <div className="checklist">
      {topo}
      <div className="checklist-progresso">
        <div className="barra-ciente" aria-hidden="true">
          <span style={{ width: `${((pos + 1) / itens.length) * 100}%` }} />
        </div>
        <div className="progresso-linha">
          <small>
            Item <strong>{pos + 1}</strong> de {itens.length}
          </small>
          {secoes.length > 1 && (
            <select
              aria-label="Ir para a seção"
              value={secoes.filter((s) => s.pos <= pos).pop()?.nome ?? ''}
              onChange={(e) => setPos(secoes.find((s) => s.nome === e.target.value)?.pos ?? pos)}
            >
              {secoes.map((s) => (
                <option key={s.nome} value={s.nome}>
                  {s.nome}
                </option>
              ))}
            </select>
          )}
        </div>
      </div>

      <section className="card item-atual" aria-live="polite">
        {item.secao && <span className="tag">{item.secao}</span>}
        <h2>{item.nome}</h2>
        <p className="item-meta">
          {item.unidade && <span>{item.unidade}</span>}
          {limites && <span>{limites}</span>}
          <span className={item.codigo ? 'codigo' : 'codigo sem'}>{item.codigo ?? 'sem código'}</span>
        </p>
        {item.observacao && <p className="item-obs">{item.observacao}</p>}
        <div className="item-campos">
          <div className="campo-item">
            <span>Estoque</span>
            <CampoQuantidade
              key={item.id + '-estoque'}
              rotulo="Estoque"
              inputRef={refEstoque}
              valor={val.estoque}
              unidadeItem={item.unidade}
              enterKeyHint="next"
              placeholder="0"
              aoMudar={(x) => mudar(item.id, 'estoque', x)}
              onKeyDown={aoTeclar('estoque')}
            />
          </div>
          <div className="campo-item">
            <span>Pedido</span>
            <CampoQuantidade
              key={item.id + '-pedido'}
              rotulo="Pedido"
              inputRef={refPedido}
              valor={val.pedido}
              unidadeItem={item.unidade}
              enterKeyHint={pos < itens.length - 1 ? 'next' : 'done'}
              placeholder="0"
              aoMudar={(x) => mudar(item.id, 'pedido', x)}
              onKeyDown={aoTeclar('pedido')}
            />
          </div>
        </div>
      </section>

      <div className="checklist-nav">
        <button type="button" className="btn-sm" disabled={pos === 0} onClick={anterior}>
          ← Anterior
        </button>
        <button type="button" className="submit-btn" onClick={proximo}>
          {pos < itens.length - 1 ? 'Próximo →' : 'Revisar e enviar'}
        </button>
      </div>
      <button type="button" className="link-btn ver-tudo" onClick={() => setEtapa('revisao')}>
        Ver a lista toda ({totalPedidos} com pedido)
      </button>
    </div>
  )
}

function FragmentoLinha({
  secao,
  item,
  valor,
  aoMudar,
  aoIr,
}: {
  secao: string | null
  item: ListaItem
  valor: { estoque: string; pedido: string }
  aoMudar: (id: string, campo: 'estoque' | 'pedido', v: string) => void
  aoIr: () => void
}) {
  return (
    <>
      {secao && (
        <tr className="linha-secao">
          <td colSpan={3}>{secao}</td>
        </tr>
      )}
      <tr className={valor.pedido.trim() ? 'com-pedido' : ''}>
        <td>
          <button type="button" className="link-btn" onClick={aoIr}>
            {item.nome}
          </button>
          <small className="suave"> {item.unidade}</small>
        </td>
        <td>
          <CampoQuantidade
            compacto
            rotulo={`Estoque de ${item.nome}`}
            valor={valor.estoque}
            unidadeItem={item.unidade}
            aoMudar={(x) => aoMudar(item.id, 'estoque', x)}
          />
        </td>
        <td>
          <CampoQuantidade
            compacto
            rotulo={`Pedido de ${item.nome}`}
            valor={valor.pedido}
            unidadeItem={item.unidade}
            aoMudar={(x) => aoMudar(item.id, 'pedido', x)}
          />
        </td>
      </tr>
    </>
  )
}

// ================================================================ recebidas (Compras / Diretoria)

export function ListasRecebidas() {
  const { usuario } = useAuth()
  const { nomesLojasAtivas } = useData()
  const [listas, setListas] = useState<ListaEnviada[]>([])
  const [carregando, setCarregando] = useState(true)
  const [filtroLoja, setFiltroLoja] = useState('todas')
  const [filtroTipo, setFiltroTipo] = useState<'todas' | TipoLista>('todas')
  const [aberta, setAberta] = useState<string | null>(null)
  const { ocupado, executar } = useAcao()
  const marca = podeEditarListas(usuario)

  const recarregar = useCallback(async () => {
    try {
      setListas(await listarEnviadas())
    } finally {
      setCarregando(false)
    }
  }, [])
  useEffect(() => {
    void recarregar()
    const canal = supabase
      .channel('listas-recebidas-' + (usuario?.id ?? ''))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'listas_pedidos' }, () => void recarregar())
      .subscribe()
    return () => {
      void supabase.removeChannel(canal)
    }
  }, [recarregar, usuario?.id])

  const filtradas = listas.filter(
    (l) => (filtroLoja === 'todas' || l.loja === filtroLoja) && (filtroTipo === 'todas' || l.tipo === filtroTipo),
  )
  const novas = listas.filter((l) => !l.visto_em).length

  return (
    <>
      <div className="filtros-listas">
        <label>
          Loja
          <select value={filtroLoja} onChange={(e) => setFiltroLoja(e.target.value)}>
            <option value="todas">Todas as lojas</option>
            {nomesLojasAtivas.map((l) => (
              <option key={l}>{l}</option>
            ))}
          </select>
        </label>
        <label>
          Lista
          <select value={filtroTipo} onChange={(e) => setFiltroTipo(e.target.value as 'todas' | TipoLista)}>
            <option value="todas">Compras e depósito</option>
            <option value="compras">Compras</option>
            <option value="deposito">Depósito</option>
          </select>
        </label>
        {novas > 0 && <span className="tag tag-novo">{novas} nova(s)</span>}
      </div>
      {carregando ? (
        <div className="loading">Carregando…</div>
      ) : !filtradas.length ? (
        <Vazio>Nenhuma lista recebida.</Vazio>
      ) : (
        filtradas.map((l) => {
          const comPedido = l.itens.filter((i) => i.pedido?.trim())
          const ab = aberta === l.id
          return (
            <article key={l.id} className={`card lista-recebida${l.visto_em ? '' : ' nova'}`}>
              <header className="aviso-topo">
                <div>
                  {!l.visto_em && <span className="tag tag-novo">Nova</span>}
                  <h3>
                    {ICONE[l.tipo]} {l.modelo_nome} · {l.loja}
                  </h3>
                  <small className="suave">
                    {fmtData(l.criado_em)}
                    {l.autor_nome ? ` · ${l.autor_nome}` : ''}
                    {l.visto_em ? ` · vista por ${l.visto_por ?? '–'} em ${fmtData(l.visto_em)}` : ''}
                  </small>
                </div>
                <div className="aviso-progresso">
                  <strong>{l.itens_pedidos}</strong>
                  <small>pedidos</small>
                </div>
              </header>
              {l.observacao && <p className="aviso-texto">“{l.observacao}”</p>}
              <footer className="aviso-rodape">
                <button
                  type="button"
                  className="btn-sm"
                  disabled={ocupado || !l.pdf_caminho}
                  onClick={() => void executar(() => abrirPdf(null, l.pdf_caminho, nomeArquivoPdf(l)))}
                >
                  📄 PDF
                </button>
                <button type="button" className="btn-sm" onClick={() => setAberta(ab ? null : l.id)}>
                  {ab ? 'Esconder' : 'Ver pedidos'}
                </button>
                {marca && !l.visto_em && (
                  <button
                    type="button"
                    className="btn-sm"
                    disabled={ocupado}
                    onClick={() =>
                      void executar(async () => {
                        await marcarVista(l.id)
                        await recarregar()
                      })
                    }
                  >
                    ✓ Marcar como vista
                  </button>
                )}
              </footer>
              {ab && (
                <div className="table-responsive">
                  <table className="table-list tabela-pedidos">
                    <thead>
                      <tr>
                        <th>CÓDIGO</th>
                        <th>MATERIAL</th>
                        <th>ESTOQUE</th>
                        <th>PEDIDO</th>
                      </tr>
                    </thead>
                    <tbody>
                      {comPedido.length ? (
                        comPedido.map((i, k) => (
                          <tr key={k}>
                            <td className="mono">{i.codigo ?? '—'}</td>
                            <td>
                              {i.nome} <small className="suave">{i.unidade}</small>
                            </td>
                            <td>{i.estoque || '—'}</td>
                            <td>
                              <strong>{i.pedido}</strong>
                            </td>
                          </tr>
                        ))
                      ) : (
                        <tr>
                          <td colSpan={4} className="suave">
                            Nenhum item com pedido (só estoque).
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              )}
            </article>
          )
        })
      )}
    </>
  )
}

// ================================================================ painel (Compras / Diretoria)

export function PainelListas() {
  const [aba, setAba] = useState<'recebidas' | 'editar'>('recebidas')
  return (
    <>
      <div className="seletor sub-abas" role="tablist" aria-label="Listas de pedido">
        <button type="button" role="tab" aria-selected={aba === 'recebidas'} className={aba === 'recebidas' ? 'active' : ''} onClick={() => setAba('recebidas')}>
          Listas recebidas
        </button>
        <button type="button" role="tab" aria-selected={aba === 'editar'} className={aba === 'editar' ? 'active' : ''} onClick={() => setAba('editar')}>
          Editar itens e códigos
        </button>
      </div>
      {aba === 'recebidas' ? <ListasRecebidas /> : <EditarListas />}
    </>
  )
}

// ================================================================ editar listas

export function EditarListas() {
  const { modelos, carregando, erro, recarregar } = useModelos()
  const [selecionado, setSelecionado] = useState<string>('')
  const [soSemCodigo, setSoSemCodigo] = useState(false)
  const [editando, setEditando] = useState<string | null>(null)
  const { ocupado, executar } = useAcao()

  useEffect(() => {
    if (!selecionado && modelos.length) setSelecionado(modelos[0].id)
  }, [modelos, selecionado])

  useEffect(() => {
    const r = () => void recarregar()
    window.addEventListener('listas-recarregar', r)
    return () => window.removeEventListener('listas-recarregar', r)
  }, [recarregar])

  const modelo = modelos.find((m) => m.id === selecionado)
  if (carregando) return <div className="loading">Carregando…</div>
  if (erro) return <Vazio>{erro}</Vazio>

  const itens = modelo?.itens ?? []
  const semCodigo = itens.filter((i) => i.ativo && !i.codigo).length
  const visiveis = soSemCodigo ? itens.filter((i) => !i.codigo) : itens
  const rodar = (f: () => Promise<void>) =>
    void executar(async () => {
      await f()
      await recarregar()
    })

  return (
    <div className="editar-listas">
      <div className="filtros-listas">
        <label>
          Lista
          <select value={selecionado} onChange={(e) => setSelecionado(e.target.value)}>
            {modelos.map((m) => (
              <option key={m.id} value={m.id}>
                {m.nome}
                {m.grupo ? ` (${m.grupo === 'kanpek' ? 'Kanpek' : 'Potato'})` : ''}
                {m.ativo ? '' : ' · desativada'}
              </option>
            ))}
          </select>
        </label>
        <NovaListaBotao aoCriar={() => void recarregar()} />
      </div>

      {modelo && (
        <>
          <ConfigModelo key={modelo.id} modelo={modelo} aoSalvar={() => void recarregar()} />
          <div className="avisos-cabecalho">
            <h2 className="titulo-secao">
              Itens ({itens.filter((i) => i.ativo).length})
              {semCodigo > 0 && <span className="tag tag-importante"> {semCodigo} sem código</span>}
            </h2>
            <label className="check-inline">
              <input type="checkbox" checked={soSemCodigo} onChange={(e) => setSoSemCodigo(e.target.checked)} />
              <span>Mostrar só os sem código</span>
            </label>
          </div>
          <div className="table-responsive">
            <table className="table-list tabela-itens">
              <thead>
                <tr>
                  <th>ORDEM</th>
                  <th>SEÇÃO</th>
                  <th>MATERIAL</th>
                  <th>UNIDADE</th>
                  <th>CÓDIGO</th>
                  <th>MÍN/MÁX</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {visiveis.map((i) => {
                  const idx = itens.indexOf(i)
                  return editando === i.id ? (
                    <LinhaEdicao
                      key={i.id}
                      item={i}
                      ocupado={ocupado}
                      aoCancelar={() => setEditando(null)}
                      aoSalvar={(novo) =>
                        rodar(async () => {
                          await salvarItem(novo)
                          setEditando(null)
                        })
                      }
                    />
                  ) : (
                    <tr key={i.id} className={i.ativo ? '' : 'inativo'}>
                      <td className="ordem-cel">
                        <button
                          type="button"
                          className="btn-mini"
                          aria-label="Subir"
                          disabled={ocupado || idx === 0}
                          onClick={() => rodar(() => trocarOrdem(i, itens[idx - 1]))}
                        >
                          ↑
                        </button>
                        <button
                          type="button"
                          className="btn-mini"
                          aria-label="Descer"
                          disabled={ocupado || idx === itens.length - 1}
                          onClick={() => rodar(() => trocarOrdem(i, itens[idx + 1]))}
                        >
                          ↓
                        </button>
                      </td>
                      <td className="suave">{i.secao}</td>
                      <td>
                        {i.nome}
                        {!i.ativo && <small className="suave"> (fora da lista)</small>}
                        {i.observacao && <small className="suave obs-linha">{i.observacao}</small>}
                      </td>
                      <td className="suave">{i.unidade}</td>
                      <td className={i.codigo ? 'mono' : 'mono sem-codigo'}>{i.codigo ?? 'sem código'}</td>
                      <td className="suave">
                        {i.estoque_min ?? '–'}/{i.estoque_max ?? '–'}
                      </td>
                      <td className="acoes-cel">
                        <button type="button" className="btn-sm" onClick={() => setEditando(i.id)}>
                          Editar
                        </button>
                      </td>
                    </tr>
                  )
                })}
                {editando === 'novo' && modelo && (
                  <LinhaEdicao
                    item={{
                      id: '',
                      modelo_id: modelo.id,
                      ordem: (itens[itens.length - 1]?.ordem ?? 0) + 1,
                      secao: itens[itens.length - 1]?.secao ?? null,
                      nome: '',
                      unidade: null,
                      codigo: null,
                      estoque_min: null,
                      estoque_max: null,
                      observacao: null,
                      ativo: true,
                    }}
                    ocupado={ocupado}
                    aoCancelar={() => setEditando(null)}
                    aoSalvar={(novo) =>
                      rodar(async () => {
                        await salvarItem({ ...novo, id: undefined })
                        setEditando(null)
                      })
                    }
                  />
                )}
              </tbody>
            </table>
          </div>
          {editando !== 'novo' && (
            <button type="button" className="btn-sm" onClick={() => setEditando('novo')}>
              + Adicionar item no fim
            </button>
          )}
        </>
      )}
    </div>
  )
}

function LinhaEdicao({
  item,
  ocupado,
  aoSalvar,
  aoCancelar,
}: {
  item: ListaItem
  ocupado: boolean
  aoSalvar: (i: ListaItem) => void
  aoCancelar: () => void
}) {
  const [f, setF] = useState(item)
  const num = (s: string) => (s.trim() === '' || Number.isNaN(Number(s.replace(',', '.'))) ? null : Number(s.replace(',', '.')))
  const { executar } = useAcao()
  return (
    <tr className="linha-edicao">
      <td>
        <label className="check-inline" title="Desmarque para tirar da lista sem apagar">
          <input type="checkbox" checked={f.ativo} onChange={(e) => setF({ ...f, ativo: e.target.checked })} />
          <span>Na lista</span>
        </label>
      </td>
      <td>
        <input aria-label="Seção" value={f.secao ?? ''} onChange={(e) => setF({ ...f, secao: e.target.value })} />
      </td>
      <td>
        <input aria-label="Material" value={f.nome} maxLength={120} onChange={(e) => setF({ ...f, nome: e.target.value })} />
        <input
          aria-label="Observação"
          placeholder="Observação (opcional)"
          value={f.observacao ?? ''}
          onChange={(e) => setF({ ...f, observacao: e.target.value })}
        />
      </td>
      <td>
        <input aria-label="Unidade" value={f.unidade ?? ''} onChange={(e) => setF({ ...f, unidade: e.target.value })} />
      </td>
      <td>
        <input
          aria-label="Código"
          className="mono"
          placeholder="0.00.00.000.00"
          value={f.codigo ?? ''}
          onChange={(e) => setF({ ...f, codigo: e.target.value })}
        />
      </td>
      <td>
        <div className="minmax">
          <input aria-label="Mínimo" defaultValue={f.estoque_min ?? ''} onChange={(e) => setF({ ...f, estoque_min: num(e.target.value) })} />
          <input aria-label="Máximo" defaultValue={f.estoque_max ?? ''} onChange={(e) => setF({ ...f, estoque_max: num(e.target.value) })} />
        </div>
      </td>
      <td className="acoes-cel">
        <button
          type="button"
          className="btn-sm"
          disabled={ocupado || !f.nome.trim()}
          onClick={() => aoSalvar(f)}
        >
          Salvar
        </button>
        <button type="button" className="btn-sm" onClick={aoCancelar}>
          Cancelar
        </button>
        {item.id && (
          <button
            type="button"
            className="btn-sm btn-perigo"
            disabled={ocupado}
            onClick={() => {
              if (window.confirm(`Excluir "${item.nome}" da lista? As listas já enviadas não mudam.`))
                void executar(async () => {
                  await excluirItem(item)
                  aoCancelar()
                  window.dispatchEvent(new Event('listas-recarregar'))
                })
            }}
          >
            Excluir
          </button>
        )}
      </td>
    </tr>
  )
}

function ConfigModelo({ modelo, aoSalvar }: { modelo: ListaModelo; aoSalvar: () => void }) {
  const [nome, setNome] = useState(modelo.nome)
  const [grupo, setGrupo] = useState<Grupo | ''>(modelo.grupo ?? '')
  const [ativo, setAtivo] = useState(modelo.ativo)
  const { ocupado, executar } = useAcao()
  const mudou = nome !== modelo.nome || (grupo || null) !== modelo.grupo || ativo !== modelo.ativo
  return (
    <div className="card config-modelo">
      <Campo rotulo="Nome da lista">
        <input value={nome} maxLength={80} onChange={(e) => setNome(e.target.value)} />
      </Campo>
      <Campo rotulo="Lojas que usam">
        <select value={grupo} onChange={(e) => setGrupo(e.target.value as Grupo | '')}>
          <option value="">Todas as lojas</option>
          <option value="potato">Lojas Toasted Potato</option>
          <option value="kanpek">Lojas Kanpek</option>
        </select>
      </Campo>
      <label className="check-inline">
        <input type="checkbox" checked={ativo} onChange={(e) => setAtivo(e.target.checked)} />
        <span>Lista ativa (aparece para as lojas)</span>
      </label>
      {mudou && (
        <button
          type="button"
          className="btn-sm"
          disabled={ocupado || !nome.trim()}
          onClick={() =>
            void executar(async () => {
              await salvarModelo({ id: modelo.id, nome, tipo: modelo.tipo, grupo: grupo || null, ativo })
              aoSalvar()
            })
          }
        >
          Salvar alterações da lista
        </button>
      )}
    </div>
  )
}

function NovaListaBotao({ aoCriar }: { aoCriar: () => void }) {
  const { executar, ocupado } = useAcao()
  return (
    <button
      type="button"
      className="btn-sm"
      disabled={ocupado}
      onClick={() => {
        const nome = window.prompt('Nome da nova lista (ex.: Lista de compras Kanpek):')?.trim()
        if (!nome) return
        const tipo: TipoLista = window.confirm('É uma lista de COMPRAS? (OK = Compras, Cancelar = Depósito)') ? 'compras' : 'deposito'
        void executar(async () => {
          await salvarModelo({ nome, tipo, grupo: null, ativo: true })
          aoCriar()
        })
      }}
    >
      + Nova lista
    </button>
  )
}
