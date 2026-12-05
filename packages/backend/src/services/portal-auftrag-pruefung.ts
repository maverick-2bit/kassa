/**
 * Prüfung eines Auftrags vom Serviceportal — rein, ohne Datenbank und Netz.
 *
 * Ein Auftrag wird nur angenommen, wenn ALLES stimmt:
 *   1. Die Ed25519-Signatur über den exakten Text passt zum öffentlichen Schlüssel dieser Box (PORTAL_AUFTRAG_OEFFENTLICH).
 *      Erst danach wird der Text überhaupt gelesen.
 *   2. Der Text hat die Form eines PortalAuftrag (bekannte Art, keine Zusatzfelder mit Wirkung).
 *   3. Die ID im Text ist die ausgelieferte ID.
 *   4. Er ist für GENAU diese Box bestimmt (SHA-256 des Tokens dieser Box).
 *   5. Er ist noch gültig.
 * Ob er schon einmal lief (Wiedereinspielung) und ob der Betrieb auf der Box existiert, prüft der Aufrufer.
 */

import { createHash, createPublicKey, verify } from 'node:crypto'
import { PortalAuftragSchema, type PortalAuftrag } from '@kassa/shared'

export interface RohAuftrag { id: string; inhalt: string; signatur: string }
export interface PruefKontext {
  /** Öffentlicher Schlüssel des Portals, base64 (SPKI) */
  oeffentlich: string
  /** Token DIESER Box */
  token:       string
  jetzt:       Date
}
export type PruefErgebnis = { ok: true; auftrag: PortalAuftrag } | { ok: false; grund: string }

export const tokenHash = (token: string): string => createHash('sha256').update(token).digest('hex')

export function pruefeSignatur(oeffentlichBase64: string, inhalt: string, signatur: string): boolean {
  try {
    const schluessel = createPublicKey({ key: Buffer.from(oeffentlichBase64, 'base64'), format: 'der', type: 'spki' })
    if (schluessel.asymmetricKeyType !== 'ed25519') return false
    return verify(null, Buffer.from(inhalt, 'utf8'), schluessel, Buffer.from(signatur, 'base64'))
  } catch {
    return false
  }
}

export function pruefeAuftrag(roh: RohAuftrag, ctx: PruefKontext): PruefErgebnis {
  if (!pruefeSignatur(ctx.oeffentlich, roh.inhalt, roh.signatur)) {
    return { ok: false, grund: 'Die Signatur stimmt nicht.' }
  }
  let json: unknown
  try { json = JSON.parse(roh.inhalt) } catch { return { ok: false, grund: 'Der Auftrag ist nicht lesbar.' } }
  const gelesen = PortalAuftragSchema.safeParse(json)
  if (!gelesen.success) return { ok: false, grund: 'Der Auftrag hat keine bekannte Form oder Art.' }
  const auftrag = gelesen.data
  if (auftrag.id !== roh.id) return { ok: false, grund: 'Die Kennung passt nicht zum Auftrag.' }
  if (auftrag.boxTokenHash !== tokenHash(ctx.token)) return { ok: false, grund: 'Der Auftrag ist für eine andere Box bestimmt.' }
  const bis = Date.parse(auftrag.gueltigBis)
  if (!Number.isFinite(bis) || bis < ctx.jetzt.getTime()) return { ok: false, grund: 'Der Auftrag ist abgelaufen.' }
  return { ok: true, auftrag }
}
