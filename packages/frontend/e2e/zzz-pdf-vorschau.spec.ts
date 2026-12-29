import { test, expect } from '@playwright/test'

/**
 * PDF-Vorschau (Berichte, Lagerstand, Bestellliste) unter den Sicherheitsregeln der Produktion: das selbst erzeugte
 * PDF muss in den Rahmen geladen werden dürfen. Braucht keine Anmeldung, nur die Regeln der ausgelieferten Seite.
 */
test('Selbst erzeugtes PDF darf im Rahmen angezeigt werden, fremde Seiten nicht', async ({ page }) => {
  await page.goto('/login')
  const gesperrt = await page.evaluate(async () => {
    const treffer: string[] = []
    document.addEventListener('securitypolicyviolation', e => treffer.push(`${e.effectiveDirective} ${e.blockedURI}`))
    for (const src of [URL.createObjectURL(new Blob(['%PDF-1.4'], { type: 'application/pdf' })), 'https://fremd.invalid/']) {
      const rahmen = document.createElement('iframe')
      rahmen.src = src
      document.body.append(rahmen)
    }
    for (let i = 0; i < 50 && treffer.length === 0; i++) await new Promise(r => setTimeout(r, 100))
    await new Promise(r => setTimeout(r, 300))
    return treffer
  })
  expect(gesperrt).toHaveLength(1)
  expect(gesperrt[0]).toContain('frame-src https://fremd.invalid')
})
