/**
 * Rechnung korrigieren: Lieferschein ändern, die alte Rechnung wird storniert und eine neue erstellt — ein Schritt für
 * den Benutzer, am Server alles oder nichts. Bei mehreren Lieferscheinen werden die Änderungen erst gesammelt.
 */

import { useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import type { LiferscheinInhalt, LiferscheinResponse, SammelrechnungResponse } from '@kassa/shared'
import { belegsumme, formatBelegnummer } from '@kassa/shared'
import { sammelrechnungApi } from '../lib/api'
import { fehlerText } from '../lib/fehler'
import { formatPreis } from '../lib/format'
import { BelegErfassenDialog } from './BelegErfassenDialog'
import { useBelegeNeuLaden } from './LieferscheinAktionen'
import { Button } from './ui/Button'
import { Modal } from './ui/Modal'

const mitInhalt = (ls: LiferscheinResponse, inhalt: LiferscheinInhalt | undefined): LiferscheinResponse => !inhalt ? ls : {
  ...ls,
  positionen: inhalt.positionen.map((p, i) => {
    const z = inhalt.serialZuweisungen?.find(x => x.positionIndex === i)
    const ohne = z ? Math.round(p.menge) - z.seriennummern.length : 0
    return z ? { ...p, seriennummern: z.seriennummern, ...(ohne > 0 ? { ohneSeriennummer: ohne } : {}) } : p
  }),
}

export function RechnungKorrigierenDialog({ rechnung, onClose, onFertig }: {
  rechnung: SammelrechnungResponse | null; onClose: () => void; onFertig: (neu: SammelrechnungResponse) => void
}) {
  return rechnung ? <Ablauf key={rechnung.id} rechnung={rechnung} onClose={onClose} onFertig={onFertig} /> : null
}

function Ablauf({ rechnung, onClose, onFertig }: { rechnung: SammelrechnungResponse; onClose: () => void; onFertig: (neu: SammelrechnungResponse) => void }) {
  const neuLaden = useBelegeNeuLaden()
  const nummer   = formatBelegnummer('rechnung', rechnung.nummer)
  const einziger = rechnung.lieferscheine.length === 1 ? rechnung.lieferscheine[0]! : null
  const [inhalte, setInhalte] = useState<Record<string, LiferscheinInhalt>>({})
  const [offen,   setOffen]   = useState<LiferscheinResponse | null>(einziger)

  const korrigiere = async (alle: Record<string, LiferscheinInhalt>) => {
    const neu = await sammelrechnungApi.korrigieren(rechnung.id, { lieferscheine: Object.entries(alle).map(([id, inhalt]) => ({ id, ...inhalt })) })
    neuLaden()
    onClose()
    onFertig(neu)
  }
  const speichern = useMutation({ mutationFn: korrigiere })

  const hinweis = `${nummer} wird storniert und bleibt so erhalten. Die korrigierte Rechnung bekommt eine neue Nummer.`
    + (rechnung.emailVersandtAm ? ` ${rechnung.emailEmpfaenger} bekommt automatisch ein Mail mit der Stornorechnung; die neue Rechnung schickst du selbst.` : '')

  if (offen) {
    return (
      <BelegErfassenDialog
        art="lieferschein"
        lieferschein={mitInhalt(offen, inhalte[offen.id])}
        korrektur={{
          titel:   einziger ? `Rechnung ${nummer} korrigieren` : `Lieferschein ${formatBelegnummer('lieferschein', offen.nummer)} korrigieren`,
          hinweis: einziger ? hinweis : 'Die Änderung wird erst mit „Korrigierte Rechnung erstellen“ übernommen.',
          knopf:   einziger ? 'Korrigierte Rechnung erstellen' : 'Übernehmen',
          speichern: async (inhalt) => {
            if (einziger) return korrigiere({ [offen.id]: inhalt })
            setInhalte(v => ({ ...v, [offen.id]: inhalt }))
            setOffen(null)
          },
        }}
        onClose={() => (einziger ? onClose() : setOffen(null))}
        onFertig={() => undefined}
      />
    )
  }

  const anzahl = Object.keys(inhalte).length
  return (
    <Modal open onClose={onClose} title={`Rechnung ${nummer} korrigieren`} closeOnBackdrop={false}>
      <div className="space-y-4">
        <p className="text-sm text-ink-muted">{hinweis}</p>
        <ul className="divide-y divide-line rounded-lg border border-line">
          {rechnung.lieferscheine.map(l => (
            <li key={l.id} className="flex items-center gap-3 px-3 py-2 text-sm">
              <span className="font-mono font-medium text-ink">{formatBelegnummer('lieferschein', l.nummer)}</span>
              <span className="font-mono text-ink-muted">{formatPreis(belegsumme(mitInhalt(l, inhalte[l.id]).positionen))}</span>
              {inhalte[l.id] && <span className="text-xs font-semibold text-amber-700">geändert</span>}
              <button type="button" className="ml-auto text-xs text-brand-600 hover:underline" onClick={() => setOffen(l)}>Bearbeiten</button>
            </li>
          ))}
        </ul>
        {speichern.isError && <p className="text-sm text-red-600" role="alert">{fehlerText(speichern.error)}</p>}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>Abbrechen</Button>
          <Button disabled={anzahl === 0} loading={speichern.isPending} onClick={() => speichern.mutate(inhalte)}>Korrigierte Rechnung erstellen</Button>
        </div>
      </div>
    </Modal>
  )
}
