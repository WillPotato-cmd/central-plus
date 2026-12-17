// Listas de pedido (Compras e Depósito): modelos, preenchimento, PDF e envio.
import { Browser } from '@capacitor/browser'
import { Capacitor } from '@capacitor/core'
import { Directory, Filesystem } from '@capacitor/filesystem'
import { Share } from '@capacitor/share'
import { ErroApp, falhar, registrarLog, urlAssinada } from './api'
import { caber, montarPdf, Pagina } from './pdf'
import { supabase } from './supabase'
import type { Grupo } from './types'

export const BUCKET_LISTAS = 'listas'

export type TipoLista = 'compras' | 'deposito'

export interface ListaItem {
  id: string
  modelo_id: string
  ordem: number
  secao: string | null
  nome: string
  unidade: string | null
  codigo: string | null
  estoque_min: number | null
  estoque_max: number | null
  /** dica mostrada no item (ex.: nome no sistema, outras apresentações) */
  observacao: string | null
  ativo: boolean
}

export interface ListaModelo {
  id: string
  nome: string
  tipo: TipoLista
  grupo: Grupo | null
  ativo: boolean
  ordem: number
  itens: ListaItem[]
}

export interface ItemPreenchido {
  secao: string | null
  nome: string
  unidade: string | null
  codigo: string | null
  estoque: string
  pedido: string
}

export interface ListaEnviada {
  id: string
  modelo_id: string | null
  modelo_nome: string
  tipo: TipoLista
  loja: string
  autor_nome: string | null
  criado_em: string
  itens: ItemPreenchido[]
  itens_pedidos: number
  observacao: string | null
  pdf_caminho: string | null
  visto_em: string | null
  visto_por: string | null
}

// ---------------------------------------------------------------- modelos

export async function listarModelos(): Promise<ListaModelo[]> {
  const { data, error } = await supabase
    .from('listas_modelos')
    .select('*, itens:listas_itens(*)')
    .order('ordem')
  if (error) falhar('Não foi possível carregar as listas', error)
  return ((data ?? []) as ListaModelo[]).map((m) => ({
    ...m,
    itens: [...(m.itens ?? [])].sort((a, b) => a.ordem - b.ordem),
  }))
}

/** Modelos que a loja usa (todas as lojas ou só as do grupo dela) */
export function modelosDaLoja(modelos: ListaModelo[], grupo: Grupo | undefined): ListaModelo[] {
  return modelos.filter((m) => m.ativo && (!m.grupo || m.grupo === grupo))
}

export async function salvarItem(item: Partial<ListaItem> & { modelo_id: string; nome: string }): Promise<void> {
  const dados = {
    modelo_id: item.modelo_id,
    ordem: item.ordem ?? 0,
    secao: item.secao?.trim() || null,
    nome: item.nome.trim(),
    unidade: item.unidade?.trim() || null,
    codigo: item.codigo?.trim() || null,
    estoque_min: item.estoque_min ?? null,
    estoque_max: item.estoque_max ?? null,
    observacao: item.observacao?.trim() || null,
    ativo: item.ativo ?? true,
  }
  const { error } = item.id
    ? await supabase.from('listas_itens').update(dados).eq('id', item.id)
    : await supabase.from('listas_itens').insert(dados)
  if (error) falhar('Não foi possível salvar o item', error)
}

export async function excluirItem(item: ListaItem): Promise<void> {
  const { error } = await supabase.from('listas_itens').delete().eq('id', item.id)
  if (error) falhar('Não foi possível excluir o item', error)
  await registrarLog(`Excluiu o item "${item.nome}" de uma lista de pedido`)
}

/** Troca a posição de dois itens */
export async function trocarOrdem(a: ListaItem, b: ListaItem): Promise<void> {
  const r1 = await supabase.from('listas_itens').update({ ordem: b.ordem }).eq('id', a.id)
  const r2 = await supabase.from('listas_itens').update({ ordem: a.ordem }).eq('id', b.id)
  if (r1.error || r2.error) falhar('Não foi possível mudar a ordem', r1.error ?? r2.error)
}

export async function salvarModelo(m: { id?: string; nome: string; tipo: TipoLista; grupo: Grupo | null; ativo: boolean }): Promise<void> {
  const dados = { nome: m.nome.trim(), tipo: m.tipo, grupo: m.grupo, ativo: m.ativo }
  const { error } = m.id
    ? await supabase.from('listas_modelos').update(dados).eq('id', m.id)
    : await supabase.from('listas_modelos').insert(dados)
  if (error) falhar('Não foi possível salvar a lista', error)
  await registrarLog(`${m.id ? 'Alterou' : 'Criou'} a lista de pedido "${m.nome.trim()}"`)
}

// ---------------------------------------------------------------- rascunho (no aparelho)

const chaveRascunho = (loja: string, modelo: string) => `centralplus:lista:${loja}:${modelo}`

export interface Rascunho {
  valores: Record<string, { estoque: string; pedido: string }>
  posicao: number
  observacao: string
  atualizado: string
}

export function lerRascunho(loja: string, modelo: string): Rascunho | null {
  try {
    const r = JSON.parse(localStorage.getItem(chaveRascunho(loja, modelo)) ?? 'null') as Rascunho | null
    return r && r.valores ? r : null
  } catch {
    return null
  }
}

export function guardarRascunho(loja: string, modelo: string, r: Omit<Rascunho, 'atualizado'>): void {
  try {
    localStorage.setItem(chaveRascunho(loja, modelo), JSON.stringify({ ...r, atualizado: new Date().toISOString() }))
  } catch {
    /* sem armazenamento: o preenchimento continua, só não é lembrado */
  }
}

export function apagarRascunho(loja: string, modelo: string): void {
  try {
    localStorage.removeItem(chaveRascunho(loja, modelo))
  } catch {
    /* nada a fazer */
  }
}

// ---------------------------------------------------------------- PDF

const fmtDataHora = (d: Date) =>
  d.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })

export function gerarPdfLista(l: {
  modelo_nome: string
  loja: string
  autor_nome: string | null
  criado_em: Date
  itens: ItemPreenchido[]
  observacao?: string | null
}): Blob {
  const M = 34 // margem
  const paginas: Pagina[] = []
  let p = new Pagina()
  const L = p.largura - M * 2
  // Colunas: código · material · unidade · estoque · pedido
  const col = { codigo: M, material: M + 82, unidade: M + L - 190, estoque: M + L - 105, pedido: M + L }
  const larguraMaterial = col.unidade - col.material - 8
  const ALT = 15
  const pedidos = l.itens.filter((i) => i.pedido.trim()).length
  let y = 0

  const cabecalhoTabela = () => {
    p.retangulo(M, y, L, 16, [0.2, 0.2, 0.2])
    const b = { negrito: true, cor: [1, 1, 1] as [number, number, number] }
    p.texto(col.codigo + 4, y + 4, 'CÓDIGO', 7.5, b)
    p.texto(col.material, y + 4, 'MATERIAL', 7.5, b)
    p.texto(col.unidade, y + 4, 'UNIDADE', 7.5, b)
    p.texto(col.estoque + 20, y + 4, 'ESTOQUE', 7.5, { ...b, direita: true })
    p.texto(col.pedido - 4, y + 4, 'PEDIDO', 7.5, { ...b, direita: true })
    y += 18
  }

  const novaPagina = (primeira: boolean) => {
    if (!primeira) {
      paginas.push(p)
      p = new Pagina()
    }
    y = M
    if (primeira) {
      p.texto(M, y, `${l.modelo_nome} · ${l.loja}`, 16, { negrito: true })
      y += 22
      p.texto(M, y, `Preenchida em ${fmtDataHora(l.criado_em)}${l.autor_nome ? ' por ' + l.autor_nome : ''}`, 9, {
        cor: [0.35, 0.35, 0.35],
      })
      p.texto(M + L, y, `${pedidos} ${pedidos === 1 ? 'item pedido' : 'itens pedidos'} de ${l.itens.length}`, 9, {
        negrito: true,
        direita: true,
      })
      y += 20
    } else {
      p.texto(M, y, `${l.modelo_nome} · ${l.loja} (continuação)`, 9, { negrito: true, cor: [0.35, 0.35, 0.35] })
      y += 16
    }
    cabecalhoTabela()
  }

  novaPagina(true)
  let secaoAtual: string | null | undefined = undefined
  let zebra = false
  for (const it of l.itens) {
    const precisaSecao = it.secao !== secaoAtual && !!it.secao
    if (y + ALT + (precisaSecao ? 18 : 0) > p.altura - M - 14) {
      novaPagina(false)
      if (!precisaSecao && it.secao) {
        p.texto(M + 4, y + 3, `${it.secao.toUpperCase()} (cont.)`, 7.5, { negrito: true, cor: [0.4, 0.4, 0.4] })
        y += 16
      }
    }
    if (precisaSecao) {
      y += 2
      p.texto(M + 4, y + 3, it.secao!.toUpperCase(), 8, { negrito: true, cor: [0.3, 0.3, 0.3] })
      y += 14
      p.linha(M, y, M + L, y, [0.6, 0.6, 0.6], 0.8)
      y += 2
      zebra = false
    }
    secaoAtual = it.secao
    const temPedido = !!it.pedido.trim()
    if (temPedido) p.retangulo(M, y, L, ALT, [1, 0.93, 0.85])
    else if (zebra) p.retangulo(M, y, L, ALT, [0.965, 0.965, 0.965])
    zebra = !zebra
    const ty = y + 3.5
    p.texto(col.codigo + 4, ty, it.codigo || '—', 8, { cor: it.codigo ? [0.15, 0.15, 0.15] : [0.6, 0.6, 0.6] })
    p.texto(col.material, ty, caber(it.nome, larguraMaterial, 8.5, temPedido), 8.5, { negrito: temPedido })
    p.texto(col.unidade, ty, caber(it.unidade ?? '', col.estoque - col.unidade - 30, 8), 8, { cor: [0.35, 0.35, 0.35] })
    p.texto(col.estoque + 20, ty, caber(it.estoque.trim() || '—', 70, 8.5), 8.5, { direita: true })
    p.texto(col.pedido - 4, ty, caber(it.pedido.trim() || '—', 70, 9, temPedido), 9, { direita: true, negrito: temPedido })
    y += ALT
    p.linha(M, y, M + L, y, [0.88, 0.88, 0.88], 0.4)
  }

  if (l.observacao?.trim()) {
    if (y + 40 > p.altura - M - 14) novaPagina(false)
    y += 12
    p.texto(M, y, 'Observação:', 9, { negrito: true })
    y += 13
    // quebra simples em linhas
    const palavras = l.observacao.trim().split(/\s+/)
    let linha = ''
    for (const w of palavras) {
      const teste = linha ? linha + ' ' + w : w
      if (caber(teste, L, 9) !== teste) {
        p.texto(M, y, linha, 9)
        y += 12
        linha = w
      } else linha = teste
    }
    if (linha) p.texto(M, y, linha, 9)
  }

  paginas.push(p)
  paginas.forEach((pg, i) =>
    pg.texto(pg.largura - M, pg.altura - M + 4, `Central+ · página ${i + 1} de ${paginas.length}`, 7.5, {
      direita: true,
      cor: [0.5, 0.5, 0.5],
    }),
  )
  return montarPdf(paginas, `${l.modelo_nome} - ${l.loja}`)
}

export function nomeArquivoPdf(l: { modelo_nome: string; loja: string; criado_em: Date | string }): string {
  const d = new Date(l.criado_em)
  const data = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  const limpo = (s: string) =>
    s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '')
  return `${limpo(l.modelo_nome)}_${limpo(l.loja)}_${data}.pdf`
}

function emBase64(blob: Blob): Promise<string> {
  return new Promise((ok, falha) => {
    const r = new FileReader()
    r.onload = () => ok(String(r.result).split(',')[1] ?? '')
    r.onerror = () => falha(r.error)
    r.readAsDataURL(blob)
  })
}

/**
 * Entrega o PDF:
 *   • app (Android/iPhone): abre o compartilhamento do celular (salvar, WhatsApp, e-mail…);
 *   • iPhone com o Central+ na Tela de Início: compartilhamento do sistema;
 *   • navegador: baixa o arquivo.
 * Sem o arquivo em mãos (lista antiga), baixa do armazenamento antes.
 */
export async function abrirPdf(recebido: Blob | null, caminho: string | null, nome: string): Promise<void> {
  let blob: Blob
  if (recebido) blob = recebido
  else {
    if (!caminho) throw new ErroApp('Esta lista não tem PDF.')
    const { data, error } = await supabase.storage.from(BUCKET_LISTAS).download(caminho)
    if (error || !data) {
      // Último recurso: abre o link do arquivo
      const url = await urlAssinada(BUCKET_LISTAS, caminho)
      if (!url) throw new ErroApp('Não foi possível abrir o PDF.')
      if (Capacitor.isNativePlatform()) await Browser.open({ url })
      else window.open(url, '_blank', 'noopener')
      return
    }
    blob = data
  }

  if (Capacitor.isNativePlatform()) {
    const { uri } = await Filesystem.writeFile({ path: nome, data: await emBase64(blob), directory: Directory.Cache })
    try {
      await Share.share({ title: nome, url: uri, dialogTitle: 'Salvar ou enviar a lista' })
    } catch (e) {
      if (!/cancel/i.test((e as Error).message ?? '')) throw e
    }
    return
  }

  const standalone =
    window.matchMedia?.('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone
  if (standalone && navigator.canShare) {
    const arquivo = new File([blob], nome, { type: 'application/pdf' })
    if (navigator.canShare({ files: [arquivo] })) {
      try {
        await navigator.share({ files: [arquivo], title: nome })
        return
      } catch (e) {
        if ((e as Error).name === 'AbortError') return
      }
    }
  }

  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = nome
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

// ---------------------------------------------------------------- envio e consulta

export async function enviarLista(l: {
  modelo: ListaModelo
  loja: string
  itens: ItemPreenchido[]
  observacao: string
  userId: string
  autorNome: string | null
}): Promise<{ id: string; blob: Blob; caminho: string; nome: string }> {
  const id = crypto.randomUUID()
  const criado = new Date()
  const blob = gerarPdfLista({
    modelo_nome: l.modelo.nome,
    loja: l.loja,
    autor_nome: l.autorNome,
    criado_em: criado,
    itens: l.itens,
    observacao: l.observacao,
  })
  const caminho = `${l.userId}/${id}.pdf`
  const { error: eUp } = await supabase.storage
    .from(BUCKET_LISTAS)
    .upload(caminho, blob, { contentType: 'application/pdf', upsert: false })
  if (eUp) falhar('Não foi possível guardar o PDF', eUp)

  const { error } = await supabase.from('listas_pedidos').insert({
    id,
    modelo_id: l.modelo.id,
    modelo_nome: l.modelo.nome,
    tipo: l.modelo.tipo,
    loja: l.loja,
    itens: l.itens,
    observacao: l.observacao.trim() || null,
    pdf_caminho: caminho,
  })
  if (error) {
    await supabase.storage.from(BUCKET_LISTAS).remove([caminho])
    falhar('Não foi possível enviar a lista', error)
  }
  await registrarLog(`Enviou a ${l.modelo.nome.toLowerCase()} da loja ${l.loja}`)
  return { id, blob, caminho, nome: nomeArquivoPdf({ modelo_nome: l.modelo.nome, loja: l.loja, criado_em: criado }) }
}

export async function listarEnviadas(loja?: string): Promise<ListaEnviada[]> {
  let q = supabase.from('listas_pedidos').select('*').order('criado_em', { ascending: false }).limit(200)
  if (loja) q = q.eq('loja', loja)
  const { data, error } = await q
  if (error) falhar('Não foi possível carregar as listas enviadas', error)
  return (data ?? []) as ListaEnviada[]
}

export async function marcarVista(id: string): Promise<void> {
  const { error } = await supabase.rpc('marcar_lista_vista', { p_lista: id })
  if (error) falhar('Não foi possível marcar como vista', error)
}
