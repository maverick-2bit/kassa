/**
 * Angebot, Auftrag oder direkten Lieferschein von Hand erfassen; ein Angebot ohne Folgebeleg und ein Auftrag, von dem
 * noch nichts geliefert ist, lassen sich damit auch ändern, ebenso ein nicht verrechneter Lieferschein. Führt ein Artikel Seriennummern, fragt der direkte Lieferschein sie vor dem Anlegen ab.
 */

import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { AngebotPosition, AngebotResponse, AuftragResponse, KundeInput, KundeSnapshot, LiferscheinInhalt, LiferscheinResponse, SerialZuweisung } from '@kassa/shared'
import { formatBelegnummer, istNettobeleg } from '@kassa/shared'
import { angebotApi, artikelApi, auftragApi, kundeApi, lieferscheinApi, mandantApi, preislisteApi } from '../lib/api'
import { fehlerText } from '../lib/fehler'
import { getKasseIdentity } from '../lib/kasse'
import { listenPreise } from '../lib/preisliste'
import { positionZuZeile, serialPositionen, zeileZuPosition, type Zeile } from '../lib/positionen'
import { KundePicker } from './KundePicker'
import { useBelegeNeuLaden } from './LieferscheinAktionen'
import { PositionenEditor } from './PositionenEditor'
import { SerialAuswahlModal, type SerialPos } from './SerialAuswahlModal'
import { Button } from './ui/Button'
import { Field } from './ui/Field'
import { Input } from './ui/Input'
import { Modal } from './ui/Modal'

export type ErfassArt = 'angebot' | 'auftrag' | 'lieferschein'
export type Erfasst =
  | { art: 'angebot';      beleg: AngebotResponse }
  | { art: 'auftrag';      beleg: AuftragResponse }
  | { art: 'lieferschein'; beleg: LiferscheinResponse }

const TITEL: Record<ErfassArt, string> = { angebot: 'Neues Angebot', auftrag: 'Neuer Auftrag', lieferschein: 'Neuer Lieferschein' }

/** Lieferschein einer Rechnung korrigieren: gespeichert wird nicht hier, sondern über die Rechnung */
export interface Korrektur { titel: string; hinweis: string; knopf: string; speichern: (inhalt: LiferscheinInhalt) => Promise<void> }

interface Bestand {
  /** Auftrag ändern statt neu anlegen */
  auftrag?: AuftragResponse
  /** Angebot ändern statt neu anlegen */
  angebot?: AngebotResponse
  /** Lieferschein ändern statt neu anlegen */
  lieferschein?: LiferscheinResponse
  korrektur?:    Korrektur
}

export function BelegErfassenDialog(props: Bestand & {
  /** null = geschlossen */
  art:      ErfassArt | null
  onClose:  () => void
  onFertig: (e: Erfasst) => void
}) {
  // Beim Öffnen frisch aufbauen, damit nichts vom letzten Beleg stehen bleibt
  return props.art ? <Formular key={`${props.art}-${props.auftrag?.id ?? props.angebot?.id ?? props.lieferschein?.id ?? 'neu'}`} {...props} art={props.art} /> : null
}

function Formular({ art, auftrag, angebot, lieferschein, korrektur, onClose, onFertig }: Bestand & {
  art: ErfassArt; onClose: () => void; onFertig: (e: Erfasst) => void
}) {
  const qc       = useQueryClient()
  const neuLaden = useBelegeNeuLaden()
  const identity = getKasseIdentity()!
  const bestand  = auftrag ?? angebot ?? lieferschein
  const [kunde,      setKunde]      = useState<KundeSnapshot | null>(bestand?.kunde ?? null)
  const [neuerKunde, setNeuerKunde] = useState<KundeInput | null>(null)
  const [zeilen,     setZeilen]     = useState<Zeile[]>(() => (bestand?.positionen ?? []).map(positionZuZeile))
  const [notiz,      setNotiz]      = useState(bestand?.notiz ?? '')
  const [gueltigBis, setGueltigBis] = useState(angebot?.gueltigBis ?? '')
  const [fehler,     setFehler]     = useState<string | null>(null)
  const [serial,     setSerial]     = useState<{ positionen: AngebotPosition[]; offen: SerialPos[] } | null>(null)

  const stammdaten = useQuery({ queryKey: ['mandant-stammdaten'], queryFn: mandantApi.getStammdaten })
  const artikel    = useQuery({ queryKey: ['artikel', identity.mandantId, true], queryFn: () => artikelApi.list(identity.mandantId, true) })
  const kundeId    = kunde && !neuerKunde ? kunde.id : null
  const preisliste = useQuery({ queryKey: ['preisliste-kunde', kundeId], queryFn: () => preislisteApi.fuerKunde(kundeId!), enabled: !!kundeId })
  // Einen bestehenden Beleg in seiner eigenen Preisbasis bearbeiten; die Einstellung kann sich inzwischen geändert haben
  const netto = bestand ? istNettobeleg(bestand.positionen) : stammdaten.data?.auftragNettoPreise ?? false

  // An der Kasse geht ein Angebot auch ohne Kunden
  const ohneKunde = !!angebot && !angebot.kunde

  // Preise des Kunden stehen beim Übernehmen eines Artikels fest; ein späterer Kundenwechsel ändert sie nicht von selbst
  const [preisHinweis, setPreisHinweis] = useState(false)
  const kundeWaehlen = (k: KundeSnapshot | null, neu?: KundeInput) => {
    setKunde(k); setNeuerKunde(neu ?? null); setFehler(null)
    if (k && zeilen.some(z => z.artikelId)) setPreisHinweis(true)
  }
  useEffect(() => { if (zeilen.length === 0) setPreisHinweis(false) }, [zeilen.length])

  const speichern = useMutation({
    mutationFn: async ({ positionen, serialZuweisungen }: { positionen: AngebotPosition[]; serialZuweisungen?: SerialZuweisung[] }): Promise<Erfasst | null> => {
      if (lieferschein) {
        const inhalt = { positionen, ...(serialZuweisungen ? { serialZuweisungen, seriennummernErfassen: true } : {}) }
        if (korrektur) { await korrektur.speichern(inhalt); return null }
        return { art: 'lieferschein', beleg: await lieferscheinApi.update(lieferschein.id, { inhalt, notiz: notiz.trim() }) }
      }
      let id = kundeId
      if (!id && neuerKunde) {
        const k = await kundeApi.create(neuerKunde)
        // Merken: scheitert danach der Beleg, legt der zweite Versuch den Kunden nicht noch einmal an
        id = k.id; setNeuerKunde(null); setKunde(v => (v ? { ...v, id: k.id, nummer: k.nummer } : v))
        void qc.invalidateQueries({ queryKey: ['kunden'] })
      }
      if (angebot) {
        return { art: 'angebot', beleg: await angebotApi.update(angebot.id, {
          ...(id ? { kundeId: id } : {}), positionen, notiz: notiz.trim() || null, gueltigBis: gueltigBis || null,
        }) }
      }
      if (!id) throw new Error('Bitte einen Kunden wählen')
      const kopf = { kasseId: identity.kasseId, kundeId: id, positionen, ...(notiz.trim() ? { notiz: notiz.trim() } : {}) }
      if (art === 'angebot') return { art, beleg: await angebotApi.create({ ...kopf, ...(gueltigBis ? { gueltigBis } : {}) }) }
      if (art === 'lieferschein') {
        return { art, beleg: await lieferscheinApi.create({ ...kopf, ...(serialZuweisungen ? { serialZuweisungen, seriennummernErfassen: true } : {}) }) }
      }
      if (auftrag) return { art, beleg: await auftragApi.update(auftrag.id, { kundeId: id, positionen, notiz: notiz.trim() || null }) }
      return { art, beleg: await auftragApi.create(kopf) }
    },
    onSuccess: (e) => {
      if (!e) return
      neuLaden()
      onFertig(e)
      onClose()
    },
    onError: (err) => setFehler(fehlerText(err)),
  })

  const weiter = () => {
    setFehler(null)
    if (!kunde && !ohneKunde && !lieferschein) { setFehler('Bitte einen Kunden wählen'); return }
    if (zeilen.length === 0) { setFehler('Bitte mindestens eine Position erfassen'); return }
    const positionen: AngebotPosition[] = []
    for (const [i, z] of zeilen.entries()) {
      const p = zeileZuPosition(z, netto)
      if (typeof p === 'string') { setFehler(`Position ${i + 1}: ${p}`); return }
      positionen.push(p)
    }
    // Bestehende Position ohne Seriennummern (z. B. vor Beginn der Verwaltung geliefert): nicht nachfordern
    const offen = art !== 'lieferschein' ? [] : serialPositionen(positionen, artikel.data ?? [])
      .filter(p => zeilen[p.positionIndex]!.seriennummern?.length !== 0)
      .map(p => { const sn = zeilen[p.positionIndex]!.seriennummern; return sn ? { ...p, vorgabe: sn } : p })
    if (offen.length > 0) setSerial({ positionen, offen })
    else speichern.mutate({ positionen })
  }

  const schliessen = () => {
    if (zeilen.length > 0 && !window.confirm('Eingaben verwerfen?')) return
    onClose()
  }
  const laedt = stammdaten.isLoading || artikel.isLoading

  return (
    <>
      <Modal open={!serial} onClose={schliessen} closeOnBackdrop={false} size="lg"
             title={korrektur ? korrektur.titel : lieferschein ? `Lieferschein ${formatBelegnummer('lieferschein', lieferschein.nummer)} bearbeiten`
               : auftrag ? `Auftrag ${formatBelegnummer('auftrag', auftrag.nummer)} ändern`
               : angebot ? `Angebot ${formatBelegnummer('angebot', angebot.nummer)} bearbeiten` : TITEL[art]}>
        {laedt ? <p className="py-6 text-center text-sm text-ink-subtle">Wird geladen…</p> : (
          <div className="space-y-4">
            {korrektur && <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">{korrektur.hinweis}</p>}
            {lieferschein ? (
              <p className="text-sm font-semibold text-ink">{lieferschein.kunde?.bezeichnung}</p>
            ) : (
              <Field label="Kunde" required={!ohneKunde}>
                <KundePicker value={kunde} onChange={kundeWaehlen} />
              </Field>
            )}
            {preisHinweis && (
              <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                Kunde geändert: Schon erfasste Artikel behalten ihren Preis. Bitte bei Sonderpreisen prüfen.
              </p>
            )}
            <PositionenEditor zeilen={zeilen} onChange={z => { setZeilen(z); setFehler(null) }} netto={netto}
                              artikel={artikel.data ?? []} preise={listenPreise(preisliste.data)} />
            {art === 'angebot' && (
              <Field label="Gültig bis (optional)" htmlFor="erfassen-gueltig">
                <Input id="erfassen-gueltig" type="date" value={gueltigBis} onChange={e => setGueltigBis(e.target.value)} />
              </Field>
            )}
            {!korrektur && <Field label="Bemerkung (steht auf dem Beleg)" htmlFor="erfassen-notiz">
              <textarea id="erfassen-notiz" rows={2} maxLength={2000} value={notiz} onChange={e => setNotiz(e.target.value)}
                        className="w-full rounded-md border border-line-strong bg-panel px-3 py-2 text-sm" />
            </Field>}
            {fehler && <p className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">{fehler}</p>}
            <div className="flex justify-end gap-2 border-t border-line pt-4">
              <Button variant="secondary" onClick={schliessen}>Abbrechen</Button>
              <Button loading={speichern.isPending} onClick={weiter}>{korrektur?.knopf ?? (bestand ? 'Speichern' : 'Anlegen')}</Button>
            </div>
          </div>
        )}
      </Modal>
      {serial && (
        <SerialAuswahlModal
          open
          erfassen
          positionen={serial.offen}
          loading={speichern.isPending}
          title="Seriennummern für den Lieferschein"
          confirmLabel={korrektur?.knopf ?? (lieferschein ? 'Speichern' : 'Lieferschein anlegen')}
          {...(fehler ? { fehler } : {})}
          onClose={() => { setSerial(null); setFehler(null) }}
          onConfirm={z => { setFehler(null); speichern.mutate({ positionen: serial.positionen, serialZuweisungen: z }) }}
        />
      )}
    </>
  )
}
