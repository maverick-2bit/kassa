import { describe, expect, it } from 'vitest'
import { restNachVerkauf } from '../src/services/lagerbuchung.service.js'

describe('restNachVerkauf', () => {
  it.each([
    [5, 2, 3], [1, 3, 0], [0, 1, 0], [2, -1, 3],
    [-3, 2, -3],   // Wareneingang fehlt noch: Der Minusbestand springt nicht auf 0
    [-3, -1, -2],
  ])('Bestand %i, Verkauf %i → %i', (bestand, menge, rest) => expect(restNachVerkauf(bestand, menge)).toBe(rest))
})
