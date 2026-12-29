/** Einstellungen → Auftragsbelege: Preisbasis, Logo und Texte für Angebot, Lieferschein und Rechnung (A4). */

import { useEffect, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { mandantApi } from '../lib/api'
import { fehlerText } from '../lib/fehler'
import { Button } from './ui/Button'
import { Field } from './ui/Field'

const BILD_BREITE = 1000
const BILD_HOEHE  = 400

/** Auf Druckgröße verkleinern; PNG, damit durchsichtige Logos durchsichtig bleiben */
async function ladeBild(datei: File): Promise<string> {
  const bild   = await createImageBitmap(datei)
  const faktor = Math.min(1, BILD_BREITE / bild.width, BILD_HOEHE / bild.height)
  const canvas = document.createElement('canvas')
  canvas.width  = Math.max(1, Math.round(bild.width * faktor))
  canvas.height = Math.max(1, Math.round(bild.height * faktor))
  canvas.getContext('2d')!.drawImage(bild, 0, 0, canvas.width, canvas.height)
  const png = canvas.toDataURL('image/png')
  return png.length <= 700_000 ? png : canvas.toDataURL('image/webp', 0.9)
}

function BildWahl({ name, bild, onWahl, onEntfernen }: { name: string; bild: string | null; onWahl: (f: File | undefined) => void; onEntfernen: () => void }) {
  const datei = useRef<HTMLInputElement>(null)
  return (
    <div className="flex flex-wrap items-center gap-3">
      {bild && <img src={bild} alt={name} className="max-h-16 max-w-[14rem] rounded border border-line bg-white p-1" />}
      <input ref={datei} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" aria-label={`${name}-Datei`}
             onChange={e => { onWahl(e.target.files?.[0]); e.target.value = '' }} />
      <Button variant="secondary" size="sm" onClick={() => datei.current?.click()}>{bild ? `${name} ändern` : `${name} wählen`}</Button>
      {bild && <Button variant="secondary" size="sm" aria-label={`${name} entfernen`} onClick={onEntfernen}>Entfernen</Button>}
    </div>
  )
}

const textarea = 'block w-full rounded-md border border-line-strong bg-panel px-3 py-2 text-sm shadow-sm outline-none focus:border-brand-500 focus:ring-1 focus:ring-brand-500'

export function AuftragsbelegEinstellungen() {
  const qc    = useQueryClient()
  const stammdaten = useQuery({ queryKey: ['mandant-stammdaten'], queryFn: mandantApi.getStammdaten })
  const [netto,        setNetto]        = useState(false)
  const [logo,         setLogo]         = useState<string | null>(null)
  const [siegel,       setSiegel]       = useState<string | null>(null)
  const [name,         setName]         = useState('')
  const [bank,         setBank]         = useState('')
  const [einleitung,   setEinleitung]   = useState('')
  const [schlusstext,  setSchlusstext]  = useState('')
  const [fusszeile,    setFusszeile]    = useState('')
  const [meldung,      setMeldung]      = useState<{ ok: boolean; text: string } | null>(null)

  useEffect(() => {
    const d = stammdaten.data
    if (!d) return
    setNetto(d.auftragNettoPreise)
    setLogo(d.rechnungLogo)
    setSiegel(d.rechnungSiegel)
    setName(d.rechnungBriefkopfname ?? '')
    setBank(d.rechnungBankname ?? '')
    setEinleitung(d.rechnungEinleitung ?? '')
    setSchlusstext(d.rechnungSchlusstext ?? '')
    setFusszeile(d.rechnungFusszeile ?? '')
  }, [stammdaten.data])

  const speichern = useMutation({
    mutationFn: () => mandantApi.patchStammdaten({
      auftragNettoPreise: netto, rechnungLogo: logo, rechnungSiegel: siegel,
      rechnungBriefkopfname: name.trim() || null, rechnungBankname: bank.trim() || null,
      rechnungEinleitung: einleitung.trim() || null, rechnungSchlusstext: schlusstext.trim() || null, rechnungFusszeile: fusszeile.trim() || null,
    }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['mandant-stammdaten'] }); setMeldung({ ok: true, text: 'Gespeichert' }) },
    onError:   (err) => setMeldung({ ok: false, text: fehlerText(err) }),
  })
  const waehle = (setzen: (bild: string) => void) => async (f: File | undefined) => {
    if (!f) return
    setMeldung(null)
    try { setzen(await ladeBild(f)) } catch { setMeldung({ ok: false, text: 'Dieses Bild lässt sich nicht lesen. Bitte PNG oder JPG wählen.' }) }
  }

  return (
    <section className="space-y-5 rounded-lg border border-line bg-panel p-6 shadow-sm" data-testid="auftragsbeleg-einstellungen">
      <div>
        <h2 className="text-base font-semibold text-ink">Angebote, Lieferscheine und Rechnungen (A4)</h2>
        <p className="mt-0.5 text-sm text-ink-muted">
          Mit Logo oder eigenen Texten werden die Belege als Geschäftsbrief gedruckt, Rechnungen mit QR-Code zum Bezahlen. Firmendaten und IBAN kommen
          aus dem Rechnungslayout.
        </p>
      </div>
      {!stammdaten.data ? <p className="text-sm text-ink-muted">{stammdaten.isError ? fehlerText(stammdaten.error) : 'Wird geladen…'}</p> : (
        <div className="max-w-2xl space-y-4">
          <label className="flex items-start gap-3">
            <input type="checkbox" checked={netto} onChange={e => { setNetto(e.target.checked); setMeldung(null) }} className="mt-1 h-4 w-4" />
            <span>
              <span className="block text-sm font-medium text-ink">Nettopreise</span>
              <span className="block text-xs text-ink-muted">Preise werden netto erfasst und gedruckt, die Steuer kommt am Ende dazu. Gilt für neue Belege.</span>
            </span>
          </label>
          <Field label="Logo" hint="Steht rechts oben. PNG oder JPG, wird automatisch verkleinert.">
            <BildWahl name="Logo" bild={logo} onWahl={f => void waehle(setLogo)(f)} onEntfernen={() => { setLogo(null); setMeldung(null) }} />
          </Field>
          <Field label="Siegel" hint="Zweites Bild unter der Anschrift, z. B. Mitgliedschaften oder Gütesiegel">
            <BildWahl name="Siegel" bild={siegel} onWahl={f => void waehle(setSiegel)(f)} onEntfernen={() => { setSiegel(null); setMeldung(null) }} />
          </Field>
          <Field label="Name im Briefkopf" htmlFor="ab-name" hint="Leer = Firmenname. Anschrift und Telefon kommen aus dem Kopftext im Rechnungslayout.">
            <input id="ab-name" maxLength={120} value={name} onChange={e => { setName(e.target.value); setMeldung(null) }} className={textarea} placeholder={stammdaten.data.firmenname} />
          </Field>
          <Field label="Name der Bank" htmlFor="ab-bank" hint="Steht in der Fußzeile über der IBAN">
            <input id="ab-bank" maxLength={100} value={bank} onChange={e => { setBank(e.target.value); setMeldung(null) }} className={textarea} />
          </Field>
          <Field label="Einleitung auf Rechnungen" htmlFor="ab-einleitung">
            <textarea id="ab-einleitung" rows={2} maxLength={500} value={einleitung} onChange={e => { setEinleitung(e.target.value); setMeldung(null) }} className={textarea}
                      placeholder="Wir bedanken uns für Ihren Auftrag und berechnen Ihnen folgende Lieferungen und Leistungen:" />
          </Field>
          <Field label="Schlusstext auf Rechnungen" htmlFor="ab-schluss" hint="Unter den Summen, z. B. Eigentumsvorbehalt">
            <textarea id="ab-schluss" rows={3} maxLength={1000} value={schlusstext} onChange={e => { setSchlusstext(e.target.value); setMeldung(null) }} className={textarea} />
          </Field>
          <Field label="Fußzeile" htmlFor="ab-fuss" hint="Klein am Ende jeder Seite; IBAN, BIC und UID stehen immer dabei">
            <textarea id="ab-fuss" rows={3} maxLength={1000} value={fusszeile} onChange={e => { setFusszeile(e.target.value); setMeldung(null) }} className={textarea} />
          </Field>
          {meldung && <p className={`text-sm ${meldung.ok ? 'text-green-700' : 'text-red-600'}`} role={meldung.ok ? 'status' : 'alert'}>{meldung.text}</p>}
          <Button loading={speichern.isPending} onClick={() => { setMeldung(null); speichern.mutate() }}>Speichern</Button>
        </div>
      )}
    </section>
  )
}
