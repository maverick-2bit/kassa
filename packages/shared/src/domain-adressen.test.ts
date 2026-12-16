import { describe, expect, it } from 'vitest'
import { belegLink, domainAdresse, domainAusHost } from './domain-adressen.js'

describe('Adressen unter einer Domain', () => {
  it('erkennt die Domain an https und dem App-Namen', () => {
    expect(domainAusHost('https:', 'kasse.example.com')).toBe('example.com')
    expect(domainAusHost('https:', 'kellner.cafe.kassa.example.at')).toBe('cafe.kassa.example.at')
  })

  it('LAN, fremde Namen und http gelten nicht als Domain-Betrieb', () => {
    for (const host of ['192.168.1.50', 'localhost', 'kasse', 'kasse.', 'kassenpc.lan', 'example.com']) {
      expect(domainAusHost('https:', host), host).toBeNull()
    }
    expect(domainAusHost('http:', 'kasse.fritz.box')).toBeNull()
  })

  it('baut Geräte- und Beleg-Adressen — auch aus der Kellner-App heraus', () => {
    expect(domainAdresse('kds', 'https:', 'kasse.example.com')).toBe('https://kds.example.com')
    expect(belegLink('abc', 'https:', 'kellner.example.com')).toBe('https://kasse.example.com/beleg/abc')
    expect(belegLink('abc', 'http:', '192.168.1.50')).toBeNull()
  })
})
