/**
 * A-Trust-Basis-URL: nur die beiden A-Trust-Server.
 *
 * Die Kassa schickt Benutzer und Passwort an die eingetragene Adresse. Ist sie frei wählbar, genügt es, sie auf
 * einen eigenen Server zu stellen, damit das gespeicherte Passwort dorthin gelangt.
 */

import { describe, it, expect } from 'vitest'
import { ATRUST_ABNAHME_URL, ATRUST_PRODUKTION_URL, istErlaubteAtrustBasisUrl } from './see.js'

describe('istErlaubteAtrustBasisUrl', () => {
  it.each([
    'https://rksv.a-trust.at/asignrkonline/v2',
    'https://hs-abnahme.a-trust.at/asignrkonline/v2',
    'https://rksv.a-trust.at',
    'https://RKSV.A-TRUST.AT/asignrkonline/v2/',
    'https://rksv.a-trust.at:443/asignrkonline/v2',
  ])('%s ist erlaubt', (url) => {
    expect(istErlaubteAtrustBasisUrl(url)).toBe(true)
  })

  it('die vorgegebenen Adressen für Produktion und Test sind erlaubt', () => {
    expect(istErlaubteAtrustBasisUrl(ATRUST_PRODUKTION_URL)).toBe(true)
    expect(istErlaubteAtrustBasisUrl(ATRUST_ABNAHME_URL)).toBe(true)
  })

  it.each([
    ['frühere Vorgabe (den Server gibt es nicht)', 'https://hs.a-trust.at/RegistrierkasseMobile/v2'],
    ['fremder Server',                       'https://evil.example/RegistrierkasseMobile/v2'],
    ['A-Trust als Unterdomain eines Fremden','https://rksv.a-trust.at.evil.example/asignrkonline/v2'],
    ['A-Trust nur im Pfad',                  'https://evil.example/rksv.a-trust.at/asignrkonline/v2'],
    ['andere A-Trust-Domain',                'https://www.a-trust.at/RegistrierkasseMobile/v2'],
    ['Zugangsdaten in der Adresse (Host steht hinter @)', 'https://rksv.a-trust.at@evil.example/asignrkonline/v2'],
    ['Benutzer vor dem richtigen Host',      'https://user:pw@rksv.a-trust.at/asignrkonline/v2'],
    ['ohne Verschlüsselung',                 'http://rksv.a-trust.at/asignrkonline/v2'],
    ['fremder Port',                         'https://rksv.a-trust.at:8443/asignrkonline/v2'],
    ['Punkt am Ende des Hostnamens',         'https://rksv.a-trust.at./asignrkonline/v2'],
    ['anderes Protokoll',                    'ftp://rksv.a-trust.at/asignrkonline/v2'],
    ['kein URL',                             'rksv.a-trust.at'],
    ['leer',                                 ''],
    ['Rechner selbst',                       'http://127.0.0.1:8080/RegistrierkasseMobile/v2'],
    ['localhost',                            'http://localhost/RegistrierkasseMobile/v2'],
  ])('%s wird abgelehnt: %s', (_name, url) => {
    expect(istErlaubteAtrustBasisUrl(url)).toBe(false)
  })

  describe('lokalErlaubt (nur Entwicklung und Tests)', () => {
    it.each([
      'http://127.0.0.1:41234/RegistrierkasseMobile/v2',
      'http://localhost:8080/RegistrierkasseMobile/v2',
      'http://[::1]:8080/RegistrierkasseMobile/v2',
    ])('%s ist dann erlaubt', (url) => {
      expect(istErlaubteAtrustBasisUrl(url, { lokalErlaubt: true })).toBe(true)
    })

    it('ein fremder Server bleibt auch dann verboten', () => {
      expect(istErlaubteAtrustBasisUrl('https://evil.example/RegistrierkasseMobile/v2', { lokalErlaubt: true })).toBe(false)
      expect(istErlaubteAtrustBasisUrl('http://192.168.1.50/RegistrierkasseMobile/v2', { lokalErlaubt: true })).toBe(false)
      expect(istErlaubteAtrustBasisUrl('http://127.0.0.1.evil.example/x', { lokalErlaubt: true })).toBe(false)
    })
  })
})
