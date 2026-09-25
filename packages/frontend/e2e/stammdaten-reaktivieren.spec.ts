import { test, expect, type APIRequestContext } from '@playwright/test'

/**
 * Artikelverwaltung: deaktivierte Artikel und Warengruppen sind sichtbar und
 * lassen sich reaktivieren.
 *
 * Regressions-Guard: der Server las `?nurAktive=false` als true
 * (z.coerce.boolean → Boolean("false") === true) — Deaktiviertes tauchte in der
 * Artikelverwaltung nie auf, einen Reaktivieren-Knopf gab es nicht.
 *
 * Läuft (workers:1, alphabetisch) nach onboarding.spec.ts und nutzt die dort
 * eingerichtete Instanz; im Solo-Lauf gegen eine frische DB richtet
 * adminLogin() sie per API ein (FO_STUB).
 */

const ADMIN_EMAIL    = 'e2e-onboarding@test.at'
const ADMIN_PASSWORT = 'e2e-passwort-12345'

async function adminLogin(request: APIRequestContext) {
  let res = await request.post('/api/auth/login', {
    data: { email: ADMIN_EMAIL, passwort: ADMIN_PASSWORT },
  })
  if (!res.ok()) {
    // Solo-Lauf gegen frische DB: Instanz per API einrichten (FO_STUB=true)
    const setup = await request.post('/api/setup', {
      data: {
        firmenname: 'E2E Stammdaten GmbH',
        uid:        'ATU76543210',
        kassenId:   'E2E-STAMM-001',
        finanzOnline: { teilnehmerId: 'TID-E2E', benutzerkennung: 'BID-E2E', pin: 'PIN-E2E' },
        umgebung: 'test',
        admin: { name: 'E2E Admin', email: ADMIN_EMAIL, passwort: ADMIN_PASSWORT },
      },
    })
    if (!setup.ok()) throw new Error(`Setup fehlgeschlagen (${setup.status()}): ${await setup.text()}`)
    res = await request.post('/api/auth/login', {
      data: { email: ADMIN_EMAIL, passwort: ADMIN_PASSWORT },
    })
    if (!res.ok()) throw new Error(`Login nach Setup fehlgeschlagen (${res.status()})`)
  }
  return res.json() as Promise<{
    token: string
    user: unknown
    mandant: { id: string }
    kassen: { id: string }[]
  }>
}

test('Artikelverwaltung: deaktivierte Artikel und Warengruppen sichtbar und reaktivierbar', async ({ page, request }) => {
  const login      = await adminLogin(request)
  const authHeader = { Authorization: `Bearer ${login.token}` }

  // Seed je Versuch eindeutig (Datei-Retries!): Artikel in einer Warengruppe, beide
  // deaktiviert — plus ein aktiver Begleiter, damit die Liste nie leer ist (Solo-Lauf)
  const ts        = Date.now()
  const gruppe    = `Sommerkarte ${ts}`
  const artikel   = `Hugo ${ts}`
  const begleiter = `Almdudler ${ts}`
  const kat = await (await request.post('/api/kategorien', {
    headers: authHeader, data: { name: gruppe, farbe: 'grau', reihenfolge: 90 },
  })).json() as { id: string }
  const art = await (await request.post('/api/artikel', {
    headers: authHeader, data: { bezeichnung: artikel, preisBruttoCent: 650, mwstSatz: 'normal', kategorieId: kat.id },
  })).json() as { id: string }
  const beg = await (await request.post('/api/artikel', {
    headers: authHeader, data: { bezeichnung: begleiter, preisBruttoCent: 390, mwstSatz: 'normal' },
  })).json() as { id: string }
  expect((await request.delete(`/api/artikel/${art.id}`, { headers: authHeader })).ok()).toBe(true)
  expect((await request.delete(`/api/kategorien/${kat.id}`, { headers: authHeader })).ok()).toBe(true)

  // Auth + Kassen-Identität in den Browser injizieren (statt Login-UI)
  await page.addInitScript((d: { token: string; authJson: string; mandantId: string; kasseId: string }) => {
    localStorage.setItem('kassa:token', d.token)
    localStorage.setItem('kassa:auth', d.authJson)
    localStorage.setItem('kassa:mandantId', d.mandantId)
    localStorage.setItem('kassa:kasseId', d.kasseId)
  }, {
    token:     login.token,
    authJson:  JSON.stringify({ user: login.user, mandant: login.mandant, kassen: login.kassen }),
    mandantId: login.mandant.id,
    kasseId:   login.kassen[0]!.id,
  })

  await page.goto('/artikel')

  const artikelTabelle = page.locator('table').filter({ has: page.getByRole('columnheader', { name: 'Bezeichnung' }) })
  const artikelZeile   = artikelTabelle.getByRole('row').filter({ hasText: artikel })

  // Standard „Nur aktive Artikel anzeigen": Liste geladen (Begleiter da), der deaktivierte fehlt
  await expect(artikelTabelle.getByRole('row').filter({ hasText: begleiter })).toBeVisible()
  await expect(artikelZeile).toHaveCount(0)

  // Häkchen weg → er erscheint, samt Namen seiner (deaktivierten) Warengruppe
  await page.getByLabel('Nur aktive Artikel anzeigen').uncheck()
  await expect(artikelZeile).toContainText('deaktiviert')
  await expect(artikelZeile).toContainText(gruppe)

  // Formular: die deaktivierte Warengruppe steht als Auswahl da statt einer leeren
  await artikelZeile.getByRole('button', { name: 'Bearbeiten' }).click()
  const dialog      = page.getByRole('dialog')
  const warengruppe = dialog.locator('select').filter({ has: page.locator('option', { hasText: '— ohne Warengruppe —' }) })
  await expect(warengruppe).toHaveValue(kat.id)
  await expect(warengruppe.locator('option:checked')).toHaveText(`${gruppe} (deaktiviert)`)
  await dialog.getByRole('button', { name: 'Abbrechen', exact: true }).click()
  await expect(dialog).toHaveCount(0)

  // Artikel reaktivieren
  await artikelZeile.getByRole('button', { name: 'Reaktivieren' }).click()
  await expect(artikelZeile.getByRole('button', { name: 'Deaktivieren' })).toBeVisible()
  const aktiveArtikel = await (await request.get('/api/artikel?nurAktive=true', { headers: authHeader })).json() as { id: string }[]
  expect(aktiveArtikel.map(a => a.id)).toContain(art.id)

  // Warengruppen-Tabelle: deaktivierte Gruppe sichtbar und reaktivierbar
  await page.getByRole('button', { name: /^Kategorien/ }).click()
  const katTabelle = page.locator('table').filter({ has: page.getByRole('columnheader', { name: 'Farbe' }) })
  const katZeile   = katTabelle.getByRole('row').filter({ hasText: gruppe })
  await expect(katZeile).toContainText('deaktiviert')
  await katZeile.getByRole('button', { name: 'Reaktivieren' }).click()
  await expect(katZeile.getByRole('button', { name: 'Deaktivieren' })).toBeVisible()
  const aktiveGruppen = await (await request.get('/api/kategorien?nurAktive=true', { headers: authHeader })).json() as { id: string }[]
  expect(aktiveGruppen.map(k => k.id)).toContain(kat.id)

  // Aufräumen: nachfolgende Specs teilen sich die Instanz (Kasse, Kellner-App)
  for (const id of [art.id, beg.id]) await request.delete(`/api/artikel/${id}`, { headers: authHeader })
  await request.delete(`/api/kategorien/${kat.id}`, { headers: authHeader })
})
