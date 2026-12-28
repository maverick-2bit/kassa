/** Einen Auftragsbeleg ausgeben: Bon, eingerichteter Drucker, A4 oder Mail — je nachdem, was die Belegart kann. */

import type { AngebotResponse, AuftragResponse, LiferscheinResponse, SammelrechnungResponse } from '@kassa/shared'
import { formatBelegnummer } from '@kassa/shared'
import { lieferscheinApi, sammelrechnungApi } from '../lib/api'
import { getAuth } from '../lib/auth'
import { getKasseIdentity } from '../lib/kasse'
import { druckeAngebot, druckeAuftrag, druckeLiferschein, druckeSammelrechnung } from '../lib/rechnung'
import { ladeRechnungMandant } from '../lib/rechnung-mandant'
import { AusgabeDialog } from './AusgabeDialog'

export type Auftragsbeleg =
  | { art: 'angebot';      beleg: AngebotResponse }
  | { art: 'auftrag';      beleg: AuftragResponse }
  | { art: 'lieferschein'; beleg: LiferscheinResponse }
  | { art: 'rechnung';     beleg: SammelrechnungResponse }

export const belegLabel = (e: Auftragsbeleg) => formatBelegnummer(e.art, e.beleg.nummer)

export async function druckeA4(e: Auftragsbeleg): Promise<void> {
  const auth = getAuth()
  if (!auth) return
  const m = await ladeRechnungMandant(auth.mandant)
  if (e.art === 'angebot')           druckeAngebot(e.beleg, m)
  else if (e.art === 'auftrag')      druckeAuftrag(e.beleg, m)
  else if (e.art === 'lieferschein') druckeLiferschein(e.beleg, m)
  else                               druckeSammelrechnung(e.beleg, m)
}

export function BelegAusgabe({ eintrag, onClose }: { eintrag: Auftragsbeleg | null; onClose: () => void }) {
  const mail = eintrag?.beleg.kunde?.email
  return (
    <AusgabeDialog
      open={eintrag !== null}
      onClose={onClose}
      titel={eintrag ? `${belegLabel(eintrag)} ausgeben` : 'Ausgabe wählen'}
      {...(mail ? { mailVorschlag: mail } : {})}
      // Angebote und Aufträge kennen keinen Bon-/Mail-Endpoint — dort bleibt der A4-Weg
      {...(eintrag?.art === 'angebot' || eintrag?.art === 'auftrag'
        ? { wege: { bon: false, weitereDrucker: false, mail: false, a4: true, ohne: true } }
        : {})}
      onAusgabe={async (ziel) => {
        if (!eintrag) return
        if (ziel.art === 'a4') { await druckeA4(eintrag); return }
        if (eintrag.art === 'angebot' || eintrag.art === 'auftrag') return
        const api = eintrag.art === 'lieferschein' ? lieferscheinApi : sammelrechnungApi
        if (ziel.art === 'bon' || ziel.art === 'drucker') {
          const identity = getKasseIdentity()
          if (!identity) throw new Error('Keine aktive Kasse — Druck braucht die Kassen-Zuordnung')
          await api.drucken(eintrag.beleg.id, identity.kasseId, ziel.art === 'drucker' ? ziel.druckerId : undefined)
        } else if (ziel.art === 'mail') {
          await api.email(eintrag.beleg.id, ziel.empfaenger)
        }
      }}
    />
  )
}
