// app/utils/office/wordExport.ts
import {
  Document as DocxDocument,
  Packer,
  Paragraph,
  TextRun,
  ImageRun,
  ExternalHyperlink,
  Table,
  TableRow,
  TableCell as DocxTableCell,
  Header,
  Footer,
  PageNumber,
  PageOrientation,
  WidthType,
  BorderStyle,
  AlignmentType,
  VerticalAlign,
  ShadingType,
} from 'docx'
import { saveAs } from 'file-saver'

export interface WordPageSetup {
  orientation: 'portrait' | 'landscape'
  marginLeftPx: number
  marginRightPx: number
  marginTopPx: number
  marginBottomPx: number
  headerText: string
  footerText: string
  showPageNumbers: boolean
  watermarkText: string
  pageBg: string
}

interface InlineStyleState {
  bold?: boolean
  italics?: boolean
  underline?: boolean
  strike?: boolean
  subscript?: boolean
  superscript?: boolean
  color?: string
  highlight?: string
  font?: string
  size?: number
  href?: string
}

function rgbOrHexToHex(raw: string | null | undefined): string | undefined {
  if (!raw) return undefined
  const s = raw.trim()
  if (s.startsWith('#')) {
    const hex = s.slice(1)
    if (hex.length === 3) {
      return hex.split('').map(c => c + c).join('').toUpperCase()
    }
    if (hex.length === 6) return hex.toUpperCase()
    return undefined
  }
  const m = s.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i)
  if (m) {
    const toHex = (n: string) => Math.max(0, Math.min(255, parseInt(n, 10))).toString(16).padStart(2, '0')
    return (toHex(m[1]!) + toHex(m[2]!) + toHex(m[3]!)).toUpperCase()
  }
  return undefined
}

function parseFontSizeHalfPoints(raw?: string | null): number | undefined {
  if (!raw) return undefined
  const mPt = raw.match(/([\d.]+)\s*pt/i)
  if (mPt) return Math.round(parseFloat(mPt[1]!) * 2)
  const mPx = raw.match(/([\d.]+)\s*px/i)
  if (mPx) return Math.round(parseFloat(mPx[1]!) * 0.75 * 2)
  return undefined
}

function parseInlineChildren(
  element: Node,
  defaultOverrides?: { size?: number; color?: string; bold?: boolean; italics?: boolean }
): (TextRun | ExternalHyperlink)[] {
  const out: (TextRun | ExternalHyperlink)[] = []

  function walk(node: Node, state: InlineStyleState) {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = node.textContent || ''
      if (!text) return
      const run = new TextRun({
        text,
        bold: defaultOverrides?.bold ?? state.bold,
        italics: defaultOverrides?.italics ?? state.italics,
        underline: state.underline || state.href ? {} : undefined,
        strike: state.strike,
        subScript: state.subscript,
        superScript: state.superscript,
        font: state.font || 'Arial',
        size: state.size ?? defaultOverrides?.size ?? 21,
        color: state.href ? '1D4ED8' : (state.color ?? defaultOverrides?.color ?? '111111'),
        shading: state.highlight
          ? { type: ShadingType.CLEAR, fill: state.highlight }
          : undefined,
      })
      if (state.href) {
        out.push(new ExternalHyperlink({ link: state.href, children: [run] }))
      } else {
        out.push(run)
      }
      return
    }

    if (node.nodeType === Node.ELEMENT_NODE) {
      const el = node as HTMLElement
      const tag = el.tagName.toLowerCase()

      if (tag === 'br') {
        out.push(new TextRun({ break: 1 }))
        return
      }

      const next: InlineStyleState = { ...state }
      if (tag === 'b' || tag === 'strong' || el.style.fontWeight === 'bold' || parseInt(el.style.fontWeight, 10) >= 600) {
        next.bold = true
      }
      if (tag === 'i' || tag === 'em' || el.style.fontStyle === 'italic') next.italics = true
      if (tag === 'u' || el.style.textDecoration?.includes('underline')) next.underline = true
      if (tag === 's' || tag === 'strike' || tag === 'del' || el.style.textDecoration?.includes('line-through')) {
        next.strike = true
      }
      if (tag === 'sub') next.subscript = true
      if (tag === 'sup') next.superscript = true
      if (tag === 'code') {
        next.font = 'Courier New'
        next.highlight = next.highlight || 'F1F5F9'
      }
      if (tag === 'a') {
        const href = el.getAttribute('href')
        if (href) next.href = href
      }
      if (el.style.color) {
        const hex = rgbOrHexToHex(el.style.color)
        if (hex) next.color = hex
      }
      if (tag === 'mark' || el.style.backgroundColor) {
        const hex = rgbOrHexToHex(el.style.backgroundColor) || 'FEF08A'
        next.highlight = hex
      }
      if (el.style.fontFamily) {
        next.font = el.style.fontFamily.split(',')[0]?.replace(/['"]/g, '').trim()
      }
      if (el.style.fontSize) {
        const sz = parseFontSizeHalfPoints(el.style.fontSize)
        if (sz) next.size = sz
      }

      el.childNodes.forEach(c => walk(c, next))
    }
  }

  walk(element, {})
  return out.length ? out : [new TextRun({ text: '', size: defaultOverrides?.size ?? 21 })]
}

async function dataUrlOrFetchToImageRun(imgEl: HTMLImageElement): Promise<ImageRun | null> {
  try {
    const src = imgEl.getAttribute('src') || ''
    if (!src) return null

    let bytes: Uint8Array
    let type: 'png' | 'jpg' | 'gif' | 'bmp' = 'png'

    if (src.startsWith('data:image/')) {
      const match = src.match(/^data:image\/([a-zA-Z0-9+.-]+);base64,(.+)$/)
      if (!match) return null
      const mimeSub = match[1]!.toLowerCase()
      if (mimeSub === 'jpeg' || mimeSub === 'jpg') type = 'jpg'
      else if (mimeSub === 'gif') type = 'gif'
      else if (mimeSub === 'bmp') type = 'bmp'
      else type = 'png'
      const bin = atob(match[2]!)
      bytes = new Uint8Array(bin.length)
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
    } else if (/^https?:\/\//i.test(src)) {
      const resp = await fetch(src)
      if (!resp.ok) return null
      const ct = resp.headers.get('content-type') || ''
      if (ct.includes('jpeg') || ct.includes('jpg')) type = 'jpg'
      else if (ct.includes('gif')) type = 'gif'
      bytes = new Uint8Array(await resp.arrayBuffer())
    } else {
      return null
    }

    const widthPct = parseInt(imgEl.getAttribute('data-width') || '80', 10) || 80
    const targetW = Math.round((Math.min(100, Math.max(15, widthPct)) / 100) * 560)
    const targetH = Math.round(targetW * 0.6)

    return new ImageRun({
      type,
      data: bytes,
      transformation: { width: targetW, height: targetH },
    })
  } catch {
    return null
  }
}

async function htmlToDocxElements(bodyEl: HTMLElement): Promise<(Paragraph | Table)[]> {
  const elements: (Paragraph | Table)[] = []
  let pendingPageBreak = false

  for (const child of Array.from(bodyEl.children)) {
    const el = child as HTMLElement
    const tag = el.tagName.toLowerCase()

    if (el.hasAttribute('data-page-break')) {
      pendingPageBreak = true
      continue
    }

    let alignment: (typeof AlignmentType)[keyof typeof AlignmentType] = AlignmentType.LEFT
    const align = el.style.textAlign || el.getAttribute('data-align') || ''
    if (align === 'center') alignment = AlignmentType.CENTER
    if (align === 'right') alignment = AlignmentType.RIGHT
    if (align === 'justify') alignment = AlignmentType.JUSTIFIED

    const leftIndentPx = parseInt(el.style.marginLeft || '0', 10) || 0
    const firstLine = Boolean(el.style.textIndent && el.style.textIndent !== '0px')
    const lineHeightNum = parseFloat(el.style.lineHeight || '0')
    const lineSpacing = lineHeightNum > 0 ? Math.round(lineHeightNum * 240) : undefined

    const pageBreakBefore = pendingPageBreak
    pendingPageBreak = false

    if (tag === 'img') {
      const imgRun = await dataUrlOrFetchToImageRun(el as HTMLImageElement)
      if (imgRun) {
        elements.push(
          new Paragraph({
            children: [imgRun],
            alignment,
            pageBreakBefore,
            spacing: { before: 120, after: 120 },
          })
        )
      }
      continue
    }

    if (tag === 'hr') {
      elements.push(
        new Paragraph({
          pageBreakBefore,
          border: {
            bottom: { style: BorderStyle.SINGLE, size: 6, color: 'CBD5E1', space: 4 },
          },
          spacing: { before: 120, after: 120 },
        })
      )
      continue
    }

    if (el.hasAttribute('data-callout')) {
      const tone = el.getAttribute('data-callout') || 'info'
      const toneColors: Record<string, { border: string; bg: string }> = {
        info: { border: '2563EB', bg: 'EFF6FF' },
        warning: { border: 'D97706', bg: 'FFFBEB' },
        success: { border: '16A34A', bg: 'F0FDF4' },
        note: { border: '64748B', bg: 'F8FAFC' },
      }
      const palette = toneColors[tone] ?? toneColors.info!
      elements.push(
        new Paragraph({
          children: parseInlineChildren(el, { size: 21, color: '1E293B' }),
          pageBreakBefore,
          indent: { left: 260, right: 160 },
          shading: { type: ShadingType.CLEAR, fill: palette.bg },
          border: {
            left: { style: BorderStyle.SINGLE, size: 24, color: palette.border, space: 12 },
          },
          spacing: { before: 120, after: 120 },
        })
      )
      continue
    }

    if (el.hasAttribute('data-checklist-item')) {
      const checked = el.getAttribute('data-checked') === 'true'
      elements.push(
        new Paragraph({
          children: [
            new TextRun({ text: checked ? '☑ ' : '☐ ', font: 'Arial', size: 22, bold: true, color: checked ? '16A34A' : '475569' }),
            ...parseInlineChildren(el, { size: 21, color: checked ? '64748B' : '111111' }),
          ],
          pageBreakBefore,
          spacing: { after: 60 },
        })
      )
      continue
    }

    if (tag === 'h1' || tag === 'h2' || tag === 'h3' || tag === 'h4') {
      const sizes: Record<string, number> = { h1: 42, h2: 32, h3: 26, h4: 23 }
      elements.push(
        new Paragraph({
          children: parseInlineChildren(el, { size: sizes[tag] || 26, bold: true, color: '000000' }),
          alignment,
          pageBreakBefore,
          spacing: { before: 220, after: 80, line: lineSpacing },
        })
      )
    } else if (tag === 'blockquote') {
      elements.push(
        new Paragraph({
          children: parseInlineChildren(el, { size: 21, color: '555555', italics: true }),
          alignment,
          pageBreakBefore,
          indent: { left: 400 },
          border: {
            left: { style: BorderStyle.SINGLE, size: 24, color: '2B7DE9', space: 12 },
          },
          spacing: { before: 120, after: 120 },
        })
      )
    } else if (tag === 'pre') {
      const lines = (el.textContent || '').split('\n')
      lines.forEach((line, idx) => {
        elements.push(
          new Paragraph({
            children: [new TextRun({ text: line || ' ', font: 'Courier New', size: 19, color: '0F172A' })],
            pageBreakBefore: idx === 0 ? pageBreakBefore : false,
            shading: { type: ShadingType.CLEAR, fill: 'F1F5F9' },
            spacing: { after: 20 },
          })
        )
      })
    } else if (tag === 'p') {
      const imgInside = el.querySelector('img')
      if (imgInside && !el.textContent?.trim()) {
        const imgRun = await dataUrlOrFetchToImageRun(imgInside)
        if (imgRun) {
          elements.push(new Paragraph({ children: [imgRun], alignment, pageBreakBefore, spacing: { before: 80, after: 80 } }))
          continue
        }
      }
      elements.push(
        new Paragraph({
          children: parseInlineChildren(el),
          alignment,
          pageBreakBefore,
          indent: {
            left: leftIndentPx ? Math.round(leftIndentPx * 15) : undefined,
            firstLine: firstLine ? 708 : undefined,
          },
          spacing: { after: 70, line: lineSpacing },
        })
      )
    } else if (tag === 'ul') {
      Array.from(el.children).forEach((li, idx) => {
        elements.push(
          new Paragraph({
            children: parseInlineChildren(li),
            bullet: { level: 0 },
            pageBreakBefore: idx === 0 ? pageBreakBefore : false,
            spacing: { after: 40 },
          })
        )
      })
    } else if (tag === 'ol') {
      Array.from(el.children).forEach((li, idx) => {
        elements.push(
          new Paragraph({
            children: [
              new TextRun({ text: `${idx + 1}. `, bold: true, font: 'Arial', size: 21, color: '111111' }),
              ...parseInlineChildren(li),
            ],
            indent: { left: 360 },
            pageBreakBefore: idx === 0 ? pageBreakBefore : false,
            spacing: { after: 40 },
          })
        )
      })
    } else if (tag === 'table') {
      const isBorderless = el.getAttribute('data-table-style') === 'borderless'
      const isZebra = el.getAttribute('data-table-style') === 'zebra'
      const isAccent = el.getAttribute('data-table-style') === 'accent'
      const borderStyle = isBorderless ? BorderStyle.NONE : BorderStyle.SINGLE
      const borderColor = isBorderless ? 'FFFFFF' : 'CBD5E1'

      const rows: TableRow[] = []
      const trList = Array.from(el.querySelectorAll('tr'))
      const maxCols = Math.max(
        1,
        ...trList.map(tr =>
          Array.from(tr.children).reduce((s, c) => s + parseInt(c.getAttribute('colspan') || '1', 10), 0)
        )
      )

      trList.forEach((tr, rowIdx) => {
        const cells: DocxTableCell[] = []
        Array.from(tr.children).forEach(cellEl => {
          const cell = cellEl as HTMLTableCellElement
          const isTh = cell.tagName.toLowerCase() === 'th'
          const colSpan = parseInt(cell.getAttribute('colspan') || '1', 10)
          const rowSpan = parseInt(cell.getAttribute('rowspan') || '1', 10)

          let cellBg = rgbOrHexToHex(cell.style.backgroundColor)
          let textColorOverride: string | undefined
          if (!cellBg) {
            if (isTh && isAccent) {
              cellBg = '1D4ED8'
              textColorOverride = 'FFFFFF'
            } else if (isTh) {
              cellBg = 'F1F5F9'
            } else if (isZebra && rowIdx % 2 === 1) {
              cellBg = 'F8FAFC'
            }
          }

          const widthPct = Math.round((colSpan / maxCols) * 100)
          const vAlign =
            cell.style.verticalAlign === 'middle'
              ? VerticalAlign.CENTER
              : cell.style.verticalAlign === 'bottom'
                ? VerticalAlign.BOTTOM
                : VerticalAlign.TOP

          cells.push(
            new DocxTableCell({
              children: [
                new Paragraph({
                  children: parseInlineChildren(cell, {
                    bold: isTh ? true : undefined,
                    color: textColorOverride,
                  }),
                  spacing: { after: 30, before: 30 },
                }),
              ],
              columnSpan: colSpan > 1 ? colSpan : undefined,
              rowSpan: rowSpan > 1 ? rowSpan : undefined,
              width: { size: widthPct, type: WidthType.PERCENTAGE },
              verticalAlign: vAlign,
              shading: cellBg ? { type: ShadingType.CLEAR, fill: cellBg } : undefined,
              borders: {
                top: { style: borderStyle, size: isBorderless ? 0 : 1, color: borderColor },
                bottom: { style: borderStyle, size: isBorderless ? 0 : 1, color: borderColor },
                left: { style: borderStyle, size: isBorderless ? 0 : 1, color: borderColor },
                right: { style: borderStyle, size: isBorderless ? 0 : 1, color: borderColor },
              },
              margins: { top: 90, bottom: 90, left: 130, right: 130 },
            })
          )
        })

        if (cells.length) {
          rows.push(new TableRow({ children: cells, cantSplit: true }))
        }
      })

      if (rows.length) {
        if (pageBreakBefore) {
          elements.push(new Paragraph({ pageBreakBefore: true }))
        }
        const tblWidthAttr = el.getAttribute('data-table-width') || '100%'
        const tblAlignAttr = el.getAttribute('data-table-align') || 'left'
        const isAutoWidth = tblWidthAttr === 'auto' || el.getAttribute('data-table-layout') === 'auto'
        const pctNum = parseInt(tblWidthAttr, 10)
        const tableAlignment =
          tblAlignAttr === 'center'
            ? AlignmentType.CENTER
            : tblAlignAttr === 'right'
              ? AlignmentType.RIGHT
              : AlignmentType.LEFT

        elements.push(
          new Table({
            width: isAutoWidth
              ? { size: 0, type: WidthType.AUTO }
              : { size: Number.isFinite(pctNum) ? pctNum : 100, type: WidthType.PERCENTAGE },
            alignment: tableAlignment,
            rows,
          })
        )
        elements.push(new Paragraph({ spacing: { after: 80 } }))
      }
    }
  }

  return elements
}

export async function exportHtmlToDocx(rawHtml: string, fileName: string, setup: WordPageSetup) {
  const parsed = new DOMParser().parseFromString(`<body>${rawHtml}</body>`, 'text/html')
  parsed.querySelectorAll('.molo-pb, .molo-pb-band, .molo-pb-end').forEach(el => el.remove())

  const docChildren = await htmlToDocxElements(parsed.body)
  const pxToTwips = (px: number) => Math.round(px * 15)

  const headers = setup.headerText.trim()
    ? {
        default: new Header({
          children: [
            new Paragraph({
              alignment: AlignmentType.RIGHT,
              children: [new TextRun({ text: setup.headerText.trim(), size: 18, color: '64748B', font: 'Arial' })],
            }),
          ],
        }),
      }
    : undefined

  const footerRuns: (TextRun | any)[] = []
  if (setup.footerText.trim()) {
    footerRuns.push(new TextRun({ text: setup.footerText.trim(), size: 18, color: '64748B', font: 'Arial' }))
  }
  if (setup.showPageNumbers) {
    if (footerRuns.length) footerRuns.push(new TextRun({ text: '   ·   ', size: 18, color: '94A3B8' }))
    footerRuns.push(new TextRun({ text: 'Стр. ', size: 18, color: '64748B', font: 'Arial' }))
    footerRuns.push(new TextRun({ children: [PageNumber.CURRENT], size: 18, color: '64748B', font: 'Arial' }))
    footerRuns.push(new TextRun({ text: ' из ', size: 18, color: '64748B', font: 'Arial' }))
    footerRuns.push(new TextRun({ children: [PageNumber.TOTAL_PAGES], size: 18, color: '64748B', font: 'Arial' }))
  }

  const footers = footerRuns.length
    ? {
        default: new Footer({
          children: [new Paragraph({ alignment: AlignmentType.CENTER, children: footerRuns })],
        }),
      }
    : undefined

  const doc = new DocxDocument({
    sections: [
      {
        properties: {
          page: {
            size: {
              orientation:
                setup.orientation === 'landscape'
                  ? PageOrientation.LANDSCAPE
                  : PageOrientation.PORTRAIT,
            },
            margin: {
              top: pxToTwips(setup.marginTopPx),
              bottom: pxToTwips(setup.marginBottomPx),
              left: pxToTwips(setup.marginLeftPx),
              right: pxToTwips(setup.marginRightPx),
            },
          },
        },
        headers,
        footers,
        children: docChildren.length ? docChildren : [new Paragraph({ text: '' })],
      },
    ],
  })

  const blob = await Packer.toBlob(doc)
  const cleanName = (fileName || 'document').replace(/\.[^.]+$/, '')
  saveAs(blob, `${cleanName}.docx`)
}

export function exportHtmlToStandaloneHtml(rawHtml: string, fileName: string, setup: WordPageSetup) {
  const cleanName = (fileName || 'document').replace(/\.[^.]+$/, '')
  const htmlDoc = `<!DOCTYPE html>
<html lang="ru">
<head>
<meta charset="utf-8" />
<title>${cleanName}</title>
<style>
  body { font-family: Arial, sans-serif; max-width: ${setup.orientation === 'landscape' ? '1123px' : '794px'}; margin: 24px auto; padding: 36px 48px; background: ${setup.pageBg || '#ffffff'}; color: #111; line-height: 1.4; }
  table { border-collapse: collapse; width: 100%; margin: 12px 0; }
  td, th { border: 1px solid #cbd5e1; padding: 6px 10px; vertical-align: top; }
  th { background: #f1f5f9; font-weight: 700; }
  table.molo-tbl-borderless td, table.molo-tbl-borderless th { border: none; }
  table.molo-tbl-zebra tr:nth-child(even) td { background: #f8fafc; }
  table.molo-tbl-accent th { background: #1d4ed8; color: #fff; }
  blockquote { border-left: 3px solid #2b7de9; padding-left: 12px; color: #475569; font-style: italic; }
  .molo-callout { padding: 10px 14px; border-radius: 6px; border-left: 4px solid #2563eb; background: #eff6ff; margin: 10px 0; }
  .molo-callout-warning { border-left-color: #d97706; background: #fffbeb; }
  .molo-callout-success { border-left-color: #16a34a; background: #f0fdf4; }
  .molo-callout-note { border-left-color: #64748b; background: #f8fafc; }
  pre { background: #0f172a; color: #f8fafc; padding: 10px 14px; border-radius: 6px; overflow-x: auto; }
  img { max-width: 100%; height: auto; }
</style>
</head>
<body>${rawHtml}</body>
</html>`
  saveAs(new Blob([htmlDoc], { type: 'text/html;charset=utf-8' }), `${cleanName}.html`)
}

export function exportHtmlToMarkdown(rawHtml: string, fileName: string) {
  const parsed = new DOMParser().parseFromString(`<body>${rawHtml}</body>`, 'text/html')
  parsed.querySelectorAll('.molo-pb, .molo-pb-band, .molo-pb-end').forEach(el => el.remove())

  const lines: string[] = []
  const inlineToMd = (node: Node): string => {
    if (node.nodeType === Node.TEXT_NODE) return node.textContent || ''
    if (node.nodeType !== Node.ELEMENT_NODE) return ''
    const el = node as HTMLElement
    const tag = el.tagName.toLowerCase()
    const inner = Array.from(el.childNodes).map(inlineToMd).join('')
    if (tag === 'strong' || tag === 'b') return `**${inner}**`
    if (tag === 'em' || tag === 'i') return `*${inner}*`
    if (tag === 's' || tag === 'del' || tag === 'strike') return `~~${inner}~~`
    if (tag === 'code') return `\`${inner}\``
    if (tag === 'a') return `[${inner}](${el.getAttribute('href') || ''})`
    if (tag === 'br') return '\n'
    return inner
  }

  for (const child of Array.from(parsed.body.children)) {
    const el = child as HTMLElement
    const tag = el.tagName.toLowerCase()
    if (el.hasAttribute('data-page-break')) {
      lines.push('\n---\n')
    } else if (tag === 'h1') lines.push(`# ${inlineToMd(el)}`)
    else if (tag === 'h2') lines.push(`## ${inlineToMd(el)}`)
    else if (tag === 'h3') lines.push(`### ${inlineToMd(el)}`)
    else if (tag === 'h4') lines.push(`#### ${inlineToMd(el)}`)
    else if (tag === 'hr') lines.push('---')
    else if (tag === 'blockquote' || el.hasAttribute('data-callout')) {
      lines.push(`> ${inlineToMd(el).replace(/\n/g, '\n> ')}`)
    } else if (el.hasAttribute('data-checklist-item')) {
      const mark = el.getAttribute('data-checked') === 'true' ? 'x' : ' '
      lines.push(`- [${mark}] ${inlineToMd(el)}`)
    } else if (tag === 'pre') {
      lines.push(`\`\`\`\n${el.textContent || ''}\n\`\`\``)
    } else if (tag === 'ul') {
      Array.from(el.children).forEach(li => lines.push(`- ${inlineToMd(li)}`))
    } else if (tag === 'ol') {
      Array.from(el.children).forEach((li, i) => lines.push(`${i + 1}. ${inlineToMd(li)}`))
    } else if (tag === 'table') {
      const trs = Array.from(el.querySelectorAll('tr'))
      trs.forEach((tr, rowIdx) => {
        const cols = Array.from(tr.children).map(c => inlineToMd(c).replace(/\n+/g, ' ').trim())
        lines.push(`| ${cols.join(' | ')} |`)
        if (rowIdx === 0) lines.push(`| ${cols.map(() => '---').join(' | ')} |`)
      })
    } else {
      const t = inlineToMd(el).trim()
      if (t) lines.push(t)
    }
    lines.push('')
  }

  const cleanName = (fileName || 'document').replace(/\.[^.]+$/, '')
  saveAs(new Blob([lines.join('\n').trim() + '\n'], { type: 'text/markdown;charset=utf-8' }), `${cleanName}.md`)
}

export function exportTextToTxt(plainText: string, fileName: string) {
  const cleanName = (fileName || 'document').replace(/\.[^.]+$/, '')
  saveAs(new Blob([plainText], { type: 'text/plain;charset=utf-8' }), `${cleanName}.txt`)
}
