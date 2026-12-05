import { describe, expect, it } from 'vitest'
import { geraetText, leseBereichEingabe, portName } from './netzscan'

describe('Netzscan in den Einstellungen', () => {
  it('liest Bereiche, getrennt durch Komma, Leerzeichen oder Zeile, und vereinheitlicht sie', () => {
    expect(leseBereichEingabe('192.168.1.17/24, 192.168.2.0/24\n10.0.0.5')).toEqual({ ok: true, bereiche: ['192.168.1.0/24', '192.168.2.0/24', '10.0.0.5'] })
  })

  it('leer, zu groß, öffentlich: verständlicher Fehler', () => {
    expect(leseBereichEingabe('  ')).toMatchObject({ ok: false, fehler: expect.stringContaining('mindestens einen Bereich') })
    expect(leseBereichEingabe('192.168.0.0/16')).toMatchObject({ ok: false, fehler: expect.stringContaining('zu groß') })
    expect(leseBereichEingabe('8.8.8.0/24')).toMatchObject({ ok: false, fehler: expect.stringContaining('privaten') })
  })

  it('Darstellung von Ports und Modell', () => {
    expect([9100, 80, 8080].map(portName)).toEqual(['9100 (RAW)', '80 (Web)', '8080'])
    expect(geraetText({ ip: '10.0.0.5', ports: [9100], drucker: true, modell: 'Star TSP143', name: 'Schank' })).toBe('Star TSP143 · Schank')
    expect(geraetText({ ip: '10.0.0.5', ports: [80], drucker: false, modell: null, name: null })).toBe('—')
  })
})
