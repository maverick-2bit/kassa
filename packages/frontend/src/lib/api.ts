import type { MahnungInput, Nummernkreise, RechnungsdatumAendern } from '@kassa/shared'
import type {
  AuthenticationResponseJSON, PublicKeyCredentialCreationOptionsJSON, PublicKeyCredentialRequestOptionsJSON, RegistrationResponseJSON,
} from '@simplewebauthn/browser'
import type { BonProblem } from '@kassa/shared'
import type {
  ErstPasswort,
  PasswortAendernAntwort,
  PasswortAendernInput,
  PasswortNeuInput,
  PasswortVergessenAntwort,
  UserAngelegt,
} from '@kassa/shared'
import type {
  LayoutBericht,
  LayoutExport,
  DienstplanSchichtInput,
  DienstplanSchichtResponse,
  DienstplanSchichtUpdate,
  WerbefolieInput,
  WerbefolieResponse,
  WerbefolieUpdate,
  AngebotInput,
  AngebotResponse,
  AngebotStatus,
  AngebotUpdate,
  AuftragInput,
  AuftragResponse,
  AuftragUpdate,
  BelegSucheTreffer,
  KundenauftragStatus,
  SeriennummerTreffer,
  LiferscheinInput,
  LiferscheinResponse,
  LiferscheinStatus,
  LiferscheinUpdate,
  WartungsvertragInput,
  WartungsvertragResponse,
  WartungsvertragStatus,
  WartungsvertragUpdate,
  WartungslaufResponse,
  WartungRechnungFaellig,
  SammelrechnungInput,
  GutscheinInput,
  GutscheinResponse,
  GutscheinStatus,
  GutscheinEinloesen,
  GutscheinBuchungResponse,
  GutscheinEinloesungResult,
  OffenerPostenInput,
  OffenerPostenResponse,
  OffenerPostenStatus,
  OffenerPostenZahlung,
  SammelrechnungResponse,
  SammelrechnungKorrektur,
  SammelrechnungStorno,
  SammelrechnungFreigabeErgebnis,
  PortalStatus,
  Kunde,
  KundeBelegVorschau,
  KundeInput,
  KundeUpdate,
  Bonierdrucker,
  BonierdruckerInput,
  BonierdruckerUpdate,
  PosKonfig,
  KasseFavoritEintrag,
  KasseArtikelLayout,
  KasseArtikelLayoutEintrag,
  StandardRasterEintrag,
  PosKonfigUpdate,
  Einrichtung,
  RoutingAenderung,
  ReihenfolgeUpdate,
  FavoritenReihenfolgeUpdate,
  LagerstandBulkInput,
  SbBestellung,
  SeeConfig,
  SeeConfigUpdate,
  KartenbrueckeStatus,
  SeeTestErgebnis,
  FiskalisierungVorpruefung,
  Seriennummer,
  Lagerbuchung,
  LagerAbgangInput,
  LagerKorrekturInput,
  LagerAnfangsbestandInput,
  LagerAnfangsbestandErgebnis,
  Wareneingang,
  WareneingangInput,
  WareneingangUpdate,
  TischplanBereich,
  TischplanBereichErstellen,
  TischplanBereichAktualisieren,
  TischplanElementErstellen,
  TischplanElementAktualisieren,
  TischplanElement,
  TabEreignis,
  Artikel,
  ArtikelInput,
  ArtikelUpdate,
  ArtikelGruppenZuweisung,
  OptionenImport,
  OptionenImportErgebnis,
  VarianteErledigt,
  VariantenAufloesen,
  VariantenAufloesenErgebnis,
  ArtikelBerichtResponse,
  WarengruppeBerichtResponse,
  StundenBerichtResponse,
  KellnerBerichtResponse,
  KassenVergleichResponse,
  KuechenBerichtResponse,
  BarzahlungsbelegInput,
  BerichtFilter,
  BerichtResponse,
  BelegResponse,
  BelegSeite,
  BelegSucheQuery,
  BonierungErgebnis,
  BonierungInput,
  JahresbelegInput,
  Kategorie,
  KategorieInput,
  KategorieUpdate,
  LoginInput,
  LoginResponse,
  Modifikator,
  ModifikatorGruppe,
  ModifikatorGruppeErstellen,
  ModifikatorGruppeAktualisieren,
  ModifikatorErstellen,
  ModifikatorAktualisieren,
  Preisregel,
  PreisregelInput,
  PreisregelUpdate,
  MonatsbelegInput,
  NullbelegInput,
  PinLoginInput,
  SetupInput,
  SetupResponse,
  Station,
  StornobelegInput,
  StornoLagerPosition,
  Tagesabschluss,
  TabPosition,
  TischTabBezahlenInput,
  TischTabErstellenInput,
  TischTabSplittenInput,
  TischTabResponse,
  BonierZielFehler,
  BonierUmleitung,
  BonRueckmeldung,
  User,
  UserCreateInput,
  UserUpdateInput,
  ZvtConfig,
  ZvtConfigUpdate,
  ZvtJob,
  ZvtZahlungInput,
  LieferbestellungResponse,
  LieferbestellungUpdate,
  MandantModule,
  MandantModuleUpdate,
  MandantStammdaten,
  MandantStammdatenUpdate,
  MandantFreigaben,
  MandantFreigabenUpdate,
  KasseBezeichnungUpdate,
  KasseListeItem,
  WeitereKasseInput,
  WeitereKasseResponse,
  KassenbuchBuchung,
  KassenbuchBuchungInput,
  KassenbuchResponse,
  Lieferant,
  LieferantInput,
  LieferantUpdate,
  ReservierungResponse,
  ReservierungInput,
  ReservierungUpdate,
  OnlineBuchungInfo,
  OnlineBuchungInput,
  ArbeitszeitResponse,
  ArbeitszeitInput,
  ArbeitszeitUpdate,
  StempelInput,
  StempelResponse,
  DruckerPool,
  DruckerPoolInput,
  DruckerPoolUpdate,
  SignaturSelbsttestErgebnis,
  TicketAdmin,
  TicketArt,
  TicketArtInput,
  TicketArtUpdate,
  TicketAusstellenAntwort,
  TicketAusstellenInput,
  TicketBand,
  TicketBaenderSetzen,
  TicketEventDetail,
  TicketEventInput,
  TicketEventUebersicht,
  TicketEventUpdate,
  EinlassGeraet,
  EinlassGeraetAngelegt,
  EinlassLogEintrag,
  TicketBestellungAdmin,
  TicketShopEinstellungen,
  TicketShopEinstellungenAntwort,
  MandantPinLaenge,
  MandantPinLaengeUpdate,
  TagesbeginnInput,
  TagesbeginnStand,
  PinInfo,
  GastModus,
  ArtikelSynonyme,
  ArtikelSynonymeErgebnis,
  NetzScanErgebnis,
  NetzScanVorschlag,
  GeraeteCodeAntwort,
  GeraeteCodeInput,
  GeraeteEinloesenAntwort,
  GeraeteListe,
} from '@kassa/shared'
import { getToken, handleUnauthorized } from './auth.js'

// ---------------------------------------------------------------------------
// Generischer Fetcher
// ---------------------------------------------------------------------------

/**
 * Keine Antwort vom Server: Netz weg, Flugmodus, hängendes WLAN (Zeitlimit). Bewusst KEIN ApiError — Aufrufer
 * unterscheiden daran „ohne Antwort" (vielleicht doch gebucht) von einer Ablehnung durch den Server.
 */
export class VerbindungsFehler extends Error {
  constructor(message: string) { super(message); this.name = 'VerbindungsFehler' }
}

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    /**
     * Maschinenlesbarer Fehlercode aus dem Body, falls die Route einen liefert
     * (z. B. 'freigabe_erforderlich') — daran erkennt die Oberfläche, dass sie
     * nachfragen muss, statt nur eine rote Meldung anzuzeigen.
     */
    public code?: string,
    /** PIN-Bremse ('pin_gesperrt'): Restzeit der Sperre in Sekunden */
    public wartenSekunden?: number,
    /** 'pin_laenge': gültige PIN-Länge des Betriebs */
    public pinLaenge?: number,
    /** Anmeldung: E-Mail + Passwort passen zu mehreren Betrieben — der Benutzer wählt einen */
    public mandantAuswahl?: Array<{ id: string; firmenname: string }>,
  ) {
    super(message)
  }
}

import type {
  Preisliste,
  PreislisteDetail,
  PreislisteFuerKunde,
  PreislisteInput,
  PreislistePreiseSetzen,
  PreislisteUpdate,
  EinkaufBestellstatus,
  EinkaufBestellung,
  EinkaufBestellungInput,
  EinkaufBestellungKurz,
  Bestellvorschlag,
  EinkaufBestellungUpdate,
} from '@kassa/shared'

async function request<T>(
  method: string, path: string, body?: unknown, zusatzHeader?: Record<string, string>,
  opt: { zeitlimitMs?: number } = {},
): Promise<T> {
  const token = getToken()
  // Content-Type NUR bei tatsächlichem Body setzen. Sonst wirft Fastify bei
  // body-losen POST/DELETE (Testdruck, Löschen …) FST_ERR_CTP_EMPTY_JSON_BODY
  // → HTTP 400 ("JSON angekündigt, aber leer").
  const headers: Record<string, string> = { ...zusatzHeader }
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  if (token) headers['Authorization'] = `Bearer ${token}`

  // Zeitlimit nur, wo es angegeben ist: ein hängendes WLAN lässt fetch sonst minutenlang warten
  const abbruch = opt.zeitlimitMs ? new AbortController() : null
  const uhr = abbruch ? setTimeout(() => abbruch.abort(), opt.zeitlimitMs) : null
  let res: Response
  try {
    res = await fetch(path, {
      method,
      headers,
      ...(body !== undefined && { body: JSON.stringify(body) }),
      ...(abbruch && { signal: abbruch.signal }),
    })
  } catch {
    throw new VerbindungsFehler(abbruch?.signal.aborted
      ? 'Die Kassa antwortet nicht (Netz zu langsam oder weg). Bitte erneut versuchen.'
      : 'Keine Verbindung zur Kassa — das geht erst wieder, wenn das Netz zurück ist.')
  } finally {
    if (uhr) clearTimeout(uhr)
  }

  if (res.status === 401) {
    handleUnauthorized()
  }

  const text = await res.text()
  const data = text ? (JSON.parse(text) as unknown) : null

  if (!res.ok) {
    const fehler = (data as { fehler?: unknown })?.fehler
    const message = typeof fehler === 'string'
      ? fehler
      : Array.isArray(fehler) ? JSON.stringify(fehler) : `HTTP ${res.status}`
    const { code, wartenSekunden, pinLaenge, mandantAuswahl } = (data ?? {}) as {
      code?: unknown; wartenSekunden?: unknown; pinLaenge?: unknown; mandantAuswahl?: unknown
    }
    throw new ApiError(
      res.status,
      message,
      typeof code === 'string' ? code : undefined,
      typeof wartenSekunden === 'number' ? wartenSekunden : undefined,
      typeof pinLaenge === 'number' ? pinLaenge : undefined,
      Array.isArray(mandantAuswahl) ? mandantAuswahl as Array<{ id: string; firmenname: string }> : undefined,
    )
  }
  return data as T
}

// ---------------------------------------------------------------------------
// System / In-App-Update
// ---------------------------------------------------------------------------

export interface SystemUpdateStatus {
  status:   'idle' | 'angefordert' | 'laeuft' | 'fertig' | 'fehler'
  schritt?: string
  fehler?:  string | null
  version?: string | null
  zeit?:    string
}

export interface SystemStatus {
  installiert:       string
  neueste:           string | null
  updateVerfuegbar:  boolean
  updaterVerfuegbar: boolean
  update:            SystemUpdateStatus
  /** Ist der angemeldete Benutzer der Betreiber der Installation? (DB-Sicherung, Systemwerte, weitere Mandanten) */
  istBetreiber:      boolean
}

/** Fernwartungs-Anbindung dieser Kasse (TeamViewer Host auf dem Kassen-PC) — vom Installer geschrieben */
export interface FernwartungStatus {
  eingerichtet:  boolean
  anbieter:      string | null
  id:            string | null
  alias:         string | null
  gruppe:        string | null
  /** ISO-8601 */
  installiertAm: string | null
}

export const systemApi = {
  /** frisch=true umgeht Server- und CDN-Cache — für den manuellen Prüf-Knopf. */
  status:    (frisch = false) => request<SystemStatus>('GET', `/api/system/status${frisch ? '?frisch=1' : ''}`),
  /** Löst das Update aus (jeder Admin). Body-los — der Updater-Dienst holt das Signal ab. */
  ausloesen: () => request<{ angefordert: boolean }>('POST', '/api/system/update'),
  /** LAN-IPv4s des Servers; im Docker-Betrieb ehrlich leer (imContainer=true). */
  netzwerk:  () => request<{ ips: string[]; imContainer?: boolean }>('GET', '/api/system/netzwerk'),
  /** Fernwartungs-Status (nur Admin): TeamViewer-ID, Gerätename, Gruppe — rein lesend. */
  fernwartung: () => request<FernwartungStatus>('GET', '/api/system/fernwartung'),
  /** Verbindung zum Serviceportal (nur Betreiber): aktiv?, letzter Kontakt, letzter Fehler — nie das Token. */
  portal: () => request<PortalStatus>('GET', '/api/system/portal'),
}

export const mandantUebergabeApi = {
  /** Eigenen Mandanten als verschlüsselte Datei (.kuep) herunterladen (Admin). */
  status: () => request<{ gesperrt: boolean }>('GET', '/api/mandant-uebergabe/status'),
  sperreAufheben: () => request<{ gesperrt: boolean }>('POST', '/api/mandant-uebergabe/sperre-aufheben'),
  exportieren: async (passwort: string, sperren: boolean): Promise<string> => {
    const token = getToken()
    const res = await fetch('/api/mandant-uebergabe/export', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: token ? `Bearer ${token}` : '' },
      body: JSON.stringify({ passwort, sperren }),
    })
    if (res.status === 401) { handleUnauthorized(); throw new ApiError(401, 'Nicht angemeldet') }
    if (!res.ok) {
      const data = (await res.json().catch(() => null)) as { fehler?: unknown } | null
      throw new ApiError(res.status, typeof data?.fehler === 'string' ? data.fehler : `HTTP ${res.status}`)
    }
    const name = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') ?? '')?.[1] ?? 'kassa-mandant.kuep'
    const url  = URL.createObjectURL(await res.blob())
    const a    = document.createElement('a')
    a.href = url; a.download = name
    document.body.appendChild(a); a.click(); document.body.removeChild(a)
    URL.revokeObjectURL(url)
    return name
  },
  /** Datei als zusätzlichen Mandanten einspielen (Admin). */
  importieren: async (datei: File, passwort: string) => {
    const bytes = new Uint8Array(await datei.arrayBuffer())
    let binaer = ''
    for (let i = 0; i < bytes.length; i += 0x8000) binaer += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
    return request<{ name: string; tabellen: number; zeilen: number }>('POST', '/api/mandant-uebergabe/import', { passwort, datei: btoa(binaer) })
  },
}

/** Gerätefreigabe (Kassen im Internet) — auf Kassen vor Ort meldet die Liste aktiv=false */
export const geraeteApi = {
  liste:     () => request<GeraeteListe>('GET', '/api/geraete'),
  code:      (input: GeraeteCodeInput) => request<GeraeteCodeAntwort>('POST', '/api/geraete/code', input),
  sperren:   (id: string) => request<{ erfolgreich: boolean }>('POST', `/api/geraete/${id}/sperren`),
  /** Öffentlich: am neuen Gerät, vor der Anmeldung */
  einloesen: (code: string) => request<GeraeteEinloesenAntwort>('POST', '/api/geraete/einloesen', { code }),
  // Geräte-Schlüssel (Windows Hello …) — Ablauf in lib/geraeteSchluessel.ts
  schluesselOptionen:  () => request<PublicKeyCredentialCreationOptionsJSON>('POST', '/api/geraete/schluessel/optionen'),
  schluesselSpeichern: (antwort: RegistrationResponseJSON) => request<{ erfolgreich: boolean }>('POST', '/api/geraete/schluessel', antwort),
  /** Öffentlich, wie einloesen */
  ausweisenOptionen:   () => request<PublicKeyCredentialRequestOptionsJSON>('POST', '/api/geraete/schluessel/ausweisen-optionen'),
  ausweisen:           (antwort: AuthenticationResponseJSON) => request<GeraeteEinloesenAntwort>('POST', '/api/geraete/schluessel/ausweisen', antwort),
}

export const kdsGeraetApi = {
  /** Langlebiger Geräte-Token für KDS-Bildschirme (nur Admin) — wandert in den Geräte-QR. */
  token: () => request<{ token: string }>('POST', '/api/kds/geraete-token'),
  /** 6-stelliger Einrichtungs-Code fürs PC-Pairing (10 Min gültig, einmalig). */
  einrichtungscode: () => request<{ code: string; gueltigBis: string }>('POST', '/api/kds/einrichtungscode'),
}

// ---------------------------------------------------------------------------
// DEP-Export (Datei-Download)
// ---------------------------------------------------------------------------

export interface DepExportOptions {
  kasseId:  string
  format:   'dep7' | 'dep131'
  vonDatum?: string  // YYYY-MM-DD
  bisDatum?: string  // YYYY-MM-DD
}

export async function downloadDepExport(opts: DepExportOptions): Promise<{ anzahl: number }> {
  const params = new URLSearchParams({ kasseId: opts.kasseId })
  if (opts.vonDatum) params.set('vonDatum', opts.vonDatum)
  if (opts.bisDatum) params.set('bisDatum', opts.bisDatum)

  const token = getToken()
  const res = await fetch(`/api/belege/${opts.format}?${params}`, {
    headers: { Authorization: token ? `Bearer ${token}` : '' },
  })

  if (res.status === 401) { handleUnauthorized(); throw new ApiError(401, 'Nicht angemeldet') }
  if (!res.ok) {
    const text = await res.text()
    const fehler = text ? (JSON.parse(text) as { fehler?: string })?.fehler ?? `HTTP ${res.status}` : `HTTP ${res.status}`
    throw new ApiError(res.status, fehler)
  }

  const anzahl = parseInt(res.headers.get('X-Anzahl-Belege') ?? '0', 10)
  const disposition = res.headers.get('Content-Disposition') ?? ''
  const filename = disposition.match(/filename="([^"]+)"/)?.[1] ?? `${opts.format}.json`

  const blob = await res.blob()
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  URL.revokeObjectURL(url)

  return { anzahl }
}

// ---------------------------------------------------------------------------
// DEP-Sicherungen
// ---------------------------------------------------------------------------

export interface DepSicherungRow {
  id:           string
  mandantId:    string
  kasseId:      string
  erstelltAm:  string
  format:       string
  anzahlBelege: number
  dateiname:    string
  dateipfad:    string
  automatisch:  boolean
}

export const depSicherungApi = {
  liste: (kasseId: string) =>
    request<DepSicherungRow[]>('GET', `/api/dep-sicherungen?kasseId=${kasseId}`),
  erstellen: (kasseId: string) =>
    request<DepSicherungRow>('POST', '/api/dep-sicherungen', { kasseId }),
  download: async (id: string, dateiname: string): Promise<void> => {
    const token = getToken()
    const res = await fetch(`/api/dep-sicherungen/${id}/download`, {
      headers: { Authorization: token ? `Bearer ${token}` : '' },
    })
    if (res.status === 401) { handleUnauthorized(); return }
    if (!res.ok) throw new ApiError(res.status, `HTTP ${res.status}`)
    const blob = await res.blob()
    const url  = URL.createObjectURL(blob)
    const a    = document.createElement('a')
    a.href     = url
    a.download  = dateiname
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    URL.revokeObjectURL(url)
  },
}

// ---------------------------------------------------------------------------
// DB-Backups
// ---------------------------------------------------------------------------

export interface DbSicherungRow {
  id:           string
  erstelltAm:   string
  dateiname:    string
  dateigroesse: number
  automatisch:  boolean
  erfolgreich:  boolean
  fehler:       string | null
}

export const dbBackupApi = {
  liste: () =>
    request<DbSicherungRow[]>('GET', '/api/db-sicherungen'),
  erstellen: () =>
    request<DbSicherungRow>('POST', '/api/db-sicherungen'),
  download: async (id: string, dateiname: string): Promise<void> => {
    const token = getToken()
    const res = await fetch(`/api/db-sicherungen/${id}/download`, {
      headers: { Authorization: token ? `Bearer ${token}` : '' },
    })
    if (res.status === 401) { handleUnauthorized(); return }
    if (!res.ok) throw new ApiError(res.status, `HTTP ${res.status}`)
    const blob = await res.blob()
    const url  = URL.createObjectURL(blob)
    const a    = document.createElement('a')
    a.href     = url
    a.download  = dateiname
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    URL.revokeObjectURL(url)
  },
}

// ---------------------------------------------------------------------------
// Finanzprüfungs-Tokens
// ---------------------------------------------------------------------------

export interface PruefungsTokenRow {
  id:                 string
  mandantId:          string
  kasseId:            string
  token:              string
  erstelltAm:        string
  gueltigBis:         string
  erstelltVonUserId:  string | null
  beschreibung:       string | null
  widerrufen:         boolean
  letzteVerwendung:   string | null
}

export const finanzpruefungApi = {
  erstelleToken: (kasseId: string, gueltigkeitsTage: number, beschreibung?: string) =>
    request<PruefungsTokenRow>('POST', '/api/finanzpruefung/tokens', { kasseId, gueltigkeitsTage, beschreibung }),
  listeTokens: (kasseId: string) =>
    request<PruefungsTokenRow[]>('GET', `/api/finanzpruefung/tokens?kasseId=${kasseId}`),
  widerruf: (id: string) =>
    request<void>('DELETE', `/api/finanzpruefung/tokens/${id}`),
}

// ---------------------------------------------------------------------------
// Öffentliche Prüfer-API (kein Auth-Header)
// ---------------------------------------------------------------------------

export interface PruefungsDaten {
  kassenId:         string
  kasseBezeichnung: string | null
  token:            PruefungsTokenRow
  belege:           BelegResponse[]
}

export async function ladePruefungsDaten(token: string): Promise<PruefungsDaten> {
  const res = await fetch(`/api/pruefung/${token}`)
  if (!res.ok) {
    const text  = await res.text()
    const fehler = text ? (JSON.parse(text) as { fehler?: string })?.fehler : undefined
    throw new ApiError(res.status, fehler ?? `HTTP ${res.status}`)
  }
  return res.json() as Promise<PruefungsDaten>
}

export async function downloadPruefungDep7(token: string): Promise<void> {
  const res = await fetch(`/api/pruefung/${token}/dep7`)
  if (!res.ok) throw new ApiError(res.status, `HTTP ${res.status}`)
  const disposition = res.headers.get('Content-Disposition') ?? ''
  const filename    = disposition.match(/filename="([^"]+)"/)?.[1] ?? 'dep7.json'
  const blob = await res.blob()
  const url  = URL.createObjectURL(blob)
  const a    = document.createElement('a')
  a.href     = url
  a.download  = filename
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  URL.revokeObjectURL(url)
}

// ---------------------------------------------------------------------------
// Setup
// ---------------------------------------------------------------------------

export async function postSetup(input: SetupInput): Promise<SetupResponse> {
  // Auf einer eingerichteten Installation legt nur der angemeldete Betreiber weitere Mandanten an:
  // sein Token geht mit. Auf einer leeren Installation ignoriert der Server es (auch ein altes Token
  // einer anderen Installation stört dort nicht).
  const token = getToken()
  const res = await fetch('/api/setup', {
    method:  'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body:    JSON.stringify(input),
  })
  // 403 (nicht berechtigt) und 429 (Bremse) bringen ebenfalls { fehler } — dieselbe Anzeige wie bei 400
  return (await res.json()) as SetupResponse
}

/** Öffentlich: gibt es auf dieser Installation schon Benutzer? */
export const setupApi = {
  status: (): Promise<{ eingerichtet: boolean }> =>
    request<{ eingerichtet: boolean }>('GET', '/api/setup/status'),
  /** Steckt eine Signaturkarte, und welche? Ohne PIN (kein Fehlversuch). */
  signaturkarte: async (uid: string): Promise<SeeTestErgebnis> => {
    const token = getToken()
    const res = await fetch('/api/setup/signaturkarte', {
      method:  'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body:    JSON.stringify({ uid }),
    })
    return (await res.json()) as SeeTestErgebnis
  },
}

// ---------------------------------------------------------------------------
// Auth
// ---------------------------------------------------------------------------

export const authApi = {
  login:    (input: LoginInput) =>
    request<LoginResponse>('POST', '/api/auth/login', input),
  pinLogin: (input: PinLoginInput) =>
    request<LoginResponse>('POST', '/api/auth/pin-login', input),
  /** Öffentlich: Ziffernzahl der PINs des Betriebs (4 oder 6) — fürs PIN-Feld vor dem Login */
  pinInfo:  (kasseId: string) =>
    request<PinInfo>('GET', `/api/auth/pin-info?kasseId=${encodeURIComponent(kasseId)}`),
  me:       () =>
    request<{ user: LoginResponse['user']; mandant: LoginResponse['mandant']; kassen: LoginResponse['kassen'] }>(
      'GET', '/api/auth/me'),
  /** Öffentlich: Link zum Zurücksetzen per Mail — immer dieselbe Antwort, ob es die Adresse gibt oder nicht */
  passwortVergessen: (email: string) =>
    request<PasswortVergessenAntwort>('POST', '/api/auth/passwort-vergessen', { email }),
  /** Öffentlich: neues Passwort mit dem Schlüssel aus dem Link setzen */
  passwortNeu: (input: PasswortNeuInput) =>
    request<{ ok: true }>('POST', '/api/auth/passwort-neu', input),
  /** Eigenes Passwort ändern — liefert einen frischen Token (die bisherigen gelten nicht mehr) */
  passwortAendern: (input: PasswortAendernInput) =>
    request<PasswortAendernAntwort>('POST', '/api/auth/passwort-aendern', input),
}

// ---------------------------------------------------------------------------
// Artikel
// ---------------------------------------------------------------------------

export const artikelApi = {
  /**
   * Standard: nur aktive Artikel. `nurAktive=false` liefert auch deaktivierte —
   * nur für die Stammdatenpflege (Artikelverwaltung, Import-Duplikatprüfung).
   * Query-Keys getrennt halten: ['artikel', mandantId, true] = nur aktive,
   * ['artikel', mandantId, false] = alle.
   */
  list:   (mandantId: string, nurAktive = true) =>
    request<Artikel[]>('GET', `/api/artikel?mandantId=${mandantId}&nurAktive=${nurAktive}`),
  create: (input: ArtikelInput) => request<Artikel>('POST', '/api/artikel', input),
  update: (id: string, input: ArtikelUpdate) => request<Artikel>('PUT', `/api/artikel/${id}`, input),
  deaktiviere: (id: string) => request<Artikel>('DELETE', `/api/artikel/${id}`),
  bulkImport: (rows: Omit<ArtikelInput, 'mandantId'>[]) =>
    request<{ erstellt: number; fehlgeschlagen: number; fehlzeilen: { index: number; fehler: string }[] }>(
      'POST', '/api/artikel/bulk', rows,
    ),
  updateReihenfolge: (eintraege: ReihenfolgeUpdate['eintraege']) =>
    request<void>('PATCH', '/api/artikel/reihenfolge', { eintraege }),
  updateFavoritenReihenfolge: (eintraege: FavoritenReihenfolgeUpdate['eintraege']) =>
    request<void>('PATCH', '/api/artikel/favoriten-reihenfolge', { eintraege }),
  lagerAktivieren: (kategorieId: string | null) =>
    request<{ aktiviert: number }>('POST', '/api/artikel/lager-aktivieren', { kategorieId }),
  /** Standard-Raster einer Warengruppe (nur Admin): raster_position + reihenfolge = Slot, null löscht den Slot */
  rasterSpeichern: (kategorieId: string, eintraege: StandardRasterEintrag[]) =>
    request<void>('PUT', `/api/kategorien/${kategorieId}/artikel-raster`, { eintraege }),
  /** Eigene KDS-Station der Artikel auf "Automatisch" (= Warengruppe) zurücksetzen */
  kdsZuruecksetzen: (artikelIds: string[]) =>
    request<{ zurueckgesetzt: number }>('POST', '/api/artikel/kds-zuruecksetzen', { artikelIds }),
  /** Layout-Import (nur Admin): dryRun=true liefert nur den Bericht */
  layoutImport: (layout: unknown, opts: { dryRun: boolean; fehlendeAnlegen: boolean; spaltenSetzen: boolean; katalogLoeschen: boolean }) =>
    request<LayoutBericht>(
      'POST',
      `/api/artikel/layout-import?dryRun=${opts.dryRun}&fehlendeAnlegen=${opts.fehlendeAnlegen}&spaltenSetzen=${opts.spaltenSetzen}&katalogLoeschen=${opts.katalogLoeschen}`,
      layout,
    ),
  /** Layout-Export (nur Admin): Warengruppen samt Untergruppen und Artikeln im Format des Layout-Imports; ohne IDs alle aktiven */
  layoutExport: (kategorieIds: readonly string[] = []) =>
    request<LayoutExport>('GET', `/api/artikel/layout-export${kategorieIds.length > 0 ? `?kategorieIds=${kategorieIds.join(',')}` : ''}`),
}

// ---------------------------------------------------------------------------
// Kategorien
// ---------------------------------------------------------------------------

export const preisregelApi = {
  list:   () =>
    request<Preisregel[]>('GET', '/api/preisregeln'),
  create: (input: PreisregelInput) =>
    request<Preisregel>('POST', '/api/preisregeln', input),
  update: (id: string, input: PreisregelUpdate) =>
    request<Preisregel>('PATCH', `/api/preisregeln/${id}`, input),
  remove: (id: string) =>
    request<void>('DELETE', `/api/preisregeln/${id}`),
}

// ---------------------------------------------------------------------------
// Signaturerstellungseinheit (SEE) je Kasse
// ---------------------------------------------------------------------------

export const seeApi = {
  get:    (kasseId: string) =>
    request<SeeConfig>('GET', `/api/kassen/${kasseId}/see`),
  /** Läuft die Kartenbrücke am PC, und ist sie aktuell? */
  kartenbruecke: (kasseId: string) =>
    request<KartenbrueckeStatus>('GET', `/api/kassen/${kasseId}/see/kartenbruecke`),
  /** Vor der Fiskalisierung: womit signiert die Kasse, und steht etwas im Weg? (ohne PIN, kein Fehlversuch der Karte) */
  fiskalisierungVorpruefung: (kasseId: string) =>
    request<FiskalisierungVorpruefung>('GET', `/api/kassen/${kasseId}/fiskalisierung/vorpruefung`),
  test:   (kasseId: string, input: SeeConfigUpdate) =>
    request<SeeTestErgebnis>('POST', `/api/kassen/${kasseId}/see/test`, input),
  update: (kasseId: string, input: SeeConfigUpdate) =>
    request<SeeTestErgebnis>('PATCH', `/api/kassen/${kasseId}/see`, input),
}

// ---------------------------------------------------------------------------
// SB-Bestellungen (Terminal-Verwaltung an der zentralen Kassa)
// ---------------------------------------------------------------------------

export const sbBestellungApi = {
  liste:    (datum?: string) =>
    request<SbBestellung[]>('GET', `/api/sb-bestellungen${datum ? `?datum=${datum}` : ''}`),
  bereit:   (id: string) =>
    request<SbBestellung>('POST', `/api/sb-bestellungen/${id}/bereit`, {}),
  abgeholt: (id: string) =>
    request<SbBestellung>('POST', `/api/sb-bestellungen/${id}/abgeholt`, {}),
}

export const kategorieApi = {
  /**
   * Standard: nur aktive Warengruppen (wie artikelApi.list und die Kellner-App).
   * `nurAktive=false` liefert auch deaktivierte — nur für die Stammdatenpflege und
   * zum Nachschlagen von Namen. Query-Keys getrennt halten: ['kategorien'] = nur
   * aktive (Kasse, Tisch, Auswahlfelder, Konfiguration), ['kategorien', 'alle'] =
   * inkl. deaktivierter. Teilen sich beide einen Key, zeigt z. B. die Kasse nach
   * einem Besuch der Artikelverwaltung deaktivierte Gruppen aus dem Cache.
   */
  list:       (nurAktive = true) =>
    request<Kategorie[]>('GET', `/api/kategorien?nurAktive=${nurAktive}`),
  create:     (input: KategorieInput) =>
    request<Kategorie>('POST', '/api/kategorien', input),
  update:     (id: string, input: KategorieUpdate) =>
    request<Kategorie>('PUT', `/api/kategorien/${id}`, input),
  deaktiviere:(id: string) =>
    request<Kategorie>('DELETE', `/api/kategorien/${id}`),
  updateReihenfolge: (eintraege: ReihenfolgeUpdate['eintraege']) =>
    request<void>('PATCH', '/api/kategorien/reihenfolge', { eintraege }),
}

// ---------------------------------------------------------------------------
// Lieferanten
// ---------------------------------------------------------------------------

export const preislisteApi = {
  liste:   () => request<Preisliste[]>('GET', '/api/preislisten'),
  hole:    (id: string) => request<PreislisteDetail>('GET', `/api/preislisten/${id}`),
  erstelle: (input: PreislisteInput) => request<Preisliste>('POST', '/api/preislisten', input),
  aktualisiere: (id: string, input: PreislisteUpdate) => request<Preisliste>('PUT', `/api/preislisten/${id}`, input),
  loesche: (id: string) => request<void>('DELETE', `/api/preislisten/${id}`),
  preiseSetzen: (id: string, input: PreislistePreiseSetzen) =>
    request<PreislisteDetail>('PUT', `/api/preislisten/${id}/preise`, input),
  preisEntfernen: (id: string, artikelId: string) =>
    request<void>('DELETE', `/api/preislisten/${id}/preise/${artikelId}`),
  /** Preisliste samt Preisen für die Kasse (null = der Kunde hat keine) */
  fuerKunde: (kundeId: string) => request<PreislisteFuerKunde>('GET', `/api/preislisten/fuer-kunde/${kundeId}`),
}

export const einkaufBestellungApi = {
  /** Bestellvorschlag/Reichweite aus dem Verbrauch der letzten `tage` Tage, Bedarf für `reichweite` Tage */
  vorschlag: (q: { tage?: number; reichweite?: number } = {}) => {
    const p = new URLSearchParams()
    if (q.tage)       p.set('tage', String(q.tage))
    if (q.reichweite) p.set('reichweite', String(q.reichweite))
    const s = p.toString()
    return request<Bestellvorschlag>('GET', `/api/einkauf/bestellvorschlag${s ? `?${s}` : ''}`)
  },
  liste: (filter: { status?: EinkaufBestellstatus; lieferantId?: string } = {}) => {
    const p = new URLSearchParams()
    if (filter.status)      p.set('status', filter.status)
    if (filter.lieferantId) p.set('lieferantId', filter.lieferantId)
    const q = p.toString()
    return request<EinkaufBestellungKurz[]>('GET', `/api/einkauf/bestellungen${q ? `?${q}` : ''}`)
  },
  hole:   (id: string) => request<EinkaufBestellung>('GET', `/api/einkauf/bestellungen/${id}`),
  erstelle: (input: EinkaufBestellungInput) => request<EinkaufBestellung>('POST', '/api/einkauf/bestellungen', input),
  aktualisiere: (id: string, input: EinkaufBestellungUpdate) =>
    request<EinkaufBestellung>('PUT', `/api/einkauf/bestellungen/${id}`, input),
  loesche: (id: string) => request<void>('DELETE', `/api/einkauf/bestellungen/${id}`),
  status:  (id: string, status: EinkaufBestellstatus, gesendetAn?: string) =>
    request<EinkaufBestellung>('POST', `/api/einkauf/bestellungen/${id}/status`, { status, ...(gesendetAn && { gesendetAn }) }),
  email:   (id: string, empfaenger?: string) =>
    request<EinkaufBestellung>('POST', `/api/einkauf/bestellungen/${id}/email`, empfaenger ? { empfaenger } : {}),
  pdf: async (id: string, dateiname: string): Promise<void> => {
    const token = getToken()
    const res = await fetch(`/api/einkauf/bestellungen/${id}/pdf`, {
      headers: { Authorization: token ? `Bearer ${token}` : '' },
    })
    if (res.status === 401) { handleUnauthorized(); return }
    if (!res.ok) throw new ApiError(res.status, `HTTP ${res.status}`)
    const url = URL.createObjectURL(await res.blob())
    const a   = document.createElement('a')
    a.href = url; a.download = dateiname
    document.body.appendChild(a); a.click(); document.body.removeChild(a)
    URL.revokeObjectURL(url)
  },
}

export const lieferantApi = {
  list:       () =>
    request<Lieferant[]>('GET', '/api/lieferanten'),
  create:     (input: LieferantInput) =>
    request<Lieferant>('POST', '/api/lieferanten', input),
  update:     (id: string, input: LieferantUpdate) =>
    request<Lieferant>('PUT', `/api/lieferanten/${id}`, input),
  deaktiviere:(id: string) =>
    request<void>('DELETE', `/api/lieferanten/${id}`),
}

// ---------------------------------------------------------------------------
// Bonierdrucker
// ---------------------------------------------------------------------------

/** Papierdruck der KDS-Bons je Station: welcher Bonierdrucker druckt (ohne Eintrag: alle aktiven wie früher) */
export const kdsDruckerApi = {
  list: () =>
    request<{ eintraege: { station: Station; bonierdruckerId: string }[] }>('GET', '/api/kds/station-drucker'),
  setzen: (station: Station, bonierdruckerId: string | null) =>
    request<void>('PUT', '/api/kds/station-drucker', { station, bonierdruckerId }),
  /** Fester Fallback-Drucker: übernimmt, wenn ein Bonierdruck scheitert */
  fallback: () =>
    request<{ bonierdruckerId: string | null }>('GET', '/api/kds/fallback-drucker'),
  fallbackSetzen: (bonierdruckerId: string | null) =>
    request<void>('PUT', '/api/kds/fallback-drucker', { bonierdruckerId }),
}

/** Netzscan: Drucker im LAN der Kassa finden (nur Administratoren; nur private Netze, höchstens /24 je Bereich). */
export const netzscanApi = {
  vorschlag: () => request<NetzScanVorschlag>('GET', '/api/netzscan/vorschlag'),
  scan:      (bereiche: string[]) => request<NetzScanErgebnis>('POST', '/api/netzscan', { bereiche }),
}

export const bonierdruckerApi = {
  list:   () =>
    request<Bonierdrucker[]>('GET', '/api/bonierdrucker'),
  create: (input: BonierdruckerInput) =>
    request<Bonierdrucker>('POST', '/api/bonierdrucker', input),
  update: (id: string, input: BonierdruckerUpdate) =>
    request<Bonierdrucker>('PATCH', `/api/bonierdrucker/${id}`, input),
  delete: (id: string) =>
    request<void>('DELETE', `/api/bonierdrucker/${id}`),
  test:   (id: string) =>
    request<{ erfolgreich: boolean; fehler?: string }>('POST', `/api/bonierdrucker/${id}/test`),
  status: (id: string) =>
    request<DruckerStatus>('GET', `/api/bonierdrucker/${id}/status`),
}

// ---------------------------------------------------------------------------
// Bondrucker-Bibliothek (mandantenweiter Pool)
// ---------------------------------------------------------------------------

export const druckerPoolApi = {
  list:   () =>
    request<DruckerPool[]>('GET', '/api/drucker'),
  create: (input: DruckerPoolInput) =>
    request<DruckerPool>('POST', '/api/drucker', input),
  update: (id: string, input: DruckerPoolUpdate) =>
    request<DruckerPool>('PATCH', `/api/drucker/${id}`, input),
  delete: (id: string) =>
    request<void>('DELETE', `/api/drucker/${id}`),
  test:   (id: string) =>
    request<{ erfolgreich: boolean; fehler?: string }>('POST', `/api/drucker/${id}/test`),
  status: (id: string) =>
    request<DruckerStatus>('GET', `/api/drucker/${id}/status`),
}

// ---------------------------------------------------------------------------
// POS-Konfiguration
// ---------------------------------------------------------------------------

export const posConfigApi = {
  get:    (kasseId: string) =>
    request<PosKonfig>('GET', `/api/kassen/${kasseId}/pos-config`),
  update: (kasseId: string, input: PosKonfigUpdate) =>
    request<void>('PUT', `/api/kassen/${kasseId}/pos-config`, input),
  /** Favoriten je Kasse in fester Reihenfolge; artikelId null = Platzhalter. Leer = globale istFavorit-Liste gilt. */
  favoriten: (kasseId: string) =>
    request<{ eintraege: KasseFavoritEintrag[] }>('GET', `/api/kassen/${kasseId}/favoriten`),
  /** uebernehmenFuer: dieselbe Liste zusätzlich bei diesen Kassen speichern (ersetzt dort deren Favoriten) */
  favoritenSpeichern: (kasseId: string, eintraege: KasseFavoritEintrag[], uebernehmenFuer?: string[]) =>
    request<void>('PUT', `/api/kassen/${kasseId}/favoriten`, { eintraege, ...(uebernehmenFuer && uebernehmenFuer.length > 0 ? { uebernehmenFuer } : {}) }),
  /** Artikel-Anordnung je Warengruppe an dieser Kasse (leer = überall das Standard-Layout) */
  artikelLayouts: (kasseId: string) =>
    request<KasseArtikelLayout[]>('GET', `/api/kassen/${kasseId}/artikel-layouts`),
  /** Anordnung einer Warengruppe an dieser Kasse ersetzen (nur Admin) */
  artikelLayoutSpeichern: (kasseId: string, kategorieId: string, eintraege: KasseArtikelLayoutEintrag[]) =>
    request<void>('PUT', `/api/kassen/${kasseId}/artikel-layouts/${kategorieId}`, { eintraege }),
  /** Zurück auf das Standard-Layout (nur Admin) */
  artikelLayoutZuruecksetzen: (kasseId: string, kategorieId: string) =>
    request<void>('DELETE', `/api/kassen/${kasseId}/artikel-layouts/${kategorieId}`),
}

// ---------------------------------------------------------------------------
// Einrichtungs-Übersicht (Einstellungen → Kassen)
// ---------------------------------------------------------------------------

export const einrichtungApi = {
  /** Alle Kassen mit Druckern/Warengruppen/KDS und alle Kassen-Ausnahmen beim Bon-Routing — in einer Anfrage */
  get: () =>
    request<Einrichtung>('GET', '/api/einrichtung'),
  /** Kassen-Ausnahmen ändern (Stapel, alles oder nichts); null = Standard, 'keiner'/'keine' = ausdrücklich keiner */
  ausnahmenSetzen: (aenderungen: RoutingAenderung[]) =>
    request<void>('PUT', '/api/einrichtung/ausnahmen', { aenderungen }),
  /** Einrichtung einer Kasse auf eine andere übernehmen (Warengruppen, Drucker, KDS, Ausnahmen …) */
  kopieren: (zielKasseId: string, vonKasseId: string) =>
    request<void>('POST', `/api/kassen/${zielKasseId}/einrichtung-kopieren`, { vonKasseId }),
}

// ---------------------------------------------------------------------------
// Belege
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Drucker
// ---------------------------------------------------------------------------

export interface DruckerConfig {
  /** Gewählter Bondrucker aus der Bibliothek (null = kein Drucker) */
  druckerId:         string | null
  druckerIp:         string | null
  druckerPort:       number
  druckerAktiv:      boolean
  druckerBreite:     number
  druckerTimeoutSek: number
  /** Belegausgabe: 'drucken' | 'digital' (QR) | 'beides' */
  belegModus:        'drucken' | 'digital' | 'beides'
  /** Optionale öffentliche Basis-URL für den digitalen Beleg-QR (null = Origin der App) */
  belegBasisUrl:     string | null
  /** Basis-URL der Gast-Bestell-App für den Tisch-QR (null = kein QR-Druck möglich) */
  gastBasisUrl:      string | null
  /** Gast-Bestellung per Tisch-QR: 'aus' | 'tab' (ohne Zahlung → offener Tisch) | 'online' (Stripe) */
  gastModus:         GastModus
}

export interface DruckerStatus {
  online:    boolean | null
  geprüftAm?: string
  grund?:     string
}

export interface DruckLogEintrag {
  id:         string
  druckerIp:  string
  druckerTyp: string
  belegId:    string | null
  erfolg:     boolean
  fehlerText: string | null
  erstelltAt: string
}

export const druckerApi = {
  get:        (kasseId: string) =>
    request<DruckerConfig>('GET', `/api/kassen/${kasseId}/drucker`),
  patch:      (kasseId: string, config: Partial<DruckerConfig>) =>
    request<DruckerConfig>('PATCH', `/api/kassen/${kasseId}/drucker`, config),
  test:       (kasseId: string) =>
    request<{ erfolgreich: boolean }>('POST', `/api/kassen/${kasseId}/drucker/test`),
  druckeTischEtiketten: (kasseId: string, input: { tische: string[]; mitQr: boolean; druckerId?: string; testQr?: boolean }) =>
    request<{ erfolgreich: boolean; anzahl: number }>('POST', `/api/kassen/${kasseId}/tisch-etiketten`, input),
  reprint:    (belegId: string, opts?: { ausweich?: boolean; druckerId?: string }) =>
    request<{ erfolgreich: boolean }>('POST', `/api/belege/${belegId}/drucken`, opts ?? {}),
  status:     (kasseId: string) =>
    request<DruckerStatus>('GET', `/api/kassen/${kasseId}/drucker/status`),
  log:        (kasseId: string) =>
    request<DruckLogEintrag[]>('GET', `/api/kassen/${kasseId}/drucker/log`),
  druckprobleme: (kasseId: string) =>
    request<DruckProblem[]>('GET', `/api/kassen/${kasseId}/druckprobleme`),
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

// ---------------------------------------------------------------------------
// KDS
// ---------------------------------------------------------------------------

export interface KdsConfig {
  kdsAktiv:     boolean
  kdsPort:      number
  kdsStationen: Partial<Record<Station, string>>
}

export const kdsApi = {
  get:   (kasseId: string) =>
    request<KdsConfig>('GET', `/api/kassen/${kasseId}/kds`),
  patch: (kasseId: string, config: Partial<KdsConfig>) =>
    request<KdsConfig>('PATCH', `/api/kassen/${kasseId}/kds`, config),
  uebersicht: () =>
    request<{ total: number; perStation: Record<string, number> }>('GET', '/api/kds/uebersicht'),
  antwort: (text: string, station: string) =>
    request<{ erfolgreich: boolean }>('POST', '/api/kds/antwort', { text, station }),
}

export const bonierApi = {
  bonieren: (input: BonierungInput) =>
    // Zeitlimit: hängt das WLAN, soll der Kellner es nach Sekunden erfahren, nicht nach Minuten.
    // „Nochmal senden" ist sicher — dieselbe bestellId legt keine zweite Bestellung an.
    request<BonierungErgebnis>('POST', '/api/bestellung/bonieren', input, undefined, { zeitlimitMs: 15_000 }),
}

/**
 * Meldungen zu Bons, die der SERVER selbst ausgelöst hat (Direktverkauf-Beleg, Gast-, SB-Bestellung): dort wartet
 * niemand auf die Antwort der Bonierung, der Server merkt sich den Stand je Kasse.
 */
export const bonProblemeApi = {
  liste:      (kasseId: string) =>
    request<BonProblem[]>('GET', `/api/kassen/${kasseId}/bon-probleme`),
  /** Dieselbe Bonierung noch einmal (selbe Bestell-ID): bedient nur die Ziele, die den Bon nicht haben */
  nochmal:    (id: string) =>
    request<{ problem: BonProblem | null }>('POST', `/api/bon-probleme/${id}/nochmal`),
  verstanden: (id: string) =>
    request<void>('POST', `/api/bon-probleme/${id}/verstanden`),
}

export const belegApi = {
  list:       (kasseId: string, limit = 50, kundeId?: string) => {
    const p = new URLSearchParams({ kasseId, limit: String(limit) })
    if (kundeId) p.set('kundeId', kundeId)
    return request<BelegResponse[]>('GET', `/api/belege?${p.toString()}`)
  },
  /**
   * Verkauf buchen. `verkauf.schluessel` (UUID, je Verkauf fest, auch über Wiederholungen hinweg):
   * kommt derselbe Verkauf zweimal an, liefert das Backend den gebuchten Beleg statt eines zweiten.
   * `verkauf.offlinePuffern`: Nur dann darf der Service Worker den Verkauf bei Netzausfall in die
   * Offline-Warteschlange legen (Antwort 202 mit `_offline`) — nur für Verkäufe ohne Folgeschritt,
   * der die Beleg-ID braucht (Gutschein einlösen, offener Posten).
   */
  /** Belege einer wählbaren Kasse des Mandanten — Zeitraum, Suche, Paging (Auswertung → Belege) */
  seite: (q: BelegSucheQuery) => {
    const p = new URLSearchParams()
    for (const [k, v] of Object.entries(q)) {
      if (v !== undefined && v !== null && v !== '') p.set(k, String(v))
    }
    return request<BelegSeite>('GET', `/api/belege/seite?${p.toString()}`)
  },
  barzahlung: (input: BarzahlungsbelegInput, verkauf?: { schluessel: string; offlinePuffern?: boolean }) =>
    request<BelegResponse>('POST', '/api/belege/barzahlung', input, verkauf && {
      'Idempotency-Key': verkauf.schluessel,
      ...(verkauf.offlinePuffern && { 'X-Kassa-Offline': 'puffern' }),
    }),
  storno:     (input: StornobelegInput) =>
    request<BelegResponse>('POST', '/api/belege/storno', input),
  /** Storno-Dialog: Lagerwirkung und Vorschlag „zurück ins Lager" je Position */
  stornoLager: (belegId: string, kasseId: string) =>
    request<StornoLagerPosition[]>('GET', `/api/belege/${belegId}/storno-lager?kasseId=${kasseId}`),
  nullbeleg:  (input: NullbelegInput) =>
    request<BelegResponse>('POST', '/api/belege/nullbeleg', input),
  monatsbeleg:(input: MonatsbelegInput) =>
    request<BelegResponse>('POST', '/api/belege/monatsbeleg', input),
  jahresbeleg:(input: JahresbelegInput) =>
    request<BelegResponse>('POST', '/api/belege/jahresbeleg', input),

  // SEE-Ausfall / Wiederinbetriebnahme
  seeStatus: (kasseId: string) =>
    request<SeeStatus>('GET', `/api/belege/see-status?kasseId=${kasseId}`),
  seeAusfallMelden: (kasseId: string, credentials?: FonCredentials) =>
    request<SeeStatus>('POST', '/api/belege/see-ausfall', { kasseId, ...(credentials && { credentials }) }),
  seeWiederherstellen: (kasseId: string, credentials?: FonCredentials) =>
    request<SeeWiederherstellung>('POST', '/api/belege/see-wiederherstellung', { kasseId, ...(credentials && { credentials }) }),

  // FinanzOnline-Registrierung (Status + Nachtrag bei provisorischer Einrichtung)
  foStatus: (kasseId: string) =>
    request<FoRegistrierungStatus>('GET', `/api/belege/fo-status?kasseId=${kasseId}`),
  foRegistrieren: (kasseId: string, credentials: FonCredentials) =>
    request<FoRegistrierungStatus>('POST', '/api/belege/fo-registrierung', { kasseId, credentials }),
}

export interface FoRegistrierungStatus {
  registriert:   boolean
  registriertAm: string | null
}

/** FinanzOnline-Zugangsdaten (nur für die optionale SEE-Meldung, nicht gespeichert). */
export interface FonCredentials {
  teilnehmerId:    string
  benutzerkennung: string
  pin:             string
}

/** Ergebnis einer optionalen FinanzOnline-Meldung. */
export interface FonMeldung {
  versucht:    boolean
  erfolgreich: boolean
  fehler?:     string
}

/** SEE-Ausfall-Status einer Kasse (siehe backend beleg.service). */
export interface SeeStatus {
  ausgefallen:      boolean
  seit:             string | null
  dauerMinuten:     number | null
  fonMeldungNoetig: boolean
  /** Die Kassa prüft die Signatureinheit selbst und stellt die Signatur von allein wieder her (A-Trust, < 48 h) */
  automatischePruefung?: boolean
  fonMeldung?:      FonMeldung
}

export interface SeeWiederherstellung {
  behobenerAusfall: SeeStatus
  sammelbeleg:      BelegResponse
  fonMeldung?:      FonMeldung
}

export const berichtApi = {
  /** Berichts-Tabelle (erste Zeile = Überschriften) auf dem Bondrucker der Kasse ausgeben */
  drucken: (input: { kasseId: string; druckerId?: string; titel: string; zeitraum?: string; kassen?: string; zeilen: string[][] }): Promise<{ erfolgreich: boolean }> =>
    request<{ erfolgreich: boolean }>('POST', '/api/berichte/drucken', input),
  umsatz: (filter: Omit<BerichtFilter, 'kasseIds'> & { kasseIds?: string[] }): Promise<BerichtResponse> => {
    const p = new URLSearchParams()
    p.set('von', filter.von)
    p.set('bis', filter.bis)
    p.set('gruppierung', filter.gruppierung ?? 'tag')
    if (filter.nurZielrechnungen) p.set('nurZielrechnungen', 'true')
    // Uhrzeit-Fenster wirkt nur als Paar (z. B. 22:00–02:00 für die Nachtstunden)
    if (filter.zeitVon && filter.zeitBis) {
      p.set('zeitVon', filter.zeitVon)
      p.set('zeitBis', filter.zeitBis)
    }
    for (const id of filter.kasseIds ?? []) p.append('kasseIds', id)
    return request<BerichtResponse>('GET', `/api/berichte/umsatz?${p.toString()}`)
  },
  artikel: (filter: { von: string; bis: string; kasseIds?: string[]; limit?: number }): Promise<ArtikelBerichtResponse> => {
    const p = new URLSearchParams()
    p.set('von', filter.von)
    p.set('bis', filter.bis)
    if (filter.limit) p.set('limit', String(filter.limit))
    for (const id of filter.kasseIds ?? []) p.append('kasseIds', id)
    return request<ArtikelBerichtResponse>('GET', `/api/berichte/artikel?${p.toString()}`)
  },
  warengruppe: (filter: { von: string; bis: string; kasseIds?: string[] }): Promise<WarengruppeBerichtResponse> => {
    const p = new URLSearchParams()
    p.set('von', filter.von)
    p.set('bis', filter.bis)
    for (const id of filter.kasseIds ?? []) p.append('kasseIds', id)
    return request<WarengruppeBerichtResponse>('GET', `/api/berichte/warengruppe?${p.toString()}`)
  },
  stunden: (filter: { von: string; bis: string; kasseIds?: string[] }): Promise<StundenBerichtResponse> => {
    const p = new URLSearchParams()
    p.set('von', filter.von)
    p.set('bis', filter.bis)
    for (const id of filter.kasseIds ?? []) p.append('kasseIds', id)
    return request<StundenBerichtResponse>('GET', `/api/berichte/stunden?${p.toString()}`)
  },
  kellner: (filter: { von: string; bis: string; kasseIds?: string[] }): Promise<KellnerBerichtResponse> => {
    const p = new URLSearchParams()
    p.set('von', filter.von)
    p.set('bis', filter.bis)
    for (const id of filter.kasseIds ?? []) p.append('kasseIds', id)
    return request<KellnerBerichtResponse>('GET', `/api/berichte/kellner?${p.toString()}`)
  },
  kassenVergleich: (filter: { von: string; bis: string }): Promise<KassenVergleichResponse> => {
    const p = new URLSearchParams()
    p.set('von', filter.von)
    p.set('bis', filter.bis)
    return request<KassenVergleichResponse>('GET', `/api/berichte/kassen-vergleich?${p.toString()}`)
  },
  kueche: (filter: { von: string; bis: string }): Promise<KuechenBerichtResponse> => {
    const p = new URLSearchParams()
    p.set('von', filter.von)
    p.set('bis', filter.bis)
    return request<KuechenBerichtResponse>('GET', `/api/berichte/kueche?${p.toString()}`)
  },
  buchungsjournalDownload: async (filter: { von: string; bis: string; kasseIds?: string[] }): Promise<void> => {
    const p = new URLSearchParams()
    p.set('von', filter.von)
    p.set('bis', filter.bis)
    for (const id of filter.kasseIds ?? []) p.append('kasseIds', id)
    const token = getToken()
    const res = await fetch(`/api/berichte/buchungsjournal?${p.toString()}`, {
      headers: { Authorization: token ? `Bearer ${token}` : '' },
    })
    if (res.status === 401) { handleUnauthorized(); return }
    if (!res.ok) throw new ApiError(res.status, `HTTP ${res.status}`)
    const disposition = res.headers.get('Content-Disposition') ?? ''
    const filename    = disposition.match(/filename="([^"]+)"/)?.[1] ?? 'buchungsjournal.csv'
    const blob = await res.blob()
    const url  = URL.createObjectURL(blob)
    const a    = document.createElement('a')
    a.href     = url
    a.download  = filename
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    URL.revokeObjectURL(url)
  },
}

export const tagesabschlussApi = {
  get:    (kasseId: string, datum: string) =>
    request<Tagesabschluss>('GET', `/api/belege/tagesabschluss?kasseId=${kasseId}&datum=${datum}`),
  drucken:(kasseId: string, datum: string, druckerId?: string) =>
    request<{ erfolgreich: boolean }>('POST', '/api/belege/tagesabschluss/drucken', { kasseId, datum, ...(druckerId ? { druckerId } : {}) }),
}

// ---------------------------------------------------------------------------
// User-Verwaltung
// ---------------------------------------------------------------------------

export const userApi = {
  list:       () =>
    request<User[]>('GET', '/api/users'),
  create:     (input: UserCreateInput) =>
    request<UserAngelegt>('POST', '/api/users', input),
  /** Neues Erstpasswort (muss bei der nächsten Anmeldung geändert werden) — auf Wunsch per Mail */
  passwortZuruecksetzen: (id: string, perMail: boolean) =>
    request<ErstPasswort>('POST', `/api/users/${id}/passwort-zuruecksetzen`, { perMail }),
  update:     (id: string, input: UserUpdateInput) =>
    request<User>('PUT', `/api/users/${id}`, input),
  deactivate: (id: string) =>
    request<User>('DELETE', `/api/users/${id}`),
}

// ---------------------------------------------------------------------------
// Tisch-Tabs
// ---------------------------------------------------------------------------

export const tischTabApi = {
  list: (kasseId: string) =>
    request<TischTabResponse[]>('GET', `/api/tisch-tabs?kasseId=${kasseId}`),
  erstelle: (input: TischTabErstellenInput) =>
    request<TischTabResponse>('POST', '/api/tisch-tabs', input),
  get: (id: string) =>
    request<TischTabResponse>('GET', `/api/tisch-tabs/${id}`),
  aktualisierePositionen: (id: string, positionen: TabPosition[], freigabePin?: string) =>
    request<TabPositionenAntwort>('PUT', `/api/tisch-tabs/${id}/positionen`,
      { positionen, ...(freigabePin ? { freigabePin } : {}) }),
  verwerfe: (id: string, grund?: string, freigabePin?: string) =>
    request<TabPositionenAntwort>('POST', `/api/tisch-tabs/${id}/verwerfen`,
      { ...(grund ? { grund } : {}), ...(freigabePin ? { freigabePin } : {}) }),
  bezahle: (id: string, input: TischTabBezahlenInput) =>
    request<{ tab: TischTabResponse; belegId: string }>('POST', `/api/tisch-tabs/${id}/bezahlen`, input),
  umbennene: (id: string, kellner: string) =>
    request<TischTabResponse>('PATCH', `/api/tisch-tabs/${id}/kellner`, { kellner }),
  umbucheTisch: (id: string, tischNummer: string) =>
    request<TischTabResponse>('PATCH', `/api/tisch-tabs/${id}/tisch`, { tischNummer }),
  zusammenfuehren: (zielId: string, quellTabIds: string[]) =>
    request<TischTabResponse>('POST', `/api/tisch-tabs/${zielId}/zusammenfuehren`, { quellTabIds }),
  verschiebePositionen: (id: string, input: { zielTischNummer: string; positionen: TabPosition[] }) =>
    request<{ quelle: TischTabResponse; ziel: TischTabResponse }>('POST', `/api/tisch-tabs/${id}/verschieben`, input),
  splitteUndBezahle: (id: string, input: TischTabSplittenInput) =>
    request<{ tab: TischTabResponse; belegIds: string[] }>('POST', `/api/tisch-tabs/${id}/splitten`, input),
  getVerlauf: (id: string) =>
    request<TabEreignis[]>('GET', `/api/tisch-tabs/${id}/verlauf`),
  /**
   * Gänge-Steuerung: nächsten offenen Gang an Küche/Schank feuern. `bon` steht NUR drin, wenn der Bon nicht
   * (überall) am vorgesehenen Gerät angekommen ist — der Server boniert hier selbst, die Kasse sieht das
   * Bonierergebnis nie.
   */
  gangAbrufen: (id: string) =>
    request<{ tab: TischTabResponse; gang: number; bon?: BonRueckmeldung }>('POST', `/api/tisch-tabs/${id}/gang-abrufen`),
  /** Gänge-Steuerung: eine Position erneut schicken (Re-Print). Ohne Befund antwortet der Server leer (204), sonst mit `bon`. */
  positionNachschicken: (id: string, positionIndex: number) =>
    request<{ bon?: BonRueckmeldung } | null>('POST', `/api/tisch-tabs/${id}/position-nachschicken`, { positionIndex }),
}

// ---------------------------------------------------------------------------
// ZVT-Kartenterminal
// ---------------------------------------------------------------------------

export const zvtApi = {
  getConfig:   (kasseId: string) =>
    request<ZvtConfig>('GET', `/api/kassen/${kasseId}/zvt`),
  patchConfig: (kasseId: string, config: ZvtConfigUpdate) =>
    request<ZvtConfig>('PATCH', `/api/kassen/${kasseId}/zvt`, config),

  starteZahlung: (input: ZvtZahlungInput) =>
    request<{ jobId: string }>('POST', '/api/zvt/zahlung', input),
  getJob:        (jobId: string) =>
    request<ZvtJob>('GET', `/api/zvt/zahlung/${jobId}`),
  abbrechen:     (jobId: string) =>
    request<ZvtJob>('POST', `/api/zvt/zahlung/${jobId}/abbrechen`),
}

// ---------------------------------------------------------------------------
// Tischplan
// ---------------------------------------------------------------------------

export const tischplanApi = {
  listeBereiche: (kasseId: string) =>
    request<TischplanBereich[]>('GET', `/api/tischplan/bereiche?kasseId=${kasseId}`),
  listeElemente: (kasseId: string) =>
    request<TischplanElement[]>('GET', `/api/tischplan/elemente?kasseId=${kasseId}`),

  erstelleBereich: (input: TischplanBereichErstellen) =>
    request<TischplanBereich>('POST', '/api/tischplan/bereiche', input),
  aktualisiereBereich: (id: string, input: TischplanBereichAktualisieren) =>
    request<void>('PATCH', `/api/tischplan/bereiche/${id}`, input),
  loescheBereich: (id: string) =>
    request<void>('DELETE', `/api/tischplan/bereiche/${id}`),

  erstelleElement: (input: TischplanElementErstellen) =>
    request<TischplanElement>('POST', '/api/tischplan/elemente', input),
  aktualisiereElement: (id: string, input: TischplanElementAktualisieren) =>
    request<void>('PATCH', `/api/tischplan/elemente/${id}`, input),
  loescheElement: (id: string) =>
    request<void>('DELETE', `/api/tischplan/elemente/${id}`),
}

// ---------------------------------------------------------------------------
// Modifikatoren
// ---------------------------------------------------------------------------

export const modifikatorApi = {
  listeGruppen: () =>
    request<ModifikatorGruppe[]>('GET', '/api/modifikator-gruppen'),
  listeArtikelZuweisungen: () =>
    request<{ artikelId: string; gruppeId: string; reihenfolge: number }[]>(
      'GET', '/api/artikel-modifikator-gruppen',
    ),
  erstelleGruppe: (input: ModifikatorGruppeErstellen) =>
    request<ModifikatorGruppe>('POST', '/api/modifikator-gruppen', input),
  aktualisiereGruppe: (id: string, input: ModifikatorGruppeAktualisieren) =>
    request<ModifikatorGruppe>('PATCH', `/api/modifikator-gruppen/${id}`, input),
  loescheGruppe: (id: string) =>
    request<void>('DELETE', `/api/modifikator-gruppen/${id}`),
  erstelleModifikator: (gruppeId: string, input: ModifikatorErstellen) =>
    request<ModifikatorGruppe>('POST', `/api/modifikator-gruppen/${gruppeId}/modifikatoren`, input),
  aktualisiereModifikator: (id: string, input: ModifikatorAktualisieren) =>
    request<ModifikatorGruppe>('PATCH', `/api/modifikatoren/${id}`, input),
  loescheModifikator: (id: string) =>
    request<void>('DELETE', `/api/modifikatoren/${id}`),
  getGruppenFuerArtikel: (artikelId: string) =>
    request<ModifikatorGruppe[]>('GET', `/api/artikel/${artikelId}/modifikator-gruppen`),
  setzeGruppenFuerArtikel: (artikelId: string, input: ArtikelGruppenZuweisung) =>
    request<ModifikatorGruppe[]>('PUT', `/api/artikel/${artikelId}/modifikator-gruppen`, input),
  importiere: (input: OptionenImport) =>
    request<OptionenImportErgebnis>('POST', '/api/modifikator-gruppen/import', input),

  // Bepreiste Varianten: Artikel, deren Preis an der Option haengt (siehe shared/bepreiste-varianten)
  listeVariantenErledigt: () =>
    request<VarianteErledigt[]>('GET', '/api/artikel-varianten-erledigt'),
  loeseVariantenAuf: (artikelId: string, input: VariantenAufloesen) =>
    request<VariantenAufloesenErgebnis>('POST', `/api/artikel/${artikelId}/varianten-aufloesen`, input),
  nimmVarianteZurueck: (artikelId: string, modifikatorId: string) =>
    request<void>('DELETE', `/api/artikel/${artikelId}/varianten-erledigt/${modifikatorId}`),
}

export type { Modifikator, ModifikatorGruppe }

// Sprachbestellung (optionales Modul): Synonyme je Artikel — Namen, die Kellner tatsächlich sagen
export const spracheApi = {
  /** Alle Artikel, die mindestens ein Synonym haben */
  synonyme: () =>
    request<ArtikelSynonyme[]>('GET', '/api/sprache/synonyme'),
  artikelSynonyme: (artikelId: string) =>
    request<ArtikelSynonymeErgebnis>('GET', `/api/sprache/artikel/${artikelId}/synonyme`),
  /** Ersetzt die Liste; die Antwort meldet Synonyme, die auch einen anderen Artikel meinen */
  setzeArtikelSynonyme: (artikelId: string, synonyme: string[]) =>
    request<ArtikelSynonymeErgebnis>('PUT', `/api/sprache/artikel/${artikelId}/synonyme`, { synonyme }),
}

export const lagerbuchungApi = {
  list: (filter: { von?: string; bis?: string }) =>
    request<Lagerbuchung[]>('GET', `/api/lagerbuchungen?${new URLSearchParams(filter).toString()}`),
  abgang:         (input: LagerAbgangInput) => request<Lagerbuchung>('POST', '/api/lagerbuchungen/abgang', input),
  korrektur:      (input: LagerKorrekturInput) => request<Lagerbuchung>('POST', '/api/lagerbuchungen/korrektur', input),
  anfangsbestand: (input: LagerAnfangsbestandInput) => request<LagerAnfangsbestandErgebnis>('POST', '/api/lagerbuchungen/anfangsbestand', input),
  stornieren:     (id: string) => request<Lagerbuchung>('POST', `/api/lagerbuchungen/${id}/stornieren`),
}

export const wareneingangApi = {
  list:       () => request<Wareneingang[]>('GET', '/api/wareneingaenge'),
  create:     (input: WareneingangInput) => request<Wareneingang>('POST', '/api/wareneingaenge', input),
  update:     (id: string, input: WareneingangUpdate) => request<Wareneingang>('PATCH', `/api/wareneingaenge/${id}`, input),
  stornieren: (id: string) => request<Wareneingang>('POST', `/api/wareneingaenge/${id}/stornieren`),
}

export const lagerstandApi = {
  bulk: (input: LagerstandBulkInput) =>
    request<void>('POST', '/api/lagerstand/bulk', input),
  wareneingangAusgabe: (input: { kasseId: string; druckerId?: string; lieferant?: string; positionen: { bezeichnung: string; menge: number }[] }) =>
    request<{ erfolgreich: boolean }>('POST', '/api/lagerstand/wareneingang-ausgabe', input),
  wareneingangEmail: (input: { empfaenger: string; lieferant?: string; positionen: { bezeichnung: string; menge: number }[] }) =>
    request<{ erfolgreich: boolean }>('POST', '/api/lagerstand/wareneingang-email', input),
}

export const seriennummerApi = {
  list: (opts: { artikelId?: string; status?: 'verfuegbar' | 'verkauft' } = {}) => {
    const p = new URLSearchParams()
    if (opts.artikelId) p.set('artikelId', opts.artikelId)
    if (opts.status)    p.set('status', opts.status)
    return request<Seriennummer[]>('GET', `/api/seriennummern?${p.toString()}`)
  },
  erfassen: (artikelId: string, seriennummern: string[]) =>
    request<Seriennummer[]>('POST', '/api/seriennummern', { artikelId, seriennummern }),
  remove: (id: string) =>
    request<void>('DELETE', `/api/seriennummern/${id}`),
}

// ---------------------------------------------------------------------------
// Kunden (CRM)
// ---------------------------------------------------------------------------

export const kundeApi = {
  naechsteNummer: (): Promise<{ nummer: number }> => request<{ nummer: number }>('GET', '/api/kunden/naechste-nummer'),
  list: (opts: { suche?: string; nurAktive?: boolean; limit?: number } = {}): Promise<Kunde[]> => {
    const p = new URLSearchParams()
    if (opts.suche)               p.set('suche',     opts.suche)
    if (opts.nurAktive === false)  p.set('nurAktive', 'false')
    if (opts.limit)                p.set('limit',     String(opts.limit))
    return request<Kunde[]>('GET', `/api/kunden?${p.toString()}`)
  },
  get: (id: string): Promise<Kunde> =>
    request<Kunde>('GET', `/api/kunden/${id}`),
  create: (input: KundeInput): Promise<Kunde> =>
    request<Kunde>('POST', '/api/kunden', input),
  update: (id: string, input: KundeUpdate): Promise<Kunde> =>
    request<Kunde>('PUT', `/api/kunden/${id}`, input),
  deactivate: (id: string): Promise<Kunde> =>
    request<Kunde>('DELETE', `/api/kunden/${id}`),
  reactivate: (id: string): Promise<Kunde> =>
    request<Kunde>('PUT', `/api/kunden/${id}`, { aktiv: true }),
  belege: (id: string): Promise<KundeBelegVorschau[]> =>
    request<KundeBelegVorschau[]>('GET', `/api/kunden/${id}/belege`),
}

// ---------------------------------------------------------------------------
// Angebote
// ---------------------------------------------------------------------------

export const lieferscheinApi = {
  list: (opts: { kundeId?: string; angebotId?: string; status?: LiferscheinStatus; limit?: number } = {}): Promise<LiferscheinResponse[]> => {
    const p = new URLSearchParams()
    if (opts.kundeId)   p.set('kundeId',   opts.kundeId)
    if (opts.angebotId) p.set('angebotId', opts.angebotId)
    if (opts.status)    p.set('status',    opts.status)
    if (opts.limit)     p.set('limit',     String(opts.limit))
    return request<LiferscheinResponse[]>('GET', `/api/lieferscheine?${p.toString()}`)
  },
  get: (id: string): Promise<LiferscheinResponse> =>
    request<LiferscheinResponse>('GET', `/api/lieferscheine/${id}`),
  create: (input: LiferscheinInput): Promise<LiferscheinResponse> =>
    request<LiferscheinResponse>('POST', '/api/lieferscheine', input),
  update: (id: string, input: LiferscheinUpdate): Promise<LiferscheinResponse> =>
    request<LiferscheinResponse>('PATCH', `/api/lieferscheine/${id}`, input),
  /** Offenen Lieferschein stornieren: Ware und Seriennummern sind wieder im Lager */
  stornieren: (id: string): Promise<LiferscheinResponse> =>
    request<LiferscheinResponse>('POST', `/api/lieferscheine/${id}/stornieren`, {}),
  drucken: (id: string, kasseId: string, druckerId?: string): Promise<{ erfolgreich: boolean }> =>
    request<{ erfolgreich: boolean }>('POST', `/api/lieferscheine/${id}/drucken`,
      { kasseId, ...(druckerId ? { druckerId } : {}) }),
  email: (id: string, empfaenger: string): Promise<{ erfolgreich: boolean }> =>
    request<{ erfolgreich: boolean }>('POST', `/api/lieferscheine/${id}/email`, { empfaenger }),
}

export const auftragApi = {
  list: (opts: { status?: KundenauftragStatus[]; kundeId?: string } = {}): Promise<AuftragResponse[]> => {
    const p = new URLSearchParams()
    if (opts.status?.length) p.set('status', opts.status.join(','))
    if (opts.kundeId)        p.set('kundeId', opts.kundeId)
    return request<AuftragResponse[]>('GET', `/api/kundenauftraege?${p.toString()}`)
  },
  get: (id: string): Promise<AuftragResponse> =>
    request<AuftragResponse>('GET', `/api/kundenauftraege/${id}`),
  create: (input: AuftragInput): Promise<AuftragResponse> =>
    request<AuftragResponse>('POST', '/api/kundenauftraege', input),
  update: (id: string, input: AuftragUpdate): Promise<AuftragResponse> =>
    request<AuftragResponse>('PATCH', `/api/kundenauftraege/${id}`, input),
}

/** Suche über den ganzen Bestand (nicht nur die zuletzt geladenen Belege) */
export const auftragsbelegSucheApi = {
  belege: (q: string): Promise<BelegSucheTreffer[]> =>
    request<BelegSucheTreffer[]>('GET', `/api/auftragsbelege/suche?q=${encodeURIComponent(q)}`),
  seriennummern: (q: string): Promise<SeriennummerTreffer[]> =>
    request<SeriennummerTreffer[]>('GET', `/api/seriennummern/suche?q=${encodeURIComponent(q)}`),
}

export const sammelrechnungApi = {
  list: (opts: { kundeId?: string; limit?: number } = {}): Promise<SammelrechnungResponse[]> => {
    const p = new URLSearchParams()
    if (opts.kundeId) p.set('kundeId', opts.kundeId)
    if (opts.limit)   p.set('limit',   String(opts.limit))
    return request<SammelrechnungResponse[]>('GET', `/api/sammelrechnungen?${p.toString()}`)
  },
  get: (id: string): Promise<SammelrechnungResponse> =>
    request<SammelrechnungResponse>('GET', `/api/sammelrechnungen/${id}`),
  create: (input: SammelrechnungInput): Promise<SammelrechnungResponse> =>
    request<SammelrechnungResponse>('POST', '/api/sammelrechnungen', input),
  drucken: (id: string, kasseId: string, druckerId?: string): Promise<{ erfolgreich: boolean }> =>
    request<{ erfolgreich: boolean }>('POST', `/api/sammelrechnungen/${id}/drucken`,
      { kasseId, ...(druckerId ? { druckerId } : {}) }),
  email: (id: string, empfaenger: string): Promise<{ erfolgreich: boolean }> =>
    request<{ erfolgreich: boolean }>('POST', `/api/sammelrechnungen/${id}/email`, { empfaenger }),
  /** Wartungsrechnungen freigeben: erst jetzt geht das Mail raus; der Ausdruck folgt am Bildschirm */
  freigeben: (ids: string[]): Promise<SammelrechnungFreigabeErgebnis> =>
    request<SammelrechnungFreigabeErgebnis>('POST', '/api/sammelrechnungen/freigeben', { ids }),
  /** Rechnung stornieren: sie bleibt bestehen, ihre Lieferscheine sind wieder offen */
  stornieren: (id: string, input: SammelrechnungStorno): Promise<SammelrechnungResponse> =>
    request<SammelrechnungResponse>('POST', `/api/sammelrechnungen/${id}/stornieren`, input),
  /** Rechnungsdatum ändern; 409 mit code 'datum_warnung' = nachfragen und mit `trotzdem` wiederholen */
  datum: (id: string, input: RechnungsdatumAendern): Promise<SammelrechnungResponse> =>
    request<SammelrechnungResponse>('POST', `/api/sammelrechnungen/${id}/datum`, input),
  /** Alte Rechnung stornieren, Lieferscheine ändern, neu verrechnen; Antwort ist die neue Rechnung */
  korrigieren: (id: string, input: SammelrechnungKorrektur): Promise<SammelrechnungResponse> =>
    request<SammelrechnungResponse>('POST', `/api/sammelrechnungen/${id}/korrigieren`, input),
  /** Per Mail verschickte Rechnungen, die noch nicht für die Buchhaltung ausgedruckt wurden */
  buchhaltung: (): Promise<SammelrechnungResponse[]> =>
    request<SammelrechnungResponse[]>('GET', '/api/sammelrechnungen/buchhaltung'),
  buchhaltungGedruckt: (ids: string[]): Promise<{ markiert: number }> =>
    request<{ markiert: number }>('POST', '/api/sammelrechnungen/buchhaltung/gedruckt', { ids }),
}

export const wartungsvertragApi = {
  list: (opts: { kundeId?: string; status?: WartungsvertragStatus } = {}): Promise<WartungsvertragResponse[]> => {
    const p = new URLSearchParams()
    if (opts.kundeId) p.set('kundeId', opts.kundeId)
    if (opts.status)  p.set('status',  opts.status)
    return request<WartungsvertragResponse[]>('GET', `/api/wartungsvertraege?${p.toString()}`)
  },
  get: (id: string): Promise<WartungsvertragResponse> =>
    request<WartungsvertragResponse>('GET', `/api/wartungsvertraege/${id}`),
  create: (input: WartungsvertragInput): Promise<WartungsvertragResponse> =>
    request<WartungsvertragResponse>('POST', '/api/wartungsvertraege', input),
  update: (id: string, input: WartungsvertragUpdate): Promise<WartungsvertragResponse> =>
    request<WartungsvertragResponse>('PATCH', `/api/wartungsvertraege/${id}`, input),
  /** Monatslauf: Vorschau (nichts wird angelegt) oder echt */
  lauf: (vorschau: boolean): Promise<WartungslaufResponse> =>
    request<WartungslaufResponse>('POST', '/api/wartungsvertraege/lauf', { vorschau }),
  faelligeRechnungen: (): Promise<WartungRechnungFaellig[]> =>
    request<WartungRechnungFaellig[]>('GET', '/api/wartungsvertraege/faellige-rechnungen'),
  abrechnen: (id: string): Promise<SammelrechnungResponse> =>
    request<SammelrechnungResponse>('POST', `/api/wartungsvertraege/${id}/abrechnen`),
  /** Alle Wartungsrechnungen mit verrechneten Lieferscheinen und Stand von Freigabe/Versand/Ausdruck */
  rechnungen: (): Promise<SammelrechnungResponse[]> =>
    request<SammelrechnungResponse[]>('GET', '/api/wartungsvertraege/rechnungen'),
}

export const gutscheinApi = {
  list: (opts: { status?: GutscheinStatus; kundeId?: string } = {}): Promise<GutscheinResponse[]> => {
    const p = new URLSearchParams()
    if (opts.status)  p.set('status',  opts.status)
    if (opts.kundeId) p.set('kundeId', opts.kundeId)
    return request<GutscheinResponse[]>('GET', `/api/gutscheine?${p}`)
  },
  get:        (id: string): Promise<GutscheinResponse> =>
    request<GutscheinResponse>('GET', `/api/gutscheine/${id}`),
  getByCode:  (code: string): Promise<GutscheinResponse> =>
    request<GutscheinResponse>('GET', `/api/gutscheine/code/${encodeURIComponent(code)}`),
  create:     (input: GutscheinInput): Promise<GutscheinResponse> =>
    request<GutscheinResponse>('POST', '/api/gutscheine', input),
  einloesen:  (id: string, input: GutscheinEinloesen): Promise<GutscheinEinloesungResult> =>
    request<GutscheinEinloesungResult>('POST', `/api/gutscheine/${id}/einloesen`, input),
  stornieren: (id: string): Promise<GutscheinResponse> =>
    request<GutscheinResponse>('POST', `/api/gutscheine/${id}/stornieren`),
  buchungen:  (id: string): Promise<GutscheinBuchungResponse[]> =>
    request<GutscheinBuchungResponse[]>('GET', `/api/gutscheine/${id}/buchungen`),
  drucken:    (id: string, kasseId: string, druckerId?: string): Promise<{ erfolgreich: boolean }> =>
    request<{ erfolgreich: boolean }>('POST', `/api/gutscheine/${id}/drucken`,
      { kasseId, ...(druckerId ? { druckerId } : {}) }),
  journal:    (von: string, bis: string): Promise<GutscheinJournal> =>
    request<GutscheinJournal>('GET', `/api/gutscheine/journal?von=${von}&bis=${bis}`),
}

/** Gutschein-Journal (Finanz): Bewegungen + tagesaktuelle Offen-Summe. */
export interface GutscheinJournal {
  von: string
  bis: string
  eintraege: {
    datum: string; typ: string; code: string; nummer: number
    betragCent: number; restCentNach: number
    verknuepfterCode: string | null; belegNummer: number | null; notiz: string | null
  }[]
  offen: { anzahl: number; summeCent: number; davonAbgelaufenCent: number }
}

/** CSV-Export des Gutschein-Journals als Datei-Download (authentifiziert). */
export async function downloadGutscheinJournalCsv(von: string, bis: string): Promise<void> {
  const token = getToken()
  const res = await fetch(`/api/gutscheine/journal.csv?von=${von}&bis=${bis}`, {
    headers: { Authorization: token ? `Bearer ${token}` : '' },
  })
  if (res.status === 401) { handleUnauthorized(); throw new ApiError(401, 'Nicht angemeldet') }
  if (!res.ok) throw new ApiError(res.status, `Export fehlgeschlagen (HTTP ${res.status})`)
  const disposition = res.headers.get('Content-Disposition') ?? ''
  const filename = disposition.match(/filename="([^"]+)"/)?.[1] ?? 'gutschein-journal.csv'
  const blob = await res.blob()
  const url  = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
}

export const offenerPostenApi = {
  list: (opts: { kundeId?: string; status?: OffenerPostenStatus | 'unbezahlt'; limit?: number } = {}): Promise<OffenerPostenResponse[]> => {
    const p = new URLSearchParams()
    if (opts.kundeId) p.set('kundeId', opts.kundeId)
    if (opts.status)  p.set('status',  opts.status)
    if (opts.limit)   p.set('limit',   String(opts.limit))
    return request<OffenerPostenResponse[]>('GET', `/api/offene-posten?${p}`)
  },
  get: (id: string): Promise<OffenerPostenResponse> =>
    request<OffenerPostenResponse>('GET', `/api/offene-posten/${id}`),
  create: (input: OffenerPostenInput): Promise<OffenerPostenResponse> =>
    request<OffenerPostenResponse>('POST', '/api/offene-posten', input),
  zahlung: (id: string, input: OffenerPostenZahlung): Promise<OffenerPostenResponse> =>
    request<OffenerPostenResponse>('POST', `/api/offene-posten/${id}/zahlung`, input),
  mahnung: (input: MahnungInput): Promise<OffenerPostenResponse[]> =>
    request<OffenerPostenResponse[]>('POST', '/api/offene-posten/mahnung', input),
  /** Letzte erfasste Zahlung zurücknehmen */
  zahlungZuruecknehmen: (id: string): Promise<OffenerPostenResponse> =>
    request<OffenerPostenResponse>('POST', `/api/offene-posten/${id}/zahlung/zuruecknehmen`, {}),
  statistik: (): Promise<{ anzahl: number; gesamtRestCent: number }> =>
    request<{ anzahl: number; gesamtRestCent: number }>('GET', '/api/offene-posten/statistik'),
}

export const angebotApi = {
  list: (opts: { status?: AngebotStatus; limit?: number } = {}): Promise<AngebotResponse[]> => {
    const p = new URLSearchParams()
    if (opts.status) p.set('status', opts.status)
    if (opts.limit)  p.set('limit',  String(opts.limit))
    return request<AngebotResponse[]>('GET', `/api/angebote?${p.toString()}`)
  },
  get: (id: string): Promise<AngebotResponse> =>
    request<AngebotResponse>('GET', `/api/angebote/${id}`),
  create: (input: AngebotInput): Promise<AngebotResponse> =>
    request<AngebotResponse>('POST', '/api/angebote', input),
  update: (id: string, input: AngebotUpdate): Promise<AngebotResponse> =>
    request<AngebotResponse>('PATCH', `/api/angebote/${id}`, input),
}

// ---------------------------------------------------------------------------
// Lieferbestellungen (Lieferando / Mergeport)
// ---------------------------------------------------------------------------

export const lieferApi = {
  list: (kasseId: string, opts: { nurNeu?: boolean; limit?: number } = {}): Promise<LieferbestellungResponse[]> => {
    const p = new URLSearchParams({ kasseId })
    if (opts.nurNeu) p.set('nurNeu', 'true')
    if (opts.limit)  p.set('limit',  String(opts.limit))
    return request<LieferbestellungResponse[]>('GET', `/api/lieferbestellungen?${p.toString()}`)
  },
  updateStatus: (id: string, input: LieferbestellungUpdate): Promise<LieferbestellungResponse> =>
    request<LieferbestellungResponse>('PATCH', `/api/lieferbestellungen/${id}`, input),
  drucken: (id: string, druckerId?: string): Promise<{ erfolgreich: boolean }> =>
    request<{ erfolgreich: boolean }>('POST', `/api/lieferbestellungen/${id}/drucken`, druckerId ? { druckerId } : {}),
  webhookUrls: (kasseId: string): Promise<{ webhookSecret: string; urls: { lieferando: string; mergeport: string; custom: string } }> =>
    request('GET', `/api/kassen/${kasseId}/webhook-url`),
}

/**
 * Antwort des Positions-Updates und des Verwerfens. `stornoBon` steht NUR drin,
 * wenn beim Storno (einer Position oder des ganzen Tisches) der Korrekturbon
 * ein Ziel nicht erreicht hat — dann muss der Kellner es erfahren, sonst
 * bereitet die Station weiter zu.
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

export const mandantApi = {
  getModule: (): Promise<MandantModule> =>
    request<MandantModule>('GET', '/api/mandanten/module'),
  patchModule: (input: MandantModuleUpdate): Promise<MandantModule> =>
    request<MandantModule>('PATCH', '/api/mandanten/module', input),
  getStammdaten: (): Promise<MandantStammdaten> =>
    request<MandantStammdaten>('GET', '/api/mandanten/stammdaten'),
  getNummernkreise: (): Promise<Nummernkreise> =>
    request<Nummernkreise>('GET', '/api/mandanten/nummernkreise'),
  patchStammdaten: (input: MandantStammdatenUpdate): Promise<MandantStammdaten> =>
    request<MandantStammdaten>('PATCH', '/api/mandanten/stammdaten', input),
  getFreigaben: (): Promise<MandantFreigaben> =>
    request<MandantFreigaben>('GET', '/api/mandanten/freigaben'),
  patchFreigaben: (input: MandantFreigabenUpdate): Promise<MandantFreigaben> =>
    request<MandantFreigaben>('PATCH', '/api/mandanten/freigaben', input),
  getPinLaenge: (): Promise<MandantPinLaenge> =>
    request<MandantPinLaenge>('GET', '/api/mandanten/pin-laenge'),
  patchPinLaenge: (input: MandantPinLaengeUpdate): Promise<MandantPinLaenge> =>
    request<MandantPinLaenge>('PATCH', '/api/mandanten/pin-laenge', input),
  /** Geschäftstag: Tagesbeginn-Historie + aktueller Geschäftstag (jeder Angemeldete) */
  getTagesbeginn: (): Promise<TagesbeginnStand> =>
    request<TagesbeginnStand>('GET', '/api/mandanten/tagesbeginn'),
  /** Neuer Tagesbeginn ab Stichtag (nur Admin) */
  postTagesbeginn: (input: TagesbeginnInput): Promise<TagesbeginnStand> =>
    request<TagesbeginnStand>('POST', '/api/mandanten/tagesbeginn', input),
  /** Geplanten Wechsel zurücknehmen (nur Admin; nur Stichtage in der Zukunft) */
  deleteTagesbeginn: (id: string): Promise<TagesbeginnStand> =>
    request<TagesbeginnStand>('DELETE', `/api/mandanten/tagesbeginn/${encodeURIComponent(id)}`),
}

// ---------------------------------------------------------------------------
// Stripe-Zahlung pro Mandant (Keys write-only, Status ohne Klartext-Secrets)
// ---------------------------------------------------------------------------

export interface MandantStripeStatus {
  secretKeyGesetzt:      boolean
  webhookSecretGesetzt:  boolean
  eigenesKontoAktiv:     boolean
  globalerFallbackAktiv: boolean
  /** Pfad, den der Mandant in Stripe als Webhook-URL eintragen muss (Domain davor) */
  webhookPfad:           string
}
export interface MandantStripeUpdate {
  /** sk_… setzen; null/'' = löschen; weglassen = unverändert */
  secretKey?:     string | null
  /** whsec_… setzen; null/'' = löschen; weglassen = unverändert */
  webhookSecret?: string | null
}
/** Ergebnis des Verbindungstests gegen die Stripe-API. */
export interface StripeTestErgebnis {
  ok:          boolean
  grund?:      'nicht_konfiguriert' | 'stripe_fehler'
  fehler?:     string
  /** true = eigene Mandant-Keys, false = globaler Env-Fallback */
  eigene?:     boolean
  /** Live-Modus (sk_live_…) statt Test-Modus */
  livemodus?:  boolean
  waehrungen?: string[]
}
export const stripeApi = {
  get:   (): Promise<MandantStripeStatus> =>
    request<MandantStripeStatus>('GET', '/api/mandanten/stripe'),
  patch: (input: MandantStripeUpdate): Promise<MandantStripeStatus> =>
    request<MandantStripeStatus>('PATCH', '/api/mandanten/stripe', input),
  test:  (): Promise<StripeTestErgebnis> =>
    request<StripeTestErgebnis>('POST', '/api/mandanten/stripe/test'),
}

// ---------------------------------------------------------------------------
// Inventur (dokumentierte Bestandsaufnahme)
// ---------------------------------------------------------------------------

export type InventurStatus = 'offen' | 'abgeschlossen'
export interface InventurListeEintrag {
  id:               string
  bezeichnung:      string
  status:           InventurStatus
  erstelltVon:      string
  createdAt:        string
  abgeschlossenAm:  string | null
  anzahlPositionen: number
  anzahlGezaehlt:   number
}
export interface InventurPositionDto {
  artikelId:   string
  bezeichnung: string
  sollMenge:   number
  istMenge:    number | null
  differenz:   number | null
  einkaufspreisCent: number | null
}
export interface InventurDetail {
  id:              string
  bezeichnung:     string
  status:          InventurStatus
  erstelltVon:     string
  createdAt:       string
  abgeschlossenAm: string | null
  positionen:      InventurPositionDto[]
}
export const rksvSelbsttestApi = {
  ausfuehren: (kasseId: string): Promise<SignaturSelbsttestErgebnis> =>
    request<SignaturSelbsttestErgebnis>('GET', `/api/rksv/signatur-selbsttest?kasseId=${encodeURIComponent(kasseId)}`),
  downloadCsv: async (kasseId: string, dateiname: string): Promise<void> => {
    const token = getToken()
    const res = await fetch(`/api/rksv/signatur-selbsttest.csv?kasseId=${encodeURIComponent(kasseId)}`, {
      headers: { Authorization: token ? `Bearer ${token}` : '' },
    })
    if (!res.ok) throw new ApiError(res.status, 'Download fehlgeschlagen')
    const blob = await res.blob()
    const url  = URL.createObjectURL(blob)
    const a    = document.createElement('a')
    a.href     = url
    a.download = dateiname
    a.click()
    URL.revokeObjectURL(url)
  },
}

export const inventurApi = {
  list:   (): Promise<InventurListeEintrag[]> => request<InventurListeEintrag[]>('GET', '/api/inventuren'),
  get:    (id: string): Promise<InventurDetail> => request<InventurDetail>('GET', `/api/inventuren/${id}`),
  create: (bezeichnung?: string): Promise<{ id: string }> =>
    request<{ id: string }>('POST', '/api/inventuren', bezeichnung ? { bezeichnung } : {}),
  patchZaehlung: (id: string, positionen: { artikelId: string; istMenge: number | null }[]): Promise<void> =>
    request<void>('PATCH', `/api/inventuren/${id}/zaehlung`, { positionen }),
  abschliessen: (id: string): Promise<{ gebucht: number; ungezaehlt: number }> =>
    request<{ gebucht: number; ungezaehlt: number }>('POST', `/api/inventuren/${id}/abschliessen`),
  remove: (id: string): Promise<void> => request<void>('DELETE', `/api/inventuren/${id}`),
  drucken: (id: string, kasseId: string, druckerId?: string): Promise<{ erfolgreich: boolean }> =>
    request<{ erfolgreich: boolean }>('POST', `/api/inventuren/${id}/drucken`,
      { kasseId, ...(druckerId ? { druckerId } : {}) }),
  email: (id: string, empfaenger: string): Promise<{ erfolgreich: boolean }> =>
    request<{ erfolgreich: boolean }>('POST', `/api/inventuren/${id}/email`, { empfaenger }),
  downloadProtokoll: async (id: string, dateiname: string): Promise<void> => {
    const token = getToken()
    const res = await fetch(`/api/inventuren/${id}/protokoll.csv`, { headers: { Authorization: token ? `Bearer ${token}` : '' } })
    if (!res.ok) throw new ApiError(res.status, 'Download fehlgeschlagen')
    const blob = await res.blob()
    const url  = URL.createObjectURL(blob)
    const a    = document.createElement('a')
    a.href     = url
    a.download = dateiname
    a.click()
    URL.revokeObjectURL(url)
  },
}

// ---------------------------------------------------------------------------
// Kassen-Status (Zertifikats-Ablauf)
// ---------------------------------------------------------------------------

export interface KasseStatus {
  kasseId:       string
  bezeichnung:   string | null
  status:        string
  seeGueltigBis: string   // ISO-Datum
  seeRestTage:   number
  seeAbgelaufen: boolean
}

export interface JahresbelegStatus {
  jahr:                  number
  jahresbelegFaellig:    boolean
  jahresbelegErstelltAm: string | null   // ISO-Datum oder null
}

export const kasseApi = {
  getStatus: (kasseId: string): Promise<KasseStatus> =>
    request<KasseStatus>('GET', `/api/kassen/${kasseId}/status`),

  getJahresbelegStatus: (kasseId: string): Promise<JahresbelegStatus> =>
    request<JahresbelegStatus>('GET', `/api/kassen/${kasseId}/jahresbeleg-status`),

  updateBezeichnung: (kasseId: string, input: KasseBezeichnungUpdate): Promise<{ id: string; bezeichnung: string }> =>
    request<{ id: string; bezeichnung: string }>('PATCH', `/api/kassen/${kasseId}/bezeichnung`, input),

  liste: (): Promise<KasseListeItem[]> =>
    request<KasseListeItem[]>('GET', '/api/kassen'),

  anlegen: (input: WeitereKasseInput): Promise<WeitereKasseResponse> =>
    request<WeitereKasseResponse>('POST', '/api/kassen', input),

  /** RKSV-konforme Stilllegung: Schlussbeleg + status='ausser_betrieb', optional FON-Abmeldung. */
  ausserBetrieb: (kasseId: string, credentials?: FonCredentials): Promise<KasseAusserBetrieb> =>
    request<KasseAusserBetrieb>('POST', `/api/kassen/${kasseId}/ausser-betrieb`, credentials ? { credentials } : {}),
}

/** Ergebnis der Außerbetriebnahme (siehe backend nimmKasseAusserBetrieb). */
export interface KasseAusserBetrieb {
  schlussbeleg: BelegResponse
  fonMeldung?:  FonMeldung
}

// ---------------------------------------------------------------------------
// Health-Check (Systeminfo)
// ---------------------------------------------------------------------------

export interface HealthStatus {
  status:     'ok' | 'degraded'
  version:    string
  uptimeSek:  number
  timestamp:  string
  checks: {
    db: 'ok' | 'unreachable'
  }
}

export const healthApi = {
  get: (): Promise<HealthStatus> =>
    request<HealthStatus>('GET', '/api/health'),
}

// ---------------------------------------------------------------------------
// Monitoring (admin)
// ---------------------------------------------------------------------------

export interface DruckerPingStatus {
  quelle:     'beleg' | 'bonier'
  name:       string
  ip:         string
  port:       number
  ok:         boolean
  statusByte: boolean
  dauerMs:    number
  fehler:     string | null
  geprueftAm: string
}

/** Was jeder Admin sieht: die Drucker seines Betriebs. */
export interface MonitoringBasis {
  timestamp:   string
  version:     string
  druckerKeepAlive: {
    intervallSekunden: number
    drucker:           DruckerPingStatus[]
  }
}

/** Zusätzlich für den Betreiber: Werte des ganzen Rechners. */
export interface MonitoringStatus extends MonitoringBasis {
  uptimeSek:   number
  nodeVersion: string
  platform:    string
  db: {
    ok:       boolean
    latenzMs: number | null
  }
  speicher: {
    pfad:        string
    gesamtGb:    number | null
    freiGb:      number | null
    freiProzent: number | null
    zustand:     'ok' | 'knapp' | 'kritisch' | 'unbekannt'
  }
  memory: {
    heapUsedMb:  number
    heapTotalMb: number
    heapLimitMb: number
    rssMb:       number
    externalMb:  number
  }
  cpu: {
    userMs:   number
    systemMs: number
  }
  system: {
    loadAvg1:   number
    loadAvg5:   number
    freeMemMb:  number
    totalMemMb: number
  }
}

export const monitoringApi = {
  /** Für jeden Admin: nur der Teil des eigenen Betriebs (Drucker). */
  get: (): Promise<MonitoringBasis> =>
    request<MonitoringBasis>('GET', '/api/admin/monitoring'),
  /** NUR für den Betreiber aufrufen: sonst fehlen die Werte des Rechners in der Antwort. */
  system: (): Promise<MonitoringStatus> =>
    request<MonitoringStatus>('GET', '/api/admin/monitoring'),
  setKeepAlive: (intervallSekunden: number): Promise<{ intervallSekunden: number }> =>
    request('PATCH', '/api/admin/monitoring/keep-alive', { intervallSekunden }),
  pruefeDrucker: (): Promise<{ drucker: DruckerPingStatus[] }> =>
    request('POST', '/api/admin/monitoring/keep-alive/pruefen'),
}

// ---------------------------------------------------------------------------
// Kassenbuch
// ---------------------------------------------------------------------------

export const kassenbuchApi = {
  liste: (kasseId: string, von: string, bis: string): Promise<KassenbuchResponse> =>
    request<KassenbuchResponse>('GET', `/api/kassenbuch?kasseId=${kasseId}&von=${von}&bis=${bis}`),

  erstelle: (input: KassenbuchBuchungInput): Promise<KassenbuchBuchung> =>
    request<KassenbuchBuchung>('POST', '/api/kassenbuch', input),

  drucken: (kasseId: string, von: string, bis: string, druckerId?: string): Promise<{ erfolgreich: boolean }> =>
    request<{ erfolgreich: boolean }>('POST', '/api/kassenbuch/drucken', { kasseId, von, bis, ...(druckerId ? { druckerId } : {}) }),
}

// ---------------------------------------------------------------------------
// Kundendisplay
// ---------------------------------------------------------------------------

export interface DisplayPosition {
  bezeichnung: string
  menge:       number
  preisCent:   number
}

export type DisplayEventPayload =
  | { typ: 'warenkorb'; positionen: DisplayPosition[]; summeCent: number }
  | { typ: 'beleg_erstellt'; belegNummer: number; summeCent: number; belegId?: string }
  | { typ: 'leer' }

export const displayApi = {
  push: (kasseId: string, event: DisplayEventPayload) =>
    request<{ ok: boolean }>('POST', '/api/display', { kasseId, event }),
}

// ---------------------------------------------------------------------------
// Digitaler Beleg — öffentliche Web-Ansicht (KEIN Login)
// ---------------------------------------------------------------------------

export interface OeffentlicherBeleg {
  firmenname: string
  uid:        string
  kassenId:   string
  beleg:      BelegResponse
}

export const oeffentlicherBelegApi = {
  /** Ruft den öffentlichen Beleg ohne Auth ab (der Gast hat den QR gescannt). */
  get: async (belegId: string): Promise<OeffentlicherBeleg> => {
    const res = await fetch(`/api/oeffentlich/beleg/${belegId}`)
    if (!res.ok) {
      throw new Error(res.status === 404 ? 'Beleg nicht gefunden' : `Beleg konnte nicht geladen werden (${res.status})`)
    }
    return res.json() as Promise<OeffentlicherBeleg>
  },
}

// ---------------------------------------------------------------------------
// E-Mail-Versand
// ---------------------------------------------------------------------------

export const emailApi = {
  sendBeleg: (belegId: string, empfaenger: string) =>
    request<{ erfolgreich: boolean }>('POST', `/api/belege/${belegId}/email`, { empfaenger }),
}

// ---------------------------------------------------------------------------
// Tischreservierungen
// ---------------------------------------------------------------------------

export interface TischVerfuegbarkeit {
  id:                 string
  bezeichnung:        string
  bereichName:        string
  plaetze:            number
  onlineReservierbar: boolean
  frei:               boolean
  belegtDurch?:       string
}

export const reservierungApi = {
  list: (opts: { kasseId?: string; datumVon?: string; datumBis?: string; limit?: number } = {}): Promise<ReservierungResponse[]> => {
    const p = new URLSearchParams()
    if (opts.kasseId)  p.set('kasseId',  opts.kasseId)
    if (opts.datumVon) p.set('datumVon', opts.datumVon)
    if (opts.datumBis) p.set('datumBis', opts.datumBis)
    if (opts.limit)    p.set('limit',    String(opts.limit))
    return request<ReservierungResponse[]>('GET', `/api/reservierungen?${p.toString()}`)
  },
  erstellen: (input: ReservierungInput): Promise<ReservierungResponse> =>
    request<ReservierungResponse>('POST', '/api/reservierungen', input),
  aktualisieren: (id: string, input: ReservierungUpdate): Promise<ReservierungResponse> =>
    request<ReservierungResponse>('PATCH', `/api/reservierungen/${id}`, input),
  loeschen: (id: string): Promise<void> =>
    request<void>('DELETE', `/api/reservierungen/${id}`),
  /** Tische mit Verfügbarkeit im gewünschten Zeitraum (frei/belegt + durch wen) */
  tischVerfuegbarkeit: (opts: { kasseId: string; datum: string; zeitVon: string; dauer: number; ausserId?: string }): Promise<TischVerfuegbarkeit[]> => {
    const p = new URLSearchParams({
      kasseId: opts.kasseId, datum: opts.datum, zeitVon: opts.zeitVon, dauer: String(opts.dauer),
    })
    if (opts.ausserId) p.set('ausserId', opts.ausserId)
    return request<TischVerfuegbarkeit[]>('GET', `/api/reservierungen/tische?${p.toString()}`)
  },
  getOnlineBuchung: (kasseId: string): Promise<{ onlineBuchungAktiv: boolean; buchungUrl: string }> =>
    request('GET', `/api/kassen/${kasseId}/online-buchung`),
  setOnlineBuchung: (kasseId: string, aktiv: boolean): Promise<{ onlineBuchungAktiv: boolean; buchungUrl: string }> =>
    request('PATCH', `/api/kassen/${kasseId}/online-buchung`, { aktiv }),
}

// Öffentliche Buchungs-API (kein JWT)
export const buchungApi = {
  getInfo: async (kasseId: string): Promise<OnlineBuchungInfo> => {
    const res = await fetch(`/api/buchung/${kasseId}`)
    if (!res.ok) throw new Error('Buchungsinfo nicht verfügbar')
    return res.json() as Promise<OnlineBuchungInfo>
  },
  buchen: async (kasseId: string, input: OnlineBuchungInput): Promise<{ id: string; datum: string; zeitVon: string; name: string; onlineToken: string }> => {
    const res = await fetch(`/api/buchung/${kasseId}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    })
    if (!res.ok) {
      const body = await res.json() as { fehler?: string }
      throw new Error(body.fehler ?? 'Buchung fehlgeschlagen')
    }
    return res.json() as Promise<{ id: string; datum: string; zeitVon: string; name: string; onlineToken: string }>
  },
  stornieren: async (kasseId: string, token: string): Promise<void> => {
    const res = await fetch(`/api/buchung/${kasseId}/stornieren/${token}`, { method: 'POST' })
    if (!res.ok) {
      const body = await res.json() as { fehler?: string }
      throw new Error(body.fehler ?? 'Stornierung fehlgeschlagen')
    }
  },
}

// ---------------------------------------------------------------------------
// Personalzeiterfassung
// ---------------------------------------------------------------------------

export const zeiterfassungApi = {
  stempeln: (input: StempelInput): Promise<StempelResponse> =>
    request<StempelResponse>('POST', '/api/zeiterfassung/stempeln', input),
  aktuell: (): Promise<ArbeitszeitResponse[]> =>
    request<ArbeitszeitResponse[]>('GET', '/api/zeiterfassung/aktuell'),
  list: (opts: { kasseId?: string; userId?: string; datumVon?: string; datumBis?: string; nurOffen?: boolean; limit?: number } = {}): Promise<ArbeitszeitResponse[]> => {
    const p = new URLSearchParams()
    if (opts.kasseId)  p.set('kasseId',  opts.kasseId)
    if (opts.userId)   p.set('userId',   opts.userId)
    if (opts.datumVon) p.set('datumVon', opts.datumVon)
    if (opts.datumBis) p.set('datumBis', opts.datumBis)
    if (opts.nurOffen) p.set('nurOffen', 'true')
    if (opts.limit)    p.set('limit',    String(opts.limit))
    return request<ArbeitszeitResponse[]>('GET', `/api/zeiterfassung?${p.toString()}`)
  },
  erstellen: (input: ArbeitszeitInput): Promise<ArbeitszeitResponse> =>
    request<ArbeitszeitResponse>('POST', '/api/zeiterfassung', input),
  aktualisieren: (id: string, input: ArbeitszeitUpdate): Promise<ArbeitszeitResponse> =>
    request<ArbeitszeitResponse>('PATCH', `/api/zeiterfassung/${id}`, input),
  loeschen: (id: string): Promise<void> =>
    request<void>('DELETE', `/api/zeiterfassung/${id}`),
}

// ---------------------------------------------------------------------------
// BMD-Export
// ---------------------------------------------------------------------------

export async function downloadBmdExport(opts: {
  kasseId:  string
  vonDatum?: string
  bisDatum?: string
  /** Rechnungen aus dem Angebotszweig (SR-/ST-Nummern) mit ausgeben */
  rechnungen?: boolean
}): Promise<{ anzahl: number }> {
  const params = new URLSearchParams({ kasseId: opts.kasseId })
  if (opts.vonDatum) params.set('vonDatum', opts.vonDatum)
  if (opts.bisDatum) params.set('bisDatum', opts.bisDatum)
  if (opts.rechnungen) params.set('rechnungen', 'true')

  const token = getToken()
  const res = await fetch(`/api/export/bmd?${params}`, {
    headers: { Authorization: token ? `Bearer ${token}` : '' },
  })

  if (res.status === 401) { handleUnauthorized(); throw new ApiError(401, 'Nicht angemeldet') }
  if (!res.ok) {
    const text = await res.text()
    const fehler = text ? (JSON.parse(text) as { fehler?: string })?.fehler ?? `HTTP ${res.status}` : `HTTP ${res.status}`
    throw new ApiError(res.status, fehler)
  }

  const anzahl = parseInt(res.headers.get('X-Anzahl-Belege') ?? '0', 10)
  const disposition = res.headers.get('Content-Disposition') ?? ''
  const filename = disposition.match(/filename="([^"]+)"/)?.[1] ?? 'bmd-export.csv'

  const blob = await res.blob()
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  URL.revokeObjectURL(url)

  return { anzahl }
}

// ---------------------------------------------------------------------------
// Werbefolien
// ---------------------------------------------------------------------------

export const werbefolienApi = {
  list: (): Promise<WerbefolieResponse[]> =>
    request<WerbefolieResponse[]>('GET', '/api/werbefolien'),
  erstellen: (input: WerbefolieInput): Promise<WerbefolieResponse> =>
    request<WerbefolieResponse>('POST', '/api/werbefolien', input),
  aktualisieren: (id: string, input: WerbefolieUpdate): Promise<WerbefolieResponse> =>
    request<WerbefolieResponse>('PATCH', `/api/werbefolien/${id}`, input),
  loeschen: (id: string): Promise<void> =>
    request<void>('DELETE', `/api/werbefolien/${id}`),
}

// ---------------------------------------------------------------------------
// Dienstplan
// ---------------------------------------------------------------------------

export const dienstplanApi = {
  list: (opts: { kasseId?: string; userId?: string; datumVon?: string; datumBis?: string; limit?: number } = {}): Promise<DienstplanSchichtResponse[]> => {
    const p = new URLSearchParams()
    if (opts.kasseId)  p.set('kasseId',  opts.kasseId)
    if (opts.userId)   p.set('userId',   opts.userId)
    if (opts.datumVon) p.set('datumVon', opts.datumVon)
    if (opts.datumBis) p.set('datumBis', opts.datumBis)
    if (opts.limit)    p.set('limit',    String(opts.limit))
    return request<DienstplanSchichtResponse[]>('GET', `/api/dienstplan?${p.toString()}`)
  },
  erstellen: (input: DienstplanSchichtInput): Promise<DienstplanSchichtResponse> =>
    request<DienstplanSchichtResponse>('POST', '/api/dienstplan', input),
  aktualisieren: (id: string, input: DienstplanSchichtUpdate): Promise<DienstplanSchichtResponse> =>
    request<DienstplanSchichtResponse>('PATCH', `/api/dienstplan/${id}`, input),
  loeschen: (id: string): Promise<void> =>
    request<void>('DELETE', `/api/dienstplan/${id}`),
}

// ---------------------------------------------------------------------------
// Self-Checkout (öffentlich)
// ---------------------------------------------------------------------------

export interface SelfCheckoutTab {
  tabId?:    string
  tisch:     string
  kellner?:  string
  offen:     boolean
  positionen: { bezeichnung: string; menge: number; preisCent: number; gesamtCent: number }[]
  summeCent:  number
  geoffnetAm?: string
}

export const selfcheckoutApi = {
  ladeTab: async (kasseId: string, tisch: string): Promise<SelfCheckoutTab> => {
    const params = new URLSearchParams({ kasseId, tisch })
    const res = await fetch(`/api/selfcheckout?${params}`)
    if (!res.ok) {
      const body = await res.json() as { fehler?: string }
      throw new Error(body.fehler ?? 'Fehler beim Laden')
    }
    return res.json() as Promise<SelfCheckoutTab>
  },
  zahlungAnfordern: async (kasseId: string, tisch: string): Promise<{ erfolgreich: boolean; summeCent: number }> => {
    const res = await fetch('/api/selfcheckout/zahlung-anfordern', {
      method:  'POST',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify({ kasseId, tisch }),
    })
    if (!res.ok) {
      const body = await res.json() as { fehler?: string }
      throw new Error(body.fehler ?? 'Fehler')
    }
    return res.json() as Promise<{ erfolgreich: boolean; summeCent: number }>
  },
}

// ---------------------------------------------------------------------------
// Kassen-Erweiterungseinstellungen
// ---------------------------------------------------------------------------

export const kasseErweiterungApi = {
  getAbschluss: (kasseId: string): Promise<{ abschlussEmail: string | null; autoAbschlussUhrzeit: string | null }> =>
    request('GET', `/api/kassen/${kasseId}/abschluss-email`),
  setAbschluss: (
    kasseId: string,
    patch: { abschlussEmail?: string | null; autoAbschlussUhrzeit?: string | null },
  ): Promise<{ abschlussEmail: string | null; autoAbschlussUhrzeit: string | null }> =>
    request('PATCH', `/api/kassen/${kasseId}/abschluss-email`, patch),
  getSelfCheckout: (kasseId: string): Promise<{ selfCheckoutAktiv: boolean; selfCheckoutUrl: string }> =>
    request('GET', `/api/kassen/${kasseId}/self-checkout`),
  setSelfCheckout: (kasseId: string, aktiv: boolean): Promise<{ selfCheckoutAktiv: boolean }> =>
    request('PATCH', `/api/kassen/${kasseId}/self-checkout`, { aktiv }),
}


// ---------------------------------------------------------------------------
// Ticketing (Modul)
// ---------------------------------------------------------------------------

export interface TicketAdressen {
  ticketBasisUrl:  string | null
  einlassBasisUrl: string | null
}

export const ticketingApi = {
  einstellungen:      (): Promise<TicketAdressen> =>
    request('GET', '/api/ticketing/einstellungen'),
  setzeEinstellungen: (adressen: TicketAdressen): Promise<TicketAdressen> =>
    request('PUT', '/api/ticketing/einstellungen', adressen),

  einlassGeraete:      (): Promise<EinlassGeraet[]> =>
    request('GET', '/api/ticketing/einlass-geraete'),
  einlassGeraetAnlegen: (name: string): Promise<EinlassGeraetAngelegt> =>
    request('POST', '/api/ticketing/einlass-geraete', { name }),
  einlassGeraetSperren: (id: string): Promise<EinlassGeraet> =>
    request('POST', `/api/ticketing/einlass-geraete/${id}/sperren`),
  einlassLog:          (eventId: string): Promise<EinlassLogEintrag[]> =>
    request('GET', `/api/ticketing/events/${eventId}/einlass-log`),

  events:        (): Promise<TicketEventUebersicht[]> =>
    request('GET', '/api/ticketing/events'),
  event:         (id: string): Promise<TicketEventDetail> =>
    request('GET', `/api/ticketing/events/${id}`),
  erstelleEvent: (input: TicketEventInput): Promise<TicketEventDetail> =>
    request('POST', '/api/ticketing/events', input),
  aendereEvent:  (id: string, input: TicketEventUpdate): Promise<TicketEventDetail> =>
    request('PATCH', `/api/ticketing/events/${id}`, input),
  loescheEvent:  (id: string): Promise<void> =>
    request('DELETE', `/api/ticketing/events/${id}`),

  setzeBaender:  (eventId: string, input: TicketBaenderSetzen): Promise<TicketBand[]> =>
    request('PUT', `/api/ticketing/events/${eventId}/baender`, input),

  erstelleArt:   (eventId: string, input: TicketArtInput): Promise<TicketArt> =>
    request('POST', `/api/ticketing/events/${eventId}/arten`, input),
  aendereArt:    (artId: string, input: TicketArtUpdate): Promise<TicketArt> =>
    request('PATCH', `/api/ticketing/arten/${artId}`, input),
  loescheArt:    (artId: string): Promise<void> =>
    request('DELETE', `/api/ticketing/arten/${artId}`),

  tickets:       (eventId: string, suche?: string): Promise<TicketAdmin[]> =>
    request('GET', `/api/ticketing/events/${eventId}/tickets${suche ? `?suche=${encodeURIComponent(suche)}` : ''}`),
  ausstellen:    (eventId: string, input: TicketAusstellenInput): Promise<TicketAusstellenAntwort> =>
    request('POST', `/api/ticketing/events/${eventId}/tickets`, input),
  stornieren:    (ticketId: string): Promise<TicketAdmin> =>
    request('POST', `/api/ticketing/tickets/${ticketId}/stornieren`),
  senden:        (ticketIds: string[], email: string): Promise<{ erfolgreich: boolean; fehler?: string }> =>
    request('POST', '/api/ticketing/tickets/senden', { ticketIds, email }),

  // Ticketshop (Online-Verkauf)
  shopEinstellungen:      (): Promise<TicketShopEinstellungenAntwort> =>
    request('GET', '/api/ticketing/shop-einstellungen'),
  setzeShopEinstellungen: (input: TicketShopEinstellungen): Promise<TicketShopEinstellungenAntwort> =>
    request('PUT', '/api/ticketing/shop-einstellungen', input),
  bestellungen:           (eventId: string): Promise<TicketBestellungAdmin[]> =>
    request('GET', `/api/ticketing/events/${eventId}/bestellungen`),
  bestellungSenden:       (bestellungId: string, email?: string): Promise<{ erfolgreich: boolean; fehler?: string }> =>
    request('POST', `/api/ticketing/bestellungen/${bestellungId}/senden`, email ? { email } : {}),

  personendatenLoeschen:  (eventId: string): Promise<{ tickets: number; bestellungen: number }> =>
    request('POST', `/api/ticketing/events/${eventId}/personendaten-loeschen`),
}

/** PDF der gewählten Tickets in neuem Tab öffnen (authentifizierter Abruf). */
export async function oeffneTicketsPdf(ticketIds: string[]): Promise<void> {
  // Tab SOFORT öffnen — nach dem await blockieren Browser das als Popup
  const fenster = window.open('', '_blank')
  const token = getToken()
  const res = await fetch(`/api/ticketing/tickets/pdf?ids=${ticketIds.join(',')}`, {
    headers: { Authorization: token ? `Bearer ${token}` : '' },
  })
  if (res.status === 401) { fenster?.close(); handleUnauthorized(); throw new ApiError(401, 'Nicht angemeldet') }
  if (!res.ok) { fenster?.close(); throw new ApiError(res.status, `PDF fehlgeschlagen (HTTP ${res.status})`) }
  const url = URL.createObjectURL(await res.blob())
  if (fenster) fenster.location.href = url
  else window.location.href = url
}
