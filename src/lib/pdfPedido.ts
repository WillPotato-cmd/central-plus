// Gera a folha do pedido em PDF (A4) e entrega ao usuário:
// no app (Capacitor) abre o compartilhamento do celular; no navegador baixa o arquivo.
import { Capacitor } from '@capacitor/core'
import { Directory, Filesystem } from '@capacitor/filesystem'
import { Share } from '@capacitor/share'
import { jsPDF } from 'jspdf'
import autoTable from 'jspdf-autotable'

export interface LinhaPdf {
  codigo: string
  nome: string
  qtde: string
  un: string
}

export interface DadosPdf {
  loja: string
  data: string
  comCodigo: LinhaPdf[]
  semCodigo: Omit<LinhaPdf, 'codigo'>[]
}

const COR_CABECALHO: [number, number, number] = [31, 29, 26]
const COR_SEM_CODIGO: [number, number, number] = [194, 65, 12]

export function montarPdf(d: DadosPdf): jsPDF {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' })
  const linhas = d.comCodigo.length + d.semCodigo.length + (d.semCodigo.length ? 2 : 0)
  // Letra um pouco menor quando o pedido é grande, para caber numa folha
  const fonte = linhas <= 38 ? 10 : linhas <= 50 ? 9 : 8
  const estilo = {
    fontSize: fonte,
    cellPadding: fonte >= 10 ? 1.8 : 1.3,
    lineColor: [210, 205, 195] as [number, number, number],
    lineWidth: 0.2,
  }

  doc.setFont('helvetica', 'bold')
  doc.setFontSize(14)
  doc.text(`Solicitação de Compras · ${d.loja}`, 14, 16)
  doc.setFont('helvetica', 'normal')
  doc.setFontSize(9.5)
  doc.setTextColor(90)
  const n = d.comCodigo.length
  doc.text(
    `Gerado em ${d.data} · ${n} ite${n === 1 ? 'm' : 'ns'} com código${d.semCodigo.length ? ` · ${d.semCodigo.length} sem código` : ''}`,
    14,
    22,
  )
  doc.setTextColor(0)

  autoTable(doc, {
    startY: 27,
    head: [['Código', 'Nome', 'Qtde', 'UN', 'OK']],
    body: d.comCodigo.map((l) => [l.codigo, l.nome, l.qtde, l.un, '']),
    theme: 'grid',
    styles: estilo,
    headStyles: { fillColor: COR_CABECALHO, textColor: 255, fontStyle: 'bold' },
    alternateRowStyles: { fillColor: [247, 245, 240] },
    columnStyles: {
      0: { cellWidth: 36, font: 'courier' },
      2: { cellWidth: 18, halign: 'right', fontStyle: 'bold' },
      3: { cellWidth: 12 },
      4: { cellWidth: 11 },
    },
    margin: { left: 14, right: 14 },
  })

  if (d.semCodigo.length) {
    const y = (doc as jsPDF & { lastAutoTable: { finalY: number } }).lastAutoTable.finalY
    doc.setFont('helvetica', 'bold')
    doc.setFontSize(10.5)
    doc.text('Sem código no Central Mais (lançar à parte)', 14, y + 8)
    autoTable(doc, {
      startY: y + 10,
      head: [['Item da lista', 'Qtde', 'UN', 'OK']],
      body: d.semCodigo.map((l) => [l.nome, l.qtde, l.un, '']),
      theme: 'grid',
      styles: estilo,
      headStyles: { fillColor: COR_SEM_CODIGO, textColor: 255 },
      columnStyles: { 1: { cellWidth: 18, halign: 'right', fontStyle: 'bold' }, 2: { cellWidth: 22 }, 3: { cellWidth: 11 } },
      margin: { left: 14, right: 14 },
    })
  }

  const paginas = doc.getNumberOfPages()
  for (let i = 1; i <= paginas; i++) {
    doc.setPage(i)
    doc.setFontSize(8)
    doc.setTextColor(120)
    doc.text(`Página ${i} de ${paginas}`, 196, 290, { align: 'right' })
  }
  return doc
}

/** Salva ou compartilha o PDF. Retorna sem erro se a pessoa cancelar o compartilhamento. */
export async function entregarPdf(doc: jsPDF, nomeArquivo: string): Promise<void> {
  if (Capacitor.isNativePlatform()) {
    const base64 = doc.output('datauristring').split(',')[1]
    const { uri } = await Filesystem.writeFile({ path: nomeArquivo, data: base64, directory: Directory.Cache })
    try {
      await Share.share({ title: nomeArquivo, url: uri, dialogTitle: 'Salvar ou enviar o pedido' })
    } catch (e) {
      if (!/cancel/i.test((e as Error).message ?? '')) throw e
    }
    return
  }

  // iPhone com o Central+ na Tela de Início: o download direto não funciona bem,
  // então usa o compartilhamento do sistema (Salvar em Arquivos, WhatsApp…)
  const standalone =
    window.matchMedia?.('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone
  if (standalone && navigator.canShare) {
    const arquivo = new File([doc.output('blob')], nomeArquivo, { type: 'application/pdf' })
    if (navigator.canShare({ files: [arquivo] })) {
      try {
        await navigator.share({ files: [arquivo], title: nomeArquivo })
        return
      } catch (e) {
        if ((e as Error).name === 'AbortError') return
      }
    }
  }
  doc.save(nomeArquivo)
}
