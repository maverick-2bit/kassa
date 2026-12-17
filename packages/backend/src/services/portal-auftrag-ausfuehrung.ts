/**
 * Ausführung eines (bereits geprüften) Auftrags vom Serviceportal.
 *
 * Nur diese Aktionen, alle über die vorhandenen Dienste der Kassa und alle nur ADDITIV bzw. nur lesend:
 *   layout-anwenden        Layout-Import (ohne Löschen: katalogLoeschen bleibt aus), wiederholbar
 *   bonierdrucker-anlegen  fehlende Bonierdrucker anlegen; gleichnamige bleiben unverändert
 *   kassen-benennen        Bezeichnung vorhandener Kassen setzen — nie eine Kasse anlegen (RKSV!)
 *   netz-scannen           LAN nach Druckern durchsuchen (nur lesend, nur mit PORTAL_NETZSCAN_AKTIV=true)
 *   passwort-vorlaeufig    vorläufiges Passwort (nur als bcrypt-Hash) mit Änderungspflicht — nur mit PORTAL_BENUTZER_AKTIV
 *   passwort-link          Link „Neues Passwort festlegen" an die hinterlegte Adresse — nur mit PORTAL_BENUTZER_AKTIV
 *   geraete-code           Code für ein neues Gerät hinterlegen (10 Minuten) — nur mit PORTAL_BENUTZER_AKTIV
 *   sonderbeleg            Null-/Monats-/Jahresbeleg erstellen, drucken, archivieren — nur mit PORTAL_RKSV_AKTIV
 *   dep-export             DEP7 sichern und ins Archiv des Portals laden — nur mit PORTAL_RKSV_AKTIV
 *
 * Die Rückmeldung enthält nur Zahlen und feste Sätze — keine Namen aus dem Bestand der Box. Der Netzscan meldet dazu die
 * gefundenen Geräte (Adresse, offene Ports, SNMP-Modell).
 */

import { and, eq } from 'drizzle-orm'
import { PASSWORT_LINK_MINUTEN, type AuftragAktion, type AuftragErgebnis, type LayoutBericht, type PortalAuftrag } from '@kassa/shared'
import type { Config } from '../config.js'
import type { Db } from '../db/client.js'
import { bonierdrucker, kassen, mandanten } from '../db/schema.js'
import { oeffentlicheBasisUrl } from './basis-url.js'
import { isEmailAktiv, sendePasswortLinkEmail } from './email.service.js'
import { GeraeteFreigabe } from './geraete-freigabe.service.js'
import { legeLinkAnFuer, PasswortError, setzeVorlaeufigenHash } from './passwort.service.js'
import { erstelleBonierdrucker } from './bonierdrucker.service.js'
import { wendeLayoutAn } from './layout-import.service.js'
import { NetzscanFehler, scanneNetz, vorschlagBereiche, type ScanOptionen } from './netzscan/netzscan.service.js'
import { depExportAusfuehren, sonderbelegAusfuehren, type RksvOptionen } from './portal-rksv-ausfuehrung.js'

type Ergebnis = AuftragErgebnis

const nenne = (n: number, einzahl: string, mehrzahl: string) => `${n} ${n === 1 ? einzahl : mehrzahl}`

function fasseLayoutZusammen(b: LayoutBericht): Ergebnis {
  const g = b.zaehler.gruppen
  const a = b.zaehler.artikel
  const zeilen = [
    `Gruppen: ${g.neu} neu, ${g.gefunden} vorhanden wiederverwendet`,
    `Artikel: ${a.neu} neu, ${a.zugeordnet} vorhandenen zugeordnet`,
  ]
  if (a.mehrdeutig > 0) zeilen.push(`${nenne(a.mehrdeutig, 'Artikel war', 'Artikel waren')} nicht eindeutig und blieb${a.mehrdeutig === 1 ? '' : 'en'} unberührt`)
  if (a.nichtGefundenNichtAngelegt > 0) zeilen.push(`${nenne(a.nichtGefundenNichtAngelegt, 'Artikel', 'Artikel')} nicht gefunden und nicht angelegt`)
  return {
    status: 'angewendet',
    zusammenfassung: `Layout angewendet: ${nenne(g.neu, 'neue Gruppe', 'neue Gruppen')}, ${nenne(a.neu, 'neuer Artikel', 'neue Artikel')}.`,
    zeilen,
  }
}

async function bonierdruckerAnlegen(db: Db, mandantId: string, drucker: Extract<AuftragAktion, { art: 'bonierdrucker-anlegen' }>['drucker']): Promise<Ergebnis> {
  const vorhanden = await db.select({ name: bonierdrucker.name }).from(bonierdrucker).where(eq(bonierdrucker.mandantId, mandantId))
  const namen = new Set(vorhanden.map(d => d.name.trim().toLowerCase()))
  let neu = 0, uebersprungen = 0
  for (const d of drucker) {
    const schluessel = d.name.trim().toLowerCase()
    if (namen.has(schluessel)) { uebersprungen++; continue }
    await erstelleBonierdrucker(db, mandantId, { name: d.name, ip: d.ip, port: d.port, istBackup: false, fallbackId: null })
    namen.add(schluessel)
    neu++
  }
  return {
    status: 'angewendet',
    zusammenfassung: `Bonierdrucker: ${neu} angelegt, ${uebersprungen} gab es schon.`,
    zeilen: [],
  }
}

async function kassenBenennen(db: Db, mandantId: string, liste: Extract<AuftragAktion, { art: 'kassen-benennen' }>['kassen']): Promise<Ergebnis> {
  let gesetzt = 0, fehlend = 0
  for (const k of liste) {
    const geaendert = await db.update(kassen).set({ bezeichnung: k.bezeichnung })
      .where(and(eq(kassen.mandantId, mandantId), eq(kassen.kassenId, k.kassenId)))
      .returning({ id: kassen.id })
    if (geaendert.length > 0) gesetzt++; else fehlend++
  }
  const zeilen = fehlend > 0 ? [`${nenne(fehlend, 'Kasse', 'Kassen')} gibt es bei dem Betrieb nicht — nichts angelegt`] : []
  return {
    status: gesetzt > 0 ? 'angewendet' : 'fehlgeschlagen',
    zusammenfassung: `Kassen benannt: ${gesetzt} von ${liste.length}.`,
    zeilen,
  }
}

export interface ZugangsOptionen {
  /** PORTAL_BENUTZER_AKTIV: ohne diese Freigabe lehnt die Box jeden Zugangs-Auftrag ab */
  aktiv:            boolean
  /** GERAETE_FREIGABE der Box — ohne sie braucht kein Gerät einen Code */
  geraeteFreigabe:  boolean
  jwtSecret:        string
  /** Mailversand und Adresse der Kassa (für den Passwort-Link) */
  mail?:            Pick<Config, 'SMTP_HOST' | 'SMTP_PORT' | 'SMTP_USER' | 'SMTP_PASS' | 'SMTP_FROM' | 'CORS_ORIGIN'>
}

export interface AusfuehrungsOptionen {
  /** PORTAL_NETZSCAN_AKTIV: ohne diese Freigabe lehnt die Box jeden Netzscan ab */
  netzscanAktiv?: boolean
  /** Zugänge retten (Passwort, Geräte-Code) */
  zugang?:        ZugangsOptionen
  /** Für Tests: Zeitgrenzen und Werkzeuge des Scanners */
  scan?:          ScanOptionen
  /** RKSV (Sonderbeleg, DEP-Export) */
  rksv?:          RksvOptionen
}

async function netzScannen(db: Db, mandantId: string, bereiche: string[], opt: AusfuehrungsOptionen): Promise<Ergebnis> {
  if (!opt.netzscanAktiv) {
    return { status: 'abgelehnt', zusammenfassung: 'Der Netzscan ist auf dieser Box nicht freigeschaltet (PORTAL_NETZSCAN_AKTIV).', zeilen: [] }
  }
  const automatisch = bereiche.length === 0
  const ziele = automatisch ? await vorschlagBereiche(db, mandantId, opt.scan?.eigeneAdressen) : bereiche
  if (ziele.length === 0) {
    return {
      status: 'fehlgeschlagen',
      zusammenfassung: 'Die Box kennt noch kein Netz (kein Drucker mit privater Adresse eingetragen). Bitte einen Bereich angeben, z. B. 192.168.1.0/24.',
      zeilen: [],
    }
  }
  try {
    const e = await scanneNetz(ziele, opt.scan)
    const drucker = e.geraete.filter(g => g.drucker).length
    return {
      status: 'angewendet',
      zusammenfassung: `Netzscan: ${nenne(e.geraete.length, 'Gerät', 'Geräte')} gefunden, davon ${nenne(drucker, 'Drucker', 'Drucker')} (${e.adressen} Adressen in ${Math.max(1, Math.round(e.dauerMs / 1000))} s).`,
      zeilen: [`${automatisch ? 'Bereiche (automatisch aus den bekannten Druckern)' : 'Bereiche'}: ${e.bereiche.join(', ')}`],
      geraete: e.geraete,
    }
  } catch (err) {
    if (err instanceof NetzscanFehler) {
      return { status: err.httpStatus === 400 ? 'abgelehnt' : 'fehlgeschlagen', zusammenfassung: err.message.slice(0, 500), zeilen: [] }
    }
    throw err
  }
}

const ZUGANG_AUS: Ergebnis = {
  status: 'abgelehnt',
  zusammenfassung: 'Zugänge über das Portal sind auf dieser Box nicht freigeschaltet (PORTAL_BENUTZER_AKTIV).',
  zeilen: [],
}

/** Rückmeldung ohne Namen oder Adressen: die stehen ohnehin in der Meldung der Box */
async function zugangAusfuehren(
  db: Db, mandantId: string, aktion: Extract<AuftragAktion, { art: 'passwort-vorlaeufig' | 'passwort-link' | 'geraete-code' }>,
  opt: ZugangsOptionen | undefined,
): Promise<Ergebnis> {
  if (!opt?.aktiv) return ZUGANG_AUS
  try {
    switch (aktion.art) {
      case 'passwort-vorlaeufig':
        await setzeVorlaeufigenHash(db, mandantId, aktion.userId, aktion.passwortHash, aktion.pflicht)
        return {
          status: 'angewendet',
          zusammenfassung: aktion.pflicht
            ? 'Vorläufiges Passwort gesetzt. Bei der nächsten Anmeldung wird ein eigenes festgelegt; laufende Anmeldungen sind beendet.'
            : 'Neues Passwort gesetzt; laufende Anmeldungen sind beendet.',
          zeilen: [],
        }
      case 'passwort-link': {
        const basis = opt.mail ? oeffentlicheBasisUrl(opt.mail) : null
        if (!opt.mail || !isEmailAktiv(opt.mail as Config) || !basis) {
          return { status: 'fehlgeschlagen', zusammenfassung: 'Die Box kann keine Mails verschicken (Mailversand oder Adresse der Kassa fehlt). Bitte ein vorläufiges Passwort vergeben.', zeilen: [] }
        }
        const { user, schluessel } = await legeLinkAnFuer(db, mandantId, aktion.userId)
        const [m] = await db.select({ firmenname: mandanten.firmenname }).from(mandanten).where(eq(mandanten.id, mandantId)).limit(1)
        await sendePasswortLinkEmail(user.email, {
          firmenname: m?.firmenname ?? 'Kassa',
          name:       user.name,
          link:       `${basis}/passwort-neu?schluessel=${encodeURIComponent(schluessel)}`,
          minuten:    PASSWORT_LINK_MINUTEN,
        }, opt.mail as Config)
        return { status: 'angewendet', zusammenfassung: `Link an die hinterlegte Adresse geschickt (gilt ${PASSWORT_LINK_MINUTEN} Minuten).`, zeilen: [] }
      }
      case 'geraete-code': {
        if (!opt.geraeteFreigabe) {
          return { status: 'abgelehnt', zusammenfassung: 'Die Gerätefreigabe ist auf dieser Box aus — jedes Gerät darf sich anmelden, ein Code ist nicht nötig.', zeilen: [] }
        }
        const freigabe = new GeraeteFreigabe({ db, aktiv: true, jwtSecret: opt.jwtSecret })
        const { ok, gueltigBis } = await freigabe.codeHinterlegen(mandantId, aktion.code, aktion.name)
        if (!ok) return { status: 'fehlgeschlagen', zusammenfassung: 'Dieser Code liegt schon offen — bitte einen neuen erzeugen.', zeilen: [] }
        const bis = gueltigBis.toLocaleTimeString('de-AT', { timeZone: 'Europe/Vienna', hour: '2-digit', minute: '2-digit' })
        return { status: 'angewendet', zusammenfassung: `Geräte-Code hinterlegt, gültig bis ${bis} Uhr.`, zeilen: [] }
      }
    }
  } catch (err) {
    if (err instanceof PasswortError) {
      return { status: err.httpStatus === 404 || err.httpStatus === 400 ? 'abgelehnt' : 'fehlgeschlagen', zusammenfassung: err.message.slice(0, 500), zeilen: [] }
    }
    throw err
  }
}

/** Führt die Aktion aus. Wirft bei unerwarteten Fehlern (der Aufrufer macht daraus „fehlgeschlagen" ohne Einzelheiten). */
export async function fuehreAuftragAus(db: Db, auftrag: PortalAuftrag, opt: AusfuehrungsOptionen = {}): Promise<Ergebnis> {
  const [mandant] = await db.select({ id: mandanten.id }).from(mandanten).where(eq(mandanten.id, auftrag.mandantId)).limit(1)
  if (!mandant) {
    return { status: 'abgelehnt', zusammenfassung: 'Diesen Betrieb gibt es auf dieser Box nicht.', zeilen: [] }
  }
  const { aktion, mandantId } = auftrag
  switch (aktion.art) {
    case 'layout-anwenden': {
      const bericht = await wendeLayoutAn(db, mandantId, aktion.layout, {
        dryRun: false, fehlendeAnlegen: true, spaltenSetzen: false, katalogLoeschen: false,
      })
      return fasseLayoutZusammen(bericht)
    }
    case 'bonierdrucker-anlegen': return bonierdruckerAnlegen(db, mandantId, aktion.drucker)
    case 'kassen-benennen':       return kassenBenennen(db, mandantId, aktion.kassen)
    case 'netz-scannen':          return netzScannen(db, mandantId, aktion.bereiche, opt)
    case 'passwort-vorlaeufig':
    case 'passwort-link':
    case 'geraete-code':          return zugangAusfuehren(db, mandantId, aktion, opt.zugang)
    case 'sonderbeleg':           return sonderbelegAusfuehren(db, mandantId, aktion, opt.rksv)
    case 'dep-export':            return depExportAusfuehren(db, mandantId, aktion, opt.rksv)
  }
}

