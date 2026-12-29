import { test, expect, type APIRequestContext, type Page } from '@playwright/test'

/**
 * Artikelkachel an Kasse/Tisch: Es gibt keinen „Alle"-Reiter mehr, der Start-
 * Reiter hängt an Favoriten/Warengruppen der Kasse → Kachel über die Suche holen.
 */
async function artikelKachel(page: Page, name: string | RegExp) {
  const text = typeof name === 'string' ? name : name.source.replace(/[\\^$]/g, '')
  await page.getByPlaceholder(/Artikel suchen/).fill(text)
  return page.getByRole('button', { name }).first()
}

const ADMIN_EMAIL    = 'e2e-onboarding@test.at'
const ADMIN_PASSWORT = 'e2e-passwort-12345'

/**
 * Login-Antwort für die ganze Datei einmal cachen und wiederverwenden.
 *
 * `/api/auth/login` ist auf 10 Logins/Minute pro IP rate-limitiert
 * (Brute-Force-Schutz). Würde jeder Test einzeln einloggen, risse die Suite
 * bei genügend Journeys dieses Limit (429 → kein mandant). Der Login ist erst
 * NACH dem Onboarding-Test möglich (der die Kasse anlegt), daher lazy statt
 * beforeAll. Das JWT gilt 1 h — für einen Suite-Lauf mehr als genug.
 */
let sharedLogin: { token: string; user: unknown; mandant: { id: string; firmenname: string }; kassen: { id: string }[] } | null = null
async function ensureAuth(request: APIRequestContext) {
  if (!sharedLogin) {
    const res = await request.post('/api/auth/login', {
      data: { email: ADMIN_EMAIL, passwort: ADMIN_PASSWORT },
    })
    if (!res.ok()) throw new Error(`Login fehlgeschlagen (${res.status()}): ${await res.text()}`)
    sharedLogin = await res.json()
  }
  return sharedLogin!
}

/**
 * End-to-End-Journey durch den echten Browser gegen eine frische E2E-DB und ein
 * Backend mit FO_STUB=true. Beide Tests teilen sich die DB (Setup ist einmalig),
 * daher serielle Reihenfolge: erst Onboarding (legt die Kasse an), dann der
 * Kassier-Flow (nutzt diese Kasse).
 */
test.describe.serial('Kassa E2E-Journey', () => {

/**
 * Onboarding: React-Formular → POST /api/setup → SEE-Keygen → FinanzOnline
 * (FO_STUB) → RKSV-Startbeleg-Signierung → PostgreSQL → Erfolgs-Screen.
 */
test('Onboarding: Setup-Formular richtet Kasse ein und signiert den Startbeleg', async ({ page }) => {
  // Warmup: erste Proxy->Backend-Verbindung absichern. Der allererste TCP-Connect
  // ueber den Vite-Proxy kann auf Windows vereinzelt ETIMEDOUTen; expect.poll
  // wiederholt, bis das Backend ueber den Proxy sauber antwortet.
  // Timeout > 21s, da ein fehlgeschlagener erster TCP-Connect auf Windows bis
  // ~21s (SYN-Retransmit) blockieren kann, bevor der Proxy ihn aufgibt.
  await expect.poll(
    async () => (await page.request.get('/api/health')).status(),
    { timeout: 35_000, intervals: [500, 1000, 2000, 3000] },
  ).toBe(200)

  // Frische Installation: die Login-Seite muss sichtbar zur Ersteinrichtung
  // führen statt ein nutzloses Login-Formular anzubieten (Mac-Befund: fremde
  // Zugangsdaten probiert → „Login kaputt" gemeldet). Nur beim ersten Lauf
  // prüfbar — nach einem Datei-Retry ist die Kasse schon eingerichtet.
  const setupStatus = await (await page.request.get('/api/setup/status')).json()
  if (setupStatus.eingerichtet === false) {
    await page.goto('/')
    await expect(page.getByText('Diese Kassa ist noch nicht eingerichtet.')).toBeVisible()
    await page.getByRole('button', { name: 'Jetzt Kasse einrichten →' }).click()
    await expect(page.getByRole('heading', { name: 'Kasse einrichten' })).toBeVisible()
  }

  await page.goto('/setup')

  await expect(page.getByRole('heading', { name: 'Kasse einrichten' })).toBeVisible()

  await page.fill('#firmenname', 'E2E Onboarding GmbH')
  await page.fill('#uid', 'ATU77777701')
  await page.fill('#kassenId', 'E2E-KASSE-01')
  await page.fill('#tid', 'TID-E2E')
  await page.fill('#benid', 'BID-E2E')
  await page.fill('#pin', 'PIN-E2E')
  await page.fill('#admin-name', 'E2E Admin')
  await page.fill('#admin-email', 'e2e-onboarding@test.at')
  await page.fill('#admin-passwort', 'e2e-passwort-12345')

  // Signatur muss ausdrücklich gewählt werden — hier Test/Demo (Software, wie bisher)
  await page.getByTestId('signatur-wahl').getByRole('radio', { name: /Test \/ Demo/ }).click()
  await page.getByTestId('signatur-bestaetigung').check()
  await page.getByRole('button', { name: 'Kasse einrichten' }).click()

  // Erfolg: Kasse registriert (FO-Stub) + Startbeleg geprueft. Grosszuegiges
  // Timeout fuer SEE-Keygen + Signierung + DB-Roundtrip.
  await expect(page.getByRole('heading', { name: 'Kasse erfolgreich eingerichtet' }))
    .toBeVisible({ timeout: 30_000 })

  await expect(page.getByText(/Die Kasse ist bei FinanzOnline registriert/)).toBeVisible()
  await expect(page.getByRole('img', { name: 'QR-Code des Startbelegs' })).toBeVisible()

  // Startbeleg-Nummer wird angezeigt (Beweis, dass signiert + persistiert wurde)
  await expect(page.getByText('Startbeleg-Nr.')).toBeVisible()

  // Weiterleitung in die App steht bereit
  await expect(page.getByRole('button', { name: /Zur Kasse/ })).toBeVisible()
})

/**
 * Kassier-Flow: Artikel anlegen (API) → eingeloggt in die Kasse → Artikel in den
 * Warenkorb → Barzahlung → signierter Beleg. Treibt Warenkorb-Logik, RKSV-
 * Signierung des Barzahlungsbelegs und Beleg-Anzeige durch den Browser.
 */
test('Kassier-Flow: Artikel in den Warenkorb, Barzahlung erzeugt signierten Beleg', async ({ page, request }) => {
  // Login + Seed via API (die Kasse stammt aus dem Onboarding-Test oben)
  const login = await ensureAuth(request)
  const token     = login.token as string
  const kasseId   = login.kassen[0].id as string
  const mandantId = login.mandant.id as string
  const authHeader = { Authorization: `Bearer ${token}` }

  const kat = await (await request.post('/api/kategorien', {
    headers: authHeader,
    data: { name: 'Heißgetränke', farbe: 'rot', reihenfolge: 0 },
  })).json()
  await request.post('/api/artikel', {
    headers: authHeader,
    data: { bezeichnung: 'Kaffee', preisBruttoCent: 250, mwstSatz: 'ermaessigt1', kategorieId: kat.id },
  })

  // Auth + Kassen-Identitaet in den Browser injizieren (statt Login-UI)
  await page.addInitScript((d: { token: string; authJson: string; mandantId: string; kasseId: string }) => {
    localStorage.setItem('kassa:token', d.token)
    localStorage.setItem('kassa:auth', d.authJson)
    localStorage.setItem('kassa:mandantId', d.mandantId)
    localStorage.setItem('kassa:kasseId', d.kasseId)
  }, {
    token,
    authJson: JSON.stringify({ user: login.user, mandant: login.mandant, kassen: login.kassen }),
    mandantId,
    kasseId,
  })

  await page.goto('/kasse')

  // Artikel-Kachel anklicken → Warenkorb
  await (await artikelKachel(page, 'Kaffee')).click()

  // Voll-Barzahlung mit einem Klick (großer „Bar (…)"-Button, wie an der Tischbuchung)
  await page.getByRole('button', { name: /^Bar \(/ }).click()

  // Erfolg: signierter Barzahlungsbeleg (Startbeleg war #1 -> dieser #2+)
  await expect(page.getByText(/Beleg #\d+ erstellt/)).toBeVisible({ timeout: 20_000 })
})

/**
 * Rabatt- + Modifikator-Flow: Artikel mit Pflicht-Modifikator (Aufschlag) in den
 * Warenkorb, dann Gesamt-Rabatt (10 %) anwenden und bar bezahlen.
 *
 * Treibt die UI-Geldlogik (lib/warenkorb: positionsPreisCent, rabattBetragCent,
 * zahlungsAufteilung) durch den echten Browser inkl. RKSV-Signierung. Der
 * Rabattbetrag 0,35 € beweist die gesamte Kette: 10 % auf den MODIFIZIERTEN
 * Preis 350 (= 300 Basis + 50 Aufschlag). Wäre der Aufschlag nicht geflossen,
 * stünden hier 0,30 €.
 */
test('Rabatt + Modifikator: Aufschlag und 10%-Rabatt fließen korrekt in den signierten Beleg', async ({ page, request }) => {
  // Login + Seed via API (Kasse stammt aus dem Onboarding-Test oben)
  const login = await ensureAuth(request)
  const token      = login.token as string
  const mandantId  = login.mandant.id as string
  const kasseId    = login.kassen[0].id as string
  const authHeader = { Authorization: `Bearer ${token}` }

  // Kategorie + Artikel "Cola" (3,00 €)
  const kat = await (await request.post('/api/kategorien', {
    headers: authHeader,
    data: { name: 'Kaltgetränke', farbe: 'blau', reihenfolge: 1 },
  })).json()
  const artikel = await (await request.post('/api/artikel', {
    headers: authHeader,
    data: { bezeichnung: 'Cola', preisBruttoCent: 300, mwstSatz: 'normal', kategorieId: kat.id },
  })).json()

  // Modifikator-Gruppe "Größe" (Pflicht, max. 1) mit Option "Groß" (+0,50 €)
  const gruppe = await (await request.post('/api/modifikator-gruppen', {
    headers: authHeader,
    data: { name: 'Größe', typ: 'pflicht', maxAuswahl: 1, reihenfolge: 0 },
  })).json()
  await request.post(`/api/modifikator-gruppen/${gruppe.id}/modifikatoren`, {
    headers: authHeader,
    data: { name: 'Groß', aufschlagCent: 50, reihenfolge: 0 },
  })
  await request.put(`/api/artikel/${artikel.id}/modifikator-gruppen`, {
    headers: authHeader,
    data: { gruppenIds: [gruppe.id] },
  })

  // Auth + Kassen-Identitaet in den Browser injizieren (statt Login-UI)
  await page.addInitScript((d: { token: string; authJson: string; mandantId: string; kasseId: string }) => {
    localStorage.setItem('kassa:token', d.token)
    localStorage.setItem('kassa:auth', d.authJson)
    localStorage.setItem('kassa:mandantId', d.mandantId)
    localStorage.setItem('kassa:kasseId', d.kasseId)
  }, {
    token,
    authJson: JSON.stringify({ user: login.user, mandant: login.mandant, kassen: login.kassen }),
    mandantId,
    kasseId,
  })

  await page.goto('/kasse')

  // Cola-Kachel anklicken -> Modifikator-Dialog (Artikel hat eine Pflicht-Gruppe)
  await (await artikelKachel(page, /Cola/)).click()

  // Pflicht-Option "Groß" (+0,50) waehlen, dann hinzufuegen
  await page.getByRole('button', { name: /Groß/ }).click()
  await page.getByRole('button', { name: /Hinzufügen/ }).click()

  // Gesamtrabatt hinzufuegen (Modal oeffnet mit Default 10 %) und anwenden
  await page.getByRole('button', { name: '+ Rabatt hinzufügen' }).click()
  await page.getByRole('button', { name: 'Rabatt anwenden' }).click()

  // Beweis der Geldkette: Rabattzeile zeigt "Rabatt (10%)" und -0,35 EUR
  // (10 % auf 350 = 35 Cent; bei fehlendem Aufschlag waeren es 0,30 EUR)
  await expect(page.getByText(/Rabatt \(10%\)/)).toBeVisible()
  await expect(page.getByText(/0,35/)).toBeVisible()

  // Voll-Barzahlung (= 3,15 EUR nach Rabatt) mit einem Klick → signierter Beleg
  await page.getByRole('button', { name: /^Bar \(/ }).click()

  await expect(page.getByText(/Beleg #\d+ erstellt/)).toBeVisible({ timeout: 20_000 })
})

/**
 * SEE-Ausfall-Bedienung: über die Einstellungen einen Ausfall melden → Warn-
 * banner erscheint app-weit → über die Einstellungen wieder in Betrieb nehmen
 * (signierter Sammelbeleg) → Banner verschwindet, Status „In Betrieb".
 */
test('SEE-Ausfall: melden zeigt Warnbanner, Wiederinbetriebnahme räumt ihn', async ({ page, request }) => {
  const login = await ensureAuth(request)
  const token     = login.token as string
  const mandantId = login.mandant.id as string
  const kasseId   = login.kassen[0].id as string

  await page.addInitScript((d: { token: string; authJson: string; mandantId: string; kasseId: string }) => {
    localStorage.setItem('kassa:token', d.token)
    localStorage.setItem('kassa:auth', d.authJson)
    localStorage.setItem('kassa:mandantId', d.mandantId)
    localStorage.setItem('kassa:kasseId', d.kasseId)
  }, {
    token,
    authJson: JSON.stringify({ user: login.user, mandant: login.mandant, kassen: login.kassen }),
    mandantId,
    kasseId,
  })

  // Bestätigungsdialoge (confirm) automatisch annehmen
  page.on('dialog', (d) => d.accept())

  // SEE-Sektion liegt im RKSV-Bereich der Einstellungen (?bereich=rksv)
  await page.goto('/einstellungen?bereich=rksv')

  // SEE-Sektion: Ausgangszustand „In Betrieb"
  await expect(page.getByRole('heading', { name: 'Signatureinrichtung (SEE)' })).toBeVisible()

  // Die SEE-Einstellungs-Sektion (Banner trägt dieselben Button-Labels → scopen)
  const seeSektion = page.locator('section', {
    has: page.getByRole('heading', { name: 'Signatureinrichtung (SEE)' }),
  })

  // Ausfall melden → Warnbanner erscheint app-weit
  await seeSektion.getByRole('button', { name: 'SEE-Ausfall melden' }).click()
  await expect(page.getByTestId('see-banner')).toBeVisible({ timeout: 10_000 })

  // Über die Sektion wieder in Betrieb nehmen → signierter Sammelbeleg
  await seeSektion.getByRole('button', { name: 'Wieder in Betrieb nehmen' }).click()
  await expect(page.getByText(/Sammelbeleg #\d+ signiert/)).toBeVisible({ timeout: 15_000 })

  // Banner ist wieder weg
  await expect(page.getByTestId('see-banner')).toHaveCount(0)
})

/**
 * Ausfall, den die Kassa erst beim Verkauf bemerkt (Stick abgezogen): Der Banner muss SOFORT nach dem Verkauf
 * erscheinen, nicht erst beim nächsten 30-s-Takt (Test-PC 2026-11-27). Der Ausfall wird hier an der Oberfläche
 * vorbei über die API gesetzt — genau wie der Server ihn beim Verkauf setzt; die Seite weiß davon nichts.
 */
test('SEE-Ausfall beim Verkauf: Banner erscheint sofort nach dem Beleg', async ({ page, request }) => {
  const login = await ensureAuth(request)
  const token = login.token as string
  const kasseId = (login.kassen as { id: string }[])[0]!.id
  const authHeader = { Authorization: `Bearer ${token}` }
  await page.addInitScript((d: { token: string; authJson: string; mandantId: string; kasseId: string }) => {
    localStorage.setItem('kassa:token', d.token)
    localStorage.setItem('kassa:auth', d.authJson)
    localStorage.setItem('kassa:mandantId', d.mandantId)
    localStorage.setItem('kassa:kasseId', d.kasseId)
  }, {
    token, kasseId, mandantId: (login.mandant as { id: string }).id,
    authJson: JSON.stringify({ user: login.user, mandant: login.mandant, kassen: login.kassen }),
  })
  page.on('dialog', (d) => d.accept())

  const kat = await (await request.post('/api/kategorien', {
    headers: authHeader, data: { name: 'Ausfall', farbe: 'rot', reihenfolge: 9 },
  })).json() as { id: string }
  expect((await request.post('/api/artikel', {
    headers: authHeader, data: { bezeichnung: 'Ausfalltest', preisBruttoCent: 100, mwstSatz: 'normal', kategorieId: kat.id },
  })).ok()).toBe(true)

  // Erst den Status „in Betrieb" laden lassen — danach fragt die Seite 30 s lang nicht von selbst nach
  const ersteAbfrage = page.waitForResponse(r => r.url().includes('/api/belege/see-status'))
  await page.goto('/kasse')
  expect(((await (await ersteAbfrage).json()) as { ausgefallen: boolean }).ausgefallen).toBe(false)
  await expect(page.getByTestId('see-banner')).toHaveCount(0)

  // Der Server erkennt den Ausfall (wie beim Verkauf mit gezogenem Stick) — die Seite bekommt es nicht mit
  expect((await request.post('/api/belege/see-ausfall', { headers: authHeader, data: { kasseId } })).ok()).toBe(true)
  try {
    // Verkauf an der Oberfläche (Artikel ohne Optionen)
    await (await artikelKachel(page, /Ausfalltest/)).click()
    await page.getByRole('button', { name: /^Bar \(/ }).click()
    await expect(page.getByText(/Beleg #\d+ erstellt/)).toBeVisible({ timeout: 20_000 })

    // Sofort, nicht nach 30 s
    await expect(page.getByTestId('see-banner')).toBeVisible({ timeout: 3_000 })
  } finally {
    // Aufräumen, auch wenn der Test scheitert: wieder in Betrieb (signierter Sammelbeleg), damit spätere Tests signieren
    await request.post('/api/belege/see-wiederherstellung', { headers: authHeader, data: { kasseId } })
  }
  // Nach der Wiederherstellung verschwindet der Banner im schnellen Ausfall-Takt von selbst
  await expect(page.getByTestId('see-banner')).toHaveCount(0, { timeout: 15_000 })
})

/**
 * Multi-Kassen-Journey durch die Einstellungen: weitere Kasse anlegen (eigene
 * SEE + Startbeleg), auf sie wechseln (Reload, aktive Kasse wandert), zurück-
 * wechseln und die zweite Kasse RKSV-konform stilllegen (Schlussbeleg,
 * Badge „außer Betrieb", kein Wechseln mehr — DEP-Export bleibt).
 */
test('Multi-Kassen: anlegen, wechseln, außer Betrieb nehmen', async ({ page, request }) => {
  const login = await ensureAuth(request)
  const token     = login.token as string
  const mandantId = login.mandant.id as string
  const kasseId   = login.kassen[0].id as string

  // WICHTIG: nur beim ERSTEN Laden injizieren. addInitScript läuft bei jedem
  // Reload erneut — der Kassen-Wechsel in dieser Journey ändert kasseId im
  // LocalStorage und lädt neu; ein unbedingtes Setzen würde den Wechsel
  // rückgängig machen.
  await page.addInitScript((d: { token: string; authJson: string; mandantId: string; kasseId: string }) => {
    if (localStorage.getItem('kassa:token')) return
    localStorage.setItem('kassa:token', d.token)
    localStorage.setItem('kassa:auth', d.authJson)
    localStorage.setItem('kassa:mandantId', d.mandantId)
    localStorage.setItem('kassa:kasseId', d.kasseId)
  }, {
    token,
    authJson: JSON.stringify({ user: login.user, mandant: login.mandant, kassen: login.kassen }),
    mandantId,
    kasseId,
  })

  await page.goto('/einstellungen?bereich=kassen')

  // Bestehende Kasse ist die aktive
  const zeile01 = page.getByTestId('kasse-zeile-E2E-KASSE-01')
  await expect(zeile01).toContainText('● aktiv')

  // ---- Anlegen: eigene SEE + Startbeleg (provisorisch, ohne FinanzOnline) ----
  await page.getByRole('button', { name: '+ Weitere Kasse anlegen' }).click()
  await page.getByPlaceholder('KASSE-002').fill('E2E-KASSE-02')
  await page.getByPlaceholder('Bar Terrasse').fill('E2E Zweitkasse')
  await page.getByRole('button', { name: 'Kasse anlegen' }).click()

  // SEE-Keygen + Startbeleg-Signierung dauern → großzügiges Timeout
  await expect(page.getByText(/angelegt \(Startbeleg #\d+\)/)).toBeVisible({ timeout: 30_000 })

  const zeile02 = page.getByTestId('kasse-zeile-E2E-KASSE-02')
  await expect(zeile02).toContainText('provisorisch')

  // ---- Wechseln auf die neue Kasse (löst einen Reload aus) ----
  await zeile02.getByRole('button', { name: 'Wechseln' }).click()
  await expect(page.getByTestId('kasse-zeile-E2E-KASSE-02')).toContainText('● aktiv', { timeout: 15_000 })

  // ---- Zurück auf Kasse 1 (nur nicht-aktive Kassen sind stilllegbar) ----
  await page.getByTestId('kasse-zeile-E2E-KASSE-01').getByRole('button', { name: 'Wechseln' }).click()
  await expect(page.getByTestId('kasse-zeile-E2E-KASSE-01')).toContainText('● aktiv', { timeout: 15_000 })

  // ---- Stilllegen (in den Details der Kasse): Inline-Bestätigung → Schlussbeleg → Badge ----
  await page.getByTestId('kasse-zeile-E2E-KASSE-02').getByRole('button', { name: /^Details/ }).click()
  await page.getByTestId('kasse-zeile-E2E-KASSE-02')
    .getByRole('button', { name: 'Außer Betrieb nehmen' }).click()
  await expect(page.getByText(/endgültig außer Betrieb nehmen\?/)).toBeVisible()

  await page.getByRole('button', { name: 'Endgültig außer Betrieb nehmen' }).click()
  await expect(page.getByText(/Schlussbeleg #\d+ signiert/)).toBeVisible({ timeout: 20_000 })

  // Zeile zeigt den Stilllegungs-Badge, Wechseln ist weg — DEP-Export bleibt
  const zeile02Danach = page.getByTestId('kasse-zeile-E2E-KASSE-02')
  await expect(zeile02Danach).toContainText('außer Betrieb')
  await expect(zeile02Danach.getByRole('button', { name: 'Wechseln' })).toHaveCount(0)
  // DEP-Export bleibt auch für die stillgelegte Kasse (Details)
  await expect(zeile02Danach.getByRole('button', { name: 'DEP7' })).toBeVisible()
})

/**
 * Warengruppen-Verteilung wirkt im Kassen-Raster: In der Verteilungs-Matrix
 * (Einstellungen → Kassen) steht bei leerer Liste („alle sichtbar") JEDE Gruppe angehakt;
 * „Kaltgetränke" für die aktive Kasse abhaken → die gespeicherte Liste enthält alle ANDEREN
 * Gruppen, das Kassen-Raster zeigt deren Tabs, aber nicht mehr „Kaltgetränke".
 * Danach Reset (leer = alle sichtbar) via API.
 * (Vor der Baum-/Sichtbarkeits-Logik war bei leerer Liste NICHTS angehakt und ein Klick wählte
 * „nur diese"; jetzt gilt in Matrix und POS-Konfiguration dieselbe Logik — lib/sichtbarkeit.)
 */
test('Warengruppen-Verteilung: Auswahl in der Matrix filtert die Tabs im Kassen-Raster', async ({ page, request }) => {
  const login = await ensureAuth(request)
  const token      = login.token as string
  const mandantId  = login.mandant.id as string
  const kasseId    = login.kassen[0].id as string
  const authHeader = { Authorization: `Bearer ${token}` }

  await page.addInitScript((d: { token: string; authJson: string; mandantId: string; kasseId: string }) => {
    localStorage.setItem('kassa:token', d.token)
    localStorage.setItem('kassa:auth', d.authJson)
    localStorage.setItem('kassa:mandantId', d.mandantId)
    localStorage.setItem('kassa:kasseId', d.kasseId)
  }, {
    token,
    authJson: JSON.stringify({ user: login.user, mandant: login.mandant, kassen: login.kassen }),
    mandantId,
    kasseId,
  })

  // Ausgangslage: ohne Auswahl zeigt das Raster ALLE Gruppen-Tabs
  // (Kategorien „Heißgetränke"/„Kaltgetränke" stammen aus den Tests oben).
  // Erst auf eine Artikelkachel warten → Raster (inkl. Tabs) sicher geladen.
  await page.goto('/kasse')
  await expect((await artikelKachel(page, 'Kaffee'))).toBeVisible({ timeout: 15_000 })
  await expect(page.getByRole('button', { name: 'Heißgetränke' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Kaltgetränke' })).toBeVisible()

  // In der Verteilungs-Matrix: leere Liste = „alle sichtbar" mit ALLEN Haken gesetzt
  await page.goto('/einstellungen?bereich=kassen')
  const matrix = page.locator('section', {
    has: page.getByRole('heading', { name: 'Warengruppen-Verteilung' }),
  })
  await expect(matrix.getByText('alle sichtbar').first()).toBeVisible()
  const kaltHaken = matrix.locator('tr', { hasText: 'Kaltgetränke' }).locator('input[type="checkbox"]').first()
  const heissHaken = matrix.locator('tr', { hasText: 'Heißgetränke' }).locator('input[type="checkbox"]').first()
  await expect(kaltHaken).toBeChecked()
  await expect(heissHaken).toBeChecked()
  // click() statt uncheck(): die Checkbox ist React-kontrolliert und flippt erst,
  // wenn die pos-config-Query geladen ist — uncheck() würde den sofortigen
  // Zustandswechsel erzwingen und im Ladefenster scheitern. Das belastbare
  // Erfolgssignal ist der Spaltenkopf („N von M sichtbar") nach dem Server-Refetch.
  await kaltHaken.click()
  await expect(matrix.getByTestId('verteilung-status').first()).toContainText(/\d+ von \d+ sichtbar/, { timeout: 10_000 })
  await expect(kaltHaken).not.toBeChecked()
  await expect(heissHaken).toBeChecked()

  // Gespeichert: alle Gruppen außer „Kaltgetränke"
  const gruppen = await (await request.get('/api/kategorien', { headers: authHeader })).json() as { id: string; name: string }[]
  const kaltId = gruppen.find(g => g.name === 'Kaltgetränke')!.id
  const cfg = await (await request.get(`/api/kassen/${kasseId}/pos-config`, { headers: authHeader })).json() as { sichtbareKategorieIds: string[] }
  expect(cfg.sichtbareKategorieIds).not.toContain(kaltId)
  expect(cfg.sichtbareKategorieIds).toHaveLength(gruppen.length - 1)

  // Kassen-Raster zeigt die übrigen Gruppen, aber nicht mehr „Kaltgetränke"
  await page.goto('/kasse')
  await expect((await artikelKachel(page, 'Kaffee'))).toBeVisible({ timeout: 15_000 })
  await expect(page.getByRole('button', { name: 'Heißgetränke' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Kaltgetränke' })).toHaveCount(0)

  // Reset: leere Auswahl = wieder alle Gruppen sichtbar (Folgetests unbeeinflusst)
  const reset = await request.put(`/api/kassen/${kasseId}/pos-config`, {
    headers: authHeader,
    data: { sichtbareKategorieIds: [] },
  })
  expect(reset.status()).toBe(204)
})

/**
 * Tisch-Split-Journey: Tisch eröffnen → 2× Kaffee auf den Tab (nur speichern,
 * ohne Bonieren — kein KDS/Drucker nötig) → Rechnung auf 2 Zahler teilen
 * (je 1× Kaffee, bar) → 2 signierte Bons entstehen, der Tab wird geschlossen.
 * Treibt die Split-Geldlogik (lib/tischtab: splitValidierung, Subtotals) durch
 * den echten Browser inkl. Backend-Split (2 Belege, RKSV-Signierung).
 */
test('Tisch-Split: Rechnung auf 2 Zahler teilen schließt den Tab mit 2 Bons', async ({ page, request }) => {
  const login = await ensureAuth(request)
  const token     = login.token as string
  const mandantId = login.mandant.id as string
  const kasseId   = login.kassen[0].id as string

  await page.addInitScript((d: { token: string; authJson: string; mandantId: string; kasseId: string }) => {
    localStorage.setItem('kassa:token', d.token)
    localStorage.setItem('kassa:auth', d.authJson)
    localStorage.setItem('kassa:mandantId', d.mandantId)
    localStorage.setItem('kassa:kasseId', d.kasseId)
  }, {
    token,
    authJson: JSON.stringify({ user: login.user, mandant: login.mandant, kassen: login.kassen }),
    mandantId,
    kasseId,
  })

  // ---- Tisch eröffnen ----
  await page.goto('/tische')
  await page.getByRole('button', { name: '+ Neuer Tisch' }).click()
  await page.getByPlaceholder('z. B. 1, Terrasse 3, Bar …').fill('E2E-SPLIT')
  await page.getByRole('button', { name: 'Tisch öffnen' }).click()

  // Tab-Seite ist geladen
  await expect(page.getByText('Laufende Bestellung')).toBeVisible({ timeout: 10_000 })

  // ---- 2× Kaffee in den Korb (Doppelklick auf die Kachel erhöht die Menge) ----
  await (await artikelKachel(page, 'Kaffee')).click()
  await (await artikelKachel(page, 'Kaffee')).click()

  // Parken bucht auf den Tisch (Artikel ohne KDS/Bonierdrucker → „nichts zu
  // bonieren" wird geschluckt, gespeichert wird trotzdem).
  // Seit v0.7.132 zeigt die Positionszeile Menge und Bezeichnung getrennt
  // (±/Numpad/🗑 dazwischen) — auf beide einzeln prüfen.
  await page.getByRole('button', { name: 'Parken' }).click()
  await expect(page.getByRole('listitem').getByText('Kaffee', { exact: true })).toBeVisible({ timeout: 10_000 })
  await expect(page.getByTitle('Menge eingeben').first()).toHaveText('2')

  // ---- Rechnung teilen: Zahler 1 startet mit allem → 1× zu Zahler 2 schieben ----
  await page.getByRole('button', { name: 'Rechnung teilen' }).click()
  await expect(page.getByText(/Rechnung teilen — Tisch E2E-SPLIT/)).toBeVisible()

  const splitZeile = page.locator('tr', { hasText: 'Kaffee' })
  // Mengen-Buttons je Zahler-Spalte: [− +] Zahler 1, [− +] Zahler 2.
  // Seit dem Auto-Ausgleich reicht EIN Klick: + bei Zahler 2 holt das Stück
  // automatisch von Zahler 1 (2 → 1, Zahler 2: 0 → 1).
  await splitZeile.getByRole('button').filter({ hasText: '+' }).nth(1).click()

  // Beide Zahler bar per Ein-Klick-Zahlart-Button (v0.7.131: Buttons statt Cent-Felder)
  const barButtons = page.getByRole('button', { name: '💶 Bar' })
  await barButtons.first().click()
  await barButtons.nth(1).click()

  // Abschicken: 2 Bons entstehen, der Tab schließt, zurück zur Tischübersicht
  await page.getByRole('button', { name: '2 Bons erstellen' }).click()
  await expect(page).toHaveURL(/\/tische$/, { timeout: 20_000 })
  await expect(page.getByText('E2E-SPLIT')).toHaveCount(0)
})

/**
 * Gutschein-Journey: Gutschein (2,50 €) per API anlegen, in der Kasse einen
 * Kaffee (2,50 €) bonieren, den Gutschein einlösen (deckt die Rechnung voll) und
 * einen signierten Beleg erstellen. Treibt Gutschein-Suche/-Einlösung + die
 * Zahlungslogik (Gutschein als „Sonstige") durch den echten Browser.
 */
test('Gutschein: einlösen deckt die Rechnung voll, signierter Beleg entsteht', async ({ page, request }) => {
  const login = await ensureAuth(request)
  const token     = login.token as string
  const mandantId = login.mandant.id as string
  const kasseId   = login.kassen[0].id as string
  const authHeader = { Authorization: `Bearer ${token}` }

  // Gutschein 2,50 € mit festem Code anlegen (Kaffee-Artikel stammt aus dem Kassier-Test)
  const gs = await request.post('/api/gutscheine', {
    headers: authHeader,
    data: { betragCent: 250, code: 'E2EGS01' },
  })
  expect(gs.status()).toBe(201)

  await page.addInitScript((d: { token: string; authJson: string; mandantId: string; kasseId: string }) => {
    localStorage.setItem('kassa:token', d.token)
    localStorage.setItem('kassa:auth', d.authJson)
    localStorage.setItem('kassa:mandantId', d.mandantId)
    localStorage.setItem('kassa:kasseId', d.kasseId)
  }, {
    token,
    authJson: JSON.stringify({ user: login.user, mandant: login.mandant, kassen: login.kassen }),
    mandantId,
    kasseId,
  })

  await page.goto('/kasse')
  await (await artikelKachel(page, 'Kaffee')).click()

  // Gutschein einlösen
  await page.getByRole('button', { name: '+ Gutschein einlösen' }).click()
  await page.getByPlaceholder('Code, EAN oder QR scannen …').fill('E2EGS01')
  await page.getByRole('button', { name: 'Prüfen' }).click()
  // Gutschein gefunden (Restwert sichtbar) → einlösen (Vorschlag deckt die 2,50 €)
  await expect(page.getByText('E2EGS01').first()).toBeVisible({ timeout: 10_000 })
  await page.getByRole('button', { name: 'Einlösen', exact: true }).click()

  // Zu zahlen ist 0 € (Gutschein deckt voll) → mit einem Klick abschließen → signierter Beleg
  await page.getByRole('button', { name: /^Bar \(/ }).click()
  await expect(page.getByText(/Beleg #\d+ erstellt/)).toBeVisible({ timeout: 20_000 })

  // Gutschein ist danach eingelöst (Restwert 0)
  const gsNachher = await (await request.get('/api/gutscheine/code/E2EGS01', { headers: authHeader })).json()
  expect(gsNachher.restCent).toBe(0)
})

/**
 * Wareneingang-Journey: einen Lager-Artikel (Startbestand 10) per API anlegen,
 * auf der Wareneingang-Seite +7 Zugang buchen und prüfen, dass der Bestand
 * danach 17 ist. Treibt die Lagerstand-Bulk-Pflege durch den echten Browser.
 */
test('Wareneingang: Zugang buchen erhöht den Lagerbestand', async ({ page, request }) => {
  const login = await ensureAuth(request)
  const token     = login.token as string
  const mandantId = login.mandant.id as string
  const kasseId   = login.kassen[0].id as string
  const authHeader = { Authorization: `Bearer ${token}` }

  // Lager-Artikel mit eindeutigem Namen + Startbestand 10 anlegen
  const art = await (await request.post('/api/artikel', {
    headers: authHeader,
    data: {
      bezeichnung: 'E2E-LAGER-XYZ', preisBruttoCent: 199, mwstSatz: 'normal',
      lagerstandAktiv: true, lagerstandMenge: 10, mindestbestand: 5,
    },
  })).json()
  const artId = art.id as string

  await page.addInitScript((d: { token: string; authJson: string; mandantId: string; kasseId: string }) => {
    localStorage.setItem('kassa:token', d.token)
    localStorage.setItem('kassa:auth', d.authJson)
    localStorage.setItem('kassa:mandantId', d.mandantId)
    localStorage.setItem('kassa:kasseId', d.kasseId)
  }, {
    token,
    authJson: JSON.stringify({ user: login.user, mandant: login.mandant, kassen: login.kassen }),
    mandantId,
    kasseId,
  })

  await page.goto('/wareneingang')

  // Nach dem eindeutigen Namen filtern → nur diese Zeile bleibt übrig
  await page.getByPlaceholder('Artikel oder Variante suchen …').fill('E2E-LAGER-XYZ')
  await expect(page.getByText('E2E-LAGER-XYZ').first()).toBeVisible({ timeout: 10_000 })

  // +7 Zugang in das Mengenfeld der (einzigen) Zeile eintragen und buchen
  await page.locator('input[type="number"]').first().fill('7')
  await page.getByRole('button', { name: /Zugang buchen/ }).click()
  await expect(page.getByText('✓ Gespeichert')).toBeVisible({ timeout: 10_000 })

  // Bestand ist jetzt 10 + 7 = 17
  const liste = await (await request.get(`/api/artikel?mandantId=${mandantId}&nurAktive=true`, { headers: authHeader })).json()
  const artNachher = (liste as { id: string; lagerstandMenge: number }[]).find(a => a.id === artId)
  expect(artNachher?.lagerstandMenge).toBe(17)
})

/**
 * Wareneingang-Rohstoff-Filter-Journey: Rohstoff + Verkaufsartikel anlegen, im
 * Wareneingang über den Typ-Filter „Rohstoffe"/„Verkaufsartikel" umschalten und
 * prüfen, dass jeweils nur die passenden Zeilen erscheinen + das Rohstoff-Badge sichtbar ist.
 */
test('Wareneingang-Filter: Rohstoffe und Verkaufsartikel getrennt anzeigen', async ({ page, request }) => {
  const login = await ensureAuth(request)
  const token = login.token, mandantId = login.mandant.id, kasseId = login.kassen[0].id
  const authHeader = { Authorization: `Bearer ${token}` }
  const uid = `${Date.now()}`
  const rohName = `KompE2E-${uid}`      // Rohstoff (ohne „Rohstoff" im Namen → Badge eindeutig)
  const verkName = `VerkaufE2E-${uid}`  // normaler Verkaufsartikel mit Lager

  await request.post('/api/artikel', {
    headers: authHeader,
    data: { bezeichnung: rohName, preisBruttoCent: 0, mwstSatz: 'normal',
            istBestandteil: true, lagerstandAktiv: true, lagerstandMenge: 30 },
  })
  await request.post('/api/artikel', {
    headers: authHeader,
    data: { bezeichnung: verkName, preisBruttoCent: 199, mwstSatz: 'normal',
            lagerstandAktiv: true, lagerstandMenge: 10 },
  })

  await page.addInitScript((d: { token: string; authJson: string; mandantId: string; kasseId: string }) => {
    localStorage.setItem('kassa:token', d.token)
    localStorage.setItem('kassa:auth', d.authJson)
    localStorage.setItem('kassa:mandantId', d.mandantId)
    localStorage.setItem('kassa:kasseId', d.kasseId)
  }, { token, authJson: JSON.stringify({ user: login.user, mandant: login.mandant, kassen: login.kassen }), mandantId, kasseId })

  await page.goto('/wareneingang')
  await page.getByPlaceholder('Artikel oder Variante suchen …').fill(uid)

  // „Alle": beide sichtbar
  await expect(page.getByText(rohName)).toBeVisible({ timeout: 10_000 })
  await expect(page.getByText(verkName)).toBeVisible()

  // Filter „Rohstoffe" → nur der Rohstoff + Badge, kein Verkaufsartikel
  await page.getByRole('button', { name: /Rohstoffe \(\d+\)/ }).click()
  await expect(page.getByText(rohName)).toBeVisible()
  await expect(page.getByText(verkName)).toHaveCount(0)
  await expect(page.getByText('Rohstoff', { exact: true }).first()).toBeVisible()

  // Filter „Verkaufsartikel" → nur der Verkaufsartikel, kein Rohstoff
  await page.getByRole('button', { name: 'Verkaufsartikel' }).click()
  await expect(page.getByText(verkName)).toBeVisible()
  await expect(page.getByText(rohName)).toHaveCount(0)
})

/**
 * Tischnummerndruck-Journey: Gast-Basis-URL setzen → auf der Tische-Seite das
 * Druck-Modal öffnen → der QR-Schalter ist aktiviert (URL gesetzt) und die
 * Bereichseingabe „1-3" ergibt 3 Etiketten. (Der eigentliche TCP-Druck wird per
 * Live-Probe gegen einen Fake-Drucker geprüft, nicht hier.)
 */
test('Tischnummerndruck: Modal + QR-Schalter folgt der Gast-URL + Bereichseingabe zählt', async ({ page, request }) => {
  const login = await ensureAuth(request)
  const token = login.token, mandantId = login.mandant.id, kasseId = login.kassen[0].id
  const authHeader = { Authorization: `Bearer ${token}` }

  // Gast-Basis-URL setzen → aktiviert den QR-Schalter im Modal
  const patch = await request.patch(`/api/kassen/${kasseId}/drucker`, {
    headers: authHeader,
    data: { gastBasisUrl: 'https://bestellen.example.at' },
  })
  expect(patch.ok()).toBeTruthy()

  await page.addInitScript((d: { token: string; authJson: string; mandantId: string; kasseId: string }) => {
    localStorage.setItem('kassa:token', d.token)
    localStorage.setItem('kassa:auth', d.authJson)
    localStorage.setItem('kassa:mandantId', d.mandantId)
    localStorage.setItem('kassa:kasseId', d.kasseId)
  }, { token, authJson: JSON.stringify({ user: login.user, mandant: login.mandant, kassen: login.kassen }), mandantId, kasseId })

  await page.goto('/tische')
  await page.getByRole('button', { name: /Tischnummern drucken/ }).click()

  // Modal offen (eindeutiges Label)
  await expect(page.getByText('Oder Nummern eingeben')).toBeVisible({ timeout: 10_000 })
  // QR-Schalter aktiviert, weil Gast-URL gesetzt
  await expect(page.getByRole('checkbox')).toBeEnabled()
  // Bereichseingabe „1-3" → 3 Etiketten
  await page.getByPlaceholder(/1-20/).fill('1-3')
  await expect(page.getByText(/3 Etikett/)).toBeVisible()
})

/**
 * Offene-Posten-Journey: Kredit-Kunden + offenen Posten (5,00 €) per API anlegen,
 * auf der Offene-Posten-Seite die Zahlung erfassen (voller Betrag) und prüfen,
 * dass der Posten danach beglichen ist (Restbetrag 0).
 */
test('Offene Posten: Zahlung erfassen begleicht den Posten', async ({ page, request }) => {
  const login = await ensureAuth(request)
  const token     = login.token as string
  const mandantId = login.mandant.id as string
  const kasseId   = login.kassen[0].id as string
  const authHeader = { Authorization: `Bearer ${token}` }

  // Kredit-Kunde + offener Posten (5,00 €) anlegen
  const kunde = await (await request.post('/api/kunden', {
    headers: authHeader,
    data: { nachname: 'E2E-Kredit-Kunde', kreditAktiv: true },
  })).json()
  const op = await (await request.post('/api/offene-posten', {
    headers: authHeader,
    data: { kundeId: kunde.id, betragCent: 500 },
  })).json()
  const opId = op.id as string

  await page.addInitScript((d: { token: string; authJson: string; mandantId: string; kasseId: string }) => {
    localStorage.setItem('kassa:token', d.token)
    localStorage.setItem('kassa:auth', d.authJson)
    localStorage.setItem('kassa:mandantId', d.mandantId)
    localStorage.setItem('kassa:kasseId', d.kasseId)
  }, {
    token,
    authJson: JSON.stringify({ user: login.user, mandant: login.mandant, kassen: login.kassen }),
    mandantId,
    kasseId,
  })

  await page.goto('/offene-posten')
  await expect(page.getByText('E2E-Kredit-Kunde').first()).toBeVisible({ timeout: 10_000 })

  // Zahlung erfassen → Modal (Betrag ist auf den Restbetrag vorbelegt) → bestätigen
  await page.getByRole('button', { name: 'Bezahlt …' }).first().click()
  await page.getByRole('button', { name: 'Als bezahlt markieren' }).click()

  // Posten ist beglichen (Restbetrag 0)
  await expect.poll(async () => {
    const alle = await (await request.get('/api/offene-posten', { headers: authHeader })).json()
    return (alle as { id: string; restCent: number }[]).find(p => p.id === opId)?.restCent
  }, { timeout: 10_000 }).toBe(0)
})

/**
 * RKSV-Kontrollbeleg-Journey: auf der Belegseite einen Kontrollbeleg (Nullbeleg)
 * erstellen — wird signiert, in die Belegkette eingereiht und im Erstell-Dialog
 * angezeigt. Deckt den RKSV-§8-Kontrollbeleg durch die echte UI ab.
 */
test('RKSV-Kontrollbeleg: Nullbeleg erstellen erzeugt einen signierten Beleg', async ({ page, request }) => {
  const login = await ensureAuth(request)
  const token     = login.token as string
  const mandantId = login.mandant.id as string
  const kasseId   = login.kassen[0].id as string

  await page.addInitScript((d: { token: string; authJson: string; mandantId: string; kasseId: string }) => {
    localStorage.setItem('kassa:token', d.token)
    localStorage.setItem('kassa:auth', d.authJson)
    localStorage.setItem('kassa:mandantId', d.mandantId)
    localStorage.setItem('kassa:kasseId', d.kasseId)
  }, {
    token,
    authJson: JSON.stringify({ user: login.user, mandant: login.mandant, kassen: login.kassen }),
    mandantId,
    kasseId,
  })

  await page.goto('/belege')
  await page.getByRole('button', { name: 'Kontrollbeleg erstellen' }).click()
  await expect(page.getByText(/Nullbeleg #\d+ erstellt/)).toBeVisible({ timeout: 20_000 })
})

/**
 * Storno-Journey: einen frischen Barzahlungsbeleg per API anlegen, auf der
 * Belegseite stornieren (Bestätigungsdialog) und prüfen, dass ein signierter
 * Stornobeleg entsteht. Treibt den RKSV-Stornopfad durch die echte UI.
 */
test('Storno: Barzahlungsbeleg stornieren erzeugt einen Stornobeleg', async ({ page, request }) => {
  const login = await ensureAuth(request)
  const token     = login.token as string
  const mandantId = login.mandant.id as string
  const kasseId   = login.kassen[0].id as string
  const authHeader = { Authorization: `Bearer ${token}` }

  // Frischen stornierbaren Barzahlungsbeleg anlegen (Kaffee-Artikel stammt aus dem Kassier-Test)
  const bar = await request.post('/api/belege/barzahlung', {
    headers: authHeader,
    data: {
      kasseId,
      positionen: [{ bezeichnung: 'Kaffee', preisBruttoCent: 250, mwstSatz: 'ermaessigt1', menge: 1 }],
      zahlung: { barCent: 250, karteCent: 0, sonstigeCent: 0 },
    },
  })
  expect(bar.status()).toBe(201)

  await page.addInitScript((d: { token: string; authJson: string; mandantId: string; kasseId: string }) => {
    localStorage.setItem('kassa:token', d.token)
    localStorage.setItem('kassa:auth', d.authJson)
    localStorage.setItem('kassa:mandantId', d.mandantId)
    localStorage.setItem('kassa:kasseId', d.kasseId)
  }, {
    token,
    authJson: JSON.stringify({ user: login.user, mandant: login.mandant, kassen: login.kassen }),
    mandantId,
    kasseId,
  })

  await page.goto('/belege')
  // Ersten stornierbaren Beleg stornieren → Bestätigungsdialog → bestätigen
  await page.getByRole('button', { name: 'Stornieren' }).first().click()
  await expect(page.getByText(/stornieren\?/)).toBeVisible({ timeout: 10_000 })
  await page.getByRole('button', { name: 'Storno bestätigen' }).click()
  await expect(page.getByText(/Stornobeleg #\d+ erstellt/)).toBeVisible({ timeout: 20_000 })
})

/**
 * Kartenzahlung-Journey: einen Kaffee in der Kasse per Karte bezahlen (ohne ZVT
 * → direkter Beleg, kein Terminal-Modal) und prüfen, dass ein Beleg mit vollem
 * Kartenumsatz (250) und 0 bar entsteht. Deckt den Karten-Zahlungspfad ab.
 */
test('Kartenzahlung: per Karte bezahlen erzeugt einen Beleg mit Kartenumsatz', async ({ page, request }) => {
  const login = await ensureAuth(request)
  const token = login.token, mandantId = login.mandant.id, kasseId = login.kassen[0].id
  const authHeader = { Authorization: `Bearer ${token}` }

  await page.addInitScript((d: { token: string; authJson: string; mandantId: string; kasseId: string }) => {
    localStorage.setItem('kassa:token', d.token)
    localStorage.setItem('kassa:auth', d.authJson)
    localStorage.setItem('kassa:mandantId', d.mandantId)
    localStorage.setItem('kassa:kasseId', d.kasseId)
  }, {
    token,
    authJson: JSON.stringify({ user: login.user, mandant: login.mandant, kassen: login.kassen }),
    mandantId,
    kasseId,
  })

  await page.goto('/kasse')
  await (await artikelKachel(page, 'Kaffee')).click()
  // Großer „Karte (…)"-Button: voller Betrag läuft auf Karte (ein Klick, kein ZVT aktiv)
  await page.getByRole('button', { name: /^Karte \(/ }).click()
  await expect(page.getByText(/Beleg #\d+ erstellt/)).toBeVisible({ timeout: 20_000 })

  // Es existiert ein Beleg mit vollem Kartenumsatz (250) und 0 bar
  const belege = await (await request.get(`/api/belege?kasseId=${kasseId}`, { headers: authHeader })).json()
  expect((belege as { summeKarteCent: number; summeBarCent: number }[])
    .some(b => b.summeKarteCent === 250 && b.summeBarCent === 0)).toBe(true)
})

/**
 * Gemischte-Zahlung-Journey: ein Kaffee (2,50 €), dann „Bar + Karte aufteilen…" →
 * „Hälfte" (1,25 bar / Rest 1,25 Karte) → buchen. Deckt den in v0.7.85 wieder
 * eingebauten gemischten Zahlweg (BarKarteSplitModal → starteZahlung(bar, karte)).
 */
test('Gemischte Zahlung: Bar + Karte aufteilen erzeugt einen Beleg mit bar UND karte', async ({ page, request }) => {
  const login = await ensureAuth(request)
  const token = login.token, mandantId = login.mandant.id, kasseId = login.kassen[0].id
  const authHeader = { Authorization: `Bearer ${token}` }

  await page.addInitScript((d: { token: string; authJson: string; mandantId: string; kasseId: string }) => {
    localStorage.setItem('kassa:token', d.token)
    localStorage.setItem('kassa:auth', d.authJson)
    localStorage.setItem('kassa:mandantId', d.mandantId)
    localStorage.setItem('kassa:kasseId', d.kasseId)
  }, {
    token,
    authJson: JSON.stringify({ user: login.user, mandant: login.mandant, kassen: login.kassen }),
    mandantId,
    kasseId,
  })

  await page.goto('/kasse')
  await (await artikelKachel(page, 'Kaffee')).click()
  await page.getByRole('button', { name: /Bar \+ Karte aufteilen/ }).click()
  // „Hälfte" von 2,50 € = 1,25 € bar → Rest 1,25 € auf Karte
  await page.getByRole('button', { name: 'Hälfte' }).click()
  await page.getByRole('button', { name: /Bar \+ Karte buchen/ }).click()
  await expect(page.getByText(/Beleg #\d+ erstellt/)).toBeVisible({ timeout: 20_000 })

  // Beleg mit gesplittetem Betrag (125 bar + 125 karte = 250)
  const belege = await (await request.get(`/api/belege?kasseId=${kasseId}`, { headers: authHeader })).json()
  expect((belege as { summeKarteCent: number; summeBarCent: number }[])
    .some(b => b.summeBarCent === 125 && b.summeKarteCent === 125)).toBe(true)
})

/**
 * Bonier-Suche-Journey: in der Bonieroberfläche (ArtikelGrid) nach einem Artikel
 * per Name UND per Artikelnummer suchen — nur der Treffer bleibt sichtbar.
 */
test('Bonier-Suche: Artikel per Name und per Artikelnummer finden', async ({ page, request }) => {
  const login = await ensureAuth(request)
  const token = login.token, mandantId = login.mandant.id, kasseId = login.kassen[0].id
  const authHeader = { Authorization: `Bearer ${token}` }

  const uid = `${Date.now()}`
  const name = `Zzz-Such-${uid}`
  const art = await (await request.post('/api/artikel', {
    headers: authHeader,
    data: { bezeichnung: name, preisBruttoCent: 300, mwstSatz: 'normal' },
  })).json()
  const nummer = art.artikelnummer as string   // serverseitig vergeben

  await page.addInitScript((d: { token: string; authJson: string; mandantId: string; kasseId: string }) => {
    localStorage.setItem('kassa:token', d.token)
    localStorage.setItem('kassa:auth', d.authJson)
    localStorage.setItem('kassa:mandantId', d.mandantId)
    localStorage.setItem('kassa:kasseId', d.kasseId)
  }, { token, authJson: JSON.stringify({ user: login.user, mandant: login.mandant, kassen: login.kassen }), mandantId, kasseId })

  await page.goto('/kasse')
  const suche = page.getByPlaceholder(/Artikel suchen/)

  // Suche per Name → Treffer sichtbar, Kaffee (anderer Artikel) ausgefiltert
  await suche.fill(name)
  await expect(page.getByRole('button', { name: new RegExp(name) })).toBeVisible({ timeout: 10_000 })
  await expect(page.getByRole('button', { name: 'Kaffee' })).toHaveCount(0)

  // Suche per Artikelnummer → derselbe Treffer
  await suche.fill('')
  await suche.fill(nummer)
  await expect(page.getByRole('button', { name: new RegExp(name) })).toBeVisible({ timeout: 10_000 })
})

/**
 * Rohstoff-Rezept-Journey: einen zusammengesetzten Artikel (2× Rohstoff) anlegen,
 * per Direktverkauf den Bestandteil-Lager abbuchen (100→98), prüfen dass der Rohstoff
 * NICHT im Kassen-Raster erscheint und der zusammengesetzte Artikel bei Bestandteil-
 * Lager 0 gesperrt („Ausverkauft") wird.
 */
test('Rohstoff-Rezept: Bestandteil-Lager wird abgebucht und sperrt den Artikel', async ({ page, request }) => {
  const login = await ensureAuth(request)
  const token = login.token, mandantId = login.mandant.id, kasseId = login.kassen[0].id
  const authHeader = { Authorization: `Bearer ${token}` }
  const uid = `${Date.now()}`

  // Rohstoff (istBestandteil, Lager 100)
  const roh = await (await request.post('/api/artikel', {
    headers: authHeader,
    data: { bezeichnung: `Rohstoff-${uid}`, preisBruttoCent: 0, mwstSatz: 'normal',
            istBestandteil: true, lagerstandAktiv: true, lagerstandMenge: 100 },
  })).json()
  // Zusammengesetzter Artikel = 2× Rohstoff
  const wienerName = `WienerRezept-${uid}`
  const wiener = await (await request.post('/api/artikel', {
    headers: authHeader,
    data: { bezeichnung: wienerName, preisBruttoCent: 1500, mwstSatz: 'normal',
            bestandteile: [{ bestandteilArtikelId: roh.id, menge: 2 }] },
  })).json()
  expect(wiener.verfuegbareMenge).toBe(50)   // floor(100 / 2)

  // Direktverkauf 1 Wiener → Bestandteil-Lager 100 → 98 (kein Doppelabzug)
  await request.post('/api/belege/barzahlung', {
    headers: authHeader,
    data: { kasseId, positionen: [{ artikelId: wiener.id, menge: 1 }],
            zahlung: { barCent: 1500, karteCent: 0, sonstigeCent: 0 } },
  })
  const liste1 = await (await request.get(`/api/artikel?mandantId=${mandantId}&nurAktive=true`, { headers: authHeader })).json()
  expect((liste1 as { id: string; lagerstandMenge: number }[]).find(a => a.id === roh.id)?.lagerstandMenge).toBe(98)

  await page.addInitScript((d: { token: string; authJson: string; mandantId: string; kasseId: string }) => {
    localStorage.setItem('kassa:token', d.token)
    localStorage.setItem('kassa:auth', d.authJson)
    localStorage.setItem('kassa:mandantId', d.mandantId)
    localStorage.setItem('kassa:kasseId', d.kasseId)
  }, { token, authJson: JSON.stringify({ user: login.user, mandant: login.mandant, kassen: login.kassen }), mandantId, kasseId })

  await page.goto('/kasse')

  // Zusammengesetzter Artikel sichtbar, Rohstoff NICHT (aus dem Raster ausgeblendet)
  await page.getByPlaceholder(/Artikel suchen/).fill(uid)
  await expect(page.getByRole('button', { name: new RegExp(wienerName) })).toBeVisible({ timeout: 10_000 })
  await expect(page.getByRole('button', { name: new RegExp(`Rohstoff-${uid}`) })).toHaveCount(0)

  // Bestandteil auf 0 → zusammengesetzter Artikel gesperrt (Ausverkauft/disabled)
  await request.put(`/api/artikel/${roh.id}`, { headers: authHeader, data: { lagerstandMenge: 0 } })
  await page.reload()
  await page.getByPlaceholder(/Artikel suchen/).fill(wienerName)
  const tile = page.getByRole('button', { name: new RegExp(wienerName) })
  await expect(tile).toBeVisible({ timeout: 10_000 })
  await expect(tile).toBeDisabled()
})

/**
 * RKSV Monats- + Jahresbeleg-Journey: beide Spezialbelege auf der Belegseite
 * erstellen — werden signiert und in die Belegkette eingereiht.
 */
test('RKSV Monats-/Jahresbeleg: erstellen erzeugt signierte Belege', async ({ page, request }) => {
  const login = await ensureAuth(request)
  const token = login.token, mandantId = login.mandant.id, kasseId = login.kassen[0].id

  await page.addInitScript((d: { token: string; authJson: string; mandantId: string; kasseId: string }) => {
    localStorage.setItem('kassa:token', d.token)
    localStorage.setItem('kassa:auth', d.authJson)
    localStorage.setItem('kassa:mandantId', d.mandantId)
    localStorage.setItem('kassa:kasseId', d.kasseId)
  }, {
    token,
    authJson: JSON.stringify({ user: login.user, mandant: login.mandant, kassen: login.kassen }),
    mandantId,
    kasseId,
  })

  await page.goto('/belege')

  await page.getByRole('button', { name: 'Monatsbeleg erstellen' }).click()
  await expect(page.getByText(/Monatsbeleg #\d+ erstellt/)).toBeVisible({ timeout: 20_000 })
  await page.keyboard.press('Escape')  // Erstell-Dialog schließen

  await page.getByRole('button', { name: 'Jahresbeleg erstellen' }).click()
  await expect(page.getByText(/Jahresbeleg #\d+ erstellt/)).toBeVisible({ timeout: 20_000 })
})

/**
 * Kassenbuch-Journey: eine Bar-Einlage (50,00 €) über das Formular buchen und
 * prüfen, dass sie in der Buchungsliste erscheint. Deckt die nicht-umsatz-
 * bezogene Bargeldpflege ab.
 */
test('Kassenbuch: Einlage buchen erscheint in der Buchungsliste', async ({ page, request }) => {
  const login = await ensureAuth(request)
  const token = login.token, mandantId = login.mandant.id, kasseId = login.kassen[0].id

  await page.addInitScript((d: { token: string; authJson: string; mandantId: string; kasseId: string }) => {
    localStorage.setItem('kassa:token', d.token)
    localStorage.setItem('kassa:auth', d.authJson)
    localStorage.setItem('kassa:mandantId', d.mandantId)
    localStorage.setItem('kassa:kasseId', d.kasseId)
  }, {
    token,
    authJson: JSON.stringify({ user: login.user, mandant: login.mandant, kassen: login.kassen }),
    mandantId,
    kasseId,
  })

  await page.goto('/kassenbuch')
  await page.getByRole('button', { name: '+ Neue Buchung' }).click()
  // Einlage ist Standard-Art; Betrag setzen und buchen
  await page.getByPlaceholder('0,00').fill('50,00')
  await page.getByRole('button', { name: 'Einlage buchen' }).click()

  // Buchung erscheint (50,00 € Einlage) — Modal ist geschlossen
  await expect(page.getByText(/50,00/).first()).toBeVisible({ timeout: 10_000 })
})

/**
 * Gast-Bestellsystem-Journey: über die öffentliche Gast-API (kein Login, wie beim
 * QR-Scan am Tisch) eine Bestellung aufgeben und prüfen, dass daraus ein Tisch-Tab
 * (Kellner „Gast") auf der Tische-Seite entsteht. Deckt die Gast→Kasse-Integration ab.
 * Der Gast-Modus der Kasse muss dafür auf „Ohne Zahlung" (tab) stehen — „Aus" weist ab;
 * umgeschaltet wird über die Auswahl im Backoffice (Einstellungen → Kassen & Drucker → Details der Kasse).
 */
test('Gast-Bestellung: öffentliche Bestellung erzeugt einen Tisch-Tab', async ({ page, request }) => {
  const login = await ensureAuth(request)
  const token = login.token, mandantId = login.mandant.id, kasseId = login.kassen[0].id
  const authHeader = { Authorization: `Bearer ${token}` }

  // Kaffee-Artikel-ID holen (stammt aus dem Kassier-Test)
  const artikel = await (await request.get(`/api/artikel?mandantId=${mandantId}&nurAktive=true`, { headers: authHeader })).json()
  const kaffee = (artikel as { id: string; bezeichnung: string }[]).find(a => a.bezeichnung === 'Kaffee')!
  const gastBestellung = () => request.post('/api/gast/bestellung', {
    data: { kasseId, tischNummer: 'GAST-TISCH-9', positionen: [{ artikelId: kaffee.id, menge: 2 }] },
  })

  // Gast-Modus „aus" → die Kasse nimmt keine Gast-Bestellung an
  const aus = await request.patch(`/api/kassen/${kasseId}/drucker`, { headers: authHeader, data: { gastModus: 'aus' } })
  expect(aus.ok()).toBe(true)
  expect((await gastBestellung()).status()).toBe(403)

  await page.addInitScript((d: { token: string; authJson: string; mandantId: string; kasseId: string }) => {
    localStorage.setItem('kassa:token', d.token)
    localStorage.setItem('kassa:auth', d.authJson)
    localStorage.setItem('kassa:mandantId', d.mandantId)
    localStorage.setItem('kassa:kasseId', d.kasseId)
  }, {
    token,
    authJson: JSON.stringify({ user: login.user, mandant: login.mandant, kassen: login.kassen }),
    mandantId,
    kasseId,
  })

  // Backoffice: „Ohne Zahlung" wählen (Karte der ersten Kasse = kasseId); der Hinweis
  // wechselt erst, wenn die gespeicherte Konfiguration zurückkommt.
  await page.goto('/einstellungen?bereich=kassen')
  await page.getByTestId('kasse-zeile-E2E-KASSE-01').getByRole('button', { name: /^Details/ }).click()
  const modusAuswahl = page.getByLabel('Gast-Bestellung per Tisch-QR').first()
  await expect(modusAuswahl).toHaveValue('aus', { timeout: 10_000 })
  await modusAuswahl.selectOption('tab')
  await expect(page.getByText('Die Bestellung erscheint als offener Tisch').first()).toBeVisible()
  await expect(modusAuswahl).toHaveValue('tab')

  // Öffentliche Gast-Bestellung (ohne Auth — wie der QR-Gast)
  const best = await gastBestellung()
  expect(best.ok()).toBe(true)

  // Auf der Tische-Seite erscheint der Gast-Tab
  await page.goto('/tische')
  await expect(page.getByText('GAST-TISCH-9')).toBeVisible({ timeout: 10_000 })
  await expect(page.getByText('Gast').first()).toBeVisible()
})

/**
 * Kunde-auf-Beleg-Journey: in der Kasse einen Kunden auswählen (KundePicker) und
 * einen Kaffee bar verkaufen; der Kunden-Snapshot muss auf dem erzeugten Bon
 * erscheinen. Deckt Kundenzuordnung + Snapshot-auf-Beleg ab.
 */
test('Kunde auf Beleg: gewählter Kunde erscheint auf dem Bon', async ({ page, request }) => {
  const login = await ensureAuth(request)
  const token = login.token, mandantId = login.mandant.id, kasseId = login.kassen[0].id
  const authHeader = { Authorization: `Bearer ${token}` }

  await request.post('/api/kunden', { headers: authHeader, data: { nachname: 'E2E-Beleg-Kunde' } })

  await page.addInitScript((d: { token: string; authJson: string; mandantId: string; kasseId: string }) => {
    localStorage.setItem('kassa:token', d.token)
    localStorage.setItem('kassa:auth', d.authJson)
    localStorage.setItem('kassa:mandantId', d.mandantId)
    localStorage.setItem('kassa:kasseId', d.kasseId)
  }, {
    token,
    authJson: JSON.stringify({ user: login.user, mandant: login.mandant, kassen: login.kassen }),
    mandantId,
    kasseId,
  })

  await page.goto('/kasse')
  await (await artikelKachel(page, 'Kaffee')).click()

  // Kunde suchen + aus dem Dropdown wählen
  await page.getByPlaceholder('Kunde suchen…').fill('E2E-Beleg-Kunde')
  await page.getByRole('button', { name: /E2E-Beleg-Kunde/ }).click()

  // „Ausgabe wählen" ankreuzen → Bar-Zahlung öffnet den Beleg-Dialog (Bon zeigt den Kunden)
  await page.getByRole('checkbox', { name: /Ausgabe wählen/ }).check()
  await page.getByRole('button', { name: /^Bar \(/ }).click()

  // Der Bon-Dialog zeigt den Kunden
  await expect(page.getByText(/Beleg #\d+ erstellt/)).toBeVisible({ timeout: 20_000 })
  await expect(page.getByText('E2E-Beleg-Kunde').first()).toBeVisible()
})

/**
 * Modifikator-Lagerstand-via-Bonieren-Journey: eine lagergeführte Option (Bestand
 * 5) auf einem Tisch-Tab bonieren/speichern und prüfen, dass der Varianten-Bestand
 * auf 4 sinkt. Deckt die Lagerführung auf Modifikator-Ebene über den KORREKTEN
 * Pfad ab (Barzahlung zieht Modifikator-Bestand bewusst nicht ab — nur der
 * Tisch-Tab/Bonier-Pfad).
 */
test('Modifikator-Lagerstand: bonierte Option zieht den Varianten-Bestand ab', async ({ page, request }) => {
  const login = await ensureAuth(request)
  const token = login.token, mandantId = login.mandant.id, kasseId = login.kassen[0].id
  const authHeader = { Authorization: `Bearer ${token}` }

  const uid = `${Date.now()}`
  const artName = `BonArt-${uid}`
  const optName = `BonOpt-${uid}`

  const art = await (await request.post('/api/artikel', {
    headers: authHeader,
    data: { bezeichnung: artName, preisBruttoCent: 300, mwstSatz: 'normal' },
  })).json()
  const gruppe = await (await request.post('/api/modifikator-gruppen', {
    headers: authHeader,
    data: { name: `BonVar-${uid}`, typ: 'pflicht', maxAuswahl: 1, reihenfolge: 0 },
  })).json()
  await request.post(`/api/modifikator-gruppen/${gruppe.id}/modifikatoren`, {
    headers: authHeader,
    data: { name: optName, aufschlagCent: 0, reihenfolge: 0, lagerstandMenge: 5 },
  })
  await request.put(`/api/artikel/${art.id}/modifikator-gruppen`, {
    headers: authHeader,
    data: { gruppenIds: [gruppe.id] },
  })

  await page.addInitScript((d: { token: string; authJson: string; mandantId: string; kasseId: string }) => {
    localStorage.setItem('kassa:token', d.token)
    localStorage.setItem('kassa:auth', d.authJson)
    localStorage.setItem('kassa:mandantId', d.mandantId)
    localStorage.setItem('kassa:kasseId', d.kasseId)
  }, {
    token,
    authJson: JSON.stringify({ user: login.user, mandant: login.mandant, kassen: login.kassen }),
    mandantId,
    kasseId,
  })

  // Tisch öffnen
  await page.goto('/tische')
  await page.getByRole('button', { name: '+ Neuer Tisch' }).click()
  await page.getByPlaceholder('z. B. 1, Terrasse 3, Bar …').fill(`MOD-${uid}`)
  await page.getByRole('button', { name: 'Tisch öffnen' }).click()
  await expect(page.getByText('Laufende Bestellung')).toBeVisible({ timeout: 10_000 })

  // Artikel mit Pflicht-Option auf den Tab: Option wählen → hinzufügen
  await (await artikelKachel(page, new RegExp(artName))).click()
  await page.getByRole('button', { name: new RegExp(optName) }).click()
  await page.getByRole('button', { name: /Hinzufügen/ }).click()

  // Parken speichert die Positionen → Tisch-Tab-Service zieht den Modifikator-Bestand ab
  await page.getByRole('button', { name: 'Parken' }).click()

  // Varianten-Bestand ist von 5 auf 4 gesunken
  await expect.poll(async () => {
    try {
      const gruppen = await (await request.get('/api/modifikator-gruppen', { headers: authHeader })).json()
      const g = (gruppen as { id: string; modifikatoren: { name: string; lagerstandMenge: number | null }[] }[]).find(x => x.id === gruppe.id)
      return g?.modifikatoren.find(m => m.name === optName)?.lagerstandMenge
    } catch { return undefined }
  }, { timeout: 15_000 }).toBe(4)
})

/**
 * Reservierungs-Modul-Journey: das Modul „reservierungen" aktivieren und prüfen,
 * dass die (zuvor durch den hasModul-Bug dauerhaft gesperrte) Reservierungen-Seite
 * jetzt erreichbar ist. Verifiziert den Modul-Gating-Fix end-to-end.
 */
test('Reservierungs-Modul: nach Aktivierung ist die Reservierungen-Seite erreichbar', async ({ page, request }) => {
  const login = await ensureAuth(request)
  const token = login.token, mandantId = login.mandant.id, kasseId = login.kassen[0].id
  const authHeader = { Authorization: `Bearer ${token}` }

  // Modul „reservierungen" aktivieren (PATCH braucht alle Flags)
  const module = await (await request.get('/api/mandanten/module', { headers: authHeader })).json()
  const patch = await request.patch('/api/mandanten/module', {
    headers: authHeader,
    data: { ...module, modulReservierungenAktiv: true },
  })
  expect(patch.ok()).toBe(true)

  // Auth mit aktiviertem Modul injizieren (hasModul liest aus dem LocalStorage)
  await page.addInitScript((d: { token: string; authJson: string; mandantId: string; kasseId: string }) => {
    localStorage.setItem('kassa:token', d.token)
    localStorage.setItem('kassa:auth', d.authJson)
    localStorage.setItem('kassa:mandantId', d.mandantId)
    localStorage.setItem('kassa:kasseId', d.kasseId)
  }, {
    token,
    authJson: JSON.stringify({
      user: login.user,
      mandant: { ...login.mandant, modulReservierungenAktiv: true },
      kassen: login.kassen,
    }),
    mandantId,
    kasseId,
  })

  // Vor dem Fix wäre die Route gesperrt (Redirect); jetzt lädt die Seite
  await page.goto('/reservierungen')
  await expect(page.getByRole('heading', { name: 'Reservierungen' })).toBeVisible({ timeout: 10_000 })
})

/**
 * Angebot-Journey: Modul „angebote" aktivieren, ein Angebot per API seeden und
 * die komplexe Verwaltungs-UI durch den echten Browser prüfen — Liste, Detail,
 * Status-Wechsel (offen→angenommen), Lieferschein-Erzeugung und Sammelrechnung
 * (schließt die Lieferscheine ab). Deckt den letzten großen ungetesteten
 * Feature-Pfad ab. Druck-Popups (window.open) laufen im Hintergrund ins Leere
 * — die Query-Invalidierung passiert davor, daher irrelevant fürs Ergebnis.
 */
test('Angebot: Liste, Status-Wechsel, Lieferschein und Sammelrechnung durch die UI', async ({ page, request }) => {
  const login = await ensureAuth(request)
  const token = login.token, mandantId = login.mandant.id, kasseId = login.kassen[0].id
  const authHeader = { Authorization: `Bearer ${token}` }

  // Modul „angebote" aktivieren (default aus; PATCH braucht alle Flags)
  const module = await (await request.get('/api/mandanten/module', { headers: authHeader })).json()
  const patch = await request.patch('/api/mandanten/module', {
    headers: authHeader,
    data: { ...module, modulAngeboteAktiv: true },
  })
  expect(patch.ok()).toBe(true)

  // Angebot seeden: 2 × 50,00 = 100,00 € (Bezeichnung eindeutig pro Lauf)
  const bezeichnung = `Catering-Paket ${Date.now()}`
  const createRes = await request.post('/api/angebote', {
    headers: authHeader,
    data: {
      kasseId,
      positionen: [{ bezeichnung, menge: 2, einzelpreisBreutto: 5000, mwstSatz: 'normal' }],
      notiz: 'E2E-Angebot',
    },
  })
  expect(createRes.ok()).toBe(true)
  const angebot = await createRes.json()
  const nr = `A-${String(angebot.nummer).padStart(4, '0')}`

  // Auth mit aktiviertem Modul injizieren (hasModul liest aus dem LocalStorage)
  await page.addInitScript((d: { token: string; authJson: string; mandantId: string; kasseId: string }) => {
    localStorage.setItem('kassa:token', d.token)
    localStorage.setItem('kassa:auth', d.authJson)
    localStorage.setItem('kassa:mandantId', d.mandantId)
    localStorage.setItem('kassa:kasseId', d.kasseId)
  }, {
    token,
    authJson: JSON.stringify({
      user: login.user,
      mandant: { ...login.mandant, modulAngeboteAktiv: true },
      kassen: login.kassen,
    }),
    mandantId,
    kasseId,
  })

  // Liste: Angebot erscheint (verifiziert zugleich das Modul-Gating für angebote)
  await page.goto('/angebote')
  await expect(page.getByRole('heading', { name: 'Angebote' })).toBeVisible({ timeout: 10_000 })
  const zeile = page.locator('tr', { hasText: nr })
  await expect(zeile).toBeVisible()
  await expect(zeile).toContainText('100,00')

  // Detail öffnen
  await zeile.click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByText(bezeichnung)).toBeVisible()
  await expect(dialog.getByText('Angebotssumme')).toBeVisible()

  // Status offen → angenommen (Status ist offen → nur der Auswahl-Button trägt „Angenommen")
  await dialog.getByRole('button', { name: 'Angenommen', exact: true }).click()
  await dialog.getByRole('button', { name: /Status auf/ }).click()
  // Bestätigungsbutton verschwindet, sobald neuerStatus == angebot.status → Status übernommen
  await expect(dialog.getByRole('button', { name: /Status auf/ })).toHaveCount(0)

  // Lieferschein erzeugen → seit v0.7.134 öffnet der einheitliche Ausgabe-Dialog
  // (kein Zwangsdruck mehr); „Ohne Druck fortfahren" führt den Ablauf weiter.
  await dialog.getByRole('button', { name: '→ In Lieferschein übernehmen' }).click()
  await expect(page.getByText(/Lieferschein L-\d{4} ausgeben/)).toBeVisible({ timeout: 10_000 })
  await page.getByRole('button', { name: 'Ohne Druck fortfahren' }).click()
  await expect(dialog.getByText(/L-\d{4}/)).toBeVisible()

  // Sammelrechnung aus dem offenen Lieferschein → LS wird abgeschlossen, Button verschwindet
  await dialog.getByRole('button', { name: /Sammelrechnung aus/ }).click()
  await expect(page.getByText(/Rechnung SR-\d{4} ausgeben/)).toBeVisible({ timeout: 10_000 })
  await page.getByRole('button', { name: 'Ohne Druck fortfahren' }).click()
  await expect(dialog.getByText('Abgeschlossen')).toBeVisible()
  await expect(dialog.getByRole('button', { name: /Sammelrechnung aus/ })).toHaveCount(0)

  // Modal schließen (Escape) → Liste spiegelt den neuen Status
  await page.keyboard.press('Escape')
  await expect(page.locator('tr', { hasText: nr }).getByText('Angenommen')).toBeVisible()
})

/**
 * Reservierungs-Journey: eine Reservierung durch das echte Kalender-Modal anlegen
 * (nicht per API-Seed), im Wochengitter wiederfinden und den Status über das
 * Detail-Modal weiterschalten. Interne Reservierungen starten als „Bestätigt"
 * (nur Online-Buchungen sind „Anfrage"/wartend), daher bestätigt→erschienen.
 * Das Datum bleibt auf dem Formular-Default (heuteISO) — dieselbe Funktion baut
 * die Wochenspalten, daher liegt die Reservierung garantiert in der ersten
 * Spalte, unabhängig von der Zeitzone.
 */
test('Reservierung: Anlage über das Kalender-Modal, im Wochengitter + Status-Wechsel', async ({ page, request }) => {
  const login = await ensureAuth(request)
  const token = login.token, mandantId = login.mandant.id, kasseId = login.kassen[0].id
  const authHeader = { Authorization: `Bearer ${token}` }

  // Modul „reservierungen" aktivieren (default aus; PATCH braucht alle Flags)
  const module = await (await request.get('/api/mandanten/module', { headers: authHeader })).json()
  const patch = await request.patch('/api/mandanten/module', {
    headers: authHeader,
    data: { ...module, modulReservierungenAktiv: true },
  })
  expect(patch.ok()).toBe(true)

  // Auth mit aktiviertem Modul injizieren
  await page.addInitScript((d: { token: string; authJson: string; mandantId: string; kasseId: string }) => {
    localStorage.setItem('kassa:token', d.token)
    localStorage.setItem('kassa:auth', d.authJson)
    localStorage.setItem('kassa:mandantId', d.mandantId)
    localStorage.setItem('kassa:kasseId', d.kasseId)
  }, {
    token,
    authJson: JSON.stringify({
      user: login.user,
      mandant: { ...login.mandant, modulReservierungenAktiv: true },
      kassen: login.kassen,
    }),
    mandantId,
    kasseId,
  })

  await page.goto('/reservierungen')
  await expect(page.getByRole('heading', { name: 'Reservierungen' })).toBeVisible({ timeout: 10_000 })

  // Anlage über das echte Kalender-Modal (Datum-Default = heute)
  const name = `Reservierung E2E ${Date.now()}`
  await page.getByRole('button', { name: '+ Neu', exact: true }).click()
  const form = page.getByRole('dialog')
  await expect(form.getByText('Neue Reservierung')).toBeVisible()
  await form.locator('input[type="time"]').fill('19:45')
  await form.locator('input[type="number"]').fill('4')
  await form.getByPlaceholder('Mustermann').fill(name)
  await form.getByRole('button', { name: 'Anlegen' }).click()

  // Reservierung erscheint als Kachel im Wochengitter (Zeit + Name)
  const kachel = page.getByRole('button', { name: new RegExp(`19:45 .*${name}`) })
  await expect(kachel).toBeVisible({ timeout: 10_000 })

  // Detail öffnen: intern angelegte Reservierung startet als „Bestätigt" → auf „Erschienen" schalten
  await kachel.click()
  const detail = page.getByRole('dialog')
  await expect(detail.getByText('Bestätigt', { exact: true })).toBeVisible()
  await detail.getByRole('button', { name: /→ Erschienen/ }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)  // Modal schließt bei Erfolg

  // Erneut öffnen → Status ist jetzt persistent „Erschienen"
  await kachel.click()
  await expect(page.getByRole('dialog').getByText('Erschienen', { exact: true })).toBeVisible()
})

/**
 * Zeiterfassungs-Journey: Modul aktivieren, einen Mitarbeiter mit PIN anlegen und
 * über das echte PIN-Numpad ein- und wieder ausstempeln (die operative Signature-
 * Funktion), danach in der Übersicht wiederfinden. PIN & Name sind pro Lauf
 * eindeutig (aus Date.now()), damit Retries auf der geteilten DB nicht am PIN
 * eines Vorlaufs hängenbleiben. Der Stempel-Endpoint ist modul-gated
 * (zeiterfassung.service.ts:58) → Modul muss vorher aktiv sein.
 */
test('Zeiterfassung: über das PIN-Numpad ein- und ausstempeln + Übersicht', async ({ page, request }) => {
  const login = await ensureAuth(request)
  const token = login.token, mandantId = login.mandant.id, kasseId = login.kassen[0].id
  const authHeader = { Authorization: `Bearer ${token}` }

  // Modul „zeiterfassung" aktivieren (default aus; PATCH braucht alle Flags)
  const module = await (await request.get('/api/mandanten/module', { headers: authHeader })).json()
  const patch = await request.patch('/api/mandanten/module', {
    headers: authHeader,
    data: { ...module, modulZeiterfassungAktiv: true },
  })
  expect(patch.ok()).toBe(true)

  // Mitarbeiter mit PIN anlegen (PIN/Name pro Lauf eindeutig)
  const ts   = Date.now()
  const pin  = String(ts).slice(-4)
  const name = `Stempel Tester ${ts}`
  const userRes = await request.post('/api/users', {
    headers: authHeader,
    data: {
      name,
      email:          `stempel-${ts}@e2e.at`,
      passwort:       'e2e-passwort-123',
      rolle:          'kellner',
      berechtigungen: [],
      kassenIds:      [kasseId],
      pin,
    },
  })
  expect(userRes.ok()).toBe(true)

  // Auth mit aktiviertem Modul injizieren
  await page.addInitScript((d: { token: string; authJson: string; mandantId: string; kasseId: string }) => {
    localStorage.setItem('kassa:token', d.token)
    localStorage.setItem('kassa:auth', d.authJson)
    localStorage.setItem('kassa:mandantId', d.mandantId)
    localStorage.setItem('kassa:kasseId', d.kasseId)
  }, {
    token,
    authJson: JSON.stringify({
      user: login.user,
      mandant: { ...login.mandant, modulZeiterfassungAktiv: true },
      kassen: login.kassen,
    }),
    mandantId,
    kasseId,
  })

  await page.goto('/zeiterfassung')
  await expect(page.getByRole('heading', { name: 'Zeiterfassung' })).toBeVisible({ timeout: 10_000 })

  // PIN über das Numpad eintippen und bestätigen
  const stempeln = async () => {
    for (const ziffer of pin) await page.getByRole('button', { name: ziffer, exact: true }).click()
    await page.getByRole('button', { name: '✓', exact: true }).click()
  }

  // Einstempeln → Erfolgsmeldung
  await stempeln()
  await expect(page.getByText(/— Eingestempelt/)).toBeVisible()

  // Ausstempeln → Erfolgsmeldung
  await stempeln()
  await expect(page.getByText(/— Ausgestempelt/)).toBeVisible()

  // Übersicht: der Mitarbeiter mit erfasster Zeit erscheint
  await page.getByRole('button', { name: 'Übersicht' }).click()
  await expect(page.getByText(name)).toBeVisible()
})

/**
 * Modul-Verwaltung: die Module-Seite (/module) zeigt jetzt alle fünf Module —
 * inkl. Tischreservierungen und Personalzeiterfassung, die zuvor gar nicht
 * umschaltbar waren (MODULE_LISTE hatte nur 3, modulKey mappte den Rest falsch
 * auf mergeport). Die Journey belegt: (a) alle fünf Karten sind da, (b) das
 * Umschalten von Reservierungen bzw. Zeiterfassung wirkt jeweils NUR auf die
 * eigene Karte und lässt die mergeport-Karte unberührt — das fängt den
 * modulKey-Fehlmapping-Bug ab (mit Bug hätte ein Reservierungs-Klick mergeport
 * umgeschaltet) und beweist zugleich die Unabhängigkeit beider Module. Einseitig
 * (keine Navigationen) → race-frei gegenüber refetchOnWindowFocus. Die Route-
 * Erreichbarkeit je Modul deckt bereits die Reservierungs-Modul-/Zeiterfassungs-
 * Journey ab; hier geht es um das Umschalt-UI.
 */
test('Module: Tischreservierung und Zeiterfassung sind unabhängig zuschaltbar', async ({ page, request }) => {
  const login = await ensureAuth(request)
  const authHeader = { Authorization: `Bearer ${login.token}` }

  // Beide Module deterministisch aktivieren (unabhängig von vorherigen Journeys)
  const module = await (await request.get('/api/mandanten/module', { headers: authHeader })).json()
  await request.patch('/api/mandanten/module', {
    headers: authHeader,
    data: { ...module, modulReservierungenAktiv: true, modulZeiterfassungAktiv: true },
  })

  await page.addInitScript((d: { token: string; authJson: string; mandantId: string; kasseId: string }) => {
    localStorage.setItem('kassa:token', d.token)
    localStorage.setItem('kassa:auth', d.authJson)
    localStorage.setItem('kassa:mandantId', d.mandantId)
    localStorage.setItem('kassa:kasseId', d.kasseId)
  }, {
    token:     login.token,
    authJson:  JSON.stringify({ user: login.user, mandant: login.mandant, kassen: login.kassen }),
    mandantId: login.mandant.id,
    kasseId:   login.kassen[0].id,
  })

  await page.goto('/module')
  await expect(page.getByRole('heading', { name: 'Module' })).toBeVisible({ timeout: 10_000 })

  // Alle fünf Modul-Karten sind vorhanden (Reservierungen + Zeiterfassung fehlten vorher)
  for (const label of [
    'Gastro & Tischverwaltung', 'Tischreservierungen', 'Angebote & Lieferscheine',
    'Lieferservice-Integration', 'Personalzeiterfassung',
  ]) {
    await expect(page.getByText(label, { exact: true })).toBeVisible()
  }

  const sw = (modul: string) => page.getByTestId(`modul-karte-${modul}`).getByRole('switch')

  // Beide zeigen „an" (Zustand aus GET /module = DB); mergeport-Ausgangswert merken
  await expect(sw('reservierungen')).toHaveAttribute('aria-checked', 'true')
  await expect(sw('zeiterfassung')).toHaveAttribute('aria-checked', 'true')
  const mergeportVorher = await sw('mergeport').getAttribute('aria-checked')

  // Reservierungen ausschalten wirkt NUR auf die Reservierungen-Karte (mergeport unberührt)
  await sw('reservierungen').click()
  await expect(sw('reservierungen')).toHaveAttribute('aria-checked', 'false')
  await expect(sw('mergeport')).toHaveAttribute('aria-checked', mergeportVorher!)

  // Zeiterfassung ausschalten wirkt NUR auf die Zeiterfassung-Karte; Reservierungen bleibt aus (Unabhängigkeit)
  await sw('zeiterfassung').click()
  await expect(sw('zeiterfassung')).toHaveAttribute('aria-checked', 'false')
  await expect(sw('reservierungen')).toHaveAttribute('aria-checked', 'false')
  await expect(sw('mergeport')).toHaveAttribute('aria-checked', mergeportVorher!)
})

/**
 * Online-Reservierungs-Journey: die öffentliche Buchungsseite (/buchung?kasseId=…,
 * kein Login) durchspielen und intern als Anfrage wiederfinden. Ergänzt die interne
 * Reservierung (die als „Bestätigt" startet) um den Gast-Weg: Online-Buchungen
 * landen als quelle='online' / status='wartend' („Anfrage"). Voraussetzung
 * (buchung.route → erstelleOnlineReservierung): Kasse `onlineBuchungAktiv` UND
 * Mandant `modulReservierungenAktiv` — beide per API vorbereiten.
 */
test('Online-Reservierung: öffentliche Buchung landet intern als Anfrage', async ({ page, request }) => {
  const login = await ensureAuth(request)
  const token = login.token, mandantId = login.mandant.id, kasseId = login.kassen[0].id
  const authHeader = { Authorization: `Bearer ${token}` }

  // Modul + Online-Buchung an der Kasse aktivieren
  const module = await (await request.get('/api/mandanten/module', { headers: authHeader })).json()
  await request.patch('/api/mandanten/module', {
    headers: authHeader, data: { ...module, modulReservierungenAktiv: true },
  })
  const bok = await request.patch(`/api/kassen/${kasseId}/online-buchung`, {
    headers: authHeader, data: { aktiv: true },
  })
  expect(bok.ok()).toBe(true)

  // Auth mit aktivem Modul injizieren (für den internen Cross-Check; die öffentliche Seite ignoriert es)
  await page.addInitScript((d: { token: string; authJson: string; mandantId: string; kasseId: string }) => {
    localStorage.setItem('kassa:token', d.token)
    localStorage.setItem('kassa:auth', d.authJson)
    localStorage.setItem('kassa:mandantId', d.mandantId)
    localStorage.setItem('kassa:kasseId', d.kasseId)
  }, {
    token,
    authJson: JSON.stringify({
      user: login.user,
      mandant: { ...login.mandant, modulReservierungenAktiv: true },
      kassen: login.kassen,
    }),
    mandantId,
    kasseId,
  })

  // Öffentliche Buchungsseite (ohne Login) ausfüllen und absenden
  const name = `Online Gast ${Date.now()}`
  await page.goto(`/buchung?kasseId=${kasseId}`)
  await expect(page.getByText('Online-Tischreservierung')).toBeVisible({ timeout: 10_000 })
  await page.locator('input[type="time"]').fill('18:30')
  await page.locator('select').selectOption('3')
  await page.getByPlaceholder('Vor- und Nachname').fill(name)
  await page.getByRole('button', { name: /Reservierungsanfrage senden/ }).click()

  // Öffentliche Bestätigung
  await expect(page.getByText('Anfrage erhalten!')).toBeVisible()
  await expect(page.getByText(name)).toBeVisible()

  // Intern: erscheint im Wochengitter; Detail zeigt Status „Anfrage" + Online-Buchung
  await page.goto('/reservierungen')
  const kachel = page.getByRole('button', { name: new RegExp(`18:30 .*${name}`) })
  await expect(kachel).toBeVisible({ timeout: 10_000 })
  await kachel.click()
  const detail = page.getByRole('dialog')
  await expect(detail.getByText('Anfrage')).toBeVisible()
  await expect(detail.getByText('Online-Buchung')).toBeVisible()
})

/**
 * Dienstplan-Journey: eine Schicht über das echte Schicht-Modal eintragen und im
 * Wochenkalender wiederfinden. Der Dienstplan hängt am selben Modul wie die
 * Zeiterfassung (m="zeiterfassung"). Ein eigener Mitarbeiter mit eindeutigem
 * Namen wird angelegt, damit die Assertion nicht mit dem angemeldeten Admin
 * („E2E Admin" im Header) kollidiert. Datum bleibt Default (heute) → liegt in
 * der angezeigten Woche. Das Modal ist kein role=dialog (eigenes Overlay) →
 * über Überschrift „Neue Schicht" und die Felder angesprochen.
 */
test('Dienstplan: Schicht über das Modal eintragen erscheint im Wochenkalender', async ({ page, request }) => {
  const login = await ensureAuth(request)
  const token = login.token, mandantId = login.mandant.id, kasseId = login.kassen[0].id
  const authHeader = { Authorization: `Bearer ${token}` }

  // Zeiterfassungs-Modul aktivieren (gated /dienstplan) + Mitarbeiter mit eindeutigem Namen anlegen
  const module = await (await request.get('/api/mandanten/module', { headers: authHeader })).json()
  await request.patch('/api/mandanten/module', {
    headers: authHeader, data: { ...module, modulZeiterfassungAktiv: true },
  })
  const ts = Date.now()
  const mitarbeiter = `Dienst Planer ${ts}`
  const userRes = await request.post('/api/users', {
    headers: authHeader,
    data: {
      name: mitarbeiter, email: `dienst-${ts}@e2e.at`, passwort: 'e2e-passwort-123',
      rolle: 'kellner', berechtigungen: [], kassenIds: [kasseId],
    },
  })
  expect(userRes.ok()).toBe(true)

  await page.addInitScript((d: { token: string; authJson: string; mandantId: string; kasseId: string }) => {
    localStorage.setItem('kassa:token', d.token)
    localStorage.setItem('kassa:auth', d.authJson)
    localStorage.setItem('kassa:mandantId', d.mandantId)
    localStorage.setItem('kassa:kasseId', d.kasseId)
  }, {
    token,
    authJson: JSON.stringify({
      user: login.user,
      mandant: { ...login.mandant, modulZeiterfassungAktiv: true },
      kassen: login.kassen,
    }),
    mandantId,
    kasseId,
  })

  await page.goto('/dienstplan')
  await expect(page.getByRole('heading', { name: 'Dienstplan' })).toBeVisible({ timeout: 10_000 })

  // Schicht über das Modal eintragen (Datum-Default heute, Beginn/Ende 09:00–17:00).
  // BEWUSST OHNE selectOption: Der Mitarbeiter ist bereits vorausgewählt, der
  // Bediener tippt nur „Speichern". Genau dieser Pfad war kaputt — die Liste kommt
  // asynchron, der State blieb leer und es kam „Bitte alle Pflichtfelder ausfüllen",
  // obwohl das Feld sichtbar gefüllt war. Ein selectOption hier würde den Bug maskieren.
  await page.getByRole('button', { name: 'Schicht eintragen' }).click()
  await expect(page.getByText('Neue Schicht')).toBeVisible()
  await expect(page.getByRole('combobox').first()).not.toHaveValue('')
  await page.getByRole('button', { name: /Speichern/ }).click()

  // Kein Validierungs-Fehler, Schicht-Karte erscheint im Wochenkalender
  await expect(page.getByText('Bitte alle Pflichtfelder ausfüllen')).toHaveCount(0)
  await expect(page.getByText(/09:00.*17:00/)).toBeVisible({ timeout: 10_000 })
})

/**
 * Angebot-über-die-Kasse-Journey: der Erzeugungs-Weg, den die AngebotePage NICHT
 * bietet — Angebote entstehen über die Schnellkasse im Angebot-Modus. Modul
 * aktivieren → /kasse → auf „Angebot" umschalten (setzt Modus + leert den Korb,
 * daher ERST umschalten, DANN Artikel) → Artikel-Kachel in den Korb → „Angebot
 * erstellen" → Erfolgs-Modal „Angebot A-XXXX erstellt". Ergänzt die bestehende
 * Angebot-Verwaltungs-Journey (Liste/Status/Lieferschein) um die Anlage.
 */
test('Angebot über die Kasse: im Angebot-Modus aus dem Warenkorb erstellen', async ({ page, request }) => {
  const login = await ensureAuth(request)
  const token = login.token, mandantId = login.mandant.id, kasseId = login.kassen[0].id
  const authHeader = { Authorization: `Bearer ${token}` }

  // Modul aktivieren + Artikel mit eindeutigem Namen seeden
  const module = await (await request.get('/api/mandanten/module', { headers: authHeader })).json()
  await request.patch('/api/mandanten/module', {
    headers: authHeader, data: { ...module, modulAngeboteAktiv: true },
  })
  const ts  = Date.now()
  const art = `Beratungsleistung ${ts}`
  const kat = await (await request.post('/api/kategorien', {
    headers: authHeader, data: { name: `Dienstleistung ${ts}`, farbe: 'blau', reihenfolge: 0 },
  })).json()
  await request.post('/api/artikel', {
    headers: authHeader,
    data: { bezeichnung: art, preisBruttoCent: 5000, mwstSatz: 'normal', kategorieId: kat.id },
  })

  await page.addInitScript((d: { token: string; authJson: string; mandantId: string; kasseId: string }) => {
    localStorage.setItem('kassa:token', d.token)
    localStorage.setItem('kassa:auth', d.authJson)
    localStorage.setItem('kassa:mandantId', d.mandantId)
    localStorage.setItem('kassa:kasseId', d.kasseId)
  }, {
    token,
    authJson: JSON.stringify({
      user: login.user,
      mandant: { ...login.mandant, modulAngeboteAktiv: true },
      kassen: login.kassen,
    }),
    mandantId,
    kasseId,
  })

  await page.goto('/kasse')

  // Erst auf Angebot-Modus umschalten (leert den Korb), DANN Artikel hinzufügen
  await page.getByRole('button', { name: 'Angebot', exact: true }).click()
  await expect(page.getByText('Angebotssumme')).toBeVisible()
  await (await artikelKachel(page, art)).click()

  // Angebot aus dem Warenkorb erstellen → Erfolgs-Modal
  await page.getByRole('button', { name: 'Angebot erstellen' }).click()
  await expect(page.getByText(/Angebot A-\d+ erstellt/)).toBeVisible({ timeout: 15_000 })
})

/**
 * Tisch-Umbuchen-Journey: einen gebuchten (offenen) Tisch mit laufender Bestellung
 * auf einen anderen Tisch umbuchen. Das Feature existiert bereits vollständig
 * (Backend umbucheTab + PATCH /tisch-tabs/:id/tisch, Button „⇄ Tisch wechseln" im
 * Tab → UmbuchenModal); diese Journey verifiziert es end-to-end: Tisch öffnen →
 * Artikel speichern → „Tisch wechseln" → neuen Tisch eingeben → „Umbuchen" → die
 * Detailseite zeigt danach den neuen Tisch, die Bestellung bleibt erhalten.
 * gastro ist default aktiv → kein Modul-Setup nötig.
 */
test('Tisch umbuchen: gebuchten Tisch auf einen anderen Tisch verschieben', async ({ page, request }) => {
  const login = await ensureAuth(request)
  const token = login.token, mandantId = login.mandant.id, kasseId = login.kassen[0].id
  const authHeader = { Authorization: `Bearer ${token}` }

  // Artikel mit eindeutigem Namen seeden (für eine laufende Bestellung auf dem Tisch)
  const ts  = Date.now()
  const art = `Umbuch-Artikel ${ts}`
  const kat = await (await request.post('/api/kategorien', {
    headers: authHeader, data: { name: `Umbuch-Kat ${ts}`, farbe: 'gruen', reihenfolge: 0 },
  })).json()
  await request.post('/api/artikel', {
    headers: authHeader,
    data: { bezeichnung: art, preisBruttoCent: 300, mwstSatz: 'ermaessigt1', kategorieId: kat.id },
  })

  await page.addInitScript((d: { token: string; authJson: string; mandantId: string; kasseId: string }) => {
    localStorage.setItem('kassa:token', d.token)
    localStorage.setItem('kassa:auth', d.authJson)
    localStorage.setItem('kassa:mandantId', d.mandantId)
    localStorage.setItem('kassa:kasseId', d.kasseId)
  }, {
    token,
    authJson: JSON.stringify({ user: login.user, mandant: login.mandant, kassen: login.kassen }),
    mandantId,
    kasseId,
  })

  const tischAlt = `UMB-ALT-${ts}`
  const tischNeu = `UMB-NEU-${ts}`

  // Tisch öffnen (gebuchter Tisch) und eine Bestellung speichern
  await page.goto('/tische')
  await page.getByRole('button', { name: '+ Neuer Tisch' }).click()
  await page.getByPlaceholder(/Terrasse 3, Bar/).fill(tischAlt)
  await page.getByRole('button', { name: 'Tisch öffnen' }).click()
  await expect(page.getByRole('heading', { name: `Tisch ${tischAlt}` })).toBeVisible({ timeout: 10_000 })
  await (await artikelKachel(page, art)).click()
  await page.getByRole('button', { name: 'Parken' }).click()

  // Umbuchen: „Tisch wechseln" → neuen Tisch eingeben → „Umbuchen"
  await page.getByRole('button', { name: /Tisch wechseln/ }).click()
  await page.getByPlaceholder(/Terrasse 2/).fill(tischNeu)
  await page.getByRole('button', { name: 'Umbuchen', exact: true }).click()

  // Detailseite zeigt jetzt den neuen Tisch; die Bestellung ist erhalten
  await expect(page.getByRole('heading', { name: `Tisch ${tischNeu}` })).toBeVisible({ timeout: 10_000 })
  await expect(page.getByText(art).first()).toBeVisible()
})

/**
 * Tisch-Umbuchen aus der Übersicht: das Umbuchen direkt an der Tisch-Kachel in
 * der /tische-Liste (neuer „⇄"-Button je belegtem Tisch), ohne den Tab zu öffnen.
 * Tab per API seeden → /tische → „⇄" an der Kachel → neuen Tisch → „Umbuchen" →
 * Kachel zeigt den neuen Tisch, der alte ist weg. gastro ist default aktiv.
 */
test('Tisch umbuchen aus der Übersicht: direkt an der Kachel', async ({ page, request }) => {
  const login = await ensureAuth(request)
  const token = login.token, mandantId = login.mandant.id, kasseId = login.kassen[0].id
  const authHeader = { Authorization: `Bearer ${token}` }

  const ts       = Date.now()
  const tischAlt = `UEB-ALT-${ts}`
  const tischNeu = `UEB-NEU-${ts}`

  // Offenen Tisch per API seeden
  const tabRes = await request.post('/api/tisch-tabs', {
    headers: authHeader,
    data: { kasseId, tischNummer: tischAlt, kellner: 'Service' },
  })
  expect(tabRes.ok()).toBe(true)

  await page.addInitScript((d: { token: string; authJson: string; mandantId: string; kasseId: string }) => {
    localStorage.setItem('kassa:token', d.token)
    localStorage.setItem('kassa:auth', d.authJson)
    localStorage.setItem('kassa:mandantId', d.mandantId)
    localStorage.setItem('kassa:kasseId', d.kasseId)
  }, {
    token,
    authJson: JSON.stringify({ user: login.user, mandant: login.mandant, kassen: login.kassen }),
    mandantId,
    kasseId,
  })

  // Übersicht (Listen-Ansicht) → „⇄"-Button an der Kachel des gebuchten Tisches
  await page.goto('/tische')
  await page.getByRole('button', { name: `Tisch ${tischAlt} umbuchen` }).click()

  // Modal: neuen Tisch eingeben → Umbuchen
  await page.getByPlaceholder(/Terrasse 2/).fill(tischNeu)
  await page.getByRole('button', { name: 'Umbuchen', exact: true }).click()

  // Kachel zeigt jetzt den neuen Tisch; der alte ist verschwunden
  await expect(page.getByRole('button', { name: `Tisch ${tischNeu} umbuchen` })).toBeVisible({ timeout: 10_000 })
  await expect(page.getByText(tischAlt)).toHaveCount(0)
})

/**
 * Teil-Umbuchen aus der Übersicht: über den „✂"-Button an der Kachel einzelne
 * Artikel (Teilmenge) auf einen anderen Tisch verschieben (neu: verschiebePositionen,
 * lagerneutral). Journey: Tisch mit 2 Kaffee seeden → /tische → ✂ → „Artikel umbuchen"
 * → 1 Kaffee wählen + Ziel-Tisch → umbuchen → Quelle hat 1, Ziel (neu) hat 1 (per API).
 */
test('Teil-Umbuchen: einzelne Artikel aus der Übersicht auf einen anderen Tisch', async ({ page, request }) => {
  const login = await ensureAuth(request)
  const token = login.token, mandantId = login.mandant.id, kasseId = login.kassen[0].id
  const authHeader = { Authorization: `Bearer ${token}` }

  const kaffee = ((await (await request.get(`/api/artikel?mandantId=${mandantId}`, { headers: authHeader })).json()) as { id: string; bezeichnung: string }[])
    .find(a => a.bezeichnung === 'Kaffee')!
  const ts        = Date.now()
  const tischAlt  = `TEIL-A-${ts}`
  const tischZiel    = `TEIL-Z-${ts}`

  const tab = await (await request.post('/api/tisch-tabs', { headers: authHeader, data: { kasseId, tischNummer: tischAlt, kellner: 'Service' } })).json()
  await request.put(`/api/tisch-tabs/${tab.id}/positionen`, {
    headers: authHeader,
    data: { positionen: [{ artikelId: kaffee.id, bezeichnung: 'Kaffee', preisBruttoCent: 250, menge: 2 }] },
  })

  await page.addInitScript((d: { token: string; authJson: string; mandantId: string; kasseId: string }) => {
    localStorage.setItem('kassa:token', d.token)
    localStorage.setItem('kassa:auth', d.authJson)
    localStorage.setItem('kassa:mandantId', d.mandantId)
    localStorage.setItem('kassa:kasseId', d.kasseId)
  }, { token, authJson: JSON.stringify({ user: login.user, mandant: login.mandant, kassen: login.kassen }), mandantId, kasseId })

  await page.goto('/tische')
  await page.getByRole('button', { name: `Tisch ${tischAlt} teilen` }).click()
  await page.getByRole('button', { name: /Artikel umbuchen/ }).click()   // Aktions-Auswahl
  // 1 von 2 Kaffee wählen (+ einmal) + Ziel-Tisch, dann umbuchen
  await page.getByRole('button', { name: '+', exact: true }).click()
  await page.getByPlaceholder(/Terrasse 2/).fill(tischZiel)
  await page.getByRole('button', { name: /\d+ Artikel umbuchen/ }).click()

  // Quelle hat 1 Kaffee übrig, Ziel-Tisch (neu angelegt) hat 1 Kaffee
  await expect.poll(async () => {
    const tabs = await (await request.get(`/api/tisch-tabs?kasseId=${kasseId}`, { headers: authHeader })).json()
    const a = (tabs as { tischNummer: string; positionen: { menge: number }[] }[]).find(t => t.tischNummer === tischAlt)
    const z = (tabs as { tischNummer: string; positionen: { menge: number }[] }[]).find(t => t.tischNummer === tischZiel)
    return `${a?.positionen.reduce((n, p) => n + p.menge, 0)}/${z?.positionen.reduce((n, p) => n + p.menge, 0)}`
  }, { timeout: 10_000 }).toBe('1/1')
})

/**
 * Split-Direktbutton aus der Übersicht: „✂" → „Rechnung teilen" navigiert zum Tab
 * und öffnet direkt den Split-Dialog (Query-Param ?aktion=split).
 */
test('Split-Button aus der Übersicht öffnet den Teilen-Dialog am Tab', async ({ page, request }) => {
  const login = await ensureAuth(request)
  const token = login.token, mandantId = login.mandant.id, kasseId = login.kassen[0].id
  const authHeader = { Authorization: `Bearer ${token}` }

  const kaffee = ((await (await request.get(`/api/artikel?mandantId=${mandantId}`, { headers: authHeader })).json()) as { id: string; bezeichnung: string }[])
    .find(a => a.bezeichnung === 'Kaffee')!
  const tischNr = `SPLITBTN-${Date.now()}`
  const tab = await (await request.post('/api/tisch-tabs', { headers: authHeader, data: { kasseId, tischNummer: tischNr, kellner: 'Service' } })).json()
  await request.put(`/api/tisch-tabs/${tab.id}/positionen`, {
    headers: authHeader, data: { positionen: [{ artikelId: kaffee.id, bezeichnung: 'Kaffee', preisBruttoCent: 250, menge: 2 }] },
  })

  await page.addInitScript((d: { token: string; authJson: string; mandantId: string; kasseId: string }) => {
    localStorage.setItem('kassa:token', d.token)
    localStorage.setItem('kassa:auth', d.authJson)
    localStorage.setItem('kassa:mandantId', d.mandantId)
    localStorage.setItem('kassa:kasseId', d.kasseId)
  }, { token, authJson: JSON.stringify({ user: login.user, mandant: login.mandant, kassen: login.kassen }), mandantId, kasseId })

  await page.goto('/tische')
  await page.getByRole('button', { name: `Tisch ${tischNr} teilen` }).click()
  await page.getByRole('button', { name: /Rechnung teilen/ }).click()   // navigiert zum Tab mit ?aktion=split
  await expect(page.getByText(new RegExp(`Rechnung teilen — Tisch ${tischNr}`))).toBeVisible({ timeout: 10_000 })
})

/**
 * Gruppen-Zusammenführen: zwei getrennte Parteien/Gruppen an EINEM Tisch werden
 * zu einer zusammengeführt. Getrennte Gruppen (Tabs mit gleicher Tischnummer)
 * gab es schon; das Zusammenführen ist neu (POST /tisch-tabs/:id/zusammenfuehren,
 * verschmelzeTabs). Journey: zwei Tabs am selben Tisch mit je einer Bestellung
 * per API seeden → /tische → „Zusammenführen" → Ziel-Gruppe wählen → mergen →
 * es bleibt eine Gruppe mit der Summe beider (per API verifiziert).
 */
test('Gruppen zusammenführen: zwei Parteien an einem Tisch verschmelzen', async ({ page, request }) => {
  const login = await ensureAuth(request)
  const token = login.token, mandantId = login.mandant.id, kasseId = login.kassen[0].id
  const authHeader = { Authorization: `Bearer ${token}` }

  const ts    = Date.now()
  const tisch = `MERGE-${ts}`

  // Artikel (10,00 €) seeden
  const kat = await (await request.post('/api/kategorien', {
    headers: authHeader, data: { name: `Merge-Kat ${ts}`, farbe: 'rot', reihenfolge: 0 },
  })).json()
  const art = await (await request.post('/api/artikel', {
    headers: authHeader,
    data: { bezeichnung: `Merge-Artikel ${ts}`, preisBruttoCent: 1000, mwstSatz: 'normal', kategorieId: kat.id },
  })).json()
  const pos = (menge: number) => ([{ artikelId: art.id, bezeichnung: art.bezeichnung, preisBruttoCent: 1000, menge }])

  // Zwei Gruppen am selben Tisch: Partei A (1×) und Partei B (2×)
  const tabA = await (await request.post('/api/tisch-tabs', {
    headers: authHeader, data: { kasseId, tischNummer: tisch, kellner: 'Partei A' },
  })).json()
  await request.put(`/api/tisch-tabs/${tabA.id}/positionen`, { headers: authHeader, data: { positionen: pos(1) } })
  const tabB = await (await request.post('/api/tisch-tabs', {
    headers: authHeader, data: { kasseId, tischNummer: tisch, kellner: 'Partei B' },
  })).json()
  await request.put(`/api/tisch-tabs/${tabB.id}/positionen`, { headers: authHeader, data: { positionen: pos(2) } })

  await page.addInitScript((d: { token: string; authJson: string; mandantId: string; kasseId: string }) => {
    localStorage.setItem('kassa:token', d.token)
    localStorage.setItem('kassa:auth', d.authJson)
    localStorage.setItem('kassa:mandantId', d.mandantId)
    localStorage.setItem('kassa:kasseId', d.kasseId)
  }, {
    token,
    authJson: JSON.stringify({ user: login.user, mandant: login.mandant, kassen: login.kassen }),
    mandantId,
    kasseId,
  })

  // Übersicht: der Tisch zeigt zwei Gruppen → „Zusammenführen"
  await page.goto('/tische')
  await expect(page.getByText(`Tisch ${tisch}`)).toBeVisible({ timeout: 10_000 })
  await expect(page.getByText('2 Gruppen')).toBeVisible()
  await page.getByRole('button', { name: 'Zusammenführen' }).first().click()

  // Modal: beide Parteien werden angeboten → Ziel (Default = erste) → zusammenführen
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByText('Partei A')).toBeVisible()
  await expect(dialog.getByText('Partei B')).toBeVisible()
  await dialog.getByRole('button', { name: 'Zusammenführen' }).click()

  // Es bleibt genau eine offene Gruppe am Tisch, mit der Summe beider (30,00 €)
  await expect(page.getByText('2 Gruppen')).toHaveCount(0, { timeout: 10_000 })
  await expect.poll(async () => {
    const tabs = await (await request.get(`/api/tisch-tabs?kasseId=${kasseId}`, { headers: authHeader })).json()
    return (tabs as { tischNummer: string }[]).filter(t => t.tischNummer === tisch).length
  }).toBe(1)
  const tabs = await (await request.get(`/api/tisch-tabs?kasseId=${kasseId}`, { headers: authHeader })).json()
  const meine = (tabs as { tischNummer: string; summeGesamtCent: number }[]).filter(t => t.tischNummer === tisch)
  expect(meine[0]!.summeGesamtCent).toBe(3000)
})

/**
 * Tischplan-Ansicht: Umbuchen UND Zusammenführen auch aus dem grafischen Tischplan.
 * Ein Bereich + Tisch-Element werden per API angelegt, zwei Gruppen am Tisch
 * gebucht. In der Plan-Ansicht öffnet ein Klick auf das Tisch-Element den Aktions-
 * Dialog: „Gruppen zusammenführen" (bei 2+) und je Gruppe „Öffnen"/„Umbuchen".
 * Erst mergen (2→1, per API verifiziert), dann die verbleibende Gruppe umbuchen
 * (per API verifiziert). Tischname ohne „Plan", um Selektor-Kollision mit dem
 * Ansicht-Umschalter „⊞ Plan" zu vermeiden.
 */
test('Tischplan-Ansicht: Gruppen zusammenführen und umbuchen über den Plan', async ({ page, request }) => {
  const login = await ensureAuth(request)
  const token = login.token, mandantId = login.mandant.id, kasseId = login.kassen[0].id
  const authHeader = { Authorization: `Bearer ${token}` }

  const ts    = Date.now()
  const tisch = `TP-${ts}`
  const neu   = `TP-NEU-${ts}`

  // Tischplan: Bereich + Tisch-Element anlegen
  const bereich = await (await request.post('/api/tischplan/bereiche', {
    headers: authHeader, data: { kasseId, name: `Plan-Bereich ${ts}` },
  })).json()
  await request.post('/api/tischplan/elemente', {
    headers: authHeader,
    data: { kasseId, bereichId: bereich.id, bezeichnung: tisch, form: 'rechteck', x: 40, y: 40, breite: 16, hoehe: 14 },
  })

  // Zwei Gruppen am selben Tisch
  await request.post('/api/tisch-tabs', { headers: authHeader, data: { kasseId, tischNummer: tisch, kellner: 'Partei A' } })
  await request.post('/api/tisch-tabs', { headers: authHeader, data: { kasseId, tischNummer: tisch, kellner: 'Partei B' } })

  await page.addInitScript((d: { token: string; authJson: string; mandantId: string; kasseId: string }) => {
    localStorage.setItem('kassa:token', d.token)
    localStorage.setItem('kassa:auth', d.authJson)
    localStorage.setItem('kassa:mandantId', d.mandantId)
    localStorage.setItem('kassa:kasseId', d.kasseId)
  }, {
    token,
    authJson: JSON.stringify({ user: login.user, mandant: login.mandant, kassen: login.kassen }),
    mandantId,
    kasseId,
  })

  const offeneAmTisch = async (name: string) => {
    const tabs = await (await request.get(`/api/tisch-tabs?kasseId=${kasseId}`, { headers: authHeader })).json()
    return (tabs as { tischNummer: string }[]).filter(t => t.tischNummer === name).length
  }

  // In die Plan-Ansicht wechseln und das Tisch-Element öffnen
  await page.goto('/tische')
  await page.getByRole('button', { name: /Plan/ }).click()
  await page.getByRole('button', { name: new RegExp(tisch) }).click()

  // Aktions-Dialog: bei 2 Gruppen gibt es „Gruppen zusammenführen"
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('button', { name: 'Gruppen zusammenführen' })).toBeVisible()
  await dialog.getByRole('button', { name: 'Gruppen zusammenführen' }).click()

  // Merge-Modal: Ziel (Default) → zusammenführen → nur noch eine Gruppe am Tisch
  await page.getByRole('dialog').getByRole('button', { name: 'Zusammenführen', exact: true }).click()
  await expect.poll(() => offeneAmTisch(tisch)).toBe(1)

  // Frischer Plan (vermeidet Refetch-Race), Tisch erneut öffnen → „Umbuchen" der verbleibenden Gruppe
  await page.reload()
  await page.getByRole('button', { name: /Plan/ }).click()
  await page.getByRole('button', { name: new RegExp(tisch) }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Umbuchen' }).click()
  await page.getByPlaceholder(/Terrasse 2/).fill(neu)
  await page.getByRole('dialog').getByRole('button', { name: 'Umbuchen', exact: true }).click()

  // Der Tab liegt jetzt auf dem neuen Tisch, der alte Tisch ist leer
  await expect.poll(() => offeneAmTisch(neu)).toBe(1)
  await expect.poll(() => offeneAmTisch(tisch)).toBe(0)
})

/**
 * Happy Hour / Zeitpreise — pro Einzel-Artikel: zwei Artikel derselben Warengruppe
 * (Cola + Fanta, je 5,00 €), aber die −20%-Regel gilt NUR für Cola (artikelIds,
 * kategorieIds leer). Alle Wochentage 00:00–23:59, damit sie zur Testlaufzeit immer
 * greift. An der Kasse bekommt nur Cola den Rabatt (Badge + 4,00), Fanta bleibt bei
 * 5,00 → Warenkorb-Summe 9,00 (nicht 8,00) und genau EIN Happy-Hour-Badge.
 */
test('Happy Hour pro Artikel: Regel wirkt nur auf den gewählten Artikel', async ({ page, request }) => {
  const login = await ensureAuth(request)
  const token = login.token, mandantId = login.mandant.id, kasseId = login.kassen[0].id
  const authHeader = { Authorization: `Bearer ${token}` }

  const ts    = Date.now()
  const cola  = `HH-Cola ${ts}`
  const fanta = `HH-Fanta ${ts}`
  const name  = `Happy Hour ${ts}`

  // Eine Warengruppe, zwei Artikel (je 5,00 €)
  const kat = await (await request.post('/api/kategorien', {
    headers: authHeader, data: { name: `HH-Getränke ${ts}`, farbe: 'blau', reihenfolge: 0 },
  })).json()
  const colaArt = await (await request.post('/api/artikel', {
    headers: authHeader,
    data: { bezeichnung: cola, preisBruttoCent: 500, mwstSatz: 'normal', kategorieId: kat.id },
  })).json()
  await request.post('/api/artikel', {
    headers: authHeader,
    data: { bezeichnung: fanta, preisBruttoCent: 500, mwstSatz: 'normal', kategorieId: kat.id },
  })

  // Preisregel: −20 % NUR auf Cola (Einzel-Artikel), Warengruppe leer, immer aktiv.
  // Zwei Zeitfenster decken zusammen (fast) den ganzen Tag ab → zur Testlaufzeit
  // stets aktiv; prüft zugleich die Mehr-Zeitfenster-Logik end-to-end.
  const regelRes = await request.post('/api/preisregeln', {
    headers: authHeader,
    data: {
      name, aktiv: true, wochentage: [1, 2, 3, 4, 5, 6, 7], datumTage: [],
      zeitfenster: [{ von: '00:00', bis: '12:00' }, { von: '12:00', bis: '00:00' }],
      gueltigVon: null, gueltigBis: null,
      rabattProzent: 20, kategorieIds: [], artikelIds: [colaArt.id],
    },
  })
  expect(regelRes.ok()).toBe(true)

  await page.addInitScript((d: { token: string; authJson: string; mandantId: string; kasseId: string }) => {
    localStorage.setItem('kassa:token', d.token)
    localStorage.setItem('kassa:auth', d.authJson)
    localStorage.setItem('kassa:mandantId', d.mandantId)
    localStorage.setItem('kassa:kasseId', d.kasseId)
  }, {
    token,
    authJson: JSON.stringify({ user: login.user, mandant: login.mandant, kassen: login.kassen }),
    mandantId,
    kasseId,
  })

  // Verwaltungsseite: Regel + der gewählte Artikel im Geltungsbereich
  await page.goto('/preisregeln')
  await expect(page.getByRole('heading', { name: 'Aktionen' })).toBeVisible({ timeout: 10_000 })
  await expect(page.getByText(name)).toBeVisible()
  await expect(page.getByText(cola).first()).toBeVisible()

  // Kasse: Regeln laden lassen, dann beide Artikel hinzufügen
  await Promise.all([
    page.waitForResponse(r => r.url().includes('/api/preisregeln') && r.request().method() === 'GET'),
    page.goto('/kasse'),
  ])
  await (await artikelKachel(page, cola)).click()
  await expect(page.getByText(/Happy Hour.*20%/)).toBeVisible()
  await expect(page.getByText('4,00').first()).toBeVisible()

  await (await artikelKachel(page, fanta)).click()
  // Nur Cola hat einen Rabatt → genau ein Badge, Summe 9,00 (4 + 5), nicht 8,00
  await expect(page.getByText(/Happy Hour.*20%/)).toHaveCount(1)
  await expect(page.getByText('9,00').first()).toBeVisible()
})

/**
 * Seriennummern (Etappe 1): einen Artikel mit seriennummernAktiv anlegen, im
 * Wareneingang die Seriennummern erfassen (Pool 'verfügbar') und im Pool
 * wiederfinden. Der Wareneingang zeigt für solche Artikel einen „Seriennummern"-
 * Button statt eines Mengen-Feldes.
 */
test('Seriennummern: im Wareneingang erfassen landen im Pool', async ({ page, request }) => {
  const login = await ensureAuth(request)
  const token = login.token, mandantId = login.mandant.id, kasseId = login.kassen[0].id
  const authHeader = { Authorization: `Bearer ${token}` }

  const ts  = Date.now()
  const art = `Serial-Gerät ${ts}`
  const kat = await (await request.post('/api/kategorien', {
    headers: authHeader, data: { name: `Serial-Kat ${ts}`, farbe: 'lila', reihenfolge: 0 },
  })).json()
  const artikel = await (await request.post('/api/artikel', {
    headers: authHeader,
    data: { bezeichnung: art, preisBruttoCent: 9900, mwstSatz: 'normal', kategorieId: kat.id, seriennummernAktiv: true },
  })).json()

  await page.addInitScript((d: { token: string; authJson: string; mandantId: string; kasseId: string }) => {
    localStorage.setItem('kassa:token', d.token)
    localStorage.setItem('kassa:auth', d.authJson)
    localStorage.setItem('kassa:mandantId', d.mandantId)
    localStorage.setItem('kassa:kasseId', d.kasseId)
  }, {
    token,
    authJson: JSON.stringify({ user: login.user, mandant: login.mandant, kassen: login.kassen }),
    mandantId,
    kasseId,
  })

  // Wareneingang → „Seriennummern"-Button am serialisierten Artikel
  await page.goto('/wareneingang')
  const zeile = page.locator('tr', { hasText: art })
  await expect(zeile).toBeVisible({ timeout: 10_000 })
  await zeile.getByRole('button', { name: 'Seriennummern' }).click()

  // Modal: zwei Seriennummern erfassen
  const dialog = page.getByRole('dialog')
  await dialog.locator('textarea').fill(`SN-${ts}-A\nSN-${ts}-B`)
  await dialog.getByRole('button', { name: /Erfassen/ }).click()

  // Beide erscheinen im Pool als verfügbar
  await expect(dialog.getByText(`SN-${ts}-A`)).toBeVisible({ timeout: 10_000 })
  await expect(dialog.getByText(`SN-${ts}-B`)).toBeVisible()

  // Cross-Check per API: 2 verfügbare Seriennummern
  await expect.poll(async () => {
    const sns = await (await request.get(`/api/seriennummern?artikelId=${artikel.id}&status=verfuegbar`, { headers: authHeader })).json()
    return (sns as unknown[]).length
  }).toBe(2)
})

/**
 * Seriennummern (Etappe 2): beim Erstellen eines Lieferscheins aus einem Angebot
 * werden für die serialisierte Position konkrete Seriennummern aus dem Pool
 * gewählt. Ergebnis: die Serials sind 'verkauft' + am Lieferschein hinterlegt
 * (für den Aufdruck) und mit der Lieferschein-ID verknüpft.
 */
test('Seriennummern: Lieferschein weist Serials zu und markiert sie als verkauft', async ({ page, request }) => {
  const login = await ensureAuth(request)
  const token = login.token, mandantId = login.mandant.id, kasseId = login.kassen[0].id
  const authHeader = { Authorization: `Bearer ${token}` }

  // Modul angebote aktivieren
  const module = await (await request.get('/api/mandanten/module', { headers: authHeader })).json()
  await request.patch('/api/mandanten/module', { headers: authHeader, data: { ...module, modulAngeboteAktiv: true } })

  const ts  = Date.now()
  const art = `LS-Gerät ${ts}`
  const sn1 = `LS-${ts}-1`, sn2 = `LS-${ts}-2`

  // Serialisierten Artikel + 2 Seriennummern im Pool
  const kat = await (await request.post('/api/kategorien', {
    headers: authHeader, data: { name: `LS-Kat ${ts}`, farbe: 'lila', reihenfolge: 0 },
  })).json()
  const artikel = await (await request.post('/api/artikel', {
    headers: authHeader,
    data: { bezeichnung: art, preisBruttoCent: 9900, mwstSatz: 'normal', kategorieId: kat.id, seriennummernAktiv: true },
  })).json()
  await request.post('/api/seriennummern', { headers: authHeader, data: { artikelId: artikel.id, seriennummern: [sn1, sn2] } })

  // Angebot mit dieser Position (menge 2, mit artikelId für die Serial-Zuordnung)
  const angebot = await (await request.post('/api/angebote', {
    headers: authHeader,
    data: { kasseId, positionen: [{ bezeichnung: art, menge: 2, einzelpreisBreutto: 9900, mwstSatz: 'normal', artikelId: artikel.id }] },
  })).json()
  const nr = `A-${String(angebot.nummer).padStart(4, '0')}`

  await page.addInitScript((d: { token: string; authJson: string; mandantId: string; kasseId: string }) => {
    localStorage.setItem('kassa:token', d.token)
    localStorage.setItem('kassa:auth', d.authJson)
    localStorage.setItem('kassa:mandantId', d.mandantId)
    localStorage.setItem('kassa:kasseId', d.kasseId)
  }, {
    token,
    authJson: JSON.stringify({ user: login.user, mandant: { ...login.mandant, modulAngeboteAktiv: true }, kassen: login.kassen }),
    mandantId,
    kasseId,
  })

  // Angebot öffnen (Artikel-Query im Detail-Modal abwarten → serialisierte Position erkannt)
  await page.goto('/angebote')
  await Promise.all([
    page.waitForResponse(r => r.url().includes('/api/artikel') && r.request().method() === 'GET'),
    page.locator('tr', { hasText: nr }).click(),
  ])
  // „In Lieferschein übernehmen" → Serial-Auswahl-Modal
  await page.getByRole('button', { name: '→ In Lieferschein übernehmen' }).click()
  await expect(page.getByText('Seriennummern für den Lieferschein wählen')).toBeVisible({ timeout: 10_000 })

  // Beide Seriennummern wählen → Lieferschein erstellen → Ausgabe-Dialog wegklicken
  await page.getByRole('button', { name: sn1 }).click()
  await page.getByRole('button', { name: sn2 }).click()
  await page.getByRole('button', { name: 'Lieferschein erstellen' }).click()
  await page.getByRole('button', { name: 'Ohne Druck fortfahren' }).click()

  // Beide Serials sind jetzt verkauft und am Lieferschein hinterlegt
  await expect.poll(async () => {
    const sns = await (await request.get(`/api/seriennummern?artikelId=${artikel.id}&status=verkauft`, { headers: authHeader })).json()
    return (sns as unknown[]).length
  }).toBe(2)
  const ls = await (await request.get(`/api/lieferscheine?angebotId=${angebot.id}`, { headers: authHeader })).json()
  const serials = (ls as { positionen: { seriennummern?: string[] }[] }[])[0]!.positionen[0]!.seriennummern ?? []
  expect([...serials].sort()).toEqual([sn1, sn2].sort())
})

/**
 * Seriennummern-an-der-Kasse-Journey: einen serialisierten Artikel in den
 * Warenkorb, beim „Bon erstellen" zwingt die Kasse zur Seriennummern-Wahl aus
 * dem Pool. Beweist end-to-end: (a) das Modal erscheint, (b) der signierte Beleg
 * entsteht, (c) die gewählte Seriennummer steht auf der Beleg-Position (Aufdruck
 * auf der Rechnung) und ist im Pool als „verkauft" mit belegId markiert.
 */
test('Seriennummern: an der Kasse verkaufen druckt sie auf den Beleg und markiert den Pool', async ({ page, request }) => {
  const login = await ensureAuth(request)
  const token = login.token as string, kasseId = login.kassen[0].id as string, mandantId = login.mandant.id as string
  const authHeader = { Authorization: `Bearer ${token}` }

  const ts  = Date.now()
  const art = `Kassa-Gerät ${ts}`
  const sn  = `KS-${ts}-1`

  const kat = await (await request.post('/api/kategorien', {
    headers: authHeader, data: { name: `KS-Kat ${ts}`, farbe: 'gruen', reihenfolge: 0 },
  })).json()
  const artikel = await (await request.post('/api/artikel', {
    headers: authHeader,
    data: { bezeichnung: art, preisBruttoCent: 12300, mwstSatz: 'normal', kategorieId: kat.id, seriennummernAktiv: true },
  })).json()
  await request.post('/api/seriennummern', { headers: authHeader, data: { artikelId: artikel.id, seriennummern: [sn] } })

  await page.addInitScript((d: { token: string; authJson: string; mandantId: string; kasseId: string }) => {
    localStorage.setItem('kassa:token', d.token)
    localStorage.setItem('kassa:auth', d.authJson)
    localStorage.setItem('kassa:mandantId', d.mandantId)
    localStorage.setItem('kassa:kasseId', d.kasseId)
  }, { token, authJson: JSON.stringify({ user: login.user, mandant: login.mandant, kassen: login.kassen }), mandantId, kasseId })

  await page.goto('/kasse')

  // Serialisierten Artikel in den Warenkorb
  await (await artikelKachel(page, art)).click()

  // „Bar (…)" öffnet zuerst die Seriennummern-Wahl (statt direkt zu kassieren)
  await page.getByRole('button', { name: /^Bar \(/ }).click()
  await expect(page.getByText('Seriennummern für die Rechnung wählen')).toBeVisible({ timeout: 10_000 })

  // Seriennummer wählen → übernehmen & kassieren
  await page.getByRole('button', { name: sn }).click()
  await page.getByRole('button', { name: 'Übernehmen & kassieren' }).click()

  // Signierter Beleg entsteht
  await expect(page.getByText(/Beleg #\d+ erstellt/)).toBeVisible({ timeout: 20_000 })

  // Pool: Seriennummer verkauft + belegId gesetzt
  await expect.poll(async () => {
    const sns = await (await request.get(`/api/seriennummern?artikelId=${artikel.id}&status=verkauft`, { headers: authHeader })).json()
    return (sns as { belegId: string | null }[]).map(s => s.belegId).filter(Boolean).length
  }).toBe(1)

  // Aufdruck: die Seriennummer steht auf der Beleg-Position
  const belege = await (await request.get(`/api/belege?kasseId=${kasseId}&limit=500`, { headers: authHeader })).json()
  const treffer = (belege as { positionen: { seriennummern?: string[] }[] }[])
    .find(b => b.positionen.some(p => (p.seriennummern ?? []).includes(sn)))
  expect(treffer).toBeDefined()
})

/**
 * SB-Terminal-Journey (Etappe 2 — zentrale Kassa): Modul aktivieren, Terminal-
 * Sortiment freischalten, Demo-Bestellung über die öffentliche Terminal-API
 * aufgeben und an der /sb-bestellungen-Seite „bereit" + „abgeholt" quittieren.
 * Zusätzlich: der Einstellungen-Bereich „SB-Terminal" (Sortiment + Geräte-Links)
 * ist erreichbar.
 */
test('SB-Terminal: Bestellung erscheint an der Kassa und wird bereit/abgeholt quittiert', async ({ page, request }) => {
  const login = await ensureAuth(request)
  const token = login.token as string, kasseId = login.kassen[0].id as string, mandantId = login.mandant.id as string
  const authHeader = { Authorization: `Bearer ${token}` }

  // Modul aktivieren + Terminal-sichtbare Kategorie mit Artikel anlegen
  const module = await (await request.get('/api/mandanten/module', { headers: authHeader })).json()
  await request.patch('/api/mandanten/module', { headers: authHeader, data: { ...module, modulSbTerminalAktiv: true } })

  const ts  = Date.now()
  const art = `SB-Snack ${ts}`
  const kat = await (await request.post('/api/kategorien', {
    headers: authHeader, data: { name: `SB-Kat ${ts}`, farbe: 'orange', reihenfolge: 0, terminalSichtbar: true },
  })).json()
  const artikel = await (await request.post('/api/artikel', {
    headers: authHeader, data: { bezeichnung: art, preisBruttoCent: 990, mwstSatz: 'ermaessigt1', kategorieId: kat.id },
  })).json()

  // Demo-Bestellung über die öffentliche Terminal-API (Kasse ohne ZVT)
  const anlage = await (await request.post('/api/terminal/bestellung', {
    data: { kasseId, positionen: [{ artikelId: artikel.id, menge: 2 }] },
  })).json()
  expect(anlage.demoZahlung).toBe(true)
  const fertig = await (await request.post(`/api/terminal/bestellung/${anlage.id}/bestaetigen`)).json()
  expect(fertig.status).toBe('offen')
  const nummer = String(fertig.bestellNummer).padStart(4, '0')

  await page.addInitScript((d: { token: string; authJson: string; mandantId: string; kasseId: string }) => {
    localStorage.setItem('kassa:token', d.token)
    localStorage.setItem('kassa:auth', d.authJson)
    localStorage.setItem('kassa:mandantId', d.mandantId)
    localStorage.setItem('kassa:kasseId', d.kasseId)
  }, {
    token,
    authJson: JSON.stringify({ user: login.user, mandant: { ...login.mandant, modulSbTerminalAktiv: true }, kassen: login.kassen }),
    mandantId,
    kasseId,
  })

  // Kassa-Seite zeigt die Bestellung mit Nummer + Positionen
  await page.goto('/sb-bestellungen')
  await expect(page.getByText(nummer, { exact: true })).toBeVisible({ timeout: 10_000 })
  await expect(page.getByText(`2× ${art}`).first()).toBeVisible()

  // „Zur Abholung bereit" → Button verschwindet, Badge + „bereit seit" erscheinen
  await page.getByRole('button', { name: 'Zur Abholung bereit' }).click()
  await expect(page.getByRole('button', { name: 'Zur Abholung bereit' })).toBeHidden()
  await expect(page.getByText(/bereit seit \d+ min/)).toBeVisible()

  // „Abgeholt" → wandert in den Erledigt-Bereich
  await page.getByRole('button', { name: 'Abgeholt', exact: true }).click()
  await expect(page.getByText(/Erledigt heute \(\d+\)/)).toBeVisible()

  // Einstellungen-Bereich „SB-Terminal": Sortiment-Verwaltung + Geräte-Links sind da
  await page.goto('/einstellungen?bereich=terminal')
  await expect(page.getByRole('heading', { name: 'Terminal-Sortiment' })).toBeVisible({ timeout: 10_000 })
  await expect(page.getByRole('heading', { name: 'Geräte-Links' })).toBeVisible()
})

/**
 * Digitaler-Beleg-Journey: Kasse auf Belegmodus „beides" stellen, einen
 * Barzahlungsbeleg erzeugen und die ÖFFENTLICHE Beleg-Seite /beleg/:id OHNE
 * Login öffnen — sie muss den Beleg rendern (kein Redirect auf /login).
 */
test('Digitaler Beleg: öffentliche Beleg-Seite rendert den Beleg ohne Login', async ({ page, request }) => {
  const login = await ensureAuth(request)
  const token   = login.token as string
  const kasseId = login.kassen[0].id
  const authHeader = { Authorization: `Bearer ${token}` }

  // Belegausgabe „beides" (Papier + digitaler QR)
  const patch = await request.patch(`/api/kassen/${kasseId}/drucker`, {
    headers: authHeader, data: { belegModus: 'beides' },
  })
  expect(patch.ok()).toBeTruthy()

  // Barzahlungsbeleg via API erzeugen → dessen id ist der öffentliche Zugang
  const bon = await (await request.post('/api/belege/barzahlung', {
    headers: authHeader,
    data: {
      kasseId,
      positionen: [{ bezeichnung: 'Digital-Test', preisBruttoCent: 700, mwstSatz: 'normal', menge: 1 }],
      zahlung: { barCent: 700, karteCent: 0, sonstigeCent: 0 },
    },
  })).json()

  // Öffentliche Seite OHNE Auth öffnen — muss den Beleg zeigen (kein /login-Redirect)
  await page.goto(`/beleg/${bon.id}`)
  await expect(page).toHaveURL(new RegExp(`/beleg/${bon.id}$`))
  await expect(page.getByText('Gesamt')).toBeVisible({ timeout: 10_000 })
  await expect(page.getByText(/7,00/).first()).toBeVisible()
  await expect(page.getByRole('button', { name: /PDF speichern/ })).toBeVisible()
})

/**
 * Digital-Modus-Journey: Kasse auf belegModus 'digital', Bon erstellen → der
 * Beleg-Dialog zeigt „Akzeptiert" + „Nicht akzeptiert" (AT-Belegerteilungspflicht);
 * „Akzeptiert" schliesst den Dialog.
 */
test('Digitaler Beleg (digital): Dialog zeigt Akzeptiert/Nicht-akzeptiert, Akzeptiert schliesst', async ({ page, request }) => {
  const login = await ensureAuth(request)
  const token     = login.token as string
  const kasseId   = login.kassen[0].id as string
  const mandantId = login.mandant.id as string
  const authHeader = { Authorization: `Bearer ${token}` }

  await request.patch(`/api/kassen/${kasseId}/drucker`, { headers: authHeader, data: { belegModus: 'digital' } })

  const uid = `${Date.now()}`
  await request.post('/api/artikel', {
    headers: authHeader,
    data: { bezeichnung: `Digi-${uid}`, preisBruttoCent: 300, mwstSatz: 'normal' },
  })

  await page.addInitScript((d: { token: string; authJson: string; mandantId: string; kasseId: string }) => {
    localStorage.setItem('kassa:token', d.token)
    localStorage.setItem('kassa:auth', d.authJson)
    localStorage.setItem('kassa:mandantId', d.mandantId)
    localStorage.setItem('kassa:kasseId', d.kasseId)
  }, { token, authJson: JSON.stringify({ user: login.user, mandant: login.mandant, kassen: login.kassen }), mandantId, kasseId })

  await page.goto('/kasse')
  await (await artikelKachel(page, new RegExp(`Digi-${uid}`))).click()
  // Im Digital-Modus öffnet die Bar-Zahlung direkt den Foto-Beleg-Dialog
  await page.getByRole('button', { name: /^Bar \(/ }).click()

  await expect(page.getByText(/Beleg #\d+ erstellt/)).toBeVisible({ timeout: 20_000 })
  // Foto-Beleg: vollständiger Beleg am Bildschirm inkl. RKSV-QR — Gast fotografiert ab (kein Link-QR)
  await expect(page.getByText(/bitte abfotografieren/)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Akzeptiert', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: /Nicht akzeptiert/ })).toBeVisible()

  await page.getByRole('button', { name: 'Akzeptiert', exact: true }).click()
  await expect(page.getByText(/Beleg #\d+ erstellt/)).toHaveCount(0)
})

/**
 * Gänge-Steuerung (Modul): Gang-Wähler am Tisch, Artikel erben den aktiven Gang,
 * „Parken" hält Gang-Positionen zurück; „🔔 N. Gang abrufen" feuert Gang für Gang;
 * gesendete Positionen sind durchgestrichen und einzeln nachschickbar (↻).
 */
test('Gänge-Steuerung: Gänge buchen, nacheinander abrufen, durchgestrichen + nachschicken', async ({ page, request }) => {
  const login = await ensureAuth(request)
  const token = login.token, mandantId = login.mandant.id, kasseId = login.kassen[0].id
  const authHeader = { Authorization: `Bearer ${token}` }

  // Modul aktivieren (3 Gänge)
  await request.patch('/api/mandanten/module', {
    headers: authHeader, data: { modulGaengeAktiv: true, gaengeAnzahl: 3 },
  })

  // Artikel seeden
  const ts = Date.now()
  const vorspeise = `Gang-Suppe ${ts}`
  const hauptgang = `Gang-Steak ${ts}`
  const kat = await (await request.post('/api/kategorien', {
    headers: authHeader, data: { name: `Gang-Kat ${ts}`, farbe: 'rot', reihenfolge: 0 },
  })).json()
  await request.post('/api/artikel', {
    headers: authHeader, data: { bezeichnung: vorspeise, preisBruttoCent: 450, mwstSatz: 'ermaessigt1', kategorieId: kat.id },
  })
  await request.post('/api/artikel', {
    headers: authHeader, data: { bezeichnung: hauptgang, preisBruttoCent: 1890, mwstSatz: 'ermaessigt1', kategorieId: kat.id },
  })

  // Auth in den LocalStorage — Mandant mit aktivem Gänge-Modul (hasModul liest daraus)
  await page.addInitScript((d: { token: string; authJson: string; mandantId: string; kasseId: string }) => {
    localStorage.setItem('kassa:token', d.token)
    localStorage.setItem('kassa:auth', d.authJson)
    localStorage.setItem('kassa:mandantId', d.mandantId)
    localStorage.setItem('kassa:kasseId', d.kasseId)
  }, {
    token,
    authJson: JSON.stringify({
      user: login.user,
      mandant: { ...login.mandant, modulGaengeAktiv: true, gaengeAnzahl: 3 },
      kassen: login.kassen,
    }),
    mandantId,
    kasseId,
  })

  // Tisch öffnen
  const tisch = `GANG-${ts}`
  await page.goto('/tische')
  await page.getByRole('button', { name: '+ Neuer Tisch' }).click()
  await page.getByPlaceholder(/Terrasse 3, Bar/).fill(tisch)
  await page.getByRole('button', { name: 'Tisch öffnen' }).click()
  await expect(page.getByRole('heading', { name: `Tisch ${tisch}` })).toBeVisible({ timeout: 10_000 })

  // Gang-Wähler sichtbar (Sofort + 3 Gänge)
  await expect(page.getByRole('button', { name: 'Sofort', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: '3. Gang', exact: true })).toBeVisible()

  // 1. Gang wählen → Vorspeise buchen; 2. Gang wählen → Hauptgang buchen
  await page.getByRole('button', { name: '1. Gang', exact: true }).click()
  await (await artikelKachel(page, vorspeise)).click()
  await page.getByRole('button', { name: '2. Gang', exact: true }).click()
  await (await artikelKachel(page, hauptgang)).click()
  await page.getByRole('button', { name: 'Parken' }).click()

  // Beide Gang-Gruppen sichtbar, „1. Gang abrufen" bereit, nichts durchgestrichen
  await expect(page.getByRole('button', { name: /1\. Gang abrufen/ })).toBeVisible({ timeout: 10_000 })
  await expect(page.getByText(`1× ${vorspeise}`)).toBeVisible()
  await expect(page.getByText(`1× ${vorspeise}`)).not.toHaveClass(/line-through/)

  // Gang 1 abrufen → Vorspeise durchgestrichen + ↻ nachschickbar; Button zeigt Gang 2
  await page.getByRole('button', { name: /1\. Gang abrufen/ }).click()
  await expect(page.getByText(`1× ${vorspeise}`)).toHaveClass(/line-through/, { timeout: 10_000 })
  await expect(page.getByText(`1× ${hauptgang}`)).not.toHaveClass(/line-through/)
  await expect(page.getByRole('button', { name: /2\. Gang abrufen/ })).toBeVisible()

  // Einzelne Position nochmal schicken (↻) — kein Fehler, Zustand unverändert
  await page.getByRole('button', { name: '↻' }).first().click()
  await expect(page.getByText(`1× ${vorspeise}`)).toHaveClass(/line-through/)

  // Gang 2 abrufen → alles gesendet, kein Abruf-Button mehr
  await page.getByRole('button', { name: /2\. Gang abrufen/ }).click()
  await expect(page.getByText(`1× ${hauptgang}`)).toHaveClass(/line-through/, { timeout: 10_000 })
  await expect(page.getByRole('button', { name: /Gang abrufen/ })).toHaveCount(0)

  // Aufräumen: Modul wieder aus (andere Journeys unbeeinflusst)
  await request.patch('/api/mandanten/module', { headers: authHeader, data: { modulGaengeAktiv: false } })
})

})
