/**
 * Einrichtung: Vorlagen (Grundstruktur eines Betriebs) und Aufträge, mit denen das Portal sie auf eine Box schickt.
 *
 * Die Box holt Aufträge selbst ab und führt sie nur aus, wenn sie signiert, für sie bestimmt und noch gültig sind.
 * Hier steht, was unterwegs ist und was die Box daraus gemacht hat.
 */

import { useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AUFTRAG_ARTEN, RKSV_ARTEN, ZUGANGS_ARTEN, type AuftragAnlegen, type AuftragArt, type AuftragEintrag, type AuftragZiel, type ScanGeraet, type Vorlage } from '@kassa/shared'
import { api } from '../lib/sitzung'
import {
  artName, auftragStand, druckerZeilenAus, geaenderteKassen, geraetBeschreibung, laesstSichZuruecknehmen, leseLayoutDatei, portName,
  pruefeBereiche, pruefeDrucker, STATUS_NAME, STATUS_PLAKETTE, zielName,
  type DruckerZeile,
} from '../lib/auftraege'
import { datum } from '../lib/zeit'
import { useJetzt } from '../lib/jetzt'
import { Dialog, Feld, Fehlermeldung, Karte, Knopf } from '../components/ui'

const fehlerText = (err: unknown) => (err instanceof Error ? err.message : 'Das hat nicht geklappt.')

// ---------------------------------------------------------------------------
// Vorlage hochladen
// ---------------------------------------------------------------------------

function VorlageDialog({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient()
  const [name, setName] = useState('')
  const [beschreibung, setBeschreibung] = useState('')
  const [datei, setDatei] = useState<{ dateiname: string; ergebnis: ReturnType<typeof leseLayoutDatei> } | null>(null)

  const anlegen = useMutation({
    mutationFn: () => {
      if (!datei?.ergebnis.ok) throw new Error('Bitte eine Layout-Datei wählen.')
      return api.vorlageAnlegen({ name, ...(beschreibung.trim() !== '' ? { beschreibung } : {}), layout: datei.ergebnis.layout })
    },
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['vorlagen'] }); onClose() },
  })

  async function dateiGewaehlt(f: File | undefined) {
    if (!f) { setDatei(null); return }
    setDatei({ dateiname: f.name, ergebnis: leseLayoutDatei(await f.text()) })
    if (name.trim() === '') setName(f.name.replace(/\.[^.]+$/, ''))
  }

  const ergebnis = datei?.ergebnis
  return (
    <Dialog titel="Vorlage hochladen" onClose={onClose}>
      <form className="space-y-4" onSubmit={(e: FormEvent) => { e.preventDefault(); anlegen.mutate() }}>
        <div>
          <label htmlFor="vorlage-datei" className="mb-1 block text-sm font-medium text-ink">Layout-Datei</label>
          <input id="vorlage-datei" type="file" accept=".json,application/json" data-testid="vorlage-datei"
            onChange={(e) => void dateiGewaehlt(e.target.files?.[0])}
            className="block w-full text-sm text-ink file:mr-3 file:rounded-lg file:border file:border-line-strong file:bg-panel file:px-3 file:py-2 file:text-sm file:font-semibold" />
          <p className="mt-1 text-xs text-ink-subtle">Das Layout einer fertigen Kassa (Layout-Export in der Artikelverwaltung). Enthält Warengruppen, Artikel, Optionen, Farben und Raster.</p>
        </div>
        {ergebnis && !ergebnis.ok && <Fehlermeldung>{ergebnis.fehler}</Fehlermeldung>}
        {ergebnis?.ok && (
          <p className="rounded-lg bg-green-50 px-3 py-2 text-sm font-medium text-green-900 dark:bg-green-950 dark:text-green-300" data-testid="vorlage-inhalt">
            {datei?.dateiname}: {ergebnis.gruppen} Gruppen, {ergebnis.artikel} Artikel
          </p>
        )}
        <Feld id="vorlage-name" label="Name der Vorlage" required maxLength={120} value={name} onChange={(e) => setName(e.target.value)} hinweis="z. B. „Gasthaus Standard“." />
        <Feld id="vorlage-beschreibung" label="Beschreibung (optional)" maxLength={500} value={beschreibung} onChange={(e) => setBeschreibung(e.target.value)} />
        <Fehlermeldung>{anlegen.isError ? fehlerText(anlegen.error) : null}</Fehlermeldung>
        <div className="flex justify-end gap-2">
          <Knopf variante="sekundaer" onClick={onClose}>Abbrechen</Knopf>
          <Knopf type="submit" disabled={anlegen.isPending || !ergebnis?.ok || name.trim() === ''} data-testid="vorlage-speichern">Hochladen</Knopf>
        </div>
      </form>
    </Dialog>
  )
}

// ---------------------------------------------------------------------------
// Auftrag anlegen
// ---------------------------------------------------------------------------

const leereZeile = (): DruckerZeile => ({ name: '', ip: '', port: '9100' })

/** Womit der Dialog startet — z. B. „Netz scannen" oder die gefundenen Drucker eines Scans zum Übernehmen. */
interface AuftragStart {
  art:        AuftragArt
  boxId?:     string
  mandantId?: string
  drucker?:   DruckerZeile[]
}

function AuftragDialog({ ziele, vorlagen, start, onClose }: { ziele: AuftragZiel[]; vorlagen: Vorlage[]; start?: AuftragStart; onClose: () => void }) {
  const qc = useQueryClient()
  const [zielIdx, setZielIdx] = useState(() => Math.max(0, ziele.findIndex(z => z.boxId === start?.boxId && z.mandantId === start?.mandantId)))
  const [art, setArt] = useState<AuftragArt>(start?.art ?? (vorlagen.length > 0 ? 'layout-anwenden' : 'bonierdrucker-anlegen'))
  const [vorlageId, setVorlageId] = useState(vorlagen[0]?.id ?? '')
  const [drucker, setDrucker] = useState<DruckerZeile[]>(start?.drucker?.length ? start.drucker : [leereZeile()])
  const [bereiche, setBereiche] = useState('')
  const [kassen, setKassen] = useState<Record<string, string>>({})
  const [eingabeFehler, setEingabeFehler] = useState<string | null>(null)
  const ziel = ziele[zielIdx]

  const anlegen = useMutation({
    mutationFn: (eingabe: AuftragAnlegen) => api.auftragAnlegen(eingabe),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['auftraege'] }); onClose() },
  })

  function absenden(e: FormEvent) {
    e.preventDefault()
    setEingabeFehler(null)
    if (!ziel) return
    const basis = { boxId: ziel.boxId, mandantId: ziel.mandantId }
    if (art === 'layout-anwenden') {
      if (vorlageId === '') return setEingabeFehler('Bitte eine Vorlage wählen.')
      anlegen.mutate({ art, ...basis, vorlageId })
    } else if (art === 'bonierdrucker-anlegen') {
      const g = pruefeDrucker(drucker)
      if (!g.ok) return setEingabeFehler(g.fehler)
      anlegen.mutate({ art, ...basis, drucker: g.drucker })
    } else if (art === 'netz-scannen') {
      const b = pruefeBereiche(bereiche)
      if (!b.ok) return setEingabeFehler(b.fehler)
      anlegen.mutate({ art, ...basis, bereiche: b.bereiche })
    } else if (art === 'kassen-benennen') {
      const liste = geaenderteKassen(ziel, kassen)
      if (liste.length === 0) return setEingabeFehler('Keine geänderte Bezeichnung eingetragen.')
      anlegen.mutate({ art, ...basis, kassen: liste })
    }
  }

  const feld = 'block w-full rounded-lg border border-line-strong bg-panel px-3 py-2 text-sm text-ink focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/30'
  return (
    <Dialog titel="Auftrag an eine Box" onClose={onClose} breit>
      <form className="space-y-4" onSubmit={absenden}>
        <div>
          <label htmlFor="auftrag-ziel" className="mb-1 block text-sm font-medium text-ink">Betrieb auf der Box</label>
          <select id="auftrag-ziel" className={feld} value={zielIdx} onChange={(e) => { setZielIdx(Number(e.target.value)); setKassen({}) }} data-testid="auftrag-ziel">
            {ziele.map((z, i) => <option key={`${z.boxId}/${z.mandantId}`} value={i}>{zielName(z)}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor="auftrag-art" className="mb-1 block text-sm font-medium text-ink">Was soll die Box tun?</label>
          <select id="auftrag-art" className={feld} value={art} onChange={(e) => setArt(e.target.value as AuftragArt)} data-testid="auftrag-art">
            {/* Zugänge (Passwort, Geräte-Code) gehen über die Benutzerliste auf der Box-Seite */}
            {AUFTRAG_ARTEN.filter(a => !ZUGANGS_ARTEN.includes(a) && !RKSV_ARTEN.includes(a)).map(a => <option key={a} value={a}>{artName(a)}</option>)}
          </select>
        </div>

        {art === 'layout-anwenden' && (
          <div>
            <label htmlFor="auftrag-vorlage" className="mb-1 block text-sm font-medium text-ink">Vorlage</label>
            {vorlagen.length === 0
              ? <p className="text-sm text-ink-muted">Noch keine Vorlage hochgeladen.</p>
              : (
                <select id="auftrag-vorlage" className={feld} value={vorlageId} onChange={(e) => setVorlageId(e.target.value)} data-testid="auftrag-vorlage">
                  {vorlagen.map(v => <option key={v.id} value={v.id}>{v.name} ({v.gruppen} Gruppen, {v.artikel} Artikel)</option>)}
                </select>
              )}
            <p className="mt-1 text-xs text-ink-subtle">Fügt Warengruppen und Artikel hinzu und ordnet vorhandene zu. Es wird nichts gelöscht; ein zweiter Lauf ändert nichts mehr.</p>
          </div>
        )}

        {art === 'bonierdrucker-anlegen' && (
          <div className="space-y-2">
            <p className="text-sm font-medium text-ink">Bonierdrucker</p>
            {drucker.map((z, i) => (
              <div key={i} className="grid grid-cols-[1fr_1fr_5rem] gap-2">
                <input className={feld} placeholder="Name, z. B. Küche" aria-label={`Drucker ${i + 1}: Name`} value={z.name} data-testid="drucker-name"
                  onChange={(e) => setDrucker(d => d.map((x, j) => j === i ? { ...x, name: e.target.value } : x))} />
                <input className={feld} placeholder="Adresse, z. B. 192.168.1.50" aria-label={`Drucker ${i + 1}: Adresse`} value={z.ip} data-testid="drucker-ip"
                  onChange={(e) => setDrucker(d => d.map((x, j) => j === i ? { ...x, ip: e.target.value } : x))} />
                <input className={feld} inputMode="numeric" aria-label={`Drucker ${i + 1}: Port`} value={z.port}
                  onChange={(e) => setDrucker(d => d.map((x, j) => j === i ? { ...x, port: e.target.value } : x))} />
              </div>
            ))}
            {drucker.length < 20 && <Knopf variante="sekundaer" onClick={() => setDrucker(d => [...d, leereZeile()])}>+ Drucker</Knopf>}
            <p className="text-xs text-ink-subtle">Gibt es auf der Box schon einen Drucker mit demselben Namen, bleibt er unverändert.</p>
          </div>
        )}

        {art === 'netz-scannen' && (
          <div className="space-y-2">
            <label htmlFor="auftrag-bereiche" className="block text-sm font-medium text-ink">Bereiche (optional)</label>
            <textarea id="auftrag-bereiche" className={feld} rows={2} placeholder="leer = automatisch, z. B. 192.168.1.0/24" value={bereiche}
              data-testid="auftrag-bereiche" onChange={(e) => setBereiche(e.target.value)} />
            <p className="text-xs text-ink-subtle">
              Bis zu vier Bereiche, nur private Netze (10.x, 172.16–31.x, 192.168.x), je Bereich höchstens /24 oder eine einzelne Adresse.
              Leer lassen: Die Box durchsucht die Netze der Drucker, die sie schon kennt. Geprüft werden die Ports 9100, 515, 631, 80 und 443
              und per SNMP Modell und Name — gedruckt wird dabei nichts.
            </p>
            <p className="text-xs text-ink-subtle">Die Box führt den Scan nur aus, wenn dort <code>PORTAL_NETZSCAN_AKTIV=true</code> gesetzt ist.</p>
          </div>
        )}

        {art === 'kassen-benennen' && ziel && (
          <div className="space-y-2">
            <p className="text-sm font-medium text-ink">Bezeichnung der Kassen</p>
            {ziel.kassen.length === 0 && <p className="text-sm text-ink-muted">Dieser Betrieb hat laut letzter Meldung keine Kassen.</p>}
            {ziel.kassen.map(k => (
              <div key={k.kassenId} className="grid grid-cols-[6rem_1fr] items-center gap-2">
                <span className="text-sm font-medium text-ink">{k.kassenId}</span>
                <input className={feld} placeholder={k.bezeichnung ?? 'Bezeichnung, z. B. Schank'} aria-label={`Bezeichnung für ${k.kassenId}`} maxLength={100}
                  value={kassen[k.kassenId] ?? ''} data-testid="kasse-bezeichnung"
                  onChange={(e) => setKassen(m => ({ ...m, [k.kassenId]: e.target.value }))} />
              </div>
            ))}
            <p className="text-xs text-ink-subtle">Neue Kassen legt dieser Weg nie an — das braucht Signatureinheit und FinanzOnline und bleibt vor Ort.</p>
          </div>
        )}

        <Fehlermeldung>{eingabeFehler ?? (anlegen.isError ? fehlerText(anlegen.error) : null)}</Fehlermeldung>
        <div className="flex justify-end gap-2">
          <Knopf variante="sekundaer" onClick={onClose}>Abbrechen</Knopf>
          <Knopf type="submit" disabled={anlegen.isPending || !ziel} data-testid="auftrag-speichern">Auftrag erteilen</Knopf>
        </div>
      </form>
    </Dialog>
  )
}

// ---------------------------------------------------------------------------
// Seite
// ---------------------------------------------------------------------------

/** Ergebnis eines Netzscans: die gefundenen Geräte, Drucker zuerst und hervorgehoben. */
function ScanErgebnis({ geraete, onUebernehmen }: { geraete: ScanGeraet[]; onUebernehmen: (g: ScanGeraet[]) => void }) {
  const drucker = geraete.filter(g => g.drucker)
  return (
    <div className="mt-2 space-y-2" data-testid="scan-ergebnis">
      <div className="overflow-x-auto rounded-lg border border-line">
        <table className="w-full text-left text-xs">
          <thead className="bg-panel-2 text-ink-muted">
            <tr><th className="px-2 py-1.5 font-semibold">Adresse</th><th className="px-2 py-1.5 font-semibold">Offene Ports</th><th className="px-2 py-1.5 font-semibold">Modell / Name</th><th className="px-2 py-1.5" /></tr>
          </thead>
          <tbody className="divide-y divide-line">
            {geraete.map(g => (
              <tr key={g.ip} data-testid="scan-geraet" data-drucker={g.drucker} className={g.drucker ? 'bg-green-50/60 dark:bg-green-950/30' : ''}>
                <td className="px-2 py-1.5 font-mono text-ink">
                  {g.ip}
                  {g.drucker && <span className="ml-2 rounded-full bg-green-100 px-2 py-0.5 font-sans text-[11px] font-semibold text-green-900 dark:bg-green-950 dark:text-green-300">Drucker</span>}
                </td>
                <td className="px-2 py-1.5 text-ink-muted">{g.ports.map(portName).join(', ')}</td>
                <td className="px-2 py-1.5 text-ink-muted">{geraetBeschreibung(g)}</td>
                <td className="px-2 py-1.5 text-right">
                  {g.drucker && <button type="button" className="font-semibold text-brand-600 hover:underline" data-testid="drucker-uebernehmen" onClick={() => onUebernehmen([g])}>Als Bonierdrucker übernehmen</button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {drucker.length > 1 && (
        <Knopf variante="sekundaer" onClick={() => onUebernehmen(drucker)} data-testid="alle-drucker-uebernehmen">Alle {Math.min(drucker.length, 20)} Drucker übernehmen</Knopf>
      )}
    </div>
  )
}

function AuftragZeile({ a, jetzt, onZurueck, laeuft, onUebernehmen }: {
  a: AuftragEintrag; jetzt: Date; onZurueck: () => void; laeuft: boolean; onUebernehmen: (g: ScanGeraet[]) => void
}) {
  return (
    <li data-testid="auftrag" data-status={a.status} className="flex flex-wrap items-start justify-between gap-3 px-4 py-3">
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-2 text-sm font-semibold text-ink">
          <span>{a.titel}</span>
          <span data-testid="auftrag-status" className={`rounded-full px-2 py-0.5 text-xs font-semibold ${STATUS_PLAKETTE[a.status]}`}>{STATUS_NAME[a.status]}</span>
        </p>
        <p className="mt-0.5 text-xs text-ink-muted">
          <Link to={`/boxen/${a.boxId}`} className="font-medium text-brand-600 hover:underline">{a.boxName}</Link>
          {' · '}{a.mandantName ?? 'Betrieb'}{' · '}{a.betriebName}
        </p>
        <p className="mt-0.5 text-xs text-ink-subtle" data-testid="auftrag-stand">{auftragStand(a, jetzt)}</p>
        {a.zusammenfassung && <p className="mt-1 text-xs text-ink" data-testid="auftrag-ergebnis">{a.zusammenfassung}</p>}
        {a.zeilen.length > 0 && <ul className="mt-0.5 list-disc pl-5 text-xs text-ink-muted">{a.zeilen.map((z, i) => <li key={i}>{z}</li>)}</ul>}
        {a.geraete.length > 0 && <ScanErgebnis geraete={a.geraete} onUebernehmen={onUebernehmen} />}
      </div>
      {laesstSichZuruecknehmen(a) && <Knopf variante="sekundaer" onClick={onZurueck} disabled={laeuft} data-testid="zuruecknehmen">Zurücknehmen</Knopf>}
    </li>
  )
}

export function EinrichtungPage() {
  const qc = useQueryClient()
  const jetzt = useJetzt()
  const [vorlageOffen, setVorlageOffen] = useState(false)
  const [auftragOffen, setAuftragOffen] = useState<AuftragStart | null>(null)

  const auftraege = useQuery({ queryKey: ['auftraege'], queryFn: () => api.auftraege(), refetchInterval: 15_000 })
  const vorlagen = useQuery({ queryKey: ['vorlagen'], queryFn: () => api.vorlagen() })
  const ziele = useQuery({ queryKey: ['auftrags-ziele'], queryFn: () => api.auftragsZiele() })

  const zuruecknehmen = useMutation({
    mutationFn: (id: string) => api.auftragZuruecknehmen(id),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['auftraege'] }) },
  })
  const loeschen = useMutation({
    mutationFn: (id: string) => api.vorlageLoeschen(id),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['vorlagen'] }) },
  })

  const ohneSchluessel = auftraege.data ? !auftraege.data.signaturEingerichtet : false
  const keineZiele = ziele.data ? ziele.data.length === 0 : false

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold text-ink">Einrichtung</h1>
        <p className="text-sm text-ink-muted">
          Grundstruktur eines Betriebs aus der Ferne: Layout, Bonierdrucker, Kassen-Bezeichnungen — und die Drucker im Netz der Box finden. Die Box holt Aufträge selbst ab und führt nur signierte aus, die für sie bestimmt sind. Kassen anlegen geht nie aus der Ferne.
        </p>
      </div>

      {ohneSchluessel && (
        <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm font-medium text-amber-900 dark:bg-amber-950 dark:text-amber-300" data-testid="kein-schluessel">
          Auf dem Portal ist noch kein Signaturschlüssel eingerichtet (PORTAL_AUFTRAG_SCHLUESSEL). Ohne ihn lassen sich keine Aufträge erteilen.
        </p>
      )}

      <Karte>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3">
          <h2 className="text-base font-bold text-ink">Aufträge</h2>
          <div className="flex flex-wrap gap-2">
            <Knopf variante="sekundaer" onClick={() => setAuftragOffen({ art: 'netz-scannen' })} disabled={ohneSchluessel || keineZiele || !ziele.data} data-testid="netz-scannen">Drucker im Netz suchen</Knopf>
            <Knopf onClick={() => setAuftragOffen({ art: vorlagen.data?.length ? 'layout-anwenden' : 'bonierdrucker-anlegen' })} disabled={ohneSchluessel || keineZiele || !ziele.data} data-testid="auftrag-neu">Auftrag erteilen</Knopf>
          </div>
        </div>
        {keineZiele && <p className="px-4 py-3 text-sm text-ink-muted" data-testid="keine-ziele">Noch keine Box hat sich mit einem Betrieb gemeldet. Aufträge gehen nur an Betriebe, die eine Box gemeldet hat.</p>}
        {auftraege.isLoading && <p className="px-4 py-3 text-sm text-ink-muted">Wird geladen …</p>}
        {auftraege.isError && <div className="p-4"><Fehlermeldung>{fehlerText(auftraege.error)}</Fehlermeldung></div>}
        {auftraege.data && (auftraege.data.auftraege.length === 0
          ? <p className="px-4 py-4 text-sm text-ink-muted" data-testid="keine-auftraege">Noch keine Aufträge.</p>
          : <ul className="divide-y divide-line">{auftraege.data.auftraege.map(a => (
              <AuftragZeile key={a.id} a={a} jetzt={jetzt} laeuft={zuruecknehmen.isPending} onZurueck={() => zuruecknehmen.mutate(a.id)}
                onUebernehmen={(g) => setAuftragOffen({ art: 'bonierdrucker-anlegen', boxId: a.boxId, mandantId: a.mandantId, drucker: druckerZeilenAus(g) })} />
            ))}</ul>)}
        {zuruecknehmen.isError && <div className="px-4 pb-3"><Fehlermeldung>{fehlerText(zuruecknehmen.error)}</Fehlermeldung></div>}
      </Karte>

      <Karte>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3">
          <h2 className="text-base font-bold text-ink">Vorlagen</h2>
          <Knopf variante="sekundaer" onClick={() => setVorlageOffen(true)} data-testid="vorlage-neu">Vorlage hochladen</Knopf>
        </div>
        {vorlagen.isError && <div className="p-4"><Fehlermeldung>{fehlerText(vorlagen.error)}</Fehlermeldung></div>}
        {vorlagen.data && (vorlagen.data.length === 0
          ? <p className="px-4 py-4 text-sm text-ink-muted" data-testid="keine-vorlagen">Noch keine Vorlage. Lade das Layout einer fertigen Kassa hoch, um es auf neue Betriebe zu übertragen.</p>
          : (
            <ul className="divide-y divide-line">
              {vorlagen.data.map(v => (
                <li key={v.id} data-testid="vorlage" className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                  <div>
                    <p className="text-sm font-semibold text-ink">{v.name}</p>
                    <p className="text-xs text-ink-muted">{v.gruppen} Gruppen · {v.artikel} Artikel · hochgeladen am {datum(v.erstelltAm)}{v.beschreibung ? ` · ${v.beschreibung}` : ''}</p>
                  </div>
                  <Knopf variante="sekundaer" disabled={loeschen.isPending} data-testid="vorlage-loeschen"
                    onClick={() => { if (window.confirm(`Vorlage „${v.name}“ löschen? Schon erteilte Aufträge bleiben davon unberührt.`)) loeschen.mutate(v.id) }}>Löschen</Knopf>
                </li>
              ))}
            </ul>
          ))}
        {loeschen.isError && <div className="px-4 pb-3"><Fehlermeldung>{fehlerText(loeschen.error)}</Fehlermeldung></div>}
      </Karte>

      {vorlageOffen && <VorlageDialog onClose={() => setVorlageOffen(false)} />}
      {auftragOffen && ziele.data && <AuftragDialog ziele={ziele.data} vorlagen={vorlagen.data ?? []} start={auftragOffen} onClose={() => setAuftragOffen(null)} />}
    </div>
  )
}
