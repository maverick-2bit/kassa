import { afterEach, describe, expect, it, vi } from 'vitest'
import { bitteUmDauerhaftenSpeicher, vergissSpeicherBitte } from './dauerhafterSpeicher'

afterEach(() => vergissSpeicherBitte())

describe('bitteUmDauerhaftenSpeicher', () => {
  it('fragt den Browser und liefert seine Antwort', async () => {
    const persist = vi.fn(async () => true)
    expect(await bitteUmDauerhaftenSpeicher({ persist, persisted: async () => false })).toBe(true)
    expect(persist).toHaveBeenCalledTimes(1)
  })

  it('fragt nicht erneut, wenn die Daten schon dauerhaft sind', async () => {
    const persist = vi.fn(async () => true)
    expect(await bitteUmDauerhaftenSpeicher({ persist, persisted: async () => true })).toBe(true)
    expect(persist).not.toHaveBeenCalled()
  })

  it('höchstens einmal je Seitenaufruf', async () => {
    const persist = vi.fn(async () => false)
    expect(await bitteUmDauerhaftenSpeicher({ persist })).toBe(false)
    expect(await bitteUmDauerhaftenSpeicher({ persist })).toBeNull()
    expect(persist).toHaveBeenCalledTimes(1)
  })

  it('ohne Storage API oder bei Fehlern passiert nichts', async () => {
    expect(await bitteUmDauerhaftenSpeicher(undefined)).toBeNull()
    expect(await bitteUmDauerhaftenSpeicher({ persist: async () => { throw new Error('verboten') } })).toBeNull()
  })
})
