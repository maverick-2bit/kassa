/**
 * DatenuebernahmePage — Stammdaten aus der bisherigen Warenwirtschaft (SelectLine) per Excel übernehmen.
 *
 * Reihenfolge: 1. Lieferanten, 2. Kunden, 3. Artikel (Artikel verknüpfen sich mit den Lieferanten),
 * danach Preislisten, Wartungsverträge und Lagerbestand (brauchen Kunden bzw. Artikel).
 * Mehrfaches Übernehmen derselben Datei ist gefahrlos: Bereits übernommene Einträge werden erkannt
 * (Markierung in Notiz bzw. Artikelnummer beim Lieferanten) und übersprungen.
 */

import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { WARTUNGS_INTERVALL_LABELS, type MwStSatz } from '@kassa/shared'
import { artikelApi, kategorieApi, kundeApi, lagerbuchungApi, lieferantApi, preislisteApi, wartungsvertragApi, ApiError } from '../lib/api'
import { getAuth } from '../lib/auth'
import { getKasseIdentity } from '../lib/kasse'
import { formatPreis } from '../lib/format'
import { heuteKalendertag } from '../lib/geschaeftstag'
import { Button } from '../components/ui/Button'
import {
  kundeMarke, lieferantMarke, nettoZuBruttoCent, parseArtikel, parseBestand, parseKunden, parseLieferanten, parsePreisgruppen, parseVertraege, vertragInput, vertragJahresnettoCent, vertragMarke,
  type ParsedArtikel, type ParsedBestand, type ParsedKunde, type ParsedLieferant, type ParsedPreisgruppe, type ParsedVertrag, type Zeile,
} from '../lib/selectline-import'

async function leseExcel(datei: File, blattPrefix: string): Promise<Zeile[]> {
  const XLSX = await import('xlsx')
  const wb = XLSX.read(await datei.arrayBuffer(), { type: 'array' })
  const name = wb.SheetNames.find(n => n.toLowerCase().startsWith(blattPrefix.toLowerCase())) ?? wb.SheetNames[0]
  if (!name) return []
  return XLSX.utils.sheet_to_json<Zeile>(wb.Sheets[name]!, { defval: null, raw: true })
}

/** Der Server bremst nach 300 Anfragen je Minute (429): abwarten und denselben Datensatz noch einmal senden */
async function mitGeduld<T>(senden: () => Promise<T>): Promise<T> {
  for (let versuch = 1; ; versuch++) {
    try { return await senden() }
    catch (e) {
      if (!(e instanceof ApiError) || e.status !== 429 || versuch > 12) throw e
      await new Promise(r => setTimeout(r, 10_000))
    }
  }
}

interface Ergebnis { erstellt: number; vorhanden: number; fehler: string[] }

function Karte({ nr, titel, hinweis, children }: { nr: number; titel: string; hinweis: string; children: React.ReactNode }) {
  return (
    <section className="rounded-xl border border-line bg-panel p-4 space-y-3">
      <div>
        <h2 className="text-base font-semibold text-ink">{nr}. {titel}</h2>
        <p className="text-xs text-ink-muted mt-0.5">{hinweis}</p>
      </div>
      {children}
    </section>
  )
}

function ErgebnisZeile({ e }: { e: Ergebnis }) {
  return (
    <div className="text-sm space-y-1" data-testid="uebernahme-ergebnis">
      <p className="text-green-700">
        {e.erstellt} neu angelegt{e.vorhanden > 0 ? `, ${e.vorhanden} waren schon vorhanden` : ''}.
      </p>
      {e.fehler.length > 0 && (
        <details className="text-red-700">
          <summary className="cursor-pointer">{e.fehler.length} Fehler</summary>
          <ul className="list-disc pl-5 text-xs max-h-40 overflow-auto">
            {e.fehler.slice(0, 200).map((f, i) => <li key={i}>{f}</li>)}
          </ul>
        </details>
      )}
    </div>
  )
}

function Uebersprungen({ liste }: { liste: string[] }) {
  if (liste.length === 0) return null
  return (
    <details className="text-xs text-ink-muted">
      <summary className="cursor-pointer">{liste.length} Zeilen werden nicht übernommen</summary>
      <ul className="list-disc pl-5 max-h-32 overflow-auto">{liste.slice(0, 200).map((t, i) => <li key={i}>{t}</li>)}</ul>
    </details>
  )
}

// ---------------------------------------------------------------------------

function LieferantenKarte() {
  const [vorschau, setVorschau] = useState<{ eintraege: ParsedLieferant[]; uebersprungen: string[] } | null>(null)
  const [busy, setBusy] = useState(false)
  const [fehler, setFehler] = useState<string | null>(null)
  const [ergebnis, setErgebnis] = useState<Ergebnis | null>(null)

  async function waehle(f: File | undefined) {
    setErgebnis(null); setFehler(null); setVorschau(null)
    if (!f) return
    try { setVorschau(parseLieferanten(await leseExcel(f, 'Lieferanten'))) }
    catch (e) { setFehler(e instanceof Error ? e.message : 'Datei nicht lesbar') }
  }

  async function uebernehmen() {
    if (!vorschau) return
    setBusy(true); setFehler(null)
    const res: Ergebnis = { erstellt: 0, vorhanden: 0, fehler: [] }
    try {
      const bestehend = await lieferantApi.list()
      const namen = new Set(bestehend.map(l => l.name.trim().toLowerCase()))
      const marken = new Set(bestehend.map(l => l.notiz ?? '').flatMap(n => n.split('\n')).map(s => s.trim()))
      for (const e of vorschau.eintraege) {
        if (marken.has(lieferantMarke(e.nummer)) || namen.has(e.input.name.trim().toLowerCase())) { res.vorhanden++; continue }
        try { await mitGeduld(() => lieferantApi.create(e.input)); res.erstellt++ }
        catch (err) { res.fehler.push(`${e.input.name}: ${err instanceof Error ? err.message : 'Fehler'}`) }
      }
      setErgebnis(res)
    } catch (e) { setFehler(e instanceof Error ? e.message : 'Fehler') }
    finally { setBusy(false) }
  }

  return (
    <Karte nr={1} titel="Lieferanten" hinweis="Datei „Lieferanten.xlsx“ aus dem SelectLine-Export. Adresse, UID, Zahlungsbedingung und Notiz werden mit übernommen.">
      <input type="file" accept=".xlsx" className="block w-full max-w-full text-sm" data-testid="uebernahme-lieferanten-datei" onChange={e => void waehle(e.target.files?.[0])} />
      {vorschau && (
        <div className="space-y-2">
          <p className="text-sm">{vorschau.eintraege.length} Lieferanten bereit zur Übernahme.</p>
          <Uebersprungen liste={vorschau.uebersprungen} />
          <Button loading={busy} onClick={() => void uebernehmen()} data-testid="uebernahme-lieferanten-start">Lieferanten übernehmen</Button>
        </div>
      )}
      {fehler && <p className="text-sm text-red-600" role="alert">{fehler}</p>}
      {ergebnis && <ErgebnisZeile e={ergebnis} />}
    </Karte>
  )
}

// ---------------------------------------------------------------------------

function KundenKarte() {
  const [vorschau, setVorschau] = useState<{ eintraege: ParsedKunde[]; uebersprungen: string[] } | null>(null)
  const [busy, setBusy] = useState(false)
  const [fehler, setFehler] = useState<string | null>(null)
  const [ergebnis, setErgebnis] = useState<Ergebnis | null>(null)

  async function waehle(f: File | undefined) {
    setErgebnis(null); setFehler(null); setVorschau(null)
    if (!f) return
    try { setVorschau(parseKunden(await leseExcel(f, 'Kunden'))) }
    catch (e) { setFehler(e instanceof Error ? e.message : 'Datei nicht lesbar') }
  }

  async function uebernehmen() {
    if (!vorschau) return
    setBusy(true); setFehler(null)
    const res: Ergebnis = { erstellt: 0, vorhanden: 0, fehler: [] }
    try {
      const bestehend = await kundeApi.list({ nurAktive: false, limit: 20000 })
      const marken = new Set(bestehend.flatMap(k => (k.notizen ?? '').split('\n')).map(s => s.trim()))
      const nummerVergeben: ParsedKunde[] = []
      for (const e of vorschau.eintraege) {
        if (marken.has(kundeMarke(e.nummer))) { res.vorhanden++; continue }
        try { await mitGeduld(() => kundeApi.create(e.input)); res.erstellt++ }
        catch (err) {
          if (e.input.nummer && err instanceof ApiError && err.status === 409) { nummerVergeben.push(e); continue }
          res.fehler.push(`${e.input.firma ?? e.input.nachname}: ${err instanceof Error ? err.message : 'Fehler'}`)
        }
      }
      // Erst zum Schluss: sonst bekäme einer davon die Nummer eines späteren Kunden aus der Datei
      for (const e of nummerVergeben) {
        const { nummer, zaehlungBehalten: _, ...ohneNummer } = e.input
        try {
          const neu = await mitGeduld(() => kundeApi.create(ohneNummer)); res.erstellt++
          res.fehler.push(`${neu.bezeichnung}: Nummer ${nummer} war schon vergeben, angelegt mit ${neu.nummer}`)
        } catch (err) { res.fehler.push(`${e.input.firma ?? e.input.nachname}: ${err instanceof Error ? err.message : 'Fehler'}`) }
      }
      setErgebnis(res)
    } catch (e) { setFehler(e instanceof Error ? e.message : 'Fehler') }
    finally { setBusy(false) }
  }

  return (
    <Karte nr={2} titel="Kunden" hinweis="Datei „Kunden.xlsx“ (Blatt „Kunden“). Die alte Kundennummer steht danach in den Notizen des Kunden.">
      <input type="file" accept=".xlsx" className="block w-full max-w-full text-sm" data-testid="uebernahme-kunden-datei" onChange={e => void waehle(e.target.files?.[0])} />
      {vorschau && (
        <div className="space-y-2">
          <p className="text-sm">{vorschau.eintraege.length} Kunden bereit zur Übernahme.</p>
          <Uebersprungen liste={vorschau.uebersprungen} />
          <Button loading={busy} onClick={() => void uebernehmen()} data-testid="uebernahme-kunden-start">Kunden übernehmen</Button>
        </div>
      )}
      {fehler && <p className="text-sm text-red-600" role="alert">{fehler}</p>}
      {ergebnis && <ErgebnisZeile e={ergebnis} />}
    </Karte>
  )
}

// ---------------------------------------------------------------------------

function ArtikelKarte() {
  const auth = getAuth()
  const qc = useQueryClient()
  const [vorschau, setVorschau] = useState<{ eintraege: ParsedArtikel[]; uebersprungen: string[]; ohnePreis: number; eanVerworfen: string[] } | null>(null)
  const [auchOhnePreis, setAuchOhnePreis] = useState(false)
  const [busy, setBusy] = useState(false)
  const [fehler, setFehler] = useState<string | null>(null)
  const [ergebnis, setErgebnis] = useState<Ergebnis | null>(null)

  async function waehle(f: File | undefined) {
    setErgebnis(null); setFehler(null); setVorschau(null)
    if (!f) return
    try { setVorschau(parseArtikel(await leseExcel(f, 'M10'))) }
    catch (e) { setFehler(e instanceof Error ? e.message : 'Datei nicht lesbar') }
  }

  async function uebernehmen() {
    if (!vorschau || !auth) return
    setBusy(true); setFehler(null)
    const res: Ergebnis = { erstellt: 0, vorhanden: 0, fehler: [] }
    try {
      const kandidaten = vorschau.eintraege.filter(a => auchOhnePreis || a.hatVerkaufspreis)

      // Lieferanten: Markierung „SelectLine-Nr. 70001" → ID
      const lieferanten = await lieferantApi.list()
      const lieferantIdJeNr = new Map<string, string>()
      for (const l of lieferanten) {
        for (const zeile of (l.notiz ?? '').split('\n')) {
          const m = /^SelectLine-Nr\. (.+)$/.exec(zeile.trim())
          if (m) lieferantIdJeNr.set(m[1]!.trim(), l.id)
        }
      }

      // Warengruppen: vorhandene nach Name, fehlende anlegen
      // Query-Keys nach Konvention: ['kategorien', 'alle'] ⇔ list(false)
      const kategorien = await qc.fetchQuery({ queryKey: ['kategorien', 'alle'], queryFn: () => kategorieApi.list(false), staleTime: 0 })
      const katIdJeName = new Map(kategorien.map(k => [k.name.trim().toLowerCase(), k.id] as const))
      for (const name of new Set(kandidaten.map(a => a.warengruppe).filter(Boolean))) {
        const key = name.trim().toLowerCase()
        if (katIdJeName.has(key)) continue
        try {
          const neu = await kategorieApi.create({ name: name.slice(0, 80), farbe: 'grau', reihenfolge: katIdJeName.size, terminalSichtbar: false })
          katIdJeName.set(key, neu.id)
        } catch (err) { res.fehler.push(`Warengruppe „${name}“: ${err instanceof Error ? err.message : 'Fehler'}`) }
      }

      // Schon Übernommenes erkennen (SelectLine-Artikelnummer = Artikelnummer beim Lieferanten)
      const bestehend = await qc.fetchQuery({ queryKey: ['artikel', auth.mandant.id, false], queryFn: () => artikelApi.list(auth.mandant.id, false), staleTime: 0 })
      const vorhandeneNr = new Set(bestehend.map(a => a.lieferantenArtikelnummer).filter((n): n is string => !!n))
      const neue = kandidaten.filter(a => {
        if (a.nummer && vorhandeneNr.has(a.nummer)) { res.vorhanden++; return false }
        return true
      })

      const zeilen = neue.map(a => ({
        ...a.input,
        kategorieId: katIdJeName.get(a.warengruppe.trim().toLowerCase()) ?? null,
        lieferantId: lieferantIdJeNr.get(a.lieferantNummer) ?? null,
      }))
      for (let i = 0; i < zeilen.length; i += 500) {
        const teil = zeilen.slice(i, i + 500)
        const r = await artikelApi.bulkImport(teil)
        res.erstellt += r.erstellt
        for (const f of r.fehlzeilen) res.fehler.push(`${teil[f.index]?.bezeichnung ?? `Zeile ${i + f.index + 1}`}: ${f.fehler}`)
      }
      void qc.invalidateQueries({ queryKey: ['artikel'] })
      void qc.invalidateQueries({ queryKey: ['kategorien'] })
      setErgebnis(res)
    } catch (e) { setFehler(e instanceof Error ? e.message : 'Fehler') }
    finally { setBusy(false) }
  }

  const anzahl = vorschau ? vorschau.eintraege.filter(a => auchOhnePreis || a.hatVerkaufspreis).length : 0
  return (
    <Karte nr={3} titel="Artikel mit Preisen" hinweis="Datei „Artikel.xlsx“ (Blatt „M10“). Übernommen werden Verkaufspreis brutto, Steuer, EAN, Einkaufspreis, Hersteller, Warengruppe und Lieferant. Die SelectLine-Artikelnummer steht danach als „Artikelnummer beim Lieferanten“ am Artikel.">
      <input type="file" accept=".xlsx" className="block w-full max-w-full text-sm" data-testid="uebernahme-artikel-datei" onChange={e => void waehle(e.target.files?.[0])} />
      {vorschau && (
        <div className="space-y-2">
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={auchOhnePreis} onChange={e => setAuchOhnePreis(e.target.checked)} data-testid="uebernahme-auch-ohne-preis" />
            Auch Artikel ohne Verkaufspreis übernehmen (Preis 0,00 €) — {vorschau.ohnePreis} Stück
          </label>
          <p className="text-sm">{anzahl} Artikel bereit zur Übernahme.</p>
          <Uebersprungen liste={vorschau.uebersprungen} />
          {vorschau.eanVerworfen.length > 0 && (
            <details className="text-xs text-ink-muted" data-testid="uebernahme-ean-verworfen">
              <summary className="cursor-pointer">{vorschau.eanVerworfen.length} Artikel werden ohne EAN übernommen (EAN ungültig oder doppelt)</summary>
              <ul className="list-disc pl-5 max-h-32 overflow-auto">{vorschau.eanVerworfen.slice(0, 200).map((t, i) => <li key={i}>{t}</li>)}</ul>
            </details>
          )}
          <Button loading={busy} onClick={() => void uebernehmen()} data-testid="uebernahme-artikel-start">Artikel übernehmen</Button>
        </div>
      )}
      {fehler && <p className="text-sm text-red-600" role="alert">{fehler}</p>}
      {ergebnis && <ErgebnisZeile e={ergebnis} />}
    </Karte>
  )
}

// ---------------------------------------------------------------------------

function PreislistenKarte() {
  const auth = getAuth()
  const qc = useQueryClient()
  const [gruppen, setGruppen] = useState<ParsedPreisgruppe[] | null>(null)
  const [gewaehlt, setGewaehlt] = useState<Record<string, boolean>>({})
  const [namen, setNamen] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [fehler, setFehler] = useState<string | null>(null)
  const [ergebnisse, setErgebnisse] = useState<string[]>([])

  async function waehle(f: File | undefined) {
    setErgebnisse([]); setFehler(null); setGruppen(null); setGewaehlt({}); setNamen({})
    if (!f) return
    try {
      const g = parsePreisgruppen(await leseExcel(f, 'M10'))
      setGruppen(g)
      setNamen(Object.fromEntries(g.map(x => [x.nummer, x.name])))
    } catch (e) { setFehler(e instanceof Error ? e.message : 'Datei nicht lesbar') }
  }

  async function uebernehmen() {
    if (!gruppen || !auth) return
    setBusy(true); setFehler(null); setErgebnisse([])
    const meldungen: string[] = []
    try {
      // Kassa-Artikel über die SelectLine-Artikelnummer finden (steht als „Artikelnummer beim Lieferanten")
      const bestehend = await qc.fetchQuery({ queryKey: ['artikel', auth.mandant.id, false], queryFn: () => artikelApi.list(auth.mandant.id, false), staleTime: 0 })
      const jeNummer = new Map(bestehend.flatMap(a => a.lieferantenArtikelnummer ? [[a.lieferantenArtikelnummer, a] as const] : []))
      const vorhandene = await preislisteApi.liste()

      for (const g of gruppen.filter(x => gewaehlt[x.nummer])) {
        const name = (namen[g.nummer] ?? g.name).trim()
        if (!name) { meldungen.push(`Gruppe ${g.nummer}: ohne Namen übersprungen`); continue }
        const preise: { artikelId: string; preisBruttoCent: number }[] = []
        let fehlend = 0
        for (const e of g.eintraege) {
          const a = jeNummer.get(e.artikelNr)
          if (!a) { fehlend++; continue }
          preise.push({ artikelId: a.id, preisBruttoCent: nettoZuBruttoCent(e.nettoEuro, a.mwstSatz as MwStSatz) })
        }
        if (preise.length === 0) { meldungen.push(`„${name}": kein Artikel gefunden — bitte zuerst die Artikel übernehmen (Schritt 3)`); continue }
        const liste = vorhandene.find(l => l.name.trim().toLowerCase() === name.toLowerCase()) ?? await preislisteApi.erstelle({ name })
        for (let i = 0; i < preise.length; i += 1000) await preislisteApi.preiseSetzen(liste.id, { preise: preise.slice(i, i + 1000) })
        meldungen.push(`„${name}": ${preise.length} Sonderpreise übernommen${fehlend > 0 ? `, ${fehlend} Artikel nicht gefunden` : ''}.`)
      }
      void qc.invalidateQueries({ queryKey: ['preislisten'] })
      setErgebnisse(meldungen)
    } catch (e) { setFehler(e instanceof Error ? e.message : 'Fehler') }
    finally { setBusy(false) }
  }

  const anzahl = gruppen ? gruppen.filter(g => gewaehlt[g.nummer]).length : 0
  return (
    <Karte nr={4} titel="Sonderpreise (Preislisten)" hinweis="Dieselbe Datei „Artikel.xlsx“ wie bei den Artikeln. Jede Preisgruppe wird eine Preisliste mit Bruttopreisen. Danach weist du die Liste im Kunden zu. Erst nach Schritt 3 möglich.">
      <input type="file" accept=".xlsx" className="block w-full max-w-full text-sm" data-testid="uebernahme-preislisten-datei" onChange={e => void waehle(e.target.files?.[0])} />
      {gruppen && gruppen.length === 0 && <p className="text-sm text-ink-muted">In dieser Datei gibt es keine Preisgruppen mit Preisen.</p>}
      {gruppen && gruppen.length > 0 && (
        <div className="space-y-2">
          {gruppen.map(g => (
            <div key={g.nummer} className="flex items-center gap-3">
              <input type="checkbox" aria-label={`Preisgruppe ${g.nummer} übernehmen`} data-testid={`uebernahme-pg-${g.nummer}`}
                checked={!!gewaehlt[g.nummer]} onChange={e => setGewaehlt(o => ({ ...o, [g.nummer]: e.target.checked }))} />
              <input type="text" value={namen[g.nummer] ?? ''} maxLength={80} aria-label={`Name der Preisliste für Gruppe ${g.nummer}`}
                data-testid={`uebernahme-pg-name-${g.nummer}`} onChange={e => setNamen(o => ({ ...o, [g.nummer]: e.target.value }))}
                className="rounded-lg border border-line-strong px-2 py-1 text-sm w-56" />
              <span className="text-xs text-ink-muted">{g.eintraege.length} Preise (SelectLine-Gruppe {g.nummer})</span>
            </div>
          ))}
          <Button loading={busy} disabled={anzahl === 0} onClick={() => void uebernehmen()} data-testid="uebernahme-preislisten-start">
            {anzahl === 0 ? 'Preislisten übernehmen' : `${anzahl} Preisliste${anzahl === 1 ? '' : 'n'} übernehmen`}
          </Button>
        </div>
      )}
      {fehler && <p className="text-sm text-red-600" role="alert">{fehler}</p>}
      {ergebnisse.length > 0 && (
        <ul className="text-sm text-green-700 list-disc pl-5" data-testid="uebernahme-preislisten-ergebnis">
          {ergebnisse.map((m, i) => <li key={i}>{m}</li>)}
        </ul>
      )}
    </Karte>
  )
}

// ---------------------------------------------------------------------------

function VertraegeKarte() {
  const auth = getAuth()
  const qc = useQueryClient()
  const [vorschau, setVorschau] = useState<{ eintraege: ParsedVertrag[]; uebersprungen: string[] } | null>(null)
  const [gewaehlt, setGewaehlt] = useState<Record<string, boolean>>({})
  const [busy, setBusy] = useState(false)
  const [fehler, setFehler] = useState<string | null>(null)
  const [ergebnis, setErgebnis] = useState<Ergebnis | null>(null)

  async function waehle(f: File | undefined) {
    setErgebnis(null); setFehler(null); setVorschau(null); setGewaehlt({})
    if (!f) return
    try {
      const r = parseVertraege(await leseExcel(f, 'Wartungsvertr'))
      setVorschau(r)
      setGewaehlt(Object.fromEntries(r.eintraege.map(v => [v.nummer, v.uebernehmen])))
    } catch (e) { setFehler(e instanceof Error ? e.message : 'Datei nicht lesbar') }
  }

  async function uebernehmen() {
    const kasseId = getKasseIdentity()?.kasseId
    if (!vorschau || !auth || !kasseId) return
    setBusy(true); setFehler(null)
    const res: Ergebnis = { erstellt: 0, vorhanden: 0, fehler: [] }
    try {
      const kundeIdJeMarke = new Map((await kundeApi.list({ nurAktive: false, limit: 20000 }))
        .flatMap(k => (k.notizen ?? '').split('\n').map(s => [s.trim(), k.id] as const)))
      const bestehend = await qc.fetchQuery({ queryKey: ['artikel', auth.mandant.id, false], queryFn: () => artikelApi.list(auth.mandant.id, false), staleTime: 0 })
      const artikelIdJeNr = new Map(bestehend.flatMap(a => a.lieferantenArtikelnummer ? [[a.lieferantenArtikelnummer, a.id] as const] : []))
      const marken = new Set((await wartungsvertragApi.list()).flatMap(v => (v.notiz ?? '').split('\n')).map(s => s.trim()))

      for (const v of vorschau.eintraege.filter(x => gewaehlt[x.nummer])) {
        if (marken.has(vertragMarke(v.nummer))) { res.vorhanden++; continue }
        const kundeId = kundeIdJeMarke.get(kundeMarke(v.kundeNummer))
        if (!kundeId) { res.fehler.push(`${v.nummer} ${v.kundeName}: Kunde nicht gefunden — bitte zuerst die Kunden übernehmen (Schritt 2)`); continue }
        const fehlend = v.positionen.filter(p => !artikelIdJeNr.has(p.artikelNr))
        if (fehlend.length > 0) {
          res.fehler.push(`${v.nummer} ${v.kundeName}: Artikel ${fehlend.map(p => p.artikelNr || p.bezeichnung).join(', ')} nicht gefunden — bitte zuerst die Artikel übernehmen (Schritt 3)`)
          continue
        }
        try { await mitGeduld(() => wartungsvertragApi.create(vertragInput(v, kasseId, kundeId, artikelIdJeNr))); res.erstellt++ }
        catch (err) { res.fehler.push(`${v.nummer} ${v.kundeName}: ${err instanceof Error ? err.message : 'Fehler'}`) }
      }
      void qc.invalidateQueries({ queryKey: ['wartungsvertraege'] })
      setErgebnis(res)
    } catch (e) { setFehler(e instanceof Error ? e.message : 'Fehler') }
    finally { setBusy(false) }
  }

  const auswahl = vorschau ? vorschau.eintraege.filter(v => gewaehlt[v.nummer]) : []
  return (
    <Karte nr={5} titel="Wartungsverträge" hinweis="Datei „Wartungsvertraege.xlsx“ aus dem SelectLine-Export. Erst nach Schritt 2 und 3 möglich. Vorgeschlagen sind die laufenden Verträge; die Kassa rechnet ab dem angegebenen ersten Monat ab.">
      <input type="file" accept=".xlsx" className="block w-full max-w-full text-sm" data-testid="uebernahme-vertraege-datei" onChange={e => void waehle(e.target.files?.[0])} />
      {vorschau && (
        <div className="space-y-2">
          <ul className="max-h-96 overflow-auto divide-y divide-line border border-line rounded-lg">
            {vorschau.eintraege.map(v => (
              <li key={v.nummer} className="p-2">
                <label className="flex items-start gap-2 text-sm">
                  <input type="checkbox" className="mt-1" checked={!!gewaehlt[v.nummer]} data-testid={`uebernahme-vertrag-${v.nummer}`}
                    onChange={e => setGewaehlt(o => ({ ...o, [v.nummer]: e.target.checked }))} />
                  <span className="min-w-0 flex-1">
                    <span className="font-medium text-ink">{v.kundeName}</span>
                    <span className="text-ink-muted"> · {v.nummer} · ab {v.ersterMonat.slice(5)}/{v.ersterMonat.slice(0, 4)} · Rechnung {WARTUNGS_INTERVALL_LABELS[v.rechnungsIntervall].toLowerCase()} · {formatPreis(vertragJahresnettoCent(v))} netto im Jahr</span>
                    <span className="block text-xs text-ink-muted">
                      {v.positionen.map(p => `${p.menge} × ${p.bezeichnung}${p.rabattProzent ? ` (−${p.rabattProzent} %)` : ''}${p.intervall === 'jahr' && p.ankerMonat ? `, jährlich im Monat ${p.ankerMonat}` : ''}`).join(' · ')}
                    </span>
                    {v.hinweis && <span className="block text-xs text-amber-700">{v.hinweis}</span>}
                  </span>
                </label>
              </li>
            ))}
          </ul>
          <p className="text-sm" data-testid="uebernahme-vertraege-summe">
            {auswahl.length} von {vorschau.eintraege.length} Verträgen ausgewählt, zusammen {formatPreis(auswahl.reduce((s, v) => s + vertragJahresnettoCent(v), 0))} netto im Jahr.
          </p>
          {vorschau.uebersprungen.length > 0 && (
            <ul className="text-xs text-red-700 list-disc pl-5" data-testid="uebernahme-vertraege-unlesbar">
              {vorschau.uebersprungen.map((t, i) => <li key={i}>{t}</li>)}
            </ul>
          )}
          <Button loading={busy} disabled={auswahl.length === 0} onClick={() => void uebernehmen()} data-testid="uebernahme-vertraege-start">Verträge übernehmen</Button>
        </div>
      )}
      {fehler && <p className="text-sm text-red-600" role="alert">{fehler}</p>}
      {ergebnis && <ErgebnisZeile e={ergebnis} />}
    </Karte>
  )
}

// ---------------------------------------------------------------------------

function BestandKarte() {
  const auth = getAuth()
  const qc = useQueryClient()
  const [vorschau, setVorschau] = useState<{ eintraege: ParsedBestand[]; negativ: string[] } | null>(null)
  const [busy, setBusy] = useState(false)
  const [fehler, setFehler] = useState<string | null>(null)
  const [ergebnis, setErgebnis] = useState<{ uebernommen: number; uebersprungen: number; fehlend: string[] } | null>(null)

  async function waehle(f: File | undefined) {
    setErgebnis(null); setFehler(null); setVorschau(null)
    if (!f) return
    try { setVorschau(parseBestand(await leseExcel(f, 'Artikel'))) }
    catch (e) { setFehler(e instanceof Error ? e.message : 'Datei nicht lesbar') }
  }

  async function uebernehmen() {
    if (!vorschau || !auth) return
    setBusy(true); setFehler(null)
    try {
      const bestehend = await qc.fetchQuery({ queryKey: ['artikel', auth.mandant.id, false], queryFn: () => artikelApi.list(auth.mandant.id, false), staleTime: 0 })
      const idJeNr = new Map(bestehend.flatMap(a => a.lieferantenArtikelnummer ? [[a.lieferantenArtikelnummer, a.id] as const] : []))
      const da = vorschau.eintraege.filter(e => idJeNr.has(e.nummer))
      const res = { uebernommen: 0, uebersprungen: 0, fehlend: vorschau.eintraege.filter(e => !idJeNr.has(e.nummer) && e.menge > 0).map(e => `${e.bezeichnung} (${e.menge} Stk.)`) }
      for (let i = 0; i < da.length; i += 1000) {
        const r = await lagerbuchungApi.anfangsbestand({ datum: heuteKalendertag(), positionen: da.slice(i, i + 1000).map(e => ({
          artikelId: idJeNr.get(e.nummer)!, menge: e.menge, ...(e.einkaufspreisCent !== null ? { einkaufspreisCent: e.einkaufspreisCent } : {}),
        })) })
        res.uebernommen += r.uebernommen; res.uebersprungen += r.uebersprungen
      }
      for (const k of ['artikel', 'lagerbuchungen']) void qc.invalidateQueries({ queryKey: [k] })
      setErgebnis(res)
    } catch (e) { setFehler(e instanceof Error ? e.message : 'Fehler') }
    finally { setBusy(false) }
  }

  const mitBestand = vorschau?.eintraege.filter(e => e.menge > 0) ?? []
  return (
    <Karte nr={6} titel="Lagerbestand" hinweis="Dieselbe Datei „Artikel.xlsx“ wie bei den Artikeln. Alle Lagerartikel bekommen eine Lagerführung mit ihrem Bestand und dem letzten Einkaufspreis. Erst nach Schritt 3 und vor den ersten eigenen Lagerbuchungen.">
      <input type="file" accept=".xlsx" className="block w-full max-w-full text-sm" data-testid="uebernahme-bestand-datei" onChange={e => void waehle(e.target.files?.[0])} />
      {vorschau && (
        <div className="space-y-2">
          <p className="text-sm" data-testid="uebernahme-bestand-summe">
            {vorschau.eintraege.length} Lagerartikel, davon {mitBestand.length} mit Bestand ({mitBestand.reduce((s, e) => s + e.menge, 0)} Stück,
            Wert {formatPreis(mitBestand.reduce((s, e) => s + e.menge * (e.einkaufspreisCent ?? 0), 0))} netto zum letzten Einkaufspreis).
          </p>
          {vorschau.negativ.length > 0 && (
            <details className="text-xs text-amber-700" data-testid="uebernahme-bestand-negativ">
              <summary className="cursor-pointer">{vorschau.negativ.length} Artikel haben in SelectLine einen Bestand unter 0. Sie kommen mit 0 herein, bitte nachzählen.</summary>
              <ul className="max-h-32 list-disc overflow-auto pl-5">{vorschau.negativ.map((t, i) => <li key={i}>{t}</li>)}</ul>
            </details>
          )}
          <Button loading={busy} disabled={vorschau.eintraege.length === 0} onClick={() => void uebernehmen()} data-testid="uebernahme-bestand-start">Lagerbestand übernehmen</Button>
        </div>
      )}
      {fehler && <p className="text-sm text-red-600" role="alert">{fehler}</p>}
      {ergebnis && (
        <div className="space-y-1 text-sm" data-testid="uebernahme-bestand-ergebnis">
          <p className="text-green-700">{ergebnis.uebernommen} Bestände übernommen{ergebnis.uebersprungen > 0 ? `, ${ergebnis.uebersprungen} übersprungen (schon Lagerbuchungen vorhanden)` : ''}.</p>
          {ergebnis.fehlend.length > 0 && (
            <details className="text-red-700">
              <summary className="cursor-pointer">{ergebnis.fehlend.length} Artikel mit Bestand fehlen in der Kassa (Schritt 3, auch ohne Verkaufspreis übernehmen)</summary>
              <ul className="max-h-40 list-disc overflow-auto pl-5 text-xs">{ergebnis.fehlend.map((t, i) => <li key={i}>{t}</li>)}</ul>
            </details>
          )}
        </div>
      )}
    </Karte>
  )
}

// ---------------------------------------------------------------------------

export function DatenuebernahmePage() {
  return (
    <div className="mx-auto max-w-3xl px-4 py-6 space-y-4">
      <div>
        <h1 className="text-2xl font-bold text-ink">Datenübernahme</h1>
        <p className="text-sm text-ink-muted mt-0.5">
          Lieferanten, Kunden, Artikel, Sonderpreise, Wartungsverträge und Lagerbestand aus der bisherigen Warenwirtschaft übernehmen. Bitte der Reihe nach vorgehen.
          Eine Datei kann gefahrlos mehrmals übernommen werden — Vorhandenes wird erkannt und übersprungen.
        </p>
      </div>
      <LieferantenKarte />
      <KundenKarte />
      <ArtikelKarte />
      <PreislistenKarte />
      <VertraegeKarte />
      <BestandKarte />
    </div>
  )
}
