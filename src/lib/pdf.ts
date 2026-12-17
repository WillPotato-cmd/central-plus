// Gerador de PDF pequeno e sem dependências, para tabelas simples (A4, Helvetica).
// Usado nas listas de pedido: cabeçalho, seções e linhas com código, material,
// unidade, estoque e pedido.

const A4 = { w: 595.28, h: 841.89 }

// Larguras da Helvetica (em milésimos do tamanho da fonte), caracteres 32 a 126
const LARG = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556,
  556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833,
  722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556,
  556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334,
  260, 334, 584,
]

// Caracteres fora do Latin-1 que existem na codificação WinAnsi
const WINANSI: Record<string, number> = {
  '€': 0x80, '‚': 0x82, 'ƒ': 0x83, '„': 0x84, '…': 0x85, '†': 0x86, '‡': 0x87, 'ˆ': 0x88, '‰': 0x89, 'Š': 0x8a,
  '‹': 0x8b, 'Œ': 0x8c, 'Ž': 0x8e, '‘': 0x91, '’': 0x92, '“': 0x93, '”': 0x94, '•': 0x95, '–': 0x96, '—': 0x97,
  '˜': 0x98, '™': 0x99, 'š': 0x9a, '›': 0x9b, 'œ': 0x9c, 'ž': 0x9e, 'Ÿ': 0x9f,
}

function largura(texto: string, tamanho: number, negrito = false): number {
  let t = 0
  for (const ch of texto.normalize('NFD').replace(/[\u0300-\u036f]/g, '')) {
    const c = ch.charCodeAt(0)
    t += c >= 32 && c <= 126 ? LARG[c - 32] : 556
  }
  return (t * tamanho * (negrito ? 1.05 : 1)) / 1000
}

/** Corta o texto com "…" para caber na largura */
export function caber(texto: string, max: number, tamanho: number, negrito = false): string {
  if (largura(texto, tamanho, negrito) <= max) return texto
  let t = texto
  while (t.length > 1 && largura(t + '…', tamanho, negrito) > max) t = t.slice(0, -1)
  return t.trimEnd() + '…'
}

function bytesTexto(texto: string): number[] {
  const out: number[] = []
  for (const ch of texto) {
    const c = ch.codePointAt(0)!
    let b = c <= 0xff && (c >= 0x20 || c === 0x0a) ? c : (WINANSI[ch] ?? 0x3f)
    if (b >= 0x80 && b <= 0x9f && !Object.values(WINANSI).includes(b)) b = 0x3f
    // ( ) \ precisam de escape dentro da string do PDF
    if (b === 0x28 || b === 0x29 || b === 0x5c) out.push(0x5c)
    out.push(b)
  }
  return out
}

type Cor = [number, number, number]

/** Página em construção: comandos de desenho em coordenadas a partir do topo */
export class Pagina {
  partes: (string | number[])[] = []
  constructor(public largura = A4.w, public altura = A4.h) {}

  texto(x: number, yTopo: number, texto: string, tam = 9, opcoes: { negrito?: boolean; cor?: Cor; direita?: boolean } = {}) {
    const larg = largura(texto, tam, opcoes.negrito)
    const px = opcoes.direita ? x - larg : x
    const [r, g, b] = opcoes.cor ?? [0.12, 0.12, 0.12]
    const y = this.altura - yTopo - tam * 0.8
    this.partes.push(`BT ${r} ${g} ${b} rg /${opcoes.negrito ? 'F2' : 'F1'} ${tam} Tf ${px.toFixed(2)} ${y.toFixed(2)} Td (`)
    this.partes.push(bytesTexto(texto))
    this.partes.push(') Tj ET\n')
  }

  retangulo(x: number, yTopo: number, w: number, h: number, cor: Cor) {
    const y = this.altura - yTopo - h
    this.partes.push(`${cor[0]} ${cor[1]} ${cor[2]} rg ${x.toFixed(2)} ${y.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re f\n`)
  }

  linha(x1: number, y1Topo: number, x2: number, y2Topo: number, cor: Cor = [0.8, 0.8, 0.8], espessura = 0.5) {
    this.partes.push(
      `${cor[0]} ${cor[1]} ${cor[2]} RG ${espessura} w ${x1.toFixed(2)} ${(this.altura - y1Topo).toFixed(2)} m ${x2.toFixed(2)} ${(this.altura - y2Topo).toFixed(2)} l S\n`,
    )
  }

  conteudo(): Uint8Array {
    const bytes: number[] = []
    for (const p of this.partes) {
      if (typeof p === 'string') for (let i = 0; i < p.length; i++) bytes.push(p.charCodeAt(i))
      else bytes.push(...p)
    }
    return new Uint8Array(bytes)
  }
}

/** Junta as páginas num arquivo PDF */
export function montarPdf(paginas: Pagina[], titulo = 'Central+'): Blob {
  const enc = new TextEncoder()
  const partes: Uint8Array[] = []
  const offsets: number[] = []
  let total = 0
  const add = (b: Uint8Array | string) => {
    const u = typeof b === 'string' ? enc.encode(b) : b
    partes.push(u)
    total += u.length
  }

  const n = paginas.length
  // 1 catálogo · 2 páginas · 3 fonte normal · 4 negrito · 5 info · depois página/conteúdo
  const idPagina = (i: number) => 6 + i * 2
  const idConteudo = (i: number) => 7 + i * 2
  const objeto = (id: number, corpo: () => void) => {
    offsets[id] = total
    add(`${id} 0 obj\n`)
    corpo()
    add('\nendobj\n')
  }

  add('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n')
  objeto(1, () => add('<< /Type /Catalog /Pages 2 0 R >>'))
  objeto(2, () => add(`<< /Type /Pages /Count ${n} /Kids [${paginas.map((_, i) => `${idPagina(i)} 0 R`).join(' ')}] >>`))
  objeto(3, () => add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>'))
  objeto(4, () => add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>'))
  objeto(5, () => {
    add('<< /Producer (Central+) /Title (')
    add(new Uint8Array(bytesTexto(titulo)))
    add(') >>')
  })
  paginas.forEach((p, i) => {
    objeto(idPagina(i), () =>
      add(
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${p.largura} ${p.altura}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${idConteudo(i)} 0 R >>`,
      ),
    )
    const c = p.conteudo()
    objeto(idConteudo(i), () => {
      add(`<< /Length ${c.length} >>\nstream\n`)
      add(c)
      add('\nendstream')
    })
  })

  const totalObjs = 6 + n * 2
  const inicioXref = total
  let xref = `xref\n0 ${totalObjs}\n0000000000 65535 f \n`
  for (let id = 1; id < totalObjs; id++) xref += `${String(offsets[id]).padStart(10, '0')} 00000 n \n`
  add(xref)
  add(`trailer\n<< /Size ${totalObjs} /Root 1 0 R /Info 5 0 R >>\nstartxref\n${inicioXref}\n%%EOF\n`)
  return new Blob(partes as BlobPart[], { type: 'application/pdf' })
}

export const PAGINA_A4 = A4
