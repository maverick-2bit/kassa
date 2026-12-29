/**
 * Tests für die Lagerstand-Route (POST /lagerstand/bulk).
 */

import { describe, it, expect, vi } from 'vitest'
import { buildTestServer } from './helpers/testServer.js'
import type { Db } from '../src/db/client.js'

// ---------------------------------------------------------------------------
// Mock-DB
// ---------------------------------------------------------------------------

const ARTIKEL_IDS = ['a1a1a1a1-0000-0000-0000-000000000001', 'a1a1a1a1-0000-0000-0000-000000000002']

function mockDb(opts: {
  updateSpy?: ReturnType<typeof vi.fn>
  insertSpy?: ReturnType<typeof vi.fn>
} = {}): Db {
  const updateSpy = opts.updateSpy ?? vi.fn()
  const zeilen = ARTIKEL_IDS.map(id => ({ id, bezeichnung: 'Kabel', lagerstandAktiv: true, lagerstandMenge: 3, einkaufspreisCent: 100, mwstSatz: 'normal' }))
  const abfrage: Record<string, unknown> = {
    from: () => abfrage, where: () => abfrage, for: () => abfrage,
    limit: () => Promise.resolve(zeilen.slice(0, 1)),
    then: (ok: (v: unknown) => unknown) => Promise.resolve(zeilen).then(ok),
  }

  const makeUpdate = () => ({
    update: (...args: unknown[]) => {
      updateSpy(...args)
      return { set: () => ({ where: () => Promise.resolve() }) }
    },
    select: () => abfrage,
    insert: () => ({ values: (werte: unknown) => { opts.insertSpy?.(werte); return { returning: () => Promise.resolve([werte]) } } }),
  })

  return {
    ...makeUpdate(),
    transaction: async (fn: (tx: Db) => Promise<void>) => fn(makeUpdate() as unknown as Db),
  } as unknown as Db
}

// ---------------------------------------------------------------------------
// Auth-Schutz
// ---------------------------------------------------------------------------

describe('Auth-Schutz', () => {
  it('POST /api/lagerstand/bulk ohne Token → 401', async () => {
    const srv = await buildTestServer(mockDb())
    const res = await srv.fastify.inject({
      method: 'POST', url: '/api/lagerstand/bulk',
      payload: { modus: 'wareneingang', artikel: [], modifikatoren: [] },
    })
    expect(res.statusCode).toBe(401)
    await srv.close()
  })
})

// ---------------------------------------------------------------------------
// POST /api/lagerstand/bulk
// ---------------------------------------------------------------------------

describe('POST /api/lagerstand/bulk', () => {
  it('Wareneingang — gibt 204 zurück', async () => {
    const updateSpy = vi.fn(), insertSpy = vi.fn()
    const srv = await buildTestServer(mockDb({ updateSpy, insertSpy }))
    const res = await srv.fastify.inject({
      method:  'POST', url: '/api/lagerstand/bulk',
      headers: srv.authHeader(),
      payload: {
        modus:        'wareneingang',
        artikel:      [
          { id: 'a1a1a1a1-0000-0000-0000-000000000001', menge: 10 },
          { id: 'a1a1a1a1-0000-0000-0000-000000000002', menge: 5 },
        ],
        modifikatoren: [],
      },
    })
    expect(res.statusCode).toBe(204)
    expect(updateSpy).toHaveBeenCalledTimes(2)
    expect(insertSpy.mock.calls.map(([w]) => w)).toMatchObject([{ art: 'wareneingang', menge: 10, bestandNachher: 13 }, { art: 'wareneingang', menge: 5, bestandNachher: 8 }])
    await srv.close()
  })

  it('Absoluter Modus (Inventur) — gibt 204 zurück', async () => {
    const updateSpy = vi.fn(), insertSpy = vi.fn()
    const srv = await buildTestServer(mockDb({ updateSpy, insertSpy }))
    const res = await srv.fastify.inject({
      method:  'POST', url: '/api/lagerstand/bulk',
      headers: srv.authHeader(),
      payload: {
        modus:        'absolut',
        artikel:      [{ id: 'a1a1a1a1-0000-0000-0000-000000000001', menge: 100 }],
        modifikatoren: [{ id: 'b2b2b2b2-0000-0000-0000-000000000001', menge: 50 }],
      },
    })
    expect(res.statusCode).toBe(204)
    expect(updateSpy).toHaveBeenCalledTimes(2)   // 1 Artikel + 1 Modifikator
    expect(insertSpy.mock.calls.map(([w]) => w)).toMatchObject([{ art: 'inventur', menge: 97, bestandNachher: 100 }])
    await srv.close()
  })

  it('leere Listen sind erlaubt (keine DB-Calls)', async () => {
    const updateSpy = vi.fn()
    const srv = await buildTestServer(mockDb({ updateSpy }))
    const res = await srv.fastify.inject({
      method:  'POST', url: '/api/lagerstand/bulk',
      headers: srv.authHeader(),
      payload: { modus: 'wareneingang', artikel: [], modifikatoren: [] },
    })
    expect(res.statusCode).toBe(204)
    expect(updateSpy).not.toHaveBeenCalled()
    await srv.close()
  })

  it('400 bei ungültigem Modus', async () => {
    const srv = await buildTestServer(mockDb())
    const res = await srv.fastify.inject({
      method:  'POST', url: '/api/lagerstand/bulk',
      headers: srv.authHeader(),
      payload: { modus: 'ungueltig', artikel: [] },
    })
    expect(res.statusCode).toBe(400)
    await srv.close()
  })

  it('400 bei negativer Menge', async () => {
    const srv = await buildTestServer(mockDb())
    const res = await srv.fastify.inject({
      method:  'POST', url: '/api/lagerstand/bulk',
      headers: srv.authHeader(),
      payload: {
        modus:   'wareneingang',
        artikel: [{ id: 'a1', menge: -5 }],
      },
    })
    expect(res.statusCode).toBe(400)
    await srv.close()
  })
})
