import { describe, it, expect } from 'vitest'
import { generateKeyPairSync, sign } from 'node:crypto'
import type { PortalAuftrag } from '@kassa/shared'
import { pruefeAuftrag, tokenHash } from '../src/services/portal-auftrag-pruefung.js'
import { loadConfig } from '../src/config.js'

const GUID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const TOKEN = `kpt_${'a'.repeat(43)}`
const JETZT = new Date('2026-12-02T10:00:00.000Z')

function schluesselpaar() {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  return { privat: privateKey, oeffentlich: publicKey.export({ type: 'spki', format: 'der' }).toString('base64') }
}
const paar = schluesselpaar()

function auftrag(extra: Partial<PortalAuftrag> = {}): PortalAuftrag {
  return {
    schema: 1, id: GUID(1), boxTokenHash: tokenHash(TOKEN), mandantId: GUID(2),
    erstelltAm: JETZT.toISOString(), gueltigBis: new Date(JETZT.getTime() + 3_600_000).toISOString(),
    aktion: { art: 'kassen-benennen', kassen: [{ kassenId: 'K-001', bezeichnung: 'Schank' }] },
    ...extra,
  }
}
const signiere = (text: string, schluessel = paar.privat) => sign(null, Buffer.from(text, 'utf8'), schluessel).toString('base64')
function roh(a: PortalAuftrag, ueberschreibe: { inhalt?: string; signatur?: string; id?: string } = {}) {
  const inhalt = ueberschreibe.inhalt ?? JSON.stringify(a)
  return { id: ueberschreibe.id ?? a.id, inhalt, signatur: ueberschreibe.signatur ?? signiere(inhalt) }
}
const ctx = { oeffentlich: paar.oeffentlich, token: TOKEN, jetzt: JETZT }

describe('Prüfung eines Portal-Auftrags', () => {
  it('ein gültiger, signierter Auftrag für diese Box wird angenommen', () => {
    const e = pruefeAuftrag(roh(auftrag()), ctx)
    expect(e.ok).toBe(true)
  })

  it('falsche Signatur: abgelehnt, bevor der Inhalt gelesen wird', () => {
    const fremd = schluesselpaar()
    const a = auftrag()
    const e = pruefeAuftrag(roh(a, { signatur: signiere(JSON.stringify(a), fremd.privat) }), ctx)
    expect(e).toEqual({ ok: false, grund: 'Die Signatur stimmt nicht.' })
  })

  it('der Text wurde nach dem Signieren verändert: abgelehnt', () => {
    const a = auftrag()
    const signatur = signiere(JSON.stringify(a))
    const veraendert = JSON.stringify({ ...a, mandantId: GUID(9) })
    expect(pruefeAuftrag({ id: a.id, inhalt: veraendert, signatur }, ctx).ok).toBe(false)
  })

  it('Signatur in Ordnung, aber für eine andere Box: abgelehnt', () => {
    const e = pruefeAuftrag(roh(auftrag({ boxTokenHash: tokenHash(`kpt_${'b'.repeat(43)}`) })), ctx)
    expect(e).toEqual({ ok: false, grund: 'Der Auftrag ist für eine andere Box bestimmt.' })
  })

  it('abgelaufen: abgelehnt', () => {
    const e = pruefeAuftrag(roh(auftrag({ gueltigBis: new Date(JETZT.getTime() - 1000).toISOString() })), ctx)
    expect(e).toEqual({ ok: false, grund: 'Der Auftrag ist abgelaufen.' })
    expect(pruefeAuftrag(roh(auftrag({ gueltigBis: 'kein Datum' })), ctx).ok).toBe(false)
  })

  it('ausgelieferte ID passt nicht zur signierten: abgelehnt', () => {
    expect(pruefeAuftrag(roh(auftrag(), { id: GUID(7) }), ctx)).toEqual({ ok: false, grund: 'Die Kennung passt nicht zum Auftrag.' })
  })

  it('eine Art, die es nicht gibt (z. B. Kasse anlegen), wird auch mit gültiger Signatur abgelehnt', () => {
    const inhalt = JSON.stringify({ ...auftrag(), aktion: { art: 'kasse-anlegen', kassenId: 'K-9' } })
    expect(pruefeAuftrag({ id: GUID(1), inhalt, signatur: signiere(inhalt) }, ctx)).toEqual({ ok: false, grund: 'Der Auftrag hat keine bekannte Form oder Art.' })
    const kaputt = '{kein json'
    expect(pruefeAuftrag({ id: GUID(1), inhalt: kaputt, signatur: signiere(kaputt) }, ctx).ok).toBe(false)
  })

  it('ein falscher oder kein Ed25519-Schlüssel in der Konfiguration lehnt alles ab', () => {
    expect(pruefeAuftrag(roh(auftrag()), { ...ctx, oeffentlich: 'quatsch' }).ok).toBe(false)
    const { publicKey } = generateKeyPairSync('ed25519')
    const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 }).publicKey.export({ type: 'spki', format: 'der' }).toString('base64')
    expect(pruefeAuftrag(roh(auftrag()), { ...ctx, oeffentlich: rsa }).ok).toBe(false)
    void publicKey
  })
})

describe('Konfiguration der Aufträge', () => {
  const basis = {
    DATABASE_URL: 'postgresql://t:t@localhost:5432/t', JWT_SECRET: 'j'.repeat(40), MASTER_PASSPHRASE: 'm'.repeat(40),
  }
  it('Standard: aus, ohne Schlüssel', () => {
    const c = loadConfig(basis as never)
    expect(c.PORTAL_AUFTRAEGE_AKTIV).toBe(false)
    expect(c.PORTAL_AUFTRAG_OEFFENTLICH).toBeUndefined()
    expect(c.PORTAL_AUFTRAEGE_INTERVALL_SEKUNDEN).toBe(120)
  })
  it('lehnt einen offensichtlich kaputten Schlüssel ab', () => {
    expect(() => loadConfig({ ...basis, PORTAL_AUFTRAG_OEFFENTLICH: 'zu kurz!' } as never)).toThrow(/PORTAL_AUFTRAG_OEFFENTLICH/)
  })
})
