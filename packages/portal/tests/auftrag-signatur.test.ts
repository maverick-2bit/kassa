import { describe, it, expect } from 'vitest'
import {
  erzeugeSchluesselpaar, istPrivaterSchluessel, oeffentlicherSchluesselZu, pruefeAuftragSignatur, signiereAuftrag,
} from '../src/auth/auftrag-signatur.js'
import { loadConfig } from '../src/config.js'

const basis = { DATABASE_URL: 'postgresql://t:t@localhost:5432/t', PORTAL_JWT_SECRET: 'j'.repeat(40), PORTAL_MASTER_KEY: 'm'.repeat(40) }

describe('Signatur der Aufträge', () => {
  it('eine Signatur passt zum Text und zum Schlüsselpaar', () => {
    const k = erzeugeSchluesselpaar()
    const sig = signiereAuftrag(k.privat, '{"a":1}')
    expect(pruefeAuftragSignatur(k.oeffentlich, '{"a":1}', sig)).toBe(true)
  })

  it('ein geänderter Text, eine fremde Signatur oder ein fremder Schlüssel werden abgelehnt', () => {
    const k = erzeugeSchluesselpaar()
    const fremd = erzeugeSchluesselpaar()
    const sig = signiereAuftrag(k.privat, '{"a":1}')
    expect(pruefeAuftragSignatur(k.oeffentlich, '{"a":2}', sig)).toBe(false)
    expect(pruefeAuftragSignatur(fremd.oeffentlich, '{"a":1}', sig)).toBe(false)
    expect(pruefeAuftragSignatur(k.oeffentlich, '{"a":1}', 'Müll')).toBe(false)
    expect(pruefeAuftragSignatur('kein-schluessel', '{"a":1}', sig)).toBe(false)
  })

  it('Umlaute und Sonderzeichen: die Signatur gilt über die UTF-8-Bytes', () => {
    const k = erzeugeSchluesselpaar()
    const text = '{"name":"Käsespätzle „groß“ 🍺"}'
    expect(pruefeAuftragSignatur(k.oeffentlich, text, signiereAuftrag(k.privat, text))).toBe(true)
  })

  it('der öffentliche Schlüssel lässt sich aus dem privaten ableiten', () => {
    const k = erzeugeSchluesselpaar()
    expect(oeffentlicherSchluesselZu(k.privat)).toBe(k.oeffentlich)
  })

  it('erkennt, ob ein Wert ein privater Ed25519-Schlüssel ist', () => {
    expect(istPrivaterSchluessel(erzeugeSchluesselpaar().privat)).toBe(true)
    expect(istPrivaterSchluessel('quatsch')).toBe(false)
    expect(istPrivaterSchluessel(erzeugeSchluesselpaar().oeffentlich)).toBe(false)
  })

  it('die Konfiguration lehnt einen kaputten Schlüssel ab, leer ist erlaubt', () => {
    expect(loadConfig({ ...basis }).PORTAL_AUFTRAG_SCHLUESSEL).toBe('')
    expect(() => loadConfig({ ...basis, PORTAL_AUFTRAG_SCHLUESSEL: 'quatsch' })).toThrow(/PORTAL_AUFTRAG_SCHLUESSEL/)
    expect(loadConfig({ ...basis, PORTAL_AUFTRAG_SCHLUESSEL: erzeugeSchluesselpaar().privat }).PORTAL_AUFTRAG_SCHLUESSEL).not.toBe('')
  })
})
