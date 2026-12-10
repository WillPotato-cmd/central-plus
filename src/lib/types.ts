export type Tag = 'Diretoria' | 'Central' | 'Líder' | 'Supervisão'
export type TipoSupervisao = 'operacao' | 'administrativa' | ''
export type Status = 'pendente' | 'em_andamento' | 'aguardando' | 'concluido'
export type Prioridade = 'baixa' | 'normal' | 'urgente'
export type TipoAuditoria = 'presencial' | 'adm'
export type Tema = 'centralplus' | 'potato' | 'kanpek'
export type Modo = 'auto' | 'claro' | 'escuro'
export type Grupo = 'potato' | 'kanpek'

export interface Usuario {
  id: string
  nome: string
  email: string
  tag: Tag
  lojas_acesso: string[] | null
  setores_acesso: string[] | null
  tipo_supervisao: TipoSupervisao | null
  ativo: boolean | null
  /** Tema escolhido (Central, Supervisão, Diretoria). Líder usa o do grupo. */
  tema?: Tema | null
  modo?: Modo | null
}

export interface Loja {
  nome: string
  ativo: boolean
  grupo: Grupo
  /** Loja correspondente no Avalia Potato (ligada pela Diretoria) */
  avalia_loja_id?: string | null
}

export interface Solicitacao {
  id: string
  loja: string
  setor: string
  titulo: string
  descricao: string | null
  prioridade: Prioridade
  imagem: string | null
  status: Status
  resposta: string | null
  criador_id: string | null
  criado_em: string | null
  timestamp: number | null
  atualizado_em?: string | null
  /** Quando foi concluída (só existe para as concluídas a partir de 28/11/2026) */
  concluido_em?: string | null
  /** URL assinada (temporária) da imagem; só existe no app, não no banco */
  imagemUrl?: string
}

export interface LogItem {
  id: number
  usuario_nome: string | null
  ip: string | null
  acao: string
  criado_em: string | null
}

export interface NotaAuditoria {
  loja: string
  ano: number
  mes: number
  tipo: TipoAuditoria
  nota: number | null
}

export interface DocAuditoria {
  loja: string
  ano: number
  tipo: TipoAuditoria
  caminho: string
  nome_arquivo: string
}

export interface Resposta {
  id: number
  solicitacao_id: string
  autor_nome: string
  autor_tag: string | null
  tipo: 'resposta' | 'encaminhamento'
  texto: string
  criado_em: string
}

// ---------------------------------------------------------------- avisos

export type DestinoAviso = 'todas' | 'grupo' | 'lojas'

export interface Aviso {
  id: string
  titulo: string
  mensagem: string
  importante: boolean
  destino: DestinoAviso
  grupo: Grupo | null
  lojas: string[]
  anexo_caminho: string | null
  anexo_nome: string | null
  autor_id: string | null
  autor_nome: string | null
  criado_em: string
  ativo: boolean
  /** Líder: quando confirmou ("Li e estou ciente") */
  lido_em?: string | null
  /** Quem envia: quantos líderes o aviso alcança e quantos confirmaram */
  total?: number
  lidos?: number
}

export interface LeituraAviso {
  usuario_id: string
  nome: string
  lojas: string[] | null
  lido_em: string | null
}
