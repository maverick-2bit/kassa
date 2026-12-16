import type {
  LoginResponse,
  Artikel,
  Kategorie,
  TischTabResponse,
  TischTabErstellenInput,
  TabPosition,
  TabEreignis,
  BonierungInput,
  BonierungErgebnis,
  BonierZielFehler,
  BonierUmleitung,
  BonRueckmeldung,
  BonProblem,
  ModifikatorGruppe,
  TischTabBezahlenInput,
  ZvtConfig,
  ZvtJob,
  ZvtZahlungInput,
  KellnerTischwahl,
  KellnerModus,
  TischplanBereich,
  KasseArtikelLayout,
  SpracheBestellungErgebnis,
  GeraeteEinloesenAntwort,
} from '@kassa/shared'
import { getToken, clearAuth } from './auth'

let onUnauthorized: (() => void) | null = null
export function setOnUnauthorized(fn: () => void) { onUnauthorized = fn }

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    /** Maschinenlesbarer Fehlercode, z. B. 'freigabe_erforderlich'. */
    public code?: string,
    /** PIN-Bremse ('pin_gesperrt'): Restzeit der Sperre in Sekunden */
    public wartenSekunden?: number,
    /** 'pin_laenge': gültige PIN-Länge des Betriebs */
    public pinLaenge?: number,
  ) {
    super(message)
  }
}

/** Anmelde-Aufrufe: ein 401 heißt dort „PIN falsch", nicht „Sitzung abgelaufen". */
const ANMELDE_PFADE = ['/api/auth/pin-login', '/api/geraete/einloesen']

async function request<T>(method: string, path: string, body?: unknown, opt: { zeitlimitMs?: number } = {}): Promise<T> {
  const token = getToken()
  // Content-Type NUR bei tatsächlichem Body setzen. Sonst wirft Fastify bei
  // body-losen POST/DELETE FST_ERR_CTP_EMPTY_JSON_BODY → HTTP 400.
  const headers: Record<string, string> = {}
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  if (token) headers['Authorization'] = `Bearer ${token}`

  // Zeitlimit nur, wo angegeben (Bonieren): ein hängendes WLAN lässt fetch sonst minutenlang warten.
  // Bewusst nicht beim Bezahlen — ein abgebrochener, aber gebuchter Beleg würde zum doppelten Kassieren verleiten.
  const abbruch = new AbortController()
  const uhr = opt.zeitlimitMs ? setTimeout(() => abbruch.abort(), opt.zeitlimitMs) : null
  let res: Response
  try {
    res = await fetch(path, {
      method,
      headers,
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      signal: abbruch.signal,
    })
  } catch {
    throw new Error(abbruch.signal.aborted
      ? 'Die Kassa antwortet nicht (Netz zu langsam oder weg). Bitte erneut versuchen.'
      : 'Keine Verbindung zur Kassa — bitte erneut versuchen, sobald das Netz wieder da ist.')
  } finally {
    if (uhr) clearTimeout(uhr)
  }

  // Beim PIN-Login bedeutet 401 nur „PIN falsch" — früher löschte schon EIN
  // Tippfehler hier die Kassen-Zuordnung, und das Handy musste den Geräte-QR
  // neu scannen.
  // Auch ein abgelaufenes Token (JWT_EXPIRES_IN, Standard 8 h) löscht nur die ANMELDUNG: Die Zuordnung zur
  // Kassa (mandantId/kasseId) bleibt, das Handy fragt wieder nach der PIN. Mit gelöschter Zuordnung verlangte
  // jedes Handy nach einer Nacht den Geräte-QR neu — und wer ihn nicht zur Hand hatte, kam nicht mehr hinein.
  if (res.status === 401 && !ANMELDE_PFADE.includes(path)) {
    clearAuth()
    onUnauthorized?.()
    throw new Error('Sitzung abgelaufen')
  }
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    let msg = `HTTP ${res.status}`
    let code: string | undefined
    let wartenSekunden: number | undefined
    let pinLaenge: number | undefined
    try {
      const body = JSON.parse(text) as { fehler?: string; code?: string; wartenSekunden?: unknown; pinLaenge?: unknown }
      msg  = body.fehler ?? msg
      code = body.code
      if (typeof body.wartenSekunden === 'number') wartenSekunden = body.wartenSekunden
      if (typeof body.pinLaenge === 'number') pinLaenge = body.pinLaenge
    } catch { /* ignore */ }
    throw new ApiError(res.status, msg, code, wartenSekunden, pinLaenge)
  }
  return res.json() as Promise<T>
}

// ---------------------------------------------------------------------------
// Auth
// ---------------------------------------------------------------------------

export const authApi = {
  pinLogin: (input: { kasseId: string; pin: string; geraetToken?: string }) =>
    request<LoginResponse>('POST', '/api/auth/pin-login', input),
  /** Öffentlich: Code zur Gerätefreigabe einlösen (Kassen im Internet) */
  geraetFreigeben: (code: string) => request<GeraeteEinloesenAntwort>('POST', '/api/geraete/einloesen', { code }),
  /** Öffentlich: Ziffernzahl der PINs des Betriebs (4 oder 6) — fürs PIN-Feld vor dem Login */
  pinInfo:  (kasseId: string) =>
    request<{ pinLaenge: 4 | 6 }>('GET', `/api/auth/pin-info?kasseId=${encodeURIComponent(kasseId)}`),
}

// ---------------------------------------------------------------------------
// Installierte Version (Update-Hinweis)
// ---------------------------------------------------------------------------

export const systemApi = {
  /**
   * Öffentlich: installierte Version laut Backend — für den Update-Hinweis bei
   * dauerhaft offener Seite. Läuft über request(), damit ein angemeldetes Handy
   * mit seinem Token je Anmeldung zählt statt im gemeinsamen IP-Topf des
   * Rate-Limits (Docker Desktop: alle LAN-Geräte mit derselben Adresse).
   */
  health: () => request<{ version?: unknown }>('GET', '/api/health'),
}

// ---------------------------------------------------------------------------
// Kasse / Setup
// ---------------------------------------------------------------------------

export const kasseApi = {
  /**
   * Öffentliche Kassen-Auswahl fürs frische Gerät (VOR dem ersten Login).
   * Der alte Weg über GET /kassen war auth-geschützt — ohne Token 401, leere
   * Liste, totes PIN-Feld. (Der frühere getByUrl-Aufruf zeigte auf einen
   * Endpoint, den es im Backend nie gab — entfernt.)
   */
  list: (mandantId: string) =>
    request<{ id: string; bezeichnung: string }[]>('GET', `/api/kassen/auswahl?mandantId=${mandantId}`),
}

// ---------------------------------------------------------------------------
// Kellner-relevante Kassen-Konfiguration + Tischplan
// ---------------------------------------------------------------------------

/** Ausschnitt der pos-config, den die Kellner-App braucht. */
export interface KellnerKonfig {
  kellnerModus:          KellnerModus
  kellnerTischwahl:      KellnerTischwahl
  kellnerFavoritenAktiv: boolean
  /** Artikel je Zeile im Kachel-Raster — gemeinsame Einstellung mit der stationären Kasse */
  artikelProZeile:       number
  /** An dieser Kasse sichtbare Warengruppen (leer = alle) */
  sichtbareKategorieIds: string[]
  /** Artikelwahl öffnet mit den Favoriten (sofern hier aktiv) */
  startFavoriten:        boolean
  /** Sonst mit dieser Warengruppe (null = erste mit Artikeln) */
  startKategorieId:      string | null
  /** Direktverkauf (Theken-Modus): Optionen/Varianten abfragen — Warengruppe/Artikel können abweichen */
  optionenAbfrage:       boolean
}

/** Favoriten-Eintrag dieser Kasse; artikelId null = Platzhalter (graue Kachel). */
export interface KasseFavoritEintrag {
  artikelId: string | null
}

export const kellnerKonfigApi = {
  get: (kasseId: string) =>
    request<KellnerKonfig>('GET', `/api/kassen/${kasseId}/pos-config`),
  favoriten: (kasseId: string) =>
    request<{ eintraege: KasseFavoritEintrag[] }>('GET', `/api/kassen/${kasseId}/favoriten`),
  /** Eigene Artikel-Anordnung dieser Kasse je Warengruppe (leer = Standard); die Kellner-App nutzt Reihenfolge + Ausblenden */
  artikelLayouts: (kasseId: string) =>
    request<KasseArtikelLayout[]>('GET', `/api/kassen/${kasseId}/artikel-layouts`),
}

export const tischplanApi = {
  listeBereiche: (kasseId: string) =>
    request<TischplanBereich[]>('GET', `/api/tischplan/bereiche?kasseId=${kasseId}`),
}

// ---------------------------------------------------------------------------
// Artikel & Kategorien
// ---------------------------------------------------------------------------

export const artikelApi = {
  list: (mandantId: string) =>
    request<Artikel[]>('GET', `/api/artikel?mandantId=${mandantId}&nurAktive=true`),
}

export const kategorieApi = {
  list: (nurAktive = true) =>
    request<Kategorie[]>('GET', `/api/kategorien?nurAktive=${nurAktive}`),
}

export const modifikatorApi = {
  getGruppenFuerArtikel: (artikelId: string) =>
    request<ModifikatorGruppe[]>('GET', `/api/artikel/${artikelId}/modifikator-gruppen`),
}

// ---------------------------------------------------------------------------
// Sprachbestellung (optionales Modul): Text rein → Vorschläge raus. Bucht nichts.
// ---------------------------------------------------------------------------

export const spracheApi = {
  bestellung: (text: string) =>
    request<SpracheBestellungErgebnis>('POST', '/api/sprache/bestellung', { text }),
}

// ---------------------------------------------------------------------------
// Tisch-Tabs
// ---------------------------------------------------------------------------

export const tischTabApi = {
  list: (kasseId: string) =>
    request<TischTabResponse[]>('GET', `/api/tisch-tabs?kasseId=${kasseId}`),
  get: (id: string) =>
    request<TischTabResponse>('GET', `/api/tisch-tabs/${id}`),
  erstelle: (input: TischTabErstellenInput) =>
    request<TischTabResponse>('POST', '/api/tisch-tabs', input),
  aktualisierePositionen: (id: string, positionen: TabPosition[], freigabePin?: string) =>
    request<TabPositionenAntwort>('PUT', `/api/tisch-tabs/${id}/positionen`,
      { positionen, ...(freigabePin ? { freigabePin } : {}) }),
  bezahle: (id: string, input: TischTabBezahlenInput) =>
    request<{ tab: TischTabResponse; belegId: string }>('POST', `/api/tisch-tabs/${id}/bezahlen`, input),
  /**
   * Gänge-Steuerung: nächsten offenen Gang an die Küche/Schank feuern. `bon` steht NUR drin, wenn der Bon nicht
   * (überall) am vorgesehenen Gerät angekommen ist — der Server boniert hier selbst, die App sieht das
   * Bonierergebnis nie.
   */
  gangAbrufen: (id: string) =>
    request<{ tab: TischTabResponse; gang: number; bon?: BonRueckmeldung }>('POST', `/api/tisch-tabs/${id}/gang-abrufen`),
  /** Gänge-Steuerung: eine Position erneut schicken (Re-Print). Ohne Befund antwortet der Server leer (204), sonst mit `bon`. */
  positionNachschicken: (id: string, positionIndex: number) =>
    request<{ bon?: BonRueckmeldung } | null>('POST', `/api/tisch-tabs/${id}/position-nachschicken`, { positionIndex }),

  // ---- Tisch-Aktionen (wie am PC) ----
  /** Tisch komplett verwerfen: alle Positionen werden storniert (Storno-Bon an die Stationen). */
  verwerfe: (id: string, grund?: string, freigabePin?: string) =>
    request<TabPositionenAntwort>('POST', `/api/tisch-tabs/${id}/verwerfen`,
      { ...(grund ? { grund } : {}), ...(freigabePin ? { freigabePin } : {}) }),
  /** Tischnummer ändern (Tisch umbuchen) */
  umbucheTisch: (id: string, tischNummer: string) =>
    request<TischTabResponse>('PATCH', `/api/tisch-tabs/${id}/tisch`, { tischNummer }),
  /** Kellner/Partei des Tisches ändern */
  umbenenne: (id: string, kellner: string) =>
    request<TischTabResponse>('PATCH', `/api/tisch-tabs/${id}/kellner`, { kellner }),
  /** Andere offene Tische in diesen Tisch zusammenführen */
  zusammenfuehren: (zielId: string, quellTabIds: string[]) =>
    request<TischTabResponse>('POST', `/api/tisch-tabs/${zielId}/zusammenfuehren`, { quellTabIds }),
  /** Teilmenge der Positionen auf einen anderen Tisch verschieben (legt ihn bei Bedarf an) */
  verschiebePositionen: (id: string, input: { zielTischNummer: string; positionen: TabPosition[] }) =>
    request<{ quelle: TischTabResponse; ziel: TischTabResponse }>('POST', `/api/tisch-tabs/${id}/verschieben`, input),
  getVerlauf: (id: string) =>
    request<TabEreignis[]>('GET', `/api/tisch-tabs/${id}/verlauf`),
}

// ---------------------------------------------------------------------------
// Belegausgabe (digitaler Beleg / Ausweich-Druck)
// ---------------------------------------------------------------------------

export interface DruckerConfig {
  belegModus:    'drucken' | 'digital' | 'beides'
  belegBasisUrl: string | null
}

/**
 * Antwort des Positions-Updates. `stornoBon` steht NUR drin, wenn der
 * Korrekturbon nach einem Storno ein Ziel nicht erreicht hat — dann bereitet die
 * Station sonst weiter zu, ohne es zu wissen.
 */
export interface TabPositionenAntwort extends TischTabResponse {
  stornoBon?: {
    fehler:     BonierZielFehler[]
    positionen: Array<{ artikelId: string; menge: number }>
    /** Bestell-ID des Korrekturbons — beim Nachsenden wieder mitschicken (kein zweiter Bon an Stationen, die ihn schon haben) */
    bestellId?: string
  }
  /**
   * Korrekturbons, die ANGEKOMMEN sind, aber am Backup-Drucker statt am vorgesehenen Drucker liegen — kein
   * Fehlschlag (nichts nachzusenden), aber der Bon muss weitergegeben werden. Nur gesetzt, wenn es welche gibt;
   * `stornoBon` bleibt davon unberührt.
   */
  stornoUmleitungen?: BonierUmleitung[]
}

/** Beleg, dessen Bon nicht aus dem Drucker kam (und seither nicht nachgedruckt wurde). */
export interface DruckProblem {
  belegId:         string
  belegNummer:     number
  belegTyp:        string
  summeCent:       number
  fehlerText:      string | null
  druckerIp:       string
  zuletztVersucht: string
}

export const druckerApi = {
  get: (kasseId: string) =>
    request<DruckerConfig>('GET', `/api/kassen/${kasseId}/drucker`),
  /** „Nicht akzeptiert" → Rechnung auf den Kassa-Bondrucker erzwingen */
  druckenAusweich: (belegId: string) =>
    request<{ erfolgreich: boolean }>('POST', `/api/belege/${belegId}/drucken`, { ausweich: true }),
  druckprobleme: (kasseId: string) =>
    request<DruckProblem[]>('GET', `/api/kassen/${kasseId}/druckprobleme`),
  nachdrucken: (belegId: string) =>
    request<{ erfolgreich: boolean }>('POST', `/api/belege/${belegId}/drucken`, {}),
}

/** Öffentliche Beleg-Route (LAN-intern) — Datenquelle für den Foto-Beleg am Handy-Bildschirm */
export interface OeffentlicherBeleg {
  firmenname: string
  uid:        string
  beleg: {
    belegNummer:          number
    positionen:           { bezeichnung: string; menge: number; einzelpreisBreutto: number }[]
    gesamtbetragCent:     number
    maschinenlesbareCode: string
  }
}

export const oeffentlicherBelegApi = {
  get: (belegId: string) =>
    request<OeffentlicherBeleg>('GET', `/api/oeffentlich/beleg/${belegId}`),
}

// ---------------------------------------------------------------------------
// ZVT-Kartenterminal (Spiegel der Haupt-App-zvtApi)
// ---------------------------------------------------------------------------

export const zvtApi = {
  getConfig: (kasseId: string) =>
    request<ZvtConfig>('GET', `/api/kassen/${kasseId}/zvt`),
  starteZahlung: (input: ZvtZahlungInput) =>
    request<{ jobId: string }>('POST', '/api/zvt/zahlung', input),
  getJob: (jobId: string) =>
    request<ZvtJob>('GET', `/api/zvt/zahlung/${jobId}`),
  abbrechen: (jobId: string) =>
    request<ZvtJob>('POST', `/api/zvt/zahlung/${jobId}/abbrechen`),
}

// ---------------------------------------------------------------------------
// KDS-Nachrichten (Antwort vom Kellner an die Station)
// ---------------------------------------------------------------------------

export const kdsAntwortApi = {
  senden: (text: string, station: string) =>
    request<{ erfolgreich: boolean }>('POST', '/api/kds/antwort', { text, station }),
}

// ---------------------------------------------------------------------------
// Bonierung
// ---------------------------------------------------------------------------

export const bonierApi = {
  bonieren: (input: BonierungInput) =>
    // „Nochmal senden" ist sicher: dieselbe bestellId legt keine zweite Bestellung an
    request<BonierungErgebnis>('POST', '/api/bestellung/bonieren', input, { zeitlimitMs: 15_000 }),
}

/** Meldungen zu Bons, die der SERVER selbst ausgelöst hat (Direktverkauf-Beleg, Gast-, SB-Bestellung). */
export const bonProblemeApi = {
  liste:      (kasseId: string) =>
    request<BonProblem[]>('GET', `/api/kassen/${kasseId}/bon-probleme`),
  nochmal:    (id: string) =>
    request<{ problem: BonProblem | null }>('POST', `/api/bon-probleme/${id}/nochmal`),
  verstanden: (id: string) =>
    request<void>('POST', `/api/bon-probleme/${id}/verstanden`),
}
