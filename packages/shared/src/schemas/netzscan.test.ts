import { describe, expect, it } from 'vitest'
import {
  bereichVorschlag, ipZuZahl, istDrucker, istPrivateIp, leseScanBereich, leseScanBereiche, NetzScanAnfrageSchema, vergleicheIp, zahlZuIp,
} from './netzscan.js'
import { AuftragAktionSchema, AuftragErgebnisSchema } from './portal-auftraege.js'

describe('Netzscan: Bereiche', () => {
  it('IPv4 hin und zurück', () => {
    expect(ipZuZahl('192.168.1.10')).toBe(3232235786)
    expect(zahlZuIp(3232235786)).toBe('192.168.1.10')
    expect(ipZuZahl('192.168.1.256')).toBeNull()
    expect(ipZuZahl('drucker.local')).toBeNull()
  })

  it('nur private Netze nach RFC 1918', () => {
    for (const ip of ['10.0.0.1', '172.16.0.1', '172.31.255.254', '192.168.0.1']) expect(istPrivateIp(ip)).toBe(true)
    for (const ip of ['8.8.8.8', '172.15.0.1', '172.32.0.1', '192.169.0.1', '127.0.0.1', '169.254.1.1']) expect(istPrivateIp(ip)).toBe(false)
  })

  it('/24 ergibt 254 Hosts ohne Netz- und Broadcast-Adresse, Host-Bits werden genullt', () => {
    const b = leseScanBereich('192.168.1.17/24')
    expect(b.ok).toBe(true)
    if (!b.ok) return
    expect(b.bereich.netz).toBe('192.168.1.0/24')
    expect(b.bereich.hosts).toHaveLength(254)
    expect(b.bereich.hosts[0]).toBe('192.168.1.1')
    expect(b.bereich.hosts.at(-1)).toBe('192.168.1.254')
  })

  it('kleinere Bereiche und einzelne Adressen', () => {
    const b = leseScanBereich('10.1.2.64/30')
    expect(b.ok && b.bereich.hosts).toEqual(['10.1.2.65', '10.1.2.66'])
    const e = leseScanBereich('192.168.0.50')
    expect(e.ok && e.bereich).toEqual({ netz: '192.168.0.50', hosts: ['192.168.0.50'] })
  })

  it('lehnt zu große, öffentliche und kaputte Bereiche ab', () => {
    expect(leseScanBereich('192.168.0.0/16')).toMatchObject({ ok: false, fehler: expect.stringContaining('zu groß') })
    expect(leseScanBereich('10.0.0.0/8')).toMatchObject({ ok: false })
    expect(leseScanBereich('8.8.8.0/24')).toMatchObject({ ok: false, fehler: expect.stringContaining('privaten') })
    expect(leseScanBereich('127.0.0.1')).toMatchObject({ ok: false })
    expect(leseScanBereich('192.168.1.0/33')).toMatchObject({ ok: false })
    expect(leseScanBereich('192.168.1.0/2a')).toMatchObject({ ok: false })
    expect(leseScanBereich('192.168.1.x')).toMatchObject({ ok: false })
  })

  it('mehrere Bereiche: höchstens vier, Doppelte fallen weg', () => {
    const r = leseScanBereiche(['192.168.1.0/24', '192.168.1.5/24', '192.168.1.10'])
    expect(r.ok && r.bereiche.map(b => b.netz)).toEqual(['192.168.1.0/24', '192.168.1.10'])
    expect(r.ok && r.hosts).toHaveLength(254)
    expect(leseScanBereiche(['10.0.0.0/24', '10.0.1.0/24', '10.0.2.0/24', '10.0.3.0/24', '10.0.4.0/24']).ok).toBe(false)
  })

  it('Vorschlag aus bekannten Adressen: private /24, ohne Doppelte, höchstens vier', () => {
    expect(bereichVorschlag(['192.168.1.50', '192.168.1.51', '8.8.8.8', 'drucker', '10.0.0.7']))
      .toEqual(['192.168.1.0/24', '10.0.0.0/24'])
    expect(bereichVorschlag(['10.0.0.1', '10.0.1.1', '10.0.2.1', '10.0.3.1', '10.0.4.1'])).toHaveLength(4)
  })

  it('Drucker-Erkennung über Ports oder SNMP-Beschreibung', () => {
    expect(istDrucker([9100], null)).toBe(true)
    expect(istDrucker([80, 631], null)).toBe(true)
    expect(istDrucker([80, 443], null)).toBe(false)
    expect(istDrucker([80], 'HP LaserJet Printer')).toBe(true)
    expect(istDrucker([80], 'Linux router 5.10')).toBe(false)
  })

  it('sortiert Adressen numerisch', () => {
    expect(['192.168.1.10', '192.168.1.9', '10.0.0.1'].sort(vergleicheIp)).toEqual(['10.0.0.1', '192.168.1.9', '192.168.1.10'])
  })
})

describe('Netzscan: Schemas', () => {
  it('der Auftrag netz-scannen lässt nur erlaubte Bereiche zu — leere Liste heißt automatisch', () => {
    expect(AuftragAktionSchema.safeParse({ art: 'netz-scannen', bereiche: [] }).success).toBe(true)
    expect(AuftragAktionSchema.safeParse({ art: 'netz-scannen', bereiche: ['192.168.1.0/24'] }).success).toBe(true)
    expect(AuftragAktionSchema.safeParse({ art: 'netz-scannen', bereiche: ['192.168.0.0/16'] }).success).toBe(false)
    expect(AuftragAktionSchema.safeParse({ art: 'netz-scannen', bereiche: ['1.1.1.0/24'] }).success).toBe(false)
    expect(AuftragAktionSchema.safeParse({ art: 'netz-scannen', bereiche: ['10.0.0.0/24', '10.0.1.0/24', '10.0.2.0/24', '10.0.3.0/24', '10.0.4.0/24'] }).success).toBe(false)
  })

  it('der lokale Scan braucht mindestens einen Bereich', () => {
    expect(NetzScanAnfrageSchema.safeParse({ bereiche: [] }).success).toBe(false)
    expect(NetzScanAnfrageSchema.safeParse({ bereiche: ['172.20.0.0/24'] }).success).toBe(true)
  })

  it('das Ergebnis darf Geräte enthalten, ältere Ergebnisse ohne bleiben gültig', () => {
    expect(AuftragErgebnisSchema.safeParse({ status: 'angewendet', zusammenfassung: 'x' }).success).toBe(true)
    const g = { ip: '192.168.1.50', ports: [80, 9100], drucker: true, modell: 'EPSON TM-T88VI', name: null }
    expect(AuftragErgebnisSchema.parse({ status: 'angewendet', zusammenfassung: 'x', geraete: [g] }).geraete).toEqual([g])
  })
})
