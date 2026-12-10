// Avisos para os líderes
//   • PainelAvisos: Diretoria e Supervisão operacional escrevem, escolhem as
//     lojas e acompanham quem já confirmou a leitura.
//   • AvisosLider: o líder lê e confirma com "Li e estou ciente".
import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { Campo, Lightbox, Vazio, useAcao } from '../components/ui'
import { useAuth } from '../context/AuthContext'
import { useData } from '../context/DataContext'
import * as api from '../lib/api'
import { supabase } from '../lib/supabase'
import type { Aviso, DestinoAviso, Grupo, LeituraAviso } from '../lib/types'

const fmtData = (iso: string) =>
  new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })

function descreverDestino(a: Aviso): string {
  if (a.destino === 'todas') return 'Todas as lojas'
  if (a.destino === 'grupo') return a.grupo === 'kanpek' ? 'Lojas Kanpek' : 'Lojas Toasted Potato'
  return a.lojas.length <= 3 ? a.lojas.join(', ') : `${a.lojas.length} lojas`
}

// ---------------------------------------------------------------- dados (com tempo real)

export function useAvisos(comoEnvia: boolean, ligado = true) {
  const { usuario } = useAuth()
  const uid = ligado ? (usuario?.id ?? '') : ''
  const [avisos, setAvisos] = useState<Aviso[]>([])
  const [carregando, setCarregando] = useState(ligado)
  const [erro, setErro] = useState('')

  const recarregar = useCallback(async () => {
    if (!uid) return
    try {
      setAvisos(await api.listarAvisos({ comoEnvia, userId: uid }))
      setErro('')
    } catch (e) {
      setErro((e as Error).message)
    } finally {
      setCarregando(false)
    }
  }, [uid, comoEnvia])

  useEffect(() => {
    void recarregar()
    if (!uid) return
    // Aviso novo ou removido aparece sem precisar recarregar a página
    const canal = supabase
      .channel('avisos-' + uid + (comoEnvia ? '-envio' : ''))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'avisos' }, () => void recarregar())
      .subscribe()
    return () => {
      void supabase.removeChannel(canal)
    }
  }, [uid, comoEnvia, recarregar])

  const marcarLido = (id: string, quando: string) =>
    setAvisos((lista) => lista.map((a) => (a.id === id ? { ...a, lido_em: quando } : a)))

  return { avisos, carregando, erro, recarregar, marcarLido }
}

// ---------------------------------------------------------------- anexo

function AnexoAviso({ aviso }: { aviso: Aviso }) {
  const [url, setUrl] = useState<string>()
  const [zoom, setZoom] = useState(false)
  const { ocupado, executar } = useAcao()
  const ehPdf = (aviso.anexo_nome ?? aviso.anexo_caminho ?? '').toLowerCase().endsWith('.pdf')

  useEffect(() => {
    if (aviso.anexo_caminho && !ehPdf) void api.urlAnexoAviso(aviso.anexo_caminho).then(setUrl)
  }, [aviso.anexo_caminho, ehPdf])

  if (!aviso.anexo_caminho) return null
  if (ehPdf)
    return (
      <button
        type="button"
        className="btn-sm anexo-pdf"
        disabled={ocupado}
        onClick={() => void executar(() => api.abrirAnexoAviso(aviso.anexo_caminho!))}
      >
        📄 {aviso.anexo_nome ?? 'Abrir PDF'}
      </button>
    )
  return url ? (
    <>
      <img className="aviso-img" src={url} alt={aviso.anexo_nome ?? 'Anexo do aviso'} onClick={() => setZoom(true)} />
      {zoom && <Lightbox src={url} onClose={() => setZoom(false)} />}
    </>
  ) : (
    <small className="suave">Carregando anexo…</small>
  )
}

// ---------------------------------------------------------------- visão do líder

export function BannerAvisoImportante({ avisos, aoAbrir }: { avisos: Aviso[]; aoAbrir: () => void }) {
  const pendentes = avisos.filter((a) => a.importante && !a.lido_em)
  if (!pendentes.length) return null
  return (
    <button type="button" className="banner-aviso" onClick={aoAbrir}>
      <span aria-hidden="true">❗</span>
      <span>
        {pendentes.length === 1 ? (
          <>
            Aviso importante: <strong>{pendentes[0].titulo}</strong>
          </>
        ) : (
          <>Você tem {pendentes.length} avisos importantes para ler</>
        )}
      </span>
      <span className="banner-ver">Ver</span>
    </button>
  )
}

export function AvisosLider({
  avisos,
  carregando,
  erro,
  marcarLido,
}: {
  avisos: Aviso[]
  carregando: boolean
  erro: string
  marcarLido: (id: string, quando: string) => void
}) {
  const { ocupado, executar } = useAcao()
  if (carregando) return <div className="loading">Carregando avisos…</div>
  if (erro) return <Vazio>{erro}</Vazio>
  if (!avisos.length) return <Vazio>Nenhum aviso por enquanto.</Vazio>

  // Não lidos primeiro (importantes antes), depois os já confirmados
  const ordenados = [...avisos].sort(
    (a, b) =>
      Number(!!a.lido_em) - Number(!!b.lido_em) ||
      Number(b.importante && !b.lido_em) - Number(a.importante && !a.lido_em) ||
      b.criado_em.localeCompare(a.criado_em),
  )

  return (
    <div className="lista-avisos">
      {ordenados.map((a) => (
        <article key={a.id} className={`card aviso${a.importante ? ' importante' : ''}${a.lido_em ? ' lido' : ''}`}>
          <header className="aviso-topo">
            <div>
              {a.importante && <span className="tag tag-importante">Importante</span>}
              {!a.lido_em && <span className="tag tag-novo">Novo</span>}
              <h3>{a.titulo}</h3>
              <small className="suave">
                {a.autor_nome ?? 'Central+'} · {fmtData(a.criado_em)}
              </small>
            </div>
          </header>
          <p className="aviso-texto">{a.mensagem}</p>
          <AnexoAviso aviso={a} />
          <footer className="aviso-rodape">
            {a.lido_em ? (
              <span className="ciente">✓ Ciente em {fmtData(a.lido_em)}</span>
            ) : (
              <button
                type="button"
                className="submit-btn btn-ciente"
                disabled={ocupado}
                onClick={() =>
                  void executar(async () => {
                    const quando = await api.confirmarAviso(a.id)
                    marcarLido(a.id, quando ?? new Date().toISOString())
                  })
                }
              >
                Li e estou ciente
              </button>
            )}
          </footer>
        </article>
      ))}
    </div>
  )
}

// ---------------------------------------------------------------- quem envia

export function PainelAvisos() {
  const { avisos, carregando, erro, recarregar } = useAvisos(true)
  const [verRemovidos, setVerRemovidos] = useState(false)
  const lista = avisos.filter((a) => verRemovidos || a.ativo)
  const removidos = avisos.filter((a) => !a.ativo).length

  return (
    <div className="grid grid-avisos">
      <NovoAvisoForm aoEnviar={() => void recarregar()} />
      <section>
        <div className="avisos-cabecalho">
          <h2 className="titulo-secao">Avisos enviados</h2>
          {removidos > 0 && (
            <label className="check-inline">
              <input type="checkbox" checked={verRemovidos} onChange={(e) => setVerRemovidos(e.target.checked)} />
              Mostrar removidos ({removidos})
            </label>
          )}
        </div>
        {carregando ? (
          <div className="loading">Carregando…</div>
        ) : erro ? (
          <Vazio>{erro}</Vazio>
        ) : lista.length ? (
          lista.map((a) => <AvisoEnviado key={a.id} aviso={a} aoMudar={() => void recarregar()} />)
        ) : (
          <Vazio>Nenhum aviso enviado ainda.</Vazio>
        )}
      </section>
    </div>
  )
}

function NovoAvisoForm({ aoEnviar }: { aoEnviar: () => void }) {
  const { usuario } = useAuth()
  const { lojas } = useData()
  const ativas = lojas.filter((l) => l.ativo)
  const { ocupado, executar } = useAcao()
  const [titulo, setTitulo] = useState('')
  const [mensagem, setMensagem] = useState('')
  const [importante, setImportante] = useState(false)
  const [destino, setDestino] = useState<DestinoAviso>('todas')
  const [grupo, setGrupo] = useState<Grupo>('potato')
  const [escolhidas, setEscolhidas] = useState<string[]>([])
  const [arquivo, setArquivo] = useState<File | null>(null)
  const [chaveArquivo, setChaveArquivo] = useState(0)

  const alcance =
    destino === 'todas' ? ativas.length : destino === 'grupo' ? ativas.filter((l) => l.grupo === grupo).length : escolhidas.length

  function enviar(e: FormEvent) {
    e.preventDefault()
    if (!usuario) return
    if (!titulo.trim() || !mensagem.trim()) return window.alert('Preencha o título e a mensagem.')
    if (destino === 'lojas' && !escolhidas.length) return window.alert('Escolha pelo menos uma loja.')
    const para =
      destino === 'todas'
        ? 'todas as lojas'
        : destino === 'grupo'
          ? `as lojas ${grupo === 'kanpek' ? 'Kanpek' : 'Toasted Potato'}`
          : `${escolhidas.length} loja(s)`
    if (!window.confirm(`Enviar o aviso "${titulo.trim()}" para ${para}? Os líderes recebem notificação no celular.`)) return
    void executar(async () => {
      await api.enviarAviso(
        { titulo: titulo.trim(), mensagem: mensagem.trim(), importante, destino, grupo, lojas: escolhidas, arquivo },
        usuario.id,
      )
      setTitulo('')
      setMensagem('')
      setImportante(false)
      setDestino('todas')
      setEscolhidas([])
      setArquivo(null)
      setChaveArquivo((k) => k + 1)
      aoEnviar()
    })
  }

  return (
    <form className="card" onSubmit={enviar}>
      <h2>Novo aviso para os líderes</h2>
      <Campo rotulo="Título">
        <input value={titulo} maxLength={120} onChange={(e) => setTitulo(e.target.value)} placeholder="Ex.: Novo horário de funcionamento" />
      </Campo>
      <Campo rotulo="Mensagem">
        <textarea value={mensagem} maxLength={4000} rows={6} onChange={(e) => setMensagem(e.target.value)} placeholder="Escreva o aviso" />
      </Campo>

      <Campo rotulo="Para quem">
        <div className="seletor" role="radiogroup" aria-label="Para quem">
          {(
            [
              ['todas', 'Todas as lojas'],
              ['grupo', 'Um grupo'],
              ['lojas', 'Escolher lojas'],
            ] as [DestinoAviso, string][]
          ).map(([v, r]) => (
            <button key={v} type="button" role="radio" aria-checked={destino === v} className={destino === v ? 'active' : ''} onClick={() => setDestino(v)}>
              {r}
            </button>
          ))}
        </div>
      </Campo>
      {destino === 'grupo' && (
        <Campo rotulo="Grupo">
          <select value={grupo} onChange={(e) => setGrupo(e.target.value as Grupo)}>
            <option value="potato">Toasted Potato</option>
            <option value="kanpek">Kanpek</option>
          </select>
        </Campo>
      )}
      {destino === 'lojas' && (
        <div className="checkbox-group">
          {ativas.map((l) => (
            <label className="checkbox-item" key={l.nome}>
              <input
                type="checkbox"
                checked={escolhidas.includes(l.nome)}
                onChange={(e) =>
                  setEscolhidas((atual) => (e.target.checked ? [...atual, l.nome] : atual.filter((x) => x !== l.nome)))
                }
              />
              {l.nome}
            </label>
          ))}
        </div>
      )}
      <p className="suave alcance">Vai para os líderes de {alcance} loja(s).</p>

      <Campo rotulo="Anexo (opcional): foto ou PDF, até 15 MB">
        <input
          key={chaveArquivo}
          type="file"
          accept="image/*,application/pdf"
          onChange={(e) => setArquivo(e.target.files?.[0] ?? null)}
        />
      </Campo>
      <label className="check-inline importante-check">
        <input type="checkbox" checked={importante} onChange={(e) => setImportante(e.target.checked)} />
        <span>
          Marcar como <strong>importante</strong> (fica em destaque no painel dos líderes)
        </span>
      </label>
      <button type="submit" className="submit-btn" disabled={ocupado}>
        {ocupado ? 'Enviando…' : 'Enviar aviso'}
      </button>
    </form>
  )
}

function AvisoEnviado({ aviso: a, aoMudar }: { aviso: Aviso; aoMudar: () => void }) {
  const { usuario } = useAuth()
  const { ocupado, executar } = useAcao()
  const [aberto, setAberto] = useState(false)
  const [leituras, setLeituras] = useState<LeituraAviso[] | null>(null)
  const podeRemover = a.ativo && (usuario?.tag === 'Diretoria' || a.autor_id === usuario?.id)
  const total = a.total ?? 0
  const lidos = a.lidos ?? 0

  function alternar() {
    const abrir = !aberto
    setAberto(abrir)
    if (abrir) void executar(async () => setLeituras(await api.leiturasDoAviso(a.id)))
  }

  const confirmaram = (leituras ?? []).filter((l) => l.lido_em)
  const faltam = (leituras ?? []).filter((l) => !l.lido_em)

  return (
    <article className={`card aviso enviado${a.importante ? ' importante' : ''}${a.ativo ? '' : ' removido'}`}>
      <header className="aviso-topo">
        <div>
          {a.importante && <span className="tag tag-importante">Importante</span>}
          {!a.ativo && <span className="tag">Removido</span>}
          <h3>{a.titulo}</h3>
          <small className="suave">
            {a.autor_nome ?? '–'} · {fmtData(a.criado_em)} · {descreverDestino(a)}
          </small>
        </div>
        <div className="aviso-progresso" title="Líderes que confirmaram a leitura">
          <strong>
            {lidos}/{total}
          </strong>
          <small>cientes</small>
        </div>
      </header>
      <p className="aviso-texto">{a.mensagem}</p>
      <AnexoAviso aviso={a} />
      <div className="barra-ciente" aria-hidden="true">
        <span style={{ width: total ? `${(lidos / total) * 100}%` : 0 }} />
      </div>
      <footer className="aviso-rodape">
        <button type="button" className="btn-sm" onClick={alternar}>
          {aberto ? 'Esconder' : 'Ver quem confirmou'}
        </button>
        {podeRemover && (
          <button
            type="button"
            className="btn-sm btn-perigo"
            disabled={ocupado}
            onClick={() => {
              if (!window.confirm(`Remover o aviso "${a.titulo}" do painel dos líderes?`)) return
              void executar(async () => {
                await api.removerAviso(a)
                aoMudar()
              })
            }}
          >
            Remover
          </button>
        )}
      </footer>
      {aberto && (
        <div className="leituras">
          {leituras == null ? (
            <small className="suave">Carregando…</small>
          ) : !leituras.length ? (
            <small className="suave">Nenhum líder ativo nas lojas deste aviso.</small>
          ) : (
            <>
              <div>
                <h4>Faltam ({faltam.length})</h4>
                <ul>
                  {faltam.map((l) => (
                    <li key={l.usuario_id}>
                      {l.nome} <small className="suave">{(l.lojas ?? []).join(', ')}</small>
                    </li>
                  ))}
                </ul>
              </div>
              <div>
                <h4>Cientes ({confirmaram.length})</h4>
                <ul>
                  {confirmaram.map((l) => (
                    <li key={l.usuario_id}>
                      {l.nome} <small className="suave">{fmtData(l.lido_em!)}</small>
                    </li>
                  ))}
                </ul>
              </div>
            </>
          )}
        </div>
      )}
    </article>
  )
}
