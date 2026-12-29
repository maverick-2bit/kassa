import { describe, expect, it } from 'vitest'
import { firmaMitUid, normalisiereFirmenkennung, uidZeile } from './firmenkennung.js'
import { SetupInputSchema } from './schemas/setup.js'

describe('Firmenkennung', () => {
  it('nimmt UID und Steuernummer in jeder üblichen Schreibweise', () => {
    expect(normalisiereFirmenkennung(' atu 12345678 ')).toBe('ATU12345678')
    for (const s of ['12 345/6789', '12-345/6789', '123456789', '12/345/6789', ' 12 3456789 ']) {
      expect(normalisiereFirmenkennung(s), s).toBe('12 345/6789')
    }
  })

  it('lehnt alles andere ab', () => {
    for (const s of ['', 'ATU123', 'DE123456789', '12345678', '1234567890', 'ATU1234567a']) expect(normalisiereFirmenkennung(s), s).toBeNull()
  })

  it('die Steuernummer steht nicht auf Belegen', () => {
    expect(uidZeile('ATU12345678')).toBe('UID: ATU12345678')
    expect(uidZeile('12 345/6789')).toBe('')
    expect(firmaMitUid('Huber', '12 345/6789')).toBe('Huber')
    expect(firmaMitUid('Huber', 'ATU12345678', ' | ')).toBe('Huber | UID: ATU12345678')
  })

  it('die Einrichtung speichert die einheitliche Schreibweise', () => {
    const uid = SetupInputSchema.shape.uid
    expect(uid.parse('12-345/6789')).toBe('12 345/6789')
    expect(uid.safeParse('').success).toBe(false)
    expect(uid.safeParse('ATU1').error?.issues).toHaveLength(1)
  })
})
