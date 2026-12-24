import { jsPDF } from 'jspdf'
import autoTable from 'jspdf-autotable'
import type { CellInput, RowInput } from 'jspdf-autotable'
import { APP_NAME, LOGO_MARK } from './brand'

// One description of a report feeds both the PDF and the CSV, so the two files always hold the same data.
export type ReportCellFormat = 'text' | 'number' | 'currency' | 'datetime'
export type ReportColumn = { label: string; format?: ReportCellFormat; width?: number }
export type ReportCell = string | number | null
export type ReportSection = { title: string; note?: string; columns: ReportColumn[]; rows: ReportCell[][]; emptyText: string }
export type ReportStat = { label: string; value: number | string; format?: ReportCellFormat; note?: string }
export type ReportDocument = {
  title: string
  storeName: string
  periodLabel?: string
  scopeLabel: string
  preparedBy?: string
  generatedAt: Date
  stats: ReportStat[]
  sections: ReportSection[]
  fileStem: string
}

// App palette (App.css tokens) as RGB for jsPDF.
const INK: [number, number, number] = [46, 26, 8]
const INK_2: [number, number, number] = [90, 67, 48]
const INK_3: [number, number, number] = [112, 90, 68]
const BRAND: [number, number, number] = [121, 60, 5]
const BRAND_SOFT: [number, number, number] = [243, 229, 195]
const SURFACE_MUTED: [number, number, number] = [250, 245, 233]
const LINE: [number, number, number] = [234, 223, 200]

const currencyFormatter = new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 })
const numberFormatter = new Intl.NumberFormat('id-ID')

function formatDisplay(value: ReportCell, format: ReportCellFormat = 'text') {
  if (value === null || value === '') return '-'
  if (format === 'currency') return currencyFormatter.format(Number(value)).replace(/\u00a0/g, ' ')
  if (format === 'number') return numberFormatter.format(Number(value))
  if (format === 'datetime') {
    const date = new Date(value)
    return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString('id-ID', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
  }
  return String(value)
}

function pad(value: number) { return String(value).padStart(2, '0') }

// Spreadsheet-friendly: sortable timestamps and plain numbers that can be summed.
function formatCsv(value: ReportCell, format: ReportCellFormat = 'text'): string | number {
  if (value === null) return ''
  if (format === 'datetime') {
    const date = new Date(value)
    return Number.isNaN(date.getTime()) ? String(value) : `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
  }
  if (format === 'number' || format === 'currency') return Number(value)
  return String(value)
}

function generatedLabel(date: Date) {
  return date.toLocaleString('id-ID', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
}

export function reportFileStem(...parts: string[]) {
  return parts.map((part) => part.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')).filter(Boolean).join('-')
}

function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

// Semicolon separator and a UTF-8 BOM: Excel with Indonesian regional settings opens it in columns
// and keeps characters intact; Google Sheets detects the separator on import.
const CSV_SEPARATOR = ';'

function csvCell(value: string | number) {
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : ''
  // A leading = + - @ would run as a formula in a spreadsheet; prefix it so it stays text.
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value
  return /[";\r\n]/.test(safe) || safe !== safe.trim() ? `"${safe.replaceAll('"', '""')}"` : safe
}

export function downloadReportCsv(report: ReportDocument) {
  const lines: Array<Array<string | number>> = [
    [report.title],
    ['Toko', report.storeName],
    ...(report.periodLabel ? [['Periode', report.periodLabel]] : []),
    ['Lokasi', report.scopeLabel],
    ...(report.preparedBy ? [['Disiapkan oleh', report.preparedBy]] : []),
    ['Dibuat', formatCsv(report.generatedAt.toISOString(), 'datetime')],
    [],
    ['Ringkasan'],
    ...report.stats.map((stat) => [stat.label, formatCsv(stat.value, stat.format)]),
  ]
  for (const section of report.sections) {
    lines.push([], [section.title], section.columns.map((column) => column.label))
    if (!section.rows.length) lines.push([section.emptyText])
    for (const row of section.rows) lines.push(row.map((cell, index) => formatCsv(cell, section.columns[index]?.format)))
  }
  const body = lines.map((line) => line.map(csvCell).join(CSV_SEPARATOR)).join('\r\n')
  triggerDownload(new Blob(['\ufeff', body], { type: 'text/csv;charset=utf-8' }), `${report.fileStem}.csv`)
}

function fitText(doc: jsPDF, text: string, maxWidth: number, size: number, minSize: number) {
  let current = size
  doc.setFontSize(current)
  while (current > minSize && doc.getTextWidth(text) > maxWidth) { current -= 0.5; doc.setFontSize(current) }
  if (doc.getTextWidth(text) <= maxWidth) return text
  let clipped = text
  while (clipped.length > 1 && doc.getTextWidth(`${clipped}...`) > maxWidth) clipped = clipped.slice(0, -1)
  return `${clipped}...`
}

export function downloadReportPdf(report: ReportDocument) {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' })
  const pageWidth = doc.internal.pageSize.getWidth()
  const pageHeight = doc.internal.pageSize.getHeight()
  const margin = 16
  const contentWidth = pageWidth - margin * 2
  let y = 18

  // Header: store mark and title on the left, period and print time on the right.
  doc.addImage(LOGO_MARK, 'PNG', margin, y - 3, 13.5, 13.5)
  doc.setFont('helvetica', 'bold').setTextColor(...INK).setFontSize(16)
  doc.text(report.title, margin + 17, y + 3)
  doc.setFont('helvetica', 'normal').setFontSize(9.5).setTextColor(...INK_2)
  doc.text(report.storeName, margin + 17, y + 8.5)
  const rightX = pageWidth - margin
  if (report.periodLabel) {
    doc.setFontSize(7.5).setTextColor(...INK_3).text('PERIODE', rightX, y + 1, { align: 'right' })
    doc.setFont('helvetica', 'bold').setFontSize(9.5).setTextColor(...INK)
    doc.text(fitText(doc, report.periodLabel, 80, 9.5, 7.5), rightX, y + 5.5, { align: 'right' })
  }
  doc.setFont('helvetica', 'normal').setFontSize(7.5).setTextColor(...INK_3)
  doc.text(`Dibuat ${generatedLabel(report.generatedAt)}`, rightX, y + 10, { align: 'right' })
  y += 16
  doc.setDrawColor(...LINE).setLineWidth(0.3).line(margin, y, pageWidth - margin, y)
  y += 6

  const meta = [`Lokasi: ${report.scopeLabel}`, report.preparedBy ? `Disiapkan oleh: ${report.preparedBy}` : ''].filter(Boolean).join('     ')
  doc.setFontSize(8.5).setTextColor(...INK_2)
  const metaLines = doc.splitTextToSize(meta, contentWidth) as string[]
  doc.text(metaLines, margin, y)
  y += metaLines.length * 4 + 3

  // Summary cards wrap after four, so a report with one card per location stays readable.
  if (report.stats.length) {
    const gap = 4
    const count = report.stats.length
    const perRow = count <= 4 ? count : count % 4 === 0 ? 4 : 3
    const cardWidth = (contentWidth - gap * (perRow - 1)) / perRow
    const cardHeight = 21
    report.stats.forEach((stat, index) => {
      const column = index % perRow
      if (index > 0 && column === 0) {
        y += cardHeight + gap
        if (y > pageHeight - 45) { doc.addPage(); y = 20 }
      }
      const x = margin + column * (cardWidth + gap)
      doc.setFillColor(...BRAND_SOFT)
      doc.roundedRect(x, y, cardWidth, cardHeight, 2.5, 2.5, 'F')
      doc.setFont('helvetica', 'normal').setTextColor(...INK_2)
      doc.text(fitText(doc, stat.label, cardWidth - 7, 8, 6.5), x + 3.5, y + 5.5)
      doc.setFont('helvetica', 'bold').setTextColor(...BRAND)
      doc.text(fitText(doc, formatDisplay(stat.value, stat.format), cardWidth - 7, 12.5, 8), x + 3.5, y + 12.5)
      if (stat.note) {
        doc.setFont('helvetica', 'normal').setTextColor(...INK_2)
        doc.text(fitText(doc, stat.note, cardWidth - 7, 7, 6), x + 3.5, y + 17.5)
      }
    })
    y += cardHeight + 9
  }

  for (const section of report.sections) {
    if (y > pageHeight - 45) { doc.addPage(); y = 20 }
    doc.setFont('helvetica', 'bold').setFontSize(11).setTextColor(...INK)
    doc.text(section.title, margin, y)
    doc.setFont('helvetica', 'normal').setFontSize(8).setTextColor(...INK_3)
    doc.text(section.note ?? `${numberFormatter.format(section.rows.length)} baris`, pageWidth - margin, y, { align: 'right' })
    y += 3

    const columnStyles: Record<number, { halign?: 'right'; cellWidth?: number }> = {}
    section.columns.forEach((column, index) => {
      const style: { halign?: 'right'; cellWidth?: number } = {}
      if (column.format === 'number' || column.format === 'currency') style.halign = 'right'
      if (column.width) style.cellWidth = column.width
      columnStyles[index] = style
    })
    const body: RowInput[] = section.rows.length
      ? section.rows.map((row) => row.map((cell, index) => formatDisplay(cell, section.columns[index]?.format)))
      : [[{ content: section.emptyText, colSpan: section.columns.length, styles: { textColor: INK_3, halign: 'left' } } as CellInput]]

    autoTable(doc, {
      startY: y,
      head: [section.columns.map((column, index) => ({ content: column.label, styles: { halign: columnStyles[index]?.halign ?? 'left' } }))],
      body,
      theme: 'plain',
      margin: { left: margin, right: margin, top: 20, bottom: 18 },
      styles: { font: 'helvetica', fontSize: 8.5, textColor: INK, cellPadding: { top: 2.4, bottom: 2.4, left: 2.5, right: 2.5 }, lineColor: LINE, lineWidth: { bottom: 0.2 }, overflow: 'linebreak' },
      headStyles: { fillColor: SURFACE_MUTED, textColor: INK_2, fontStyle: 'bold', fontSize: 8, lineWidth: 0 },
      columnStyles,
      showHead: 'everyPage',
    })
    y = ((doc as jsPDF & { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? y) + 11
  }

  const pageCount = doc.getNumberOfPages()
  for (let page = 1; page <= pageCount; page += 1) {
    doc.setPage(page)
    doc.setDrawColor(...LINE).setLineWidth(0.3).line(margin, pageHeight - 12, pageWidth - margin, pageHeight - 12)
    doc.setFont('helvetica', 'normal').setFontSize(7.5).setTextColor(...INK_3)
    doc.text(`${APP_NAME} · ${report.storeName} · ${report.title}`, margin, pageHeight - 7.5)
    doc.text(`Halaman ${page} dari ${pageCount}`, pageWidth - margin, pageHeight - 7.5, { align: 'right' })
  }
  doc.save(`${report.fileStem}.pdf`)
}
