import { test, expect, type APIRequestContext, type Page } from '@playwright/test'
import * as XLSX from 'xlsx'

/**
 * Einkauf und Lager über die Oberfläche: Wareneingang mit Rechnung und Seriennummern → bezahlt, offene Liste und
 * Lieferantenauswertung → Lieferschein mit Auswahl aus dem Lager und einem Stück ohne Nummer → Herkunft über die Suche →
 * Schwund/Eigenverbrauch und Korrektur mit Aufstellung → Inventur mit Warenwert → Bestandsübernahme aus Excel.
 *
 * Läuft nach onboarding.spec.ts; für Solo-Läufe richtet adminLogin() die Instanz selbst ein.
 */

const ADMIN_EMAIL    = 'e2e-onboarding@test.at'
const ADMIN_PASSWORT = 'e2e-passwort-12345'

interface Login { token: string; user: unknown; mandant: { id: string }; kassen: { id: string }[] }

async function adminLogin(request: APIRequestContext): Promise<Login> {
  const anmelden = () => request.post('/api/auth/login', { data: { email: ADMIN_EMAIL, passwort: ADMIN_PASSWORT } })
  await expect.poll(async () => (await request.get('/api/health')).status(), { timeout: 35_000 }).toBe(200)
  let res = await anmelden()
  if (!res.ok()) {
    const setup = await request.post('/api/setup', {
      data: {
        firmenname: 'E2E Einkauf GmbH', uid: 'ATU87654351', kassenId: 'E2E-EINKAUF-001',
        finanzOnline: { teilnehmerId: 'TID-E2E', benutzerkennung: 'BID-E2E', pin: 'PIN-E2E' },
        umgebung: 'test', admin: { name: 'E2E Admin', email: ADMIN_EMAIL, passwort: ADMIN_PASSWORT },
      },
    })
    if (!setup.ok()) throw new Error(`Setup fehlgeschlagen (${setup.status()}): ${await setup.text()}`)
    res = await anmelden()
  }
  return (await res.json()) as Login
}

async function druckfenster(page: Page, ausloesen: () => Promise<void>, bild: string, texte: string[]) {
  const [fenster] = await Promise.all([page.waitForEvent('popup'), ausloesen()])
  for (const t of texte) await expect(fenster.locator('body')).toContainText(t)
  await fenster.screenshot({ path: `test-results/${bild}.png`, fullPage: true })
  await fenster.close()
}

test('Wareneingang, Eingangsrechnung, Lieferung, Schwund, Inventur und Bestandsübernahme', async ({ page, request }) => {
  test.setTimeout(120_000)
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
  const erstelle = async (url: string, data: object) => {
    const res = await request.post(url, { headers, data })
    expect(res.status(), await res.text()).toBe(201)
    return res.json()
  }
  const bestand = async (id: string) =>
    (await (await request.get(`/api/artikel?mandantId=${login.mandant.id}`, { headers })).json()).find((a: { id: string }) => a.id === id)

  const marke     = String(Date.now())
  const lieferant = `Großhandel ${marke}`
  const kunde     = `Lagerkunde ${marke}`
  const drucker   = `Drucker ${marke}`
  await erstelle('/api/lieferanten', { name: lieferant })
  await erstelle('/api/kunden', { firma: kunde, strasse: 'Dorfplatz 3', plz: '8700', ort: 'Leoben' })
  const artikel = await erstelle('/api/artikel', {
    mandantId: login.mandant.id, bezeichnung: drucker, preisBruttoCent: 24000, mwstSatz: 'normal', seriennummernAktiv: true, lieferantenArtikelnummer: `D${marke}`,
  })
  const kabel = await erstelle('/api/artikel', {
    mandantId: login.mandant.id, bezeichnung: `Kabel ${marke}`, preisBruttoCent: 1200, mwstSatz: 'normal', lieferantenArtikelnummer: `K${marke}`,
  })
  const dialog = page.getByRole('dialog')

  try {
    // Wareneingang: 3 Drucker, 2 Nummern bekannt
    await page.goto('/eingangsrechnungen')
    await page.getByRole('button', { name: '+ Wareneingang erfassen' }).click()
    await dialog.getByLabel(/^Lieferant/).selectOption({ label: lieferant })
    await dialog.getByLabel('Artikel suchen').fill(marke)
    await dialog.getByRole('button', { name: new RegExp(drucker) }).click()
    await dialog.getByLabel(`Menge ${drucker}`).fill('3')
    await dialog.getByLabel(`Einkaufspreis ${drucker}`).fill('100,50')
    await dialog.getByLabel(`Seriennummern ${drucker}`).fill(`A${marke}\nB${marke}`)
    await expect(dialog.getByTestId('we-warenwert')).toContainText('301,50')
    await dialog.getByLabel('Rechnungsnummer des Lieferanten').fill(`ER-${marke}`)
    await dialog.getByRole('button', { name: 'Warenwert + 20 %' }).click()
    await expect(dialog.getByLabel(/Rechnungsbetrag/)).toHaveValue('361,80')
    await dialog.getByLabel('Zahlbar bis').fill('2020-01-31')
    await page.screenshot({ path: 'test-results/lager-wareneingang.png' })
    await dialog.getByRole('button', { name: 'Einbuchen' }).click()
    await expect(dialog).toHaveCount(0)
    const zeile = page.locator('tr', { hasText: lieferant })
    await expect(zeile).toContainText('Überfällig')
    expect(await bestand(artikel.id)).toMatchObject({ lagerstandAktiv: true, lagerstandMenge: 3, einkaufspreisCent: 10050 })

    await druckfenster(page, () => page.getByRole('button', { name: /Offene drucken/ }).click(), 'lager-offene-druck', [lieferant, `ER-${marke}`, '361,80', 'davon überfällig'])
    await zeile.getByRole('button', { name: 'Als bezahlt markieren' }).click()
    await dialog.getByLabel('Bezahlt am').fill('2027-01-05')
    await dialog.getByRole('button', { name: 'Als bezahlt markieren' }).click()
    await expect(zeile).toContainText('Bezahlt')
    await page.screenshot({ path: 'test-results/lager-eingangsrechnungen.png', fullPage: true })
    await page.getByRole('button', { name: 'Je Lieferant' }).click()
    await expect(page.getByTestId('lieferanten-auswertung').locator('tr', { hasText: lieferant })).toContainText('301,50')
    await page.screenshot({ path: 'test-results/lager-lieferanten.png', fullPage: true })

    // Lieferschein über 2 Stück: eine Nummer aus dem Lager wählen, das zweite Stück ohne
    await page.goto('/auftraege')
    await page.getByRole('button', { name: '+ Direkter Lieferschein' }).click()
    await dialog.getByPlaceholder('Kunde suchen…').fill(kunde)
    await dialog.getByRole('button', { name: new RegExp(kunde) }).click()
    await dialog.getByLabel('Artikel suchen').fill(marke)
    await dialog.getByRole('button', { name: new RegExp(drucker) }).click()
    await dialog.getByLabel('Menge Position 1').fill('2')
    await dialog.getByRole('button', { name: 'Anlegen' }).click()
    await dialog.getByRole('button', { name: `A${marke}`, exact: true }).click()
    const weiter = dialog.getByRole('button', { name: 'Lieferschein anlegen' })
    await expect(weiter).toBeDisabled()
    await dialog.getByLabel('1 Stück ohne Seriennummer ausgeben').check()
    await page.screenshot({ path: 'test-results/lager-ohne-seriennummer.png' })
    await weiter.click()
    await expect(dialog.getByRole('button', { name: 'Rechnung erstellen' })).toBeVisible()
    await expect(dialog.getByText('1 Stück ohne Seriennummer')).toBeVisible()
    expect((await bestand(artikel.id)).lagerstandMenge).toBe(1)

    // Woher kam das Gerät?
    await page.goto('/beleg-archiv')
    await page.getByLabel('Auftragsbelege suchen').fill(`A${marke}`)
    const treffer = page.getByTestId('treffer-seriennummern')
    await expect(treffer).toContainText(lieferant)
    await expect(treffer).toContainText(`Rechnung ER-${marke}`)
    await expect(treffer).toContainText(kunde)
    await page.screenshot({ path: 'test-results/lager-herkunft.png', fullPage: true })

    // Eigenverbrauch des zweiten Geräts, danach Einzelinventur
    await page.goto('/lagerbuchungen')
    await page.getByRole('button', { name: '+ Schwund, Bruch, Eigenverbrauch' }).click()
    await dialog.getByRole('button', { name: 'Eigenverbrauch' }).click()
    await dialog.getByLabel('Artikel suchen').fill(marke)
    await dialog.getByRole('button', { name: new RegExp(drucker) }).click()
    await expect(dialog.getByLabel(/Einkaufspreis/)).toHaveValue('100,50')
    await dialog.getByRole('button', { name: `B${marke}` }).click()
    await dialog.getByLabel('Grund (freiwillig)').fill('Büro')
    await page.screenshot({ path: 'test-results/lager-abgang.png' })
    await dialog.getByRole('button', { name: 'Buchen' }).click()
    await expect(dialog).toHaveCount(0)
    await expect(page.getByTestId('lager-summen')).toContainText('Eigenverbrauch')
    expect((await bestand(artikel.id)).lagerstandMenge).toBe(0)
    await druckfenster(page, () => page.getByRole('button', { name: /Aufstellung drucken/ }).click(), 'lager-aufstellung-druck', [drucker, 'Büro', `SN B${marke}`, '-100,50'])
    await page.getByRole('button', { name: 'Bestand korrigieren' }).click()
    await dialog.getByLabel('Artikel suchen').fill(marke)
    await dialog.getByRole('button', { name: new RegExp(drucker) }).click()
    await dialog.getByLabel('Gezählter Bestand').fill('4')
    await expect(dialog.getByText('+4')).toBeVisible()
    await dialog.getByRole('button', { name: 'Buchen' }).click()
    await expect(dialog).toHaveCount(0)
    await page.getByRole('button', { name: 'Alle', exact: true }).click()
    await expect(page.locator('tbody tr', { hasText: drucker })).toHaveCount(3)
    page.once('dialog', d => void d.accept())
    await page.locator('tbody tr', { hasText: 'Eigenverbrauch' }).filter({ hasText: drucker }).getByRole('button', { name: 'Stornieren' }).click()
    await expect(page.locator('tbody tr.line-through', { hasText: drucker })).toHaveCount(1)
    expect((await bestand(artikel.id)).lagerstandMenge).toBe(5)
    await page.screenshot({ path: 'test-results/lager-buchungen.png', fullPage: true })

    // Bestandsübernahme: Drucker hat schon Buchungen, Kabel kommt neu herein
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([
      ['Artikelnummer', 'Bezeichnung', 'Einkaufspreis (letzter)', 'Lagerbestand', 'Lagerartikel', 'Inaktiv'],
      [`D${marke}`, drucker, 100.5, 9, 'ja', ''], [`K${marke}`, `Kabel ${marke}`, 2.5, 40, 'ja', ''], [`X${marke}`, 'Fehlt', 1, -2, 'ja', ''],
    ]), 'Artikel')
    await page.goto('/uebernahme')
    await page.getByTestId('uebernahme-bestand-datei').setInputFiles({
      name: 'Artikel.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      buffer: Buffer.from(XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer),
    })
    await expect(page.getByTestId('uebernahme-bestand-summe')).toContainText('3 Lagerartikel, davon 2 mit Bestand (49 Stück')
    await expect(page.getByTestId('uebernahme-bestand-negativ')).toContainText('1 Artikel')
    await page.getByTestId('uebernahme-bestand-start').click()
    await expect(page.getByTestId('uebernahme-bestand-ergebnis')).toContainText('1 Bestände übernommen, 1 übersprungen')
    expect(await bestand(kabel.id)).toMatchObject({ lagerstandAktiv: true, lagerstandMenge: 40, einkaufspreisCent: 250 })
    expect((await bestand(artikel.id)).lagerstandMenge).toBe(5)

    // Komplettinventur mit Warenwert
    await page.goto('/inventur')
    await page.getByRole('button', { name: /Neue Inventur|Inventur starten/ }).first().click()
    await page.getByPlaceholder(/suchen/i).fill(`Kabel ${marke}`)
    await page.locator('tr', { hasText: `Kabel ${marke}` }).getByRole('spinbutton').fill('38')
    await expect(page.getByTestId('inventur-wert')).toContainText('95,00')
    await expect(page.getByTestId('inventur-wert')).toContainText('5,00')
    await page.screenshot({ path: 'test-results/lager-inventur.png', fullPage: true })
  } finally {
    await request.patch('/api/mandanten/module', { headers, data: module })
  }
})
