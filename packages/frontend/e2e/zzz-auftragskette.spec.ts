import { test, expect, type APIRequestContext, type Page } from '@playwright/test'

/**
 * Auftrag → Teillieferung mit eingetippter Seriennummer → Rechnung → Suche, dazu direkter Lieferschein und Layout-Einstellungen,
 * alles durch die Oberfläche. Läuft auch solo (richtet die Instanz selbst ein).
 */

const ADMIN_EMAIL    = 'e2e-onboarding@test.at'
const ADMIN_PASSWORT = 'e2e-passwort-12345'

test.use({ serviceWorkers: 'block' })
test.setTimeout(150_000)

interface Login { token: string; user: unknown; mandant: { id: string } & Record<string, unknown>; kassen: { id: string }[] }

/** /api/auth/login ist auf 10 Anmeldungen je Minute begrenzt (429): abwarten statt fälschlich in /api/setup zu fallen. */
async function loginAbwarten(request: APIRequestContext) {
  const body = { data: { email: ADMIN_EMAIL, passwort: ADMIN_PASSWORT } }
  for (let versuch = 0; versuch < 6; versuch++) {
    const res = await request.post('/api/auth/login', body)
    if (res.status() !== 429) return res
    const sekunden = Math.min(Math.max(Number(res.headers()['retry-after']) || 10, 2), 65)
    await new Promise(r => setTimeout(r, sekunden * 1000))
  }
  return request.post('/api/auth/login', body)
}

async function adminLogin(request: APIRequestContext): Promise<Login> {
  let res = await loginAbwarten(request)
  if (!res.ok()) {
    const setup = await request.post('/api/setup', {
      data: {
        firmenname: 'E2E Zielrechnung GmbH', uid: 'ATU87654331', kassenId: 'E2E-ZIEL-001',
        finanzOnline: { teilnehmerId: 'TID-E2E', benutzerkennung: 'BID-E2E', pin: 'PIN-E2E' },
        umgebung: 'test', admin: { name: 'E2E Admin', email: ADMIN_EMAIL, passwort: ADMIN_PASSWORT },
      },
    })
    if (!setup.ok()) throw new Error(`Setup fehlgeschlagen (${setup.status()}): ${await setup.text()}`)
    res = await loginAbwarten(request)
  }
  return (await res.json()) as Login
}

/** A4-Ausgabe öffnet ein Druckfenster; Inhalt lesen, bevor gedruckt wird */
async function druckfenster(page: Page, ausloesen: () => Promise<void>) {
  const [fenster] = await Promise.all([page.waitForEvent('popup'), ausloesen()])
  await expect(fenster.locator('.seite').first()).toBeVisible()
  return fenster
}

test('Auftrag, Teillieferung mit Seriennummer, Rechnung und Suche', async ({ page, request }) => {
  const login   = await adminLogin(request)
  const headers = { Authorization: `Bearer ${login.token}` }
  const module  = await (await request.get('/api/mandanten/module', { headers })).json()
  expect((await request.patch('/api/mandanten/module', { headers, data: { ...module, modulAngeboteAktiv: true } })).ok()).toBe(true)
  await page.addInitScript((d: Record<string, string>) => {
    for (const [k, v] of Object.entries(d)) localStorage.setItem(`kassa:${k}`, v)
    window.print = () => undefined
  }, {
    token: login.token,
    auth: JSON.stringify({ user: login.user, mandant: { ...login.mandant, modulAngeboteAktiv: true }, kassen: login.kassen }),
    mandantId: login.mandant.id, kasseId: login.kassen[0]!.id,
  })

  const marke = String(Date.now())
  const erstelle = async (url: string, data: object) => {
    const res = await request.post(url, { headers, data })
    expect(res.status(), await res.text()).toBe(201)
    return res.json()
  }
  const firma  = `Auftragskunde ${marke}`
  await erstelle('/api/kunden', { firma, strasse: 'Dorfplatz 3', plz: '8700', ort: 'Leoben' })
  await erstelle('/api/artikel', {
    mandantId: login.mandant.id, bezeichnung: `Bondrucker ${marke}`, preisBruttoCent: 24000, mwstSatz: 'normal', seriennummernAktiv: true, lagerstandAktiv: true, lagerstandMenge: 0,
  })

  try {
    // Einstellungen: netto, Jahresnummern, Logo
    await page.goto('/einstellungen?bereich=beleg')
    const einst = page.getByTestId('auftragsbeleg-einstellungen')
    await einst.getByLabel(/Nettopreise/).check()
    await einst.getByLabel('Logo-Datei').setInputFiles({
      name: 'logo.png', mimeType: 'image/png',
      buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'),
    })
    await expect(einst.getByAltText('Logo')).toBeVisible()
    await einst.getByLabel('Schlusstext auf Rechnungen').fill('Die Ware bleibt unser Eigentum.')
    await einst.getByRole('button', { name: 'Speichern' }).click()
    await expect(einst.getByRole('status')).toHaveText('Gespeichert')
    await page.screenshot({ path: 'test-results/auftragskette-einstellungen.png', fullPage: true })

    await page.goto('/einstellungen?bereich=nummern')
    const nummern = page.getByTestId('nummerierungen')
    await nummern.getByLabel('Belegnummern').selectOption('jahr')
    await expect(nummern.getByRole('row', { name: /^Rechnung/ })).toContainText(new RegExp(`R${new Date().getFullYear()}\\d{3}`))
    await nummern.getByRole('button', { name: 'Speichern' }).click()
    await expect(nummern.getByRole('status')).toHaveText('Gespeichert')
    await page.screenshot({ path: 'test-results/nummerierungen.png', fullPage: true })

    // Auftrag erfassen: Artikel + freie Position
    await page.goto('/auftraege')
    await page.getByRole('button', { name: '+ Neuer Auftrag' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByPlaceholder('Kunde suchen…').fill(firma)
    await dialog.getByRole('button', { name: new RegExp(firma) }).click()
    await dialog.getByLabel('Artikel suchen').fill(marke)
    await dialog.getByRole('button', { name: new RegExp(`Bondrucker ${marke}`) }).click()
    await expect(dialog.getByLabel('Preis Position 1')).toHaveValue('200,00')
    await dialog.getByLabel('Menge Position 1').fill('2')
    await dialog.getByLabel('Rabatt Position 1').fill('25')
    await dialog.getByRole('button', { name: '+ Freie Position' }).click()
    await dialog.getByLabel('Bezeichnung Position 2').fill('Einrichtung')
    await dialog.getByLabel('Menge Position 2').fill('1,5')
    await dialog.getByLabel('Einheit Position 2').fill('Std.')
    await dialog.getByLabel('Preis Position 2').fill('95')
    await dialog.getByLabel('Zusatztext Position 2').fill('vor Ort')
    // (2 × 200 − 25 % + 1,5 × 95) × 1,2
    await expect(dialog.getByTestId('positionen-summe')).toContainText('531,00')
    await page.screenshot({ path: 'test-results/auftragskette-erfassen.png' })
    await dialog.getByRole('button', { name: 'Anlegen' }).click()
    await expect(dialog.getByText('Auftragssumme inkl. MwSt')).toBeVisible()

    // Teillieferung: 1 Drucker mit getippter Seriennummer
    await dialog.getByLabel(`Liefermenge Bondrucker ${marke}`).fill('3')
    await dialog.getByRole('button', { name: 'Lieferschein erstellen' }).click()
    await expect(dialog.getByRole('alert')).toContainText('höchstens 2 offen')
    await dialog.getByLabel(`Liefermenge Bondrucker ${marke}`).fill('1')
    await page.screenshot({ path: 'test-results/auftragskette-auftrag.png' })
    await dialog.getByRole('button', { name: 'Lieferschein erstellen' }).click()
    const sn = `SN-${marke}`
    await dialog.getByLabel(`Seriennummer für Bondrucker ${marke}`).fill(sn)
    await dialog.getByLabel(`Seriennummer für Bondrucker ${marke}`).press('Enter')
    await expect(dialog.getByRole('button', { name: `${sn} ×` })).toBeVisible()
    await page.screenshot({ path: 'test-results/auftragskette-seriennummer.png' })
    await dialog.getByRole('button', { name: 'Lieferschein erstellen' }).click()
    await expect(dialog.getByText(/^L\d{7} ausgeben$/)).toBeVisible()
    await dialog.getByRole('button', { name: 'Ohne Druck fortfahren' }).click()
    await expect(dialog.getByText('Teilgeliefert')).toBeVisible()

    // Rechnung im Brieflayout
    await dialog.getByRole('button', { name: /Rechnung erstellen/ }).click()
    const titel = dialog.getByText(/^R\d{7} ausgeben$/)
    await expect(titel).toBeVisible()
    const rechnungNr = (await titel.textContent())!.split(' ')[0]!
    const a4 = await druckfenster(page, () => dialog.getByRole('button', { name: /A4/ }).click())
    for (const text of [`RECHNUNG Nr. ${rechnungNr}`, firma, `Seriennummer: ${sn}`, 'vor Ort', 'Die Ware bleibt unser Eigentum.', /EUR\s*351,00/]) {
      await expect(a4.locator('body')).toContainText(text)
    }
    await a4.screenshot({ path: 'test-results/auftragskette-rechnung.png', fullPage: true })
    await a4.close()

    // Suche nach der Seriennummer führt zu Kunde, Lieferschein und Rechnung
    await page.goto('/beleg-archiv')
    await page.getByLabel('Auftragsbelege suchen').fill(sn)
    const treffer = page.getByTestId('treffer-seriennummern')
    await expect(treffer).toContainText(firma)
    await treffer.getByRole('button', { name: rechnungNr }).click()
    await expect(page.getByRole('dialog')).toContainText(`Rechnung ${rechnungNr}`)
    await page.keyboard.press('Escape')
    await page.getByLabel('Auftragsbelege suchen').fill(firma)
    await expect(page.getByTestId('treffer-belege').locator('tbody tr')).toHaveCount(3)
    await page.screenshot({ path: 'test-results/auftragskette-suche.png', fullPage: true })

    // Direkter Lieferschein öffnet sich danach unter „Auftragsbelege" und lässt sich stornieren
    await page.goto('/auftraege')
    await page.getByRole('button', { name: '+ Direkter Lieferschein' }).click()
    await dialog.getByPlaceholder('Kunde suchen…').fill(firma)
    await dialog.getByRole('button', { name: new RegExp(firma) }).click()
    await dialog.getByRole('button', { name: '+ Freie Position' }).click()
    await dialog.getByLabel('Bezeichnung Position 1').fill('Kabel')
    await dialog.getByLabel('Preis Position 1').fill('10')
    await dialog.getByRole('button', { name: 'Anlegen' }).click()
    await expect(dialog.getByRole('button', { name: 'Rechnung erstellen' })).toBeVisible()
    // Datum weit in der Zukunft: Rückfrage, Abbrechen bucht nichts
    await dialog.getByLabel('Rechnungsdatum').fill('2099-01-01')
    await page.screenshot({ path: 'test-results/rechnungsdatum-feld.png' })
    await dialog.getByRole('button', { name: 'Rechnung erstellen' }).click()
    const rueckfrage = page.getByRole('dialog').filter({ has: page.getByTestId('datum-warnungen') })
    await expect(rueckfrage).toContainText('in der Zukunft')
    await page.screenshot({ path: 'test-results/rechnungsdatum-rueckfrage.png' })
    await rueckfrage.getByRole('button', { name: 'Abbrechen' }).click()
    await expect(rueckfrage).toHaveCount(0)
    page.once('dialog', d => void d.accept())
    await dialog.getByRole('button', { name: 'Lieferschein stornieren' }).click()
    await expect(dialog).toHaveCount(0)
    await expect(page.locator('tr', { hasText: firma }).first()).toContainText('Storniert')

    // Bestehendes Angebot bearbeiten: Menge ändern, Artikel dazu, Position weg
    await page.goto('/angebote')
    await page.getByRole('button', { name: '+ Neues Angebot' }).click()
    await dialog.getByPlaceholder('Kunde suchen…').fill(firma)
    await dialog.getByRole('button', { name: new RegExp(firma) }).click()
    for (const [i, bez] of ['Montage', 'Anfahrt'].entries()) {
      await dialog.getByRole('button', { name: '+ Freie Position' }).click()
      await dialog.getByLabel(`Bezeichnung Position ${i + 1}`).fill(bez)
      await dialog.getByLabel(`Preis Position ${i + 1}`).fill('50')
    }
    await dialog.getByRole('button', { name: 'Anlegen' }).click()
    await expect(dialog.getByText('120,00')).toBeVisible()
    await dialog.getByRole('button', { name: 'Bearbeiten' }).click()
    await expect(dialog.getByText(/^Angebot \S+ bearbeiten$/)).toBeVisible()
    await dialog.getByLabel('Menge Position 1').fill('3')
    await dialog.getByTestId('position').nth(1).getByRole('button', { name: 'Entfernen' }).click()
    await dialog.getByLabel('Artikel suchen').fill(marke)
    await dialog.getByRole('button', { name: new RegExp(`Bondrucker ${marke}`) }).click()
    await page.screenshot({ path: 'test-results/angebot-bearbeiten.png' })
    await dialog.getByRole('button', { name: 'Speichern' }).click()
    // (3 × 50 + 200) × 1,2
    await expect(dialog.getByText('420,00')).toBeVisible()
    await expect(dialog.getByText('Anfahrt')).toHaveCount(0)
    await page.screenshot({ path: 'test-results/angebot-detail.png' })

    // Mit Auftrag ist das Angebot gesperrt und führt zum Auftrag
    await dialog.getByRole('button', { name: '→ Auftrag anlegen' }).click()
    await expect(dialog.getByText('Auftragssumme inkl. MwSt')).toBeVisible()
    await page.goto('/angebote')
    await page.locator('tr', { hasText: firma }).first().click()
    await expect(dialog.getByText('Änderungen machst du im Auftrag')).toBeVisible()
    await expect(dialog.getByRole('button', { name: 'Bearbeiten' })).toHaveCount(0)
    await dialog.getByRole('button', { name: /Auftrag \S+ öffnen/ }).click()
    await expect(dialog.getByText('Auftragssumme inkl. MwSt')).toBeVisible()

    // Lieferschein vor dem Verrechnen ändern, Rechnung korrigieren, bezahlt markieren, Liste drucken, stornieren
    const pos = (bezeichnung: string, menge: number, netto: number) => ({ bezeichnung, menge, einzelpreisBreutto: Math.round(netto * 1.2), einzelpreisNettoCent: netto, mwstSatz: 'normal' })
    const kunden = await (await request.get(`/api/kunden?suche=${encodeURIComponent(firma)}`, { headers })).json()
    const kundeId = (Array.isArray(kunden) ? kunden : kunden.kunden).find((k: { firma?: string }) => k.firma === firma).id
    const ls = await erstelle('/api/lieferscheine', { kasseId: login.kassen[0]!.id, kundeId, positionen: [pos('Wartung', 1, 10000)] })
    await page.goto(`/beleg-archiv?art=lieferschein&id=${ls.id}`)
    await dialog.getByRole('button', { name: 'Bearbeiten' }).click()
    await dialog.getByLabel('Menge Position 1').fill('2')
    await dialog.getByLabel('Artikel suchen').fill(marke)
    await dialog.getByRole('button', { name: new RegExp(`Bondrucker ${marke}`) }).click()
    await page.screenshot({ path: 'test-results/lieferschein-bearbeiten.png' })
    await dialog.getByRole('button', { name: 'Speichern' }).click()
    await dialog.getByLabel(`Seriennummer für Bondrucker ${marke}`).fill(`${sn}-B`)
    await dialog.getByLabel(`Seriennummer für Bondrucker ${marke}`).press('Enter')
    await dialog.getByRole('button', { name: 'Speichern' }).click()
    await expect(dialog.getByText('480,00')).toBeVisible()
    await dialog.getByRole('button', { name: 'Rechnung erstellen' }).click()
    const alteNr = (await dialog.getByText(/^R\d{7} ausgeben$/).textContent())!.split(' ')[0]!
    await dialog.getByRole('button', { name: 'Ohne Druck fortfahren' }).click()

    await page.goto('/beleg-archiv')
    await page.locator('tr', { hasText: alteNr }).click()
    await dialog.getByRole('button', { name: 'Korrigieren' }).click()
    await expect(dialog.getByText('wird storniert und bleibt so erhalten')).toBeVisible()
    await dialog.getByLabel('Preis Position 1').fill('90')
    await page.screenshot({ path: 'test-results/rechnung-korrigieren.png' })
    await dialog.getByRole('button', { name: 'Korrigierte Rechnung erstellen' }).click()
    // Seriennummer ist vorgewählt und muss nur bestätigt werden
    await expect(dialog.getByText('1 / 1 gewählt')).toBeVisible()
    await dialog.getByRole('button', { name: 'Korrigierte Rechnung erstellen' }).click()
    const neueNr = (await dialog.getByText(/^R\d{7} ausgeben$/).textContent())!.split(' ')[0]!
    expect(neueNr).not.toBe(alteNr)
    await dialog.getByRole('button', { name: 'Ohne Druck fortfahren' }).click()
    await expect(page.locator('tr', { hasText: alteNr })).toContainText('Storniert')

    // Rechnungsdatum ändern: Die Kassa nennt die betroffene Rechnung, gebucht wird nach Bestätigung
    await page.locator('tr', { hasText: neueNr }).click()
    await dialog.getByRole('button', { name: 'Datum ändern' }).click()
    await dialog.getByLabel('Rechnungsdatum').fill('2025-12-30')
    await dialog.getByRole('button', { name: 'Datum ändern' }).click()
    await expect(dialog.getByTestId('datum-warnungen')).toContainText(alteNr)
    await page.screenshot({ path: 'test-results/rechnungsdatum-warnung.png' })
    await dialog.getByRole('button', { name: 'Trotzdem buchen' }).click()
    await expect(dialog.getByTestId('rechnung-datumsverlauf')).toContainText('auf 30.12.2025')
    await page.screenshot({ path: 'test-results/rechnungsdatum-verlauf.png' })
    await page.keyboard.press('Escape')

    // (2 × 90 + 200) × 1,2 — offen in der Liste, danach bezahlt mit Datum
    await page.getByRole('button', { name: 'Offene Rechnungen' }).click()
    await expect(page.locator('tr', { hasText: neueNr })).toContainText('456,00')
    await page.getByPlaceholder(/Rechnungsnummer/).fill(firma)
    await page.screenshot({ path: 'test-results/offene-rechnungen.png', fullPage: true })
    const [liste] = await Promise.all([page.waitForEvent('popup'), page.getByRole('button', { name: /Offene Rechnungen drucken/ }).click()])
    await expect(liste.locator('body')).toContainText('Summe offen')
    await expect(liste.locator('body')).toContainText(neueNr)
    await liste.screenshot({ path: 'test-results/offene-rechnungen-druck.png', fullPage: true })
    await liste.close()
    await page.getByRole('button', { name: neueNr }).click()
    await dialog.getByRole('button', { name: /Bezahlt …/ }).click()
    await dialog.getByLabel('Eingegangen am').fill('2026-12-01')
    await page.screenshot({ path: 'test-results/zahlungseingang.png' })
    await dialog.getByRole('button', { name: 'Als bezahlt markieren' }).click()
    await expect(dialog.getByTestId('rechnung-zahlung')).toContainText('01.12.2026')
    await page.screenshot({ path: 'test-results/rechnung-bezahlt.png' })
    page.once('dialog', d => void d.accept())
    await dialog.getByRole('button', { name: 'Zahlung zurücknehmen' }).click()
    await expect(dialog.getByText('Noch nicht bezahlt')).toBeVisible()
    await dialog.getByRole('button', { name: 'Rechnung stornieren' }).click()
    await dialog.getByLabel(/Auch stornieren/).check()
    await page.screenshot({ path: 'test-results/rechnung-storno.png' })
    await dialog.getByRole('button', { name: 'Jetzt stornieren' }).click()
    await page.getByLabel('Auftragsbelege suchen').fill(`${sn}-B`)
    await expect(page.getByTestId('treffer-seriennummern')).toContainText('im Lager')
  } finally {
    // Andere Specs erwarten die Standardwerte
    await request.patch('/api/mandanten/stammdaten', { headers, data: { auftragNettoPreise: false, belegnummernFormat: 'laufend', rechnungLogo: null, rechnungSchlusstext: null } })
  }
})

test('Kundennummer wählen und weiterzählen, überfällige Rechnung mahnen', async ({ page, request }) => {
  const login   = await adminLogin(request)
  const headers = { Authorization: `Bearer ${login.token}` }
  await page.addInitScript((d: Record<string, string>) => {
    for (const [k, v] of Object.entries(d)) localStorage.setItem(`kassa:${k}`, v)
    window.print = () => undefined
  }, {
    token: login.token,
    auth: JSON.stringify({ user: login.user, mandant: login.mandant, kassen: login.kassen }),
    mandantId: login.mandant.id, kasseId: login.kassen[0]!.id,
  })
  const module = await (await request.get('/api/mandanten/module', { headers })).json()
  expect((await request.patch('/api/mandanten/module', { headers, data: { ...module, modulAngeboteAktiv: true } })).ok()).toBe(true)
  const marke = Date.now()
  const start = 10_000_000 + (marke % 80_000_000)

  // Einstellungen: ab hier zählen
  await page.goto('/einstellungen?bereich=nummern')
  const nummern = page.getByTestId('nummerierungen')
  await nummern.getByLabel('Nächste Kundennummer').fill(String(start))
  await nummern.getByRole('button', { name: 'Speichern' }).click()
  await expect(nummern.getByRole('status')).toHaveText('Gespeichert')
  await expect(nummern.getByRole('row', { name: /^Kunde/ })).toContainText(String(start))
  await page.screenshot({ path: 'test-results/kundennummer-einstellung.png', fullPage: true })

  // Eigene Nummer, danach automatisch die nächste; eine vergebene wird abgelehnt
  await page.goto('/kunden')
  const dialog  = page.getByRole('dialog')
  const anlegen = async (firma: string, nummer?: number) => {
    await page.getByRole('button', { name: '+ Neuer Kunde' }).click()
    if (nummer) await dialog.getByTestId('kunde-nummer').fill(String(nummer))
    else await expect(dialog.getByTestId('kunde-nummer')).toHaveAttribute('placeholder', `automatisch: ${start + 6}`)
    await dialog.getByLabel('Firma').fill(firma)
    await dialog.getByRole('button', { name: 'Anlegen' }).click()
  }
  await anlegen(`Mahnkunde ${marke}`, start + 5)
  await expect(dialog).toHaveCount(0)
  await anlegen(`Folgekunde ${marke}`)
  await expect(dialog).toHaveCount(0)
  await anlegen(`Doppelt ${marke}`, start + 5)
  await expect(dialog.getByText(new RegExp(`Kundennummer ${start + 5} hat schon Mahnkunde`))).toBeVisible()
  await page.screenshot({ path: 'test-results/kundennummer-vergeben.png' })
  const kunden = await (await request.get(`/api/kunden?suche=${marke}`, { headers })).json() as Array<{ id: string; firma: string; nummer: number }>
  expect(kunden.map(k => k.nummer).sort((a, b) => a - b)).toEqual([start + 5, start + 6])

  // Mahnung
  const kundeId = kunden.find(k => k.nummer === start + 5)!.id
  const erstelle = async (url: string, data: object) => {
    const res = await request.post(url, { headers, data })
    expect(res.status(), await res.text()).toBe(201)
    return res.json()
  }
  for (const einzelpreisBreutto of [10000, 2500]) {
    const angebot = await erstelle('/api/angebote', { kasseId: login.kassen[0]!.id, kundeId, positionen: [{ bezeichnung: 'Service', menge: 1, einzelpreisBreutto, mwstSatz: 'normal' }] })
    const ls = await erstelle('/api/lieferscheine', { angebotId: angebot.id })
    await erstelle('/api/sammelrechnungen', { lieferscheinIds: [ls.id] })
  }
  // Der Browser steht 90 Tage später: die Rechnungen sind überfällig
  await page.clock.setFixedTime(new Date(marke + 90 * 86_400_000))
  await page.goto('/offene-posten')
  const zeile = page.locator('tr', { hasText: `Mahnkunde ${marke}` }).first()
  await zeile.getByRole('button', { name: 'Mahnen …' }).click()
  await expect(dialog.getByRole('checkbox')).toHaveCount(2)
  await page.screenshot({ path: 'test-results/mahnung-dialog.png' })
  const brief = await druckfenster(page, () => dialog.getByRole('button', { name: 'Mahnung drucken' }).click())
  await expect(brief.locator('body')).toContainText('ZAHLUNGSERINNERUNG')
  await expect(brief.locator('body')).toContainText(/EUR\s*125,00/)
  await brief.close()
  await expect(zeile).toContainText('Zahlungserinnerung am')
  await zeile.getByRole('button', { name: 'Mahnen …' }).click()
  await expect(dialog.getByLabel('Stufe')).toHaveValue('2')
})
