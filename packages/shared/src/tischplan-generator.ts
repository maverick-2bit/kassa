/**
 * Tischplan-Assistent: erzeugt aus wenigen Angaben einen Saalplan.
 *
 *   Reihe  = ein Block nebeneinanderstehender Tafeln (z. B. 7 Tafeln)
 *   Tafel  = eine lange Tafel, unterteilt in N Tischnummern (z. B. 3)
 *
 * Nummerierung
 *   horizontal: zeilenweise über alle Tafeln einer Reihe (11 12 13 … / 21 22 23 …)
 *   vertikal:   tafelweise entlang der Tafel        (1 2 3 / 4 5 6 …)
 *   zehnerSprung: jede neue Zeile (horizontal) bzw. Tafel (vertikal) beginnt beim
 *   nächsten Zehner, gleiche Einerstelle wie die Startnummer (Start 11 → 21, 31 …).
 *
 * Positionen sind Prozent der 4:3-Planfläche (wie im Tischplan-Editor).
 * Reine Funktion — Editor-Vorschau, Übernahme und Tests nutzen dieselbe Rechnung.
 */

import type { TischplanVorlageElement } from './schemas/tischplan.js'

export type TischplanNummerierung = 'horizontal' | 'vertikal'
export type TischplanTafelAusrichtung = 'senkrecht' | 'waagrecht'
export type TischplanZonePosition = 'oben' | 'unten' | 'keine'

export interface TischplanAssistentReihe {
  /** Tafeln nebeneinander in dieser Reihe */
  tafeln:         number
  /** Tischnummern je Tafel */
  tischeProTafel: number
}

export interface TischplanAssistentOptionen {
  reihen:           TischplanAssistentReihe[]
  startnummer:      number
  praefix:          string
  nummerierung:     TischplanNummerierung
  zehnerSprung:     boolean
  tafelAusrichtung: TischplanTafelAusrichtung
  buehne:           TischplanZonePosition
  bar:              TischplanZonePosition
  /** Sitzplätze je Tischnummer (0 = unbekannt) */
  plaetzeJeTisch:   number
}

export const TISCHPLAN_ASSISTENT_STANDARD: TischplanAssistentOptionen = {
  reihen:           [{ tafeln: 7, tischeProTafel: 3 }, { tafeln: 8, tischeProTafel: 3 }, { tafeln: 7, tischeProTafel: 3 }],
  startnummer:      11,
  praefix:          '',
  nummerierung:     'horizontal',
  zehnerSprung:     true,
  tafelAusrichtung: 'senkrecht',
  buehne:           'oben',
  bar:              'unten',
  plaetzeJeTisch:   0,
}

export const ASSISTENT_GRENZEN = {
  reihen: 20, tafeln: 30, tischeProTafel: 12, tischeGesamt: 400, startnummer: 99999,
} as const

/** Ein Tisch-Platz im Raster — `schluessel` bleibt stabil, solange die Position existiert. */
export interface AssistentTisch {
  schluessel: string
  reihe:      number   // 0-basiert
  tafel:      number   // 0-basiert innerhalb der Reihe
  platz:      number   // 0-basiert innerhalb der Tafel
  nummer:     string   // vorgeschlagene Bezeichnung (Präfix + Zahl)
}

export function tischSchluessel(reihe: number, tafel: number, platz: number): string {
  return `${reihe}-${tafel}-${platz}`
}

/** Nächste Zahl mit derselben Einerstelle wie `start`, die ≥ `aktuell` ist. */
function naechsterZehner(aktuell: number, start: number): number {
  const einer = ((start % 10) + 10) % 10
  return Math.ceil((aktuell - einer) / 10) * 10 + einer
}

/** Prüft die Angaben; liefert eine lesbare Fehlermeldung oder null. */
export function pruefeAssistentOptionen(o: TischplanAssistentOptionen): string | null {
  const g = ASSISTENT_GRENZEN
  if (o.reihen.length === 0) return 'Mindestens eine Reihe angeben.'
  if (o.reihen.length > g.reihen) return `Höchstens ${g.reihen} Reihen.`
  for (const [i, r] of o.reihen.entries()) {
    if (!Number.isInteger(r.tafeln) || r.tafeln < 1 || r.tafeln > g.tafeln)
      return `Reihe ${i + 1}: 1 bis ${g.tafeln} Tafeln.`
    if (!Number.isInteger(r.tischeProTafel) || r.tischeProTafel < 1 || r.tischeProTafel > g.tischeProTafel)
      return `Reihe ${i + 1}: 1 bis ${g.tischeProTafel} Tische je Tafel.`
  }
  const gesamt = o.reihen.reduce((s, r) => s + r.tafeln * r.tischeProTafel, 0)
  if (gesamt > g.tischeGesamt) return `Höchstens ${g.tischeGesamt} Tische je Bereich (angefragt: ${gesamt}).`
  if (!Number.isInteger(o.startnummer) || o.startnummer < 0 || o.startnummer > g.startnummer)
    return `Startnummer 0 bis ${g.startnummer}.`
  if (o.praefix.length > 10) return 'Präfix höchstens 10 Zeichen.'
  return null
}

/** Vergibt die vorgeschlagenen Tischnummern (Reihenfolge: Reihe für Reihe). */
export function nummeriereTische(o: TischplanAssistentOptionen): AssistentTisch[] {
  const out: AssistentTisch[] = []
  let n = o.startnummer
  const sprung = () => { if (o.zehnerSprung) n = naechsterZehner(n, o.startnummer) }
  const add = (reihe: number, tafel: number, platz: number) => {
    out.push({ schluessel: tischSchluessel(reihe, tafel, platz), reihe, tafel, platz, nummer: `${o.praefix}${n}` })
    n++
  }

  o.reihen.forEach((r, ri) => {
    if (o.nummerierung === 'vertikal' || o.tafelAusrichtung === 'waagrecht') {
      // Tafel für Tafel; bei waagrechten Tafeln ist „horizontal" dieselbe Leserichtung,
      // der Zehnersprung greift dann je Reihe statt je Tafel.
      for (let t = 0; t < r.tafeln; t++) {
        for (let p = 0; p < r.tischeProTafel; p++) add(ri, t, p)
        if (o.nummerierung === 'vertikal') sprung()
      }
      if (o.nummerierung === 'horizontal') sprung()
    } else {
      // Zeile für Zeile über alle (senkrechten) Tafeln
      for (let p = 0; p < r.tischeProTafel; p++) {
        for (let t = 0; t < r.tafeln; t++) add(ri, t, p)
        sprung()
      }
    }
  })
  return out
}

// ---------------------------------------------------------------------------
// Anordnung auf der Planfläche
// ---------------------------------------------------------------------------

/** Planfläche in Rechen-Einheiten (Seitenverhältnis 4:3 wie Editor und Ansicht) */
const FLAECHE_B = 400
const FLAECHE_H = 300
const RAND      = 0.02          // 2 % Rand rundum
const GAP_TAFEL = 0.45          // Abstand zwischen Tafeln, in Tischbreiten
const GAP_REIHE = 0.7           // Abstand zwischen Reihen (und zu Bühne/Bar), in Tischhöhen
const ZONE_H    = 1.1           // Höhe von Bühne/Bar, in Tischhöhen
// Größe passt sich automatisch dem Platz an — Breite und Höhe getrennt, aber in diesen
// Grenzen (Höhe : Breite eines Tisches), damit keine Striche oder Türme entstehen.
const SV_MIN    = 0.55
const SV_MAX    = 1.0
const MAX_TISCH_B_PROZENT = 20  // nur Extremfälle (2–3 Tische) deckeln
const MIN_PROZENT = 2           // Schema-Mindestmaß

export interface AssistentPlan {
  /** Fertige Elemente für die Übernahme (Tische mit Nummer, dazu Bühne/Bar) */
  elemente: (TischplanVorlageElement & { schluessel?: string })[]
  /** Passen die Tische lesbar auf die Fläche? Sonst Meldung. */
  warnung:  string | null
}

const r2 = (v: number) => Math.round(v * 100) / 100

/**
 * Erzeugt den Plan. `nummern` überschreibt vorgeschlagene Nummern je Schlüssel
 * (manuell editierte Felder in der Vorschau).
 */
export function erzeugeTischplan(
  o:      TischplanAssistentOptionen,
  nummern: Readonly<Record<string, string>> = {},
): AssistentPlan {
  const tische = nummeriereTische(o)
  const senkrecht = o.tafelAusrichtung === 'senkrecht'

  // Maße jeder Reihe: Breite in Tischbreiten, Höhe in Tischhöhen
  const reihenMasse = o.reihen.map((r) => {
    const tafelB = senkrecht ? 1 : r.tischeProTafel
    const tafelH = senkrecht ? r.tischeProTafel : 1
    return {
      breite: r.tafeln * tafelB + (r.tafeln - 1) * GAP_TAFEL,
      hoehe:  tafelH,
      tafelB, tafelH,
    }
  })

  const zonenOben  = (['buehne', 'bar'] as const).filter((z) => o[z] === 'oben')
  const zonenUnten = (['buehne', 'bar'] as const).filter((z) => o[z] === 'unten')
  const zonenHoehe = (zonenOben.length ? ZONE_H + GAP_REIHE : 0) + (zonenUnten.length ? ZONE_H + GAP_REIHE : 0)

  const inhaltB = Math.max(...reihenMasse.map((m) => m.breite), 6)
  const inhaltH = reihenMasse.reduce((s, m) => s + m.hoehe, 0)
                + (reihenMasse.length - 1) * GAP_REIHE
                + zonenHoehe

  // Tischgröße automatisch aus dem verfügbaren Platz: Breite und Höhe getrennt einpassen,
  // dann das Seitenverhältnis in [SV_MIN, SV_MAX] halten (die jeweils andere Seite schrumpft).
  const nutzB = FLAECHE_B * (1 - 2 * RAND)
  const nutzH = FLAECHE_H * (1 - 2 * RAND)
  let tischB = Math.min(nutzB / inhaltB, (MAX_TISCH_B_PROZENT / 100) * FLAECHE_B)
  let tischH = nutzH / inhaltH
  if (tischH > tischB * SV_MAX) tischH = tischB * SV_MAX
  if (tischH < tischB * SV_MIN) tischB = tischH / SV_MIN

  const px = (u: number) => (u / FLAECHE_B) * 100   // Flächen-Einheit → % Breite
  const py = (u: number) => (u / FLAECHE_H) * 100   // Flächen-Einheit → % Höhe

  let y = (FLAECHE_H - inhaltH * tischH) / 2
  const elemente: AssistentPlan['elemente'] = []

  const zoneBand = (zonen: readonly ('buehne' | 'bar')[]) => {
    const bandB = Math.max(inhaltB * 0.55, 4) * tischB
    const luecke = 0.6 * tischB
    const einzelB = zonen.length === 2 ? (bandB - luecke) / 2 : bandB
    let x = (FLAECHE_B - bandB) / 2
    for (const z of zonen) {
      elemente.push({
        bezeichnung: z === 'buehne' ? 'Bühne' : 'Bar',
        art:   z,
        form:  'rechteck',
        farbe: z === 'buehne' ? 'lila' : 'orange',
        x: r2(px(x)), y: r2(py(y)), breite: r2(px(einzelB)), hoehe: r2(py(ZONE_H * tischH)),
        plaetze: 0,
      })
      x += einzelB + luecke
    }
    y += (ZONE_H + GAP_REIHE) * tischH
  }

  if (zonenOben.length) zoneBand(zonenOben)

  o.reihen.forEach((r, ri) => {
    const m  = reihenMasse[ri]!
    const x0 = (FLAECHE_B - m.breite * tischB) / 2
    for (let t = 0; t < r.tafeln; t++) {
      const tafelX = x0 + t * (m.tafelB + GAP_TAFEL) * tischB
      for (let p = 0; p < r.tischeProTafel; p++) {
        const schluessel = tischSchluessel(ri, t, p)
        const vorschlag  = tische.find((x) => x.schluessel === schluessel)!.nummer
        elemente.push({
          schluessel,
          bezeichnung: (nummern[schluessel] ?? vorschlag).trim(),
          art:   'tisch',
          form:  'rechteck',
          farbe: 'grau',
          x:      r2(px(senkrecht ? tafelX : tafelX + p * tischB)),
          y:      r2(py(senkrecht ? y + p * tischH : y)),
          breite: r2(px(tischB)),
          hoehe:  r2(py(tischH)),
          plaetze: o.plaetzeJeTisch,
        })
      }
    }
    y += m.hoehe * tischH
    if (ri < o.reihen.length - 1) y += GAP_REIHE * tischH
  })
  if (zonenUnten.length) { y += GAP_REIHE * tischH; zoneBand(zonenUnten) }

  // Tische in Nummern-Reihenfolge (nicht tafelweise): Listen (Kellner, QR) zeigen die
  // Elemente in Anlage-Reihenfolge — 11 12 13 … statt 11 21 31 12 …
  const rang = new Map(tische.map((t, i) => [t.schluessel, i]))
  elemente.sort((a, b) =>
    (a.schluessel ? rang.get(a.schluessel)! : -1) - (b.schluessel ? rang.get(b.schluessel)! : -1))

  const kleinsterTisch = Math.min(px(tischB), py(tischH))
  const warnung = kleinsterTisch < MIN_PROZENT
    ? 'So viele Tische passen nicht lesbar auf eine Fläche — bitte auf mehrere Bereiche aufteilen.'
    : null

  return { elemente, warnung }
}

/** Liste der Tischnummern-Probleme (leer, doppelt) für die Vorschau. */
export function pruefeTischnummern(elemente: { bezeichnung: string; art: string; schluessel?: string }[]): {
  leer:    string[]
  doppelt: Set<string>
} {
  const leer: string[] = []
  const zaehler = new Map<string, number>()
  for (const e of elemente) {
    if (e.art !== 'tisch') continue
    const k = e.bezeichnung.trim().toLowerCase()
    if (!k) { if (e.schluessel) leer.push(e.schluessel); continue }
    zaehler.set(k, (zaehler.get(k) ?? 0) + 1)
  }
  return { leer, doppelt: new Set([...zaehler].filter(([, n]) => n > 1).map(([k]) => k)) }
}

/**
 * „Nur Tischnummern übernehmen": dieselben Nummern ohne Saal-Anordnung, Bühne und Bar —
 * schlicht als Raster in Nummern-Reihenfolge. Kassa, Kellner, QR-Etiketten und
 * Reservierung kennen die Tische danach; die Plan-Ansicht zeigt nur ein neutrales Raster.
 */
export function erzeugeNummernRaster(
  nummern: string[],
  plaetzeJeTisch = 0,
): TischplanVorlageElement[] {
  const n = nummern.length
  if (n === 0) return []
  // Spalten so wählen, dass die Zellen auf der 4:3-Fläche etwa quadratisch werden
  const spalten = Math.max(1, Math.min(n, Math.ceil(Math.sqrt(n * 4 / 3))))
  const zeilen  = Math.ceil(n / spalten)
  const rand = 3, luecke = 0.25           // 25 % der Zelle als Abstand
  const zelleB = (100 - 2 * rand) / spalten
  const zelleH = (100 - 2 * rand) / zeilen
  const b = Math.min(zelleB * (1 - luecke), 12)
  const h = Math.min(zelleH * (1 - luecke), 12)
  return nummern.map((nr, i) => ({
    bezeichnung: nr.trim(),
    art:   'tisch' as const,
    form:  'rechteck' as const,
    farbe: 'grau' as const,
    x: r2(rand + (i % spalten) * zelleB + (zelleB - b) / 2),
    y: r2(rand + Math.floor(i / spalten) * zelleH + (zelleH - h) / 2),
    breite: r2(Math.max(b, MIN_PROZENT)),
    hoehe:  r2(Math.max(h, MIN_PROZENT)),
    plaetze: plaetzeJeTisch,
  }))
}
