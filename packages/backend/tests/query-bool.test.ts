/**
 * Tests für queryBool — boolesche Query-Parameter ohne die z.coerce.boolean()-Falle
 * (Boolean("false") === true).
 */

import { describe, it, expect } from 'vitest'
import { z } from 'zod'
import { queryBool } from '../src/routes/query-bool.js'

const mitStandard = (standard: boolean) => z.object({ nurAktive: queryBool(standard) })

describe('queryBool', () => {
  it('"false" ist false und "true" ist true — unabhängig vom Standard', () => {
    for (const standard of [true, false]) {
      expect(mitStandard(standard).parse({ nurAktive: 'false' })).toEqual({ nurAktive: false })
      expect(mitStandard(standard).parse({ nurAktive: 'true' })).toEqual({ nurAktive: true })
    }
  })

  it('fehlender Parameter → Standardwert', () => {
    expect(mitStandard(true).parse({})).toEqual({ nurAktive: true })
    expect(mitStandard(false).parse({})).toEqual({ nurAktive: false })
  })

  it('alles außer "true"/"false" wird abgelehnt statt umgedeutet', () => {
    for (const wert of ['', '1', '0', 'ja', 'TRUE', ['true', 'false']]) {
      expect(mitStandard(true).safeParse({ nurAktive: wert }).success).toBe(false)
    }
  })
})
