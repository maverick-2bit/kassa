/**
 * Auth-State im LocalStorage (Token + User-Info).
 * Wird vom fetch-Wrapper gelesen, um den Authorization-Header zu setzen.
 */

import { normalisiereRegel } from '@kassa/shared'
import type { Berechtigung, LoginResponse, MandantModul, PinLaenge, TagesbeginnEintrag, TagesRegel } from '@kassa/shared'
import { getKasseIdentity } from './kasse'
import { bitteUmDauerhaftenSpeicher } from './dauerhafterSpeicher'
import { merkeAnmeldung, verwirfSitzungen, type AktiveSitzung } from './konten'

const KEY_TOKEN = 'kassa:token'
const KEY_AUTH  = 'kassa:auth'
/**
 * Geräte-Merkmal der PIN-Bremse: bleibt beim Abmelden bewusst liegen — es
 * belegt „hier war schon jemand angemeldet", damit ein Fremder dieses Gerät
 * nicht per falscher PINs aussperren kann. Kein Anmelde-Token.
 */
const KEY_GERAET     = 'kassa:geraet'
/** PIN-Länge des Betriebs — das PIN-Feld braucht sie schon vor dem Login */
const KEY_PIN_LAENGE = 'kassa:pinLaenge'

export interface AuthState {
  token:   string
  user:    LoginResponse['user']
  mandant: LoginResponse['mandant']
  kassen:  LoginResponse['kassen']
}

export function getAuth(): AuthState | null {
  const raw = localStorage.getItem(KEY_AUTH)
  const token = localStorage.getItem(KEY_TOKEN)
  if (!raw || !token) return null
  try {
    const parsed = JSON.parse(raw) as Omit<AuthState, 'token'>
    return { token, ...parsed }
  } catch {
    return null
  }
}

/** Die angemeldete Sitzung samt Kasse dieses Geräts — in der Form, die lib/konten.ts zum Zur-Seite-Legen braucht. */
export function aktiveSitzung(): AktiveSitzung | null {
  const auth = getAuth()
  if (!auth) return null
  return {
    sitzung: { token: auth.token, user: auth.user, mandant: auth.mandant, kassen: auth.kassen },
    kasseId: getKasseIdentity()?.kasseId ?? null,
  }
}

function schreibeSitzung(login: LoginResponse): void {
  localStorage.setItem(KEY_TOKEN, login.token)
  localStorage.setItem(KEY_AUTH, JSON.stringify({
    user:    login.user,
    mandant: login.mandant,
    kassen:  login.kassen,
  }))
  if (login.geraetToken) localStorage.setItem(KEY_GERAET, login.geraetToken)
  // Sitzung und Geräte-Merkmal sollen bleiben — sonst verlangt eine Kassa im Internet wieder einen Geräte-Code
  void bitteUmDauerhaftenSpeicher()
  if (login.mandant.pinLaenge) merkePinLaenge(login.mandant.pinLaenge)
}

export function setAuth(login: LoginResponse): void {
  // Zuerst die Konten-Liste: sie legt die bisherige (noch nicht überschriebene) Sitzung zur Seite — oder verwirft sie
  merkeAnmeldung(login, aktiveSitzung(), getKasseIdentity()?.kasseId ?? null)
  schreibeSitzung(login)
}

/** Eine zur Seite gelegte Sitzung wieder aktivieren (Mandanten-Wechsel) — die Konten-Liste bleibt unberührt. */
export function aktiviereSitzung(sitzung: LoginResponse): void {
  schreibeSitzung(sitzung)
}

/** Die aktive Sitzung beenden, OHNE gemerkte Sitzungen anderer Mandanten zu verwerfen (Wechsel zu einem Mandanten, der sich anmelden muss). */
export function verlasseSitzung(): void {
  localStorage.removeItem(KEY_TOKEN)
  localStorage.removeItem(KEY_AUTH)
}

/** Das Geräte-Merkmal des Mandanten setzen, auf den das Gerät wechselt (null = keins bekannt). */
export function setGeraetToken(token: string | null): void {
  if (token) {
    localStorage.setItem(KEY_GERAET, token)
    void bitteUmDauerhaftenSpeicher()
  } else {
    localStorage.removeItem(KEY_GERAET)
  }
}

/** Geräte-Merkmal fürs Mitschicken bei PIN-Login und Stempeln (undefined = fremdes Gerät). */
export function getGeraetToken(): string | undefined {
  return localStorage.getItem(KEY_GERAET) ?? undefined
}

/** Zuletzt bekannte PIN-Länge des Betriebs (4, solange nichts anderes bekannt ist). */
export function gemerktePinLaenge(): PinLaenge {
  return localStorage.getItem(KEY_PIN_LAENGE) === '6' ? 6 : 4
}

export function merkePinLaenge(laenge: number): void {
  localStorage.setItem(KEY_PIN_LAENGE, laenge === 6 ? '6' : '4')
}

/** PIN-Länge für angemeldete Seiten (Stempeluhr, Benutzerverwaltung). */
export function pinLaenge(): PinLaenge {
  const ausAnmeldung = getAuth()?.mandant.pinLaenge
  return ausAnmeldung === 6 || ausAnmeldung === 4 ? ausAnmeldung : gemerktePinLaenge()
}

/** Nach einer Umstellung in der Benutzerverwaltung — ohne Re-Login. */
export function updateMandantPinLaenge(laenge: PinLaenge): void {
  merkePinLaenge(laenge)
  const auth = getAuth()
  if (!auth) return
  localStorage.setItem(KEY_AUTH, JSON.stringify({
    user:    auth.user,
    mandant: { ...auth.mandant, pinLaenge: laenge },
    kassen:  auth.kassen,
  }))
}

/**
 * Nach „Passwort ändern": frischer Token und Benutzer ohne Änderungspflicht. Die bisherigen Tokens dieses Kontos
 * gelten am Server nicht mehr — auch die gemerkte Sitzung für den Mandanten-Wechsel bekommt den neuen.
 */
export function nachPasswortAenderung(token: string, user: LoginResponse['user']): void {
  const auth = getAuth()
  if (!auth) return
  const login: LoginResponse = { token, user, mandant: auth.mandant, kassen: auth.kassen }
  merkeAnmeldung(login, null, getKasseIdentity()?.kasseId ?? null)
  schreibeSitzung(login)
}

/** Meldet sich dieses Konto nur mit PIN an (Eventpersonal ohne E-Mail)? Dann gibt es kein Passwort zu ändern. */
export function istPinKonto(email: string): boolean {
  return email.endsWith('@pin.kellner.lokal')
}

/** Abmelden (und bei abgelaufenem Token): die Sitzung endet — und mit ihr alle gemerkten Sitzungen anderer Mandanten. */
export function clearAuth(): void {
  localStorage.removeItem(KEY_TOKEN)
  localStorage.removeItem(KEY_AUTH)
  verwirfSitzungen()
}

export function getToken(): string | null {
  return localStorage.getItem(KEY_TOKEN)
}

export function hasBerechtigung(berechtigung: Berechtigung): boolean {
  const auth = getAuth()
  if (!auth) return false
  if (auth.user.rolle === 'admin') return true
  return auth.user.berechtigungen.includes(berechtigung)
}

export function hasModul(modul: MandantModul): boolean {
  const auth = getAuth()
  if (!auth) return false
  if (modul === 'gastro')         return auth.mandant.modulGastroAktiv
  if (modul === 'angebote')       return auth.mandant.modulAngeboteAktiv
  if (modul === 'mergeport')      return auth.mandant.modulMergeportAktiv
  if (modul === 'reservierungen') return auth.mandant.modulReservierungenAktiv
  if (modul === 'zeiterfassung')  return auth.mandant.modulZeiterfassungAktiv
  if (modul === 'sbTerminal')     return auth.mandant.modulSbTerminalAktiv
  // Ältere LocalStorage-Auths (vor v0.7.106) haben das Feld nicht → false = Modul aus
  if (modul === 'gaenge')         return auth.mandant.modulGaengeAktiv ?? false
  if (modul === 'tickets')        return auth.mandant.modulTicketsAktiv ?? false
  if (modul === 'sprache')        return auth.mandant.modulSpracheAktiv ?? false
  return false
}

/** Anzahl wählbarer Gänge (1..9); Fallback 3 für ältere LocalStorage-Auths. */
export function gaengeAnzahl(): number {
  const auth = getAuth()
  return auth?.mandant.gaengeAnzahl ?? 3
}

/** Aktualisiert die Modul-Flags im LocalStorage ohne Re-Login. */
export function updateMandantModule(
  updates: Partial<{ modulGastroAktiv: boolean; modulAngeboteAktiv: boolean; modulMergeportAktiv: boolean; modulReservierungenAktiv: boolean; modulZeiterfassungAktiv: boolean; modulSbTerminalAktiv: boolean; modulGaengeAktiv: boolean; modulTicketsAktiv: boolean; modulSpracheAktiv: boolean; gaengeAnzahl: number }>,
): void {
  const auth = getAuth()
  if (!auth) return
  localStorage.setItem(KEY_AUTH, JSON.stringify({
    user:    auth.user,
    mandant: { ...auth.mandant, ...updates },
    kassen:  auth.kassen,
  }))
}

/**
 * Tagesbeginn-Historie des Betriebs (Geschäftstag) aus der Anmeldung. Leer =
 * Standard 00:00: der Geschäftstag ist der Kalendertag. Ältere gespeicherte
 * Anmeldungen (vor v0.8.35) kennen das Feld nicht → ebenfalls leer.
 *
 * Wird oft gelesen (jedes „heute"), deshalb gemerkt, solange sich der
 * gespeicherte Text nicht ändert.
 */
let regelMerker: { roh: string | null; regel: TagesRegel } | null = null
export function tagesRegel(): TagesRegel {
  const roh = localStorage.getItem(KEY_AUTH)
  if (regelMerker && regelMerker.roh === roh) return regelMerker.regel
  let regel: TagesRegel = []
  try {
    const mandant = (roh ? (JSON.parse(roh) as { mandant?: { tagesRegel?: TagesbeginnEintrag[] } }).mandant : undefined)
    regel = normalisiereRegel(mandant?.tagesRegel ?? [])
  } catch {
    regel = []
  }
  regelMerker = { roh, regel }
  return regel
}

/**
 * Aktualisiert die Tagesbeginn-Historie im LocalStorage ohne Re-Login (nach einer Änderung
 * oder beim Abgleich). Liefert true, wenn sich etwas geändert hat.
 */
export function updateMandantTagesRegel(regel: readonly TagesbeginnEintrag[]): boolean {
  const auth = getAuth()
  if (!auth) return false
  const neu = normalisiereRegel(regel)
  // Unverändert → nichts schreiben (jeder Abgleich im Hintergrund soll still bleiben)
  if (JSON.stringify(normalisiereRegel(auth.mandant.tagesRegel ?? [])) === JSON.stringify(neu)) return false
  localStorage.setItem(KEY_AUTH, JSON.stringify({
    user:    auth.user,
    mandant: { ...auth.mandant, tagesRegel: neu },
    kassen:  auth.kassen,
  }))
  return true
}

/** Aktualisiert die Kassenbezeichnung im LocalStorage ohne Re-Login. */
export function updateKasseBezeichnung(kasseId: string, bezeichnung: string): void {
  const auth = getAuth()
  if (!auth) return
  localStorage.setItem(KEY_AUTH, JSON.stringify({
    user:    auth.user,
    mandant: auth.mandant,
    kassen:  auth.kassen.map(k => k.id === kasseId ? { ...k, bezeichnung } : k),
  }))
}

/** Hängt eine neu angelegte Kasse an die Kassenliste im LocalStorage (ohne Re-Login). */
export function addKasse(kasse: AuthState['kassen'][number]): void {
  const auth = getAuth()
  if (!auth) return
  if (auth.kassen.some(k => k.id === kasse.id)) return
  localStorage.setItem(KEY_AUTH, JSON.stringify({
    user:    auth.user,
    mandant: auth.mandant,
    kassen:  [...auth.kassen, kasse],
  }))
}

/** Entfernt eine (z. B. außer Betrieb genommene) Kasse aus der Liste im LocalStorage. */
export function removeKasse(kasseId: string): void {
  const auth = getAuth()
  if (!auth) return
  localStorage.setItem(KEY_AUTH, JSON.stringify({
    user:    auth.user,
    mandant: auth.mandant,
    kassen:  auth.kassen.filter(k => k.id !== kasseId),
  }))
}

/** Triggert beim 401 — z. B. um zur Login-Seite zu redirecten */
export type UnauthorizedHandler = () => void
let onUnauthorized: UnauthorizedHandler | null = null
export function setOnUnauthorized(fn: UnauthorizedHandler): void {
  onUnauthorized = fn
}
export function handleUnauthorized(): void {
  clearAuth()
  if (onUnauthorized) onUnauthorized()
}
