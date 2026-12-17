/**
 * Client für die Portal-API.
 *
 * Alle Aufrufe laufen über `erstelleClient`: Fehler werden zu `ApiError` mit verständlicher Meldung, 204 liefert
 * nichts, und ein 401 auf einer Sitzungs-Anfrage meldet den Benutzer ab (Sitzung abgelaufen). Der Fetch ist
 * einsetzbar, damit sich das Verhalten ohne Netz testen lässt.
 */

import type {
  AlarmeAntwort, AlarmTestErgebnis, ArchivEintrag, AuftraegeAntwort, AuftragAngelegt, AuftragAnlegen, AuftragEintrag, AuftragZiel, BetriebAktualisieren, BetriebAnlegen, BoxAktualisieren, BoxDetail, BoxMitToken, PortalAnmeldeAntwort, Uebersicht,
  TotpEinrichtenAntwort, Vorlage, VorlageAnlegen,
} from '@kassa/shared'

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    /** Maschinenlesbar, z. B. 'code_erforderlich' */
    public readonly code?: string,
  ) {
    super(message)
    this.name = 'ApiError'
  }
}

export interface ClientOptionen {
  fetchFn?:        typeof fetch
  /** Token der aktuellen Sitzung (oder null) */
  holeToken:       () => string | null
  /** Wird bei 401 auf einer Anfrage MIT Sitzungs-Token aufgerufen */
  beiAbgemeldet:   () => void
}

const NICHT_ERREICHBAR = 'Das Portal ist nicht erreichbar. Bitte Verbindung prüfen und erneut versuchen.'

export function erstelleClient(opt: ClientOptionen) {
  const fetchFn = opt.fetchFn ?? ((...a: Parameters<typeof fetch>) => fetch(...a))

  /** `token`: anderes Token als die Sitzung (Einrichtungs-Token der Authenticator-App). `null` = ohne Anmeldung. */
  async function anfrage<T>(method: string, pfad: string, body?: unknown, token?: string | null): Promise<T> {
    const bearer = token === undefined ? opt.holeToken() : token
    const headers: Record<string, string> = {}
    if (body !== undefined) headers['content-type'] = 'application/json'
    if (bearer) headers['authorization'] = `Bearer ${bearer}`

    let res: Response
    try {
      res = await fetchFn(pfad, { method, headers, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) })
    } catch {
      throw new ApiError(0, NICHT_ERREICHBAR)
    }

    if (res.status === 204) return undefined as T
    const text = await res.text()
    let daten: unknown = null
    try { daten = text === '' ? null : JSON.parse(text) } catch { /* kein JSON (z. B. Proxy-Fehlerseite) */ }

    if (!res.ok) {
      const fehler = daten && typeof daten === 'object' ? daten as { fehler?: unknown; code?: unknown } : {}
      const meldung = typeof fehler.fehler === 'string' ? fehler.fehler : `Anfrage fehlgeschlagen (HTTP ${res.status}).`
      // Nur eine Sitzung, die wir mitgeschickt haben, kann „abgelaufen" sein — ein falsches Passwort ist keine Abmeldung
      if (res.status === 401 && bearer && token === undefined) opt.beiAbgemeldet()
      throw new ApiError(res.status, meldung, typeof fehler.code === 'string' ? fehler.code : undefined)
    }
    return daten as T
  }

  /** Datei herunterladen (mit Sitzung) — liefert Inhalt und Dateinamen */
  async function datei(pfad: string): Promise<{ blob: Blob; dateiname: string }> {
    const bearer = opt.holeToken()
    let res: Response
    try {
      res = await fetchFn(pfad, { headers: bearer ? { authorization: `Bearer ${bearer}` } : {} })
    } catch {
      throw new ApiError(0, NICHT_ERREICHBAR)
    }
    if (!res.ok) {
      if (res.status === 401 && bearer) opt.beiAbgemeldet()
      throw new ApiError(res.status, res.status === 404 ? 'Die Datei ist nicht mehr im Archiv.' : `Download fehlgeschlagen (HTTP ${res.status}).`)
    }
    const name = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? 'download'
    return { blob: await res.blob(), dateiname: name }
  }

  return {
    anmelden:        (email: string, passwort: string, code?: string) =>
      anfrage<PortalAnmeldeAntwort>('POST', '/api/auth/anmelden', { email, passwort, ...(code ? { code } : {}) }, null),
    totpEinrichten:  (einrichtungsToken: string) =>
      anfrage<TotpEinrichtenAntwort>('POST', '/api/auth/totp/einrichten', undefined, einrichtungsToken),
    totpBestaetigen: (einrichtungsToken: string, code: string) =>
      anfrage<PortalAnmeldeAntwort>('POST', '/api/auth/totp/bestaetigen', { code }, einrichtungsToken),

    uebersicht:      () => anfrage<Uebersicht>('GET', '/api/uebersicht'),
    boxDetail:       (id: string) => anfrage<BoxDetail>('GET', `/api/boxen/${id}`),

    betriebAnlegen:  (eingabe: BetriebAnlegen) => anfrage<{ id: string }>('POST', '/api/betriebe', eingabe),
    betriebAendern:  (id: string, eingabe: BetriebAktualisieren) => anfrage<void>('PATCH', `/api/betriebe/${id}`, eingabe),
    boxAnlegen:      (betriebId: string, name: string) => anfrage<BoxMitToken>('POST', `/api/betriebe/${betriebId}/boxen`, { name }),
    boxAendern:      (id: string, eingabe: BoxAktualisieren) => anfrage<void>('PATCH', `/api/boxen/${id}`, eingabe),
    tokenErneuern:   (id: string) => anfrage<BoxMitToken>('POST', `/api/boxen/${id}/token-erneuern`),

    alarme:            () => anfrage<AlarmeAntwort>('GET', '/api/alarme'),
    alarmQuittieren:   (id: string) => anfrage<void>('POST', `/api/alarme/${id}/quittieren`),
    alarmTestnachricht: () => anfrage<AlarmTestErgebnis>('POST', '/api/alarme/testnachricht'),

    vorlagen:          () => anfrage<Vorlage[]>('GET', '/api/vorlagen'),
    vorlageAnlegen:    (eingabe: VorlageAnlegen) => anfrage<Vorlage>('POST', '/api/vorlagen', eingabe),
    vorlageLoeschen:   (id: string) => anfrage<void>('DELETE', `/api/vorlagen/${id}`),
    auftragsZiele:     () => anfrage<AuftragZiel[]>('GET', '/api/auftrags-ziele'),
    auftraege:         () => anfrage<AuftraegeAntwort>('GET', '/api/auftraege'),
    auftragAnlegen:    (eingabe: AuftragAnlegen) => anfrage<AuftragAngelegt>('POST', '/api/auftraege', eingabe),
    auftragZuruecknehmen: (id: string) => anfrage<void>('POST', `/api/auftraege/${id}/zuruecknehmen`),

    archiv:            (boxId: string, mandantId: string, kassenId?: string) =>
      anfrage<ArchivEintrag[]>('GET', `/api/archiv?${new URLSearchParams({ boxId, mandantId, ...(kassenId ? { kassenId } : {}) }).toString()}`),
    archivDatei:       (id: string) => datei(`/api/archiv/${id}/datei`),
  }
}

export type PortalClient = ReturnType<typeof erstelleClient>
