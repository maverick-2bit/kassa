/**
 * Karte „Leitstand" (Einstellungen → System): Darstellung der Zustände (aktiv / nicht eingerichtet /
 * lädt bzw. Fehler), der Ergebnisse der Testmeldung und die Zeit-Helfer.
 *
 * Gerendert wird mit react-dom/server (ohne Browser); die Abfrage + der Admin-Check der Hülle
 * LeitstandKarte laufen im E2E (e2e/system-leitstand.spec.ts).
 */

import { describe, it, expect } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { LeitstandStatus, LeitstandTestErgebnis } from '@kassa/shared'
import { LeitstandAnzeige, datumUhrzeit, relativeZeit, vergangeneZeit } from './LeitstandKarte'

const JETZT = new Date('2026-10-06T12:00:00.000Z').getTime()
const vor = (sek: number) => new Date(JETZT - sek * 1000).toISOString()
const in_ = (sek: number) => new Date(JETZT + sek * 1000).toISOString()

const AKTIV: LeitstandStatus = {
  aktiv: true, urlHost: 'leitstand.example.at', intervallSekunden: 60,
  letzteErfolgreicheMeldungAm: vor(120), letzterFehler: null, naechsterVersuchAm: in_(45),
}
const NICHT_EINGERICHTET: LeitstandStatus = {
  aktiv: false, urlHost: null, intervallSekunden: null,
  letzteErfolgreicheMeldungAm: null, letzterFehler: null, naechsterVersuchAm: null,
}

function html(props: Partial<Parameters<typeof LeitstandAnzeige>[0]> = {}) {
  return renderToStaticMarkup(
    <LeitstandAnzeige status={AKTIV} laedt={false} fehler={false} jetzt={JETZT} {...props} />,
  )
}

describe('relativeZeit', () => {
  it.each([
    [vor(3),       'gerade eben'],
    [vor(35),      'vor 35 Sekunden'],
    [vor(120),     'vor 2 Minuten'],
    [vor(60 * 59), 'vor 59 Minuten'],
    [vor(3600),    'vor 1 Stunde'],
    [vor(3 * 3600), 'vor 3 Stunden'],
    [vor(86400),   'gestern'],
    [vor(3 * 86400), 'vor 3 Tagen'],
    [in_(3),       'gleich'],
    [in_(45),      'in 45 Sekunden'],
    [in_(180),     'in 3 Minuten'],
  ])('%s → %s', (iso, erwartet) => {
    expect(relativeZeit(iso, JETZT)).toBe(erwartet)
  })

  it('leer oder unlesbar → leer', () => {
    expect(relativeZeit(null, JETZT)).toBe('')
    expect(relativeZeit(undefined, JETZT)).toBe('')
    expect(relativeZeit('gestern', JETZT)).toBe('')
  })
})

describe('vergangeneZeit', () => {
  it('Vergangenes wie relativeZeit', () => {
    expect(vergangeneZeit(vor(3), JETZT)).toBe('gerade eben')
    expect(vergangeneZeit(vor(35), JETZT)).toBe('vor 35 Sekunden')
    expect(vergangeneZeit(vor(120), JETZT)).toBe('vor 2 Minuten')
  })

  it('Zukunft (Uhr des Geräts geht nach, Anzeige hinkt der Abfrage hinterher) → „gerade eben", nie „gleich" oder „in …"', () => {
    expect(vergangeneZeit(in_(3), JETZT)).toBe('gerade eben')
    expect(vergangeneZeit(in_(45), JETZT)).toBe('gerade eben')
    expect(vergangeneZeit(in_(3600), JETZT)).toBe('gerade eben')
  })

  it('leer oder unlesbar → leer', () => {
    expect(vergangeneZeit(null, JETZT)).toBe('')
    expect(vergangeneZeit(undefined, JETZT)).toBe('')
    expect(vergangeneZeit('gestern', JETZT)).toBe('')
  })
})

describe('datumUhrzeit', () => {
  it('ISO → TT.MM.JJJJ, HH:MM in Wiener Zeit', () => {
    expect(datumUhrzeit('2026-10-06T12:05:00.000Z')).toMatch(/^06\.10\.2026,? 14:05$/)
    expect(datumUhrzeit('2026-01-06T12:05:00.000Z')).toMatch(/^06\.01\.2026,? 13:05$/)
  })
  it('leer/ungültig → leer', () => {
    expect(datumUhrzeit(null)).toBe('')
    expect(datumUhrzeit('gestern')).toBe('')
  })
})

describe('LeitstandAnzeige — aktiv', () => {
  it('zeigt Zustand, Hostname, Intervall, letzte und nächste Meldung relativ, Erfolgszeile und den Knopf', () => {
    const h = html()
    expect(h).toContain('Aktiv')
    expect(h).not.toContain('Nicht eingerichtet')
    expect(h).toContain('leitstand.example.at')
    expect(h).toContain('alle 60 Sekunden')
    expect(h).toContain('vor 2 Minuten')
    expect(h).toContain('in 45 Sekunden')
    expect(h).toContain('Die letzte Meldung wurde angenommen')
    expect(h).toContain('>Testmeldung senden<')
    expect(h).not.toContain('fehlgeschlagen')
  })

  it('letzte Meldung „in der Zukunft" (Uhr des Geräts geht nach): „gerade eben" statt „gleich"; die nächste behält ihre Zukunftsform', () => {
    const h = html({ status: { ...AKTIV, letzteErfolgreicheMeldungAm: in_(5), naechsterVersuchAm: in_(65) } })
    expect(h).toMatch(/data-testid="leitstand-letzte"[^>]*>gerade eben</)
    expect(h).not.toMatch(/data-testid="leitstand-letzte"[^>]*>(gleich|in )/)
    expect(h).toContain('in 1 Minute')
  })

  it('der Zeitpunkt der letzten Meldung steht als Tooltip (Datum und Uhrzeit)', () => {
    expect(html()).toMatch(/title="\d{2}\.\d{2}\.\d{4},? \d{2}:\d{2}"/)
  })

  it('noch keine Meldung: „noch keine" und Hinweis auf die erste Meldung — weder Erfolg noch Fehler', () => {
    const h = html({ status: { ...AKTIV, letzteErfolgreicheMeldungAm: null, naechsterVersuchAm: in_(8) } })
    expect(h).toContain('noch keine')
    expect(h).toContain('Die erste Meldung folgt in Kürze')
    expect(h).toContain('gleich')
    expect(h).not.toContain('angenommen')
    expect(h).not.toContain('fehlgeschlagen')
  })

  it('letzter Fehler: rote Meldung mit dem Text, keine Erfolgszeile', () => {
    const h = html({ status: { ...AKTIV, letzteErfolgreicheMeldungAm: null, letzterFehler: 'Anmeldung abgelehnt (401) — Token falsch oder Box im Leitstand deaktiviert' } })
    expect(h).toContain('data-testid="leitstand-fehler"')
    expect(h).toContain('Die letzte Meldung ist fehlgeschlagen')
    expect(h).toContain('Anmeldung abgelehnt (401)')
    expect(h).not.toContain('Die letzte Meldung wurde angenommen')
    expect(h).toContain('Aktiv')                           // der Dienst läuft weiter, er kommt nur nicht durch
  })

  it('Fehler nach früherem Erfolg: beides sichtbar (Zeitpunkt der letzten guten Meldung + Fehler)', () => {
    const h = html({ status: { ...AKTIV, letzterFehler: 'Zeitüberschreitung (10 s)' } })
    expect(h).toContain('vor 2 Minuten')
    expect(h).toContain('Zeitüberschreitung (10 s)')
  })

  it('Knopf nutzt die Button-Klassen (Utility-Ebene gewinnt, keine Basisklassen-Falle)', () => {
    expect(html()).toMatch(/class="btn btn-md btn-secondary/)
  })

  it('läuft die Testmeldung, ist der Knopf gesperrt und zeigt die Sanduhr', () => {
    const h = html({ testLaeuft: true })
    expect(h).toMatch(/<button[^>]*disabled[^>]*>/)
    expect(h).toContain('animate-spin')
  })

  it('erwähnt den Datenschutz-Grundsatz, zeigt aber nie ein Token', () => {
    const h = html()
    expect(h).toContain('keine Umsätze')
    expect(h).not.toMatch(/Bearer|tok_/)
  })

  it('maskiert HTML in Hostname und Fehlertext (kein Einschleusen)', () => {
    const h = html({ status: { ...AKTIV, urlHost: '<img src=x onerror=alert(1)>', letzterFehler: '<script>alert(1)</script>' } })
    expect(h).not.toContain('<img')
    expect(h).not.toContain('<script')
    expect(h).toContain('&lt;img')
    expect(h).toContain('&lt;script&gt;')
  })
})

describe('LeitstandAnzeige — Ergebnis der Testmeldung', () => {
  const OK: LeitstandTestErgebnis = { ok: true, status: 200, dauerMs: 123, hinweise: ['Box Gasthof Mayr ist bekannt'], fehler: null }
  const FEHL: LeitstandTestErgebnis = { ok: false, status: 401, dauerMs: 98, hinweise: [], fehler: 'Anmeldung abgelehnt (401) — Token falsch' }
  const NETZ: LeitstandTestErgebnis = { ok: false, status: null, dauerMs: 10_003, hinweise: [], fehler: 'Zeitüberschreitung (10 s)' }

  it('Erfolg: grün, mit Status, Dauer und den Hinweisen des Servers', () => {
    const h = html({ testErgebnis: OK })
    expect(h).toContain('data-testid="leitstand-test-ergebnis"')
    expect(h).toContain('Testmeldung angenommen')
    expect(h).toContain('HTTP 200, 123 ms')
    expect(h).toContain('Box Gasthof Mayr ist bekannt')
    expect(h).toContain('bg-green-50')
  })

  it('Fehlschlag: rot, mit Status und Fehlertext', () => {
    const h = html({ testErgebnis: FEHL })
    expect(h).toContain('Testmeldung fehlgeschlagen')
    expect(h).toContain('HTTP 401, 98 ms')
    expect(h).toContain('Anmeldung abgelehnt (401)')
  })

  it('ohne Antwort (Netz, Zeitüberschreitung): nur die Dauer, kein „HTTP"', () => {
    const h = html({ testErgebnis: NETZ })
    expect(h).toContain('(10003 ms)')
    expect(h).not.toContain('HTTP null')
    expect(h).toContain('Zeitüberschreitung (10 s)')
  })

  it('der Ergebnisbereich meldet Änderungen dem Screenreader (role=status, aria-live)', () => {
    expect(html()).toMatch(/role="status"[^>]*aria-live="polite"|aria-live="polite"[^>]*role="status"/)
  })

  it('Hinweise des Servers werden maskiert', () => {
    const h = html({ testErgebnis: { ...OK, hinweise: ['<b>fett</b>'] } })
    expect(h).not.toContain('<b>fett')
    expect(h).toContain('&lt;b&gt;')
  })

  it('Testmeldung nicht abschickbar (z. B. 409): eigene Fehlermeldung', () => {
    const h = html({ testFehler: 'Der Leitstand ist auf dieser Kassa nicht eingerichtet' })
    expect(h).toContain('data-testid="leitstand-test-fehler"')
    expect(h).toContain('nicht eingerichtet')
  })

  it('ohne Ergebnis keine Ergebnis-Box', () => {
    expect(html()).not.toContain('leitstand-test-ergebnis')
    expect(html()).not.toContain('leitstand-test-fehler')
  })
})

describe('LeitstandAnzeige — nicht eingerichtet', () => {
  it('zeigt Zustand und die kurze Anleitung (Installer, leitstand.json, DEPLOYMENT.md)', () => {
    const h = html({ status: NICHT_EINGERICHTET })
    expect(h).toContain('Nicht eingerichtet')
    expect(h).not.toContain('>Aktiv<')
    expect(h).toContain('nicht eingerichtet')
    expect(h).toContain('Kassa-Setup')
    expect(h).toContain('leitstand.json')
    expect(h).toContain('ops/DEPLOYMENT.md')
    expect(h).toContain('Leitstand (Status-Meldung)')
  })

  it('zeigt weder Hostname noch Knopf noch Meldezeiten', () => {
    const h = html({ status: NICHT_EINGERICHTET })
    expect(h).not.toContain('Testmeldung senden')
    expect(h).not.toContain('Letzte Meldung')
    expect(h).not.toContain('Meldeintervall')
  })

  it('falsche Einstellung (z. B. http:// statt https://): der Grund steht dabei', () => {
    const h = html({ status: { ...NICHT_EINGERICHTET, urlHost: 'leitstand.example.at', letzterFehler: 'LEITSTAND_URL muss mit https:// beginnen' } })
    expect(h).toContain('Nicht eingerichtet')
    expect(h).toContain('data-testid="leitstand-konfig-fehler"')
    expect(h).toContain('LEITSTAND_URL muss mit https:// beginnen')
  })
})

describe('LeitstandAnzeige — Laden und Fehler', () => {
  it('lädt: Platzhalter, noch kein Zustand', () => {
    const h = html({ status: undefined, laedt: true })
    expect(h).toContain('wird geladen')
    expect(h).not.toContain('Aktiv')
    expect(h).not.toContain('Nicht eingerichtet')
  })

  it('Fehler beim Laden: Meldung statt falscher Zustandsanzeige', () => {
    const h = html({ status: undefined, fehler: true })
    expect(h).toContain('konnte nicht geladen werden')
    expect(h).not.toContain('Nicht eingerichtet')
    expect(h).not.toContain('Testmeldung senden')
  })
})

describe('LeitstandAnzeige — Darstellung', () => {
  it('verwendet die Design-Token (hell + dunkel), keine festen Hex-Farben', () => {
    for (const h of [html(), html({ status: NICHT_EINGERICHTET }), html({ status: { ...AKTIV, letzterFehler: 'x' } })]) {
      expect(h).toContain('bg-panel')
      expect(h).toContain('text-ink')
      expect(h).toContain('border-line')
      expect(h).toContain('dark:')
      expect(h).not.toMatch(/#[0-9a-fA-F]{3,6}/)
    }
  })

  it('Spalten und Texte können umbrechen (kein Überlaufen langer Hostnamen/Fehler)', () => {
    const h = html({ status: { ...AKTIV, urlHost: 'sehr-langer-hostname.example.at', letzterFehler: 'x'.repeat(300) } })
    expect(h).toContain('break-all')
    expect(h).toContain('break-words')
    expect(h).toContain('min-w-0')
  })
})
