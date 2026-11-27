/**
 * Tischplan als A4-PDF (Drucken / Speichern).
 *
 * Eine Seite: Überschrift oben, der Plan eingepasst auf die Seite, optional ein Logo
 * rechts unten. Hoch- oder Querformat — „auto" nimmt das, in dem der Plan größer wird.
 * Die Planfläche ist 4:3 (wie Editor und Ansicht); gezeichnet wird nur der Ausschnitt,
 * in dem Elemente liegen, damit der Saal die Seite ausfüllt — Breite und Höhe getrennt
 * eingepasst (STRECKUNG_MIN/MAX), so passt sich die Tischgröße an Hoch- und Querformat an.
 *
 * jsPDF wird erst beim ersten Aufruf nachgeladen (wie in lib/pdf.ts).
 */

import type { TischplanFarbe, TischplanForm } from '@kassa/shared'

export type TischplanDruckAusrichtung = 'auto' | 'hoch' | 'quer'

export interface TischplanDruckElement {
  bezeichnung: string
  art:    string
  form:   TischplanForm | string
  farbe:  TischplanFarbe | string
  x: number; y: number; breite: number; hoehe: number
}

export interface TischplanDruckOptionen {
  titel:        string
  ausrichtung:  TischplanDruckAusrichtung
  /** Logo als Data-URL (PNG/JPEG), rechts unten; null = ohne */
  logo:         string | null
  /** Seitenverhältnis des Logos (Breite / Höhe) */
  logoVerhaeltnis?: number
}

type RGB = [number, number, number]
const hex = (h: string): RGB => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)]

/** Füllung / Rahmen / Schrift je Farbe — grau = weißer Tisch mit dunklem Rahmen */
const FARBEN: Record<string, { fill: RGB; stroke: RGB; text: RGB }> = {
  grau:   { fill: hex('#ffffff'), stroke: hex('#2b2f38'), text: hex('#1f2430') },
  rot:    { fill: hex('#fee2e2'), stroke: hex('#dc2626'), text: hex('#7f1d1d') },
  orange: { fill: hex('#fde3c8'), stroke: hex('#e07418'), text: hex('#9a4a0c') },
  gelb:   { fill: hex('#fef9c3'), stroke: hex('#ca8a04'), text: hex('#713f12') },
  gruen:  { fill: hex('#dcfce7'), stroke: hex('#16a34a'), text: hex('#14532d') },
  blau:   { fill: hex('#dbeafe'), stroke: hex('#2563eb'), text: hex('#1e3a8a') },
  lila:   { fill: hex('#e6defa'), stroke: hex('#6a46c9'), text: hex('#4a2f9e') },
  pink:   { fill: hex('#fce7f3'), stroke: hex('#db2777'), text: hex('#831843') },
}

// Planfläche 4:3 in Rechen-Einheiten (Prozentangaben beziehen sich darauf)
const FB = 400
const FH = 300

const RAND      = 10   // mm
const TITEL_H   = 18   // mm (Überschrift + Abstand)
const LOGO_B    = 45   // mm (maximal)
const LOGO_H    = 22   // mm (maximal)
const FUSS_ABST = 4    // mm zwischen Plan und Logo

/**
 * Automatische Größe: Breite und Höhe werden getrennt auf das Blatt eingepasst — im
 * Hochformat werden die Tische höher, im Querformat breiter. Die Verzerrung gegenüber dem
 * Plan bleibt in diesen Grenzen (Höhen-Streckung ÷ Breiten-Streckung).
 */
const STRECKUNG_MIN = 0.6
const STRECKUNG_MAX = 1.8

interface Layout { quer: boolean; sx: number; sy: number }

function berechneLayout(
  bbox: { b: number; h: number },
  ausrichtung: TischplanDruckAusrichtung,
  mitLogo: boolean,
): Layout {
  const flaeche = (quer: boolean) => {
    const pw = quer ? 297 : 210
    const ph = quer ? 210 : 297
    const unten = mitLogo ? LOGO_H + FUSS_ABST : 0
    return { w: pw - 2 * RAND, h: ph - 2 * RAND - TITEL_H - unten }
  }
  const masse = (quer: boolean) => {
    const f = flaeche(quer)
    let sx = f.w / bbox.b
    let sy = f.h / bbox.h
    if (sy > sx * STRECKUNG_MAX) sy = sx * STRECKUNG_MAX
    if (sy < sx * STRECKUNG_MIN) sx = sy / STRECKUNG_MIN
    return { sx, sy }
  }
  const groesse = (quer: boolean) => { const m = masse(quer); return m.sx * m.sy }
  const quer = ausrichtung === 'quer' || (ausrichtung === 'auto' && groesse(true) > groesse(false))
  return { quer, ...masse(quer) }
}

/** Erzeugt das PDF und liefert eine Blob-URL (Aufrufer gibt sie mit URL.revokeObjectURL frei). */
export async function tischplanPdfUrl(
  elemente: TischplanDruckElement[],
  opt:      TischplanDruckOptionen,
): Promise<string> {
  const { jsPDF } = await import('jspdf')

  // Ausschnitt mit Elementen (in Flächen-Einheiten), kleiner Rand drumherum
  const boxen = elemente.map((e) => ({
    e,
    x: (e.x / 100) * FB, y: (e.y / 100) * FH,
    w: (e.breite / 100) * FB, h: (e.hoehe / 100) * FH,
  }))
  const minX = boxen.length ? Math.min(...boxen.map((b) => b.x)) : 0
  const minY = boxen.length ? Math.min(...boxen.map((b) => b.y)) : 0
  const maxX = boxen.length ? Math.max(...boxen.map((b) => b.x + b.w)) : FB
  const maxY = boxen.length ? Math.max(...boxen.map((b) => b.y + b.h)) : FH
  const pad  = 2
  const bbox = { x: minX - pad, y: minY - pad, b: maxX - minX + 2 * pad, h: maxY - minY + 2 * pad }

  const { quer, sx, sy } = berechneLayout(bbox, opt.ausrichtung, !!opt.logo)
  const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: quer ? 'landscape' : 'portrait', putOnlyUsedFonts: true })
  const pw = doc.internal.pageSize.getWidth()
  const ph = doc.internal.pageSize.getHeight()

  // ── Überschrift ──────────────────────────────────────────────────────────
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(24)
  doc.setTextColor(31, 36, 48)
  doc.text(opt.titel, pw / 2, RAND + 9, { align: 'center', baseline: 'middle', maxWidth: pw - 2 * RAND })

  // ── Plan ─────────────────────────────────────────────────────────────────
  const unten = opt.logo ? LOGO_H + FUSS_ABST : 0
  const flaecheH = ph - 2 * RAND - TITEL_H - unten
  const ox = (pw - bbox.b * sx) / 2
  const oy = RAND + TITEL_H + (flaecheH - bbox.h * sy) / 2
  const mm = (b: (typeof boxen)[number]) => ({
    x: ox + (b.x - bbox.x) * sx, y: oy + (b.y - bbox.y) * sy, w: b.w * sx, h: b.h * sy,
  })

  // Bühne/Bar zuerst (liegen ggf. unter Tischen), dann Tische
  const sortiert = [...boxen].sort((a, b) => Number(a.e.art === 'tisch') - Number(b.e.art === 'tisch'))
  for (const b of sortiert) {
    const r = mm(b)
    const istTisch = b.e.art === 'tisch'
    const f = FARBEN[b.e.farbe] ?? FARBEN.grau!
    doc.setFillColor(...f.fill)
    doc.setDrawColor(...f.stroke)
    doc.setLineWidth(istTisch ? 0.7 : 0.8)
    if (b.e.form === 'rund') {
      doc.ellipse(r.x + r.w / 2, r.y + r.h / 2, r.w / 2, r.h / 2, 'FD')
    } else {
      const rad = Math.min(r.w, r.h) * (istTisch ? 0.08 : 0.12)
      doc.roundedRect(r.x, r.y, r.w, r.h, rad, rad, 'FD')
    }

    // Beschriftung: so groß wie möglich, aber innerhalb des Elements
    const text = istTisch ? b.e.bezeichnung : b.e.bezeichnung.toUpperCase()
    const charSpace = istTisch ? 0 : Math.min(2, r.h * 0.12)
    doc.setFont('helvetica', 'bold')
    doc.setTextColor(...f.text)
    let pt = Math.min((r.h * (istTisch ? 0.55 : 0.42)) / 0.3528, istTisch ? 22 : 26)
    doc.setFontSize(pt)
    const breite = () => doc.getTextWidth(text) + charSpace * Math.max(0, text.length - 1)
    while (pt > 4 && breite() > r.w * 0.9) { pt -= 0.5; doc.setFontSize(pt) }
    doc.text(text, r.x + r.w / 2, r.y + r.h / 2, { align: 'center', baseline: 'middle', charSpace })
  }

  // ── Logo rechts unten ────────────────────────────────────────────────────
  if (opt.logo) {
    const v = opt.logoVerhaeltnis && opt.logoVerhaeltnis > 0 ? opt.logoVerhaeltnis : 2
    let w = LOGO_B, h = w / v
    if (h > LOGO_H) { h = LOGO_H; w = h * v }
    const format = opt.logo.startsWith('data:image/jpeg') ? 'JPEG' : 'PNG'
    doc.addImage(opt.logo, format, pw - RAND - w, ph - RAND - h, w, h)
  }

  doc.setProperties({ title: opt.titel })
  return URL.createObjectURL(doc.output('blob'))
}

// ---------------------------------------------------------------------------
// Logo: Bilddatei für den Upload aufbereiten
// ---------------------------------------------------------------------------

/**
 * Bilddatei → verkleinerte Data-URL (max. 900 px breit). PNG bleibt PNG (Transparenz),
 * alles andere wird JPEG — so bleibt auch ein Handyfoto weit unter der Upload-Grenze.
 */
export async function logoAusDatei(datei: File): Promise<{ daten: string; verhaeltnis: number }> {
  const url = URL.createObjectURL(datei)
  try {
    const img = await new Promise<HTMLImageElement>((ok, fehler) => {
      const i = new Image()
      i.onload = () => ok(i)
      i.onerror = () => fehler(new Error('Bild konnte nicht gelesen werden'))
      i.src = url
    })
    const faktor = Math.min(1, 900 / img.naturalWidth)
    const c = document.createElement('canvas')
    c.width  = Math.max(1, Math.round(img.naturalWidth * faktor))
    c.height = Math.max(1, Math.round(img.naturalHeight * faktor))
    const g = c.getContext('2d')!
    const png = datei.type === 'image/png'
    if (!png) { g.fillStyle = '#ffffff'; g.fillRect(0, 0, c.width, c.height) }
    g.drawImage(img, 0, 0, c.width, c.height)
    return {
      daten: png ? c.toDataURL('image/png') : c.toDataURL('image/jpeg', 0.9),
      verhaeltnis: c.width / c.height,
    }
  } finally {
    URL.revokeObjectURL(url)
  }
}
