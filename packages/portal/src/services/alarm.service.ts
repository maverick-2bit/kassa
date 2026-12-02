/**
 * Alarme: prüfen, speichern, benachrichtigen.
 *
 * `pruefeAlarme` läuft regelmäßig (Zeitplaner) und ist der einzige Ort, der Alarm-Zustände ändert und verschickt:
 *  1. alle aktiven Boxen bewerten (services/bewertung.ts) → aktuelle Probleme
 *  2. die Logik (services/alarm-logik.ts, rein) entscheidet gegen die offenen Alarme: neu, auslösen, erinnern, beheben
 *  3. Zustand in die Datenbank, Nachrichten (je Box gebündelt) an alle eingerichteten Kanäle
 *
 * Zustellung ist „mindestens ein Kanal erreicht": scheitern ALLE Kanäle, bleibt der Alarm unmarkiert und wird im nächsten
 * Durchlauf erneut versucht (kein Alarm geht verloren, weil ein Mailserver gerade hängt). Ohne eingerichteten Kanal wird
 * trotzdem als ausgelöst vermerkt — der Alarm ist dann in der Oberfläche sichtbar, nur nicht zugestellt.
 */

import { and, desc, eq, gte, inArray, isNull, sql } from 'drizzle-orm'
import type { Alarm, AlarmeAntwort, AlarmKanaele, AlarmStufe, AlarmTestErgebnis } from '@kassa/shared'
import type { Db } from '../db/client.js'
import { portalAlarme, portalBetriebe, portalBoxen } from '../db/schema.js'
import { PortalFehler } from '../fehler.js'
import { bewerteBox } from './bewertung.js'
import { planeAlarme, problemeAusBewertung, type AktivesProblem, type OffenerAlarm, type Regeln } from './alarm-logik.js'
import type { Kanal } from './kanaele.js'
import { baueNachricht, baueTestNachricht, type AlarmEreignis, type BoxEreignisse } from './nachricht.js'
import { leseMeldung } from './verwaltung.service.js'

type Logger = {
  info?:  (msg: string) => void
  warn:   (obj: unknown, msg: string) => void
  error:  (obj: unknown, msg: string) => void
}

export interface AlarmEinstellungen {
  regeln:              Regeln
  offlineNachSekunden: number
  portalUrl:           string | null
  pushMitNamen:        boolean
}

export interface AlarmAbhaengigkeiten {
  db:      Db
  einstellungen: AlarmEinstellungen
  kanaele: readonly Kanal[]
  jetzt?:  () => Date
  log?:    Logger
}

export interface PruefErgebnis {
  /** Aktuell bestehende Probleme aller aktiven Boxen */
  probleme:      number
  ausgeloest:    number
  erinnert:      number
  entwarnt:      number
  /** Alarme, die in diesem Durchlauf als behoben geschlossen wurden */
  geschlossen:   number
  /** Benachrichtigungen, die keinen Kanal erreicht haben (werden wiederholt) */
  zustellFehler: number
}

type AlarmZeile = typeof portalAlarme.$inferSelect

/** Zeitpunkt für rohe SQL-Ausdrücke: ein JS-Date lässt sich dort nicht als Parameter übergeben (nur über Spalten-Typen). */
const zeitpunkt = (d: Date) => sql`${d.toISOString()}::timestamptz`

const stufeVon = (s: string): AlarmStufe => (s === 'kritisch' ? 'kritisch' : 'warnung')

function alsOffenen(z: AlarmZeile): OffenerAlarm {
  return {
    id: z.id, boxId: z.boxId, schluessel: z.schluessel, stufe: stufeVon(z.stufe), erkanntAm: z.erkanntAm,
    zuletztGesehenAm: z.zuletztGesehenAm, ausgeloestAm: z.ausgeloestAm,
    letzteBenachrichtigungAm: z.letzteBenachrichtigungAm, quittiertAm: z.quittiertAm,
  }
}

/** Ein Ereignis samt dem Alarm, den es betrifft (zum Markieren nach erfolgreicher Zustellung). */
interface Zustellung {
  alarmId: string
  boxId:   string
  ereignis: AlarmEreignis
}

export async function pruefeAlarme(dep: AlarmAbhaengigkeiten): Promise<PruefErgebnis> {
  const { db, einstellungen: ein } = dep
  const jetzt = (dep.jetzt ?? (() => new Date()))()
  const ergebnis: PruefErgebnis = { probleme: 0, ausgeloest: 0, erinnert: 0, entwarnt: 0, geschlossen: 0, zustellFehler: 0 }

  // ---- 1. Boxen bewerten -------------------------------------------------------------------------------
  const boxen = await db
    .select({ box: portalBoxen, betriebName: portalBetriebe.name })
    .from(portalBoxen)
    .innerJoin(portalBetriebe, eq(portalBetriebe.id, portalBoxen.betriebId))
    .where(and(eq(portalBoxen.aktiv, true), eq(portalBetriebe.aktiv, true)))

  const boxInfo = new Map<string, { boxName: string; betriebName: string; boxHinweis: string }>()
  const probleme: AktivesProblem[] = []
  for (const { box, betriebName } of boxen) {
    boxInfo.set(box.id, { boxName: box.name, betriebName, boxHinweis: box.tokenHinweis })
    const bewertung = bewerteBox({
      meldung: leseMeldung(box), zuletztGesehen: box.zuletztGesehen, jetzt, offlineNachSekunden: ein.offlineNachSekunden,
    })
    probleme.push(...problemeAusBewertung(box.id, bewertung))
  }
  ergebnis.probleme = probleme.length

  // ---- 2. Entscheiden ----------------------------------------------------------------------------------
  const offeneZeilen = await db.select().from(portalAlarme).where(isNull(portalAlarme.behobenAm))
  const zeileNachId = new Map(offeneZeilen.map(z => [z.id, z]))
  const problemNachSchluessel = new Map(probleme.map(p => [`${p.boxId}\u0000${p.schluessel}`, p]))
  const problemZu = (z: AlarmZeile) => problemNachSchluessel.get(`${z.boxId}\u0000${z.schluessel}`)

  const aktionen = planeAlarme(probleme, offeneZeilen.map(alsOffenen), new Set(boxInfo.keys()), ein.regeln, jetzt)

  // ---- 3. Anwenden: Zustand speichern, Zustellungen sammeln -------------------------------------------------
  const zustellungen: Zustellung[] = []
  const entwarnungen: { boxId: string; ereignis: AlarmEreignis }[] = []

  for (const a of aktionen) {
    if (a.art === 'neu') {
      const p = a.problem
      const [neu] = await db.insert(portalAlarme).values({
        boxId: p.boxId, schluessel: p.schluessel, code: p.code, ziel: p.ziel, stufe: p.stufe, text: p.text.slice(0, 400),
        erkanntAm: jetzt, zuletztGesehenAm: jetzt,
      }).onConflictDoNothing().returning({ id: portalAlarme.id })
      if (neu && a.sofortAusloesen) zustellungen.push({ alarmId: neu.id, boxId: p.boxId, ereignis: { art: 'neu', stufe: p.stufe, code: p.code, text: p.text } })
    } else if (a.art === 'aktualisieren') {
      await db.update(portalAlarme).set({
        text: a.text.slice(0, 400), stufe: a.stufe, zuletztGesehenAm: a.zuletztGesehenAm,
        ...(a.quittierungAufheben ? { quittiertAm: null, quittiertVon: null } : {}),
      }).where(eq(portalAlarme.id, a.id))
    } else if (a.art === 'ausloesen' || a.art === 'erinnern') {
      const z = zeileNachId.get(a.id)
      const p = z ? problemZu(z) : undefined
      if (!z || !p) continue
      const art = a.art === 'erinnern' ? 'erinnerung' : a.anlass
      zustellungen.push({ alarmId: z.id, boxId: z.boxId, ereignis: { art, stufe: p.stufe, code: p.code, text: p.text } })
    } else {
      const z = zeileNachId.get(a.id)
      await db.update(portalAlarme).set({ behobenAm: jetzt }).where(eq(portalAlarme.id, a.id))
      ergebnis.geschlossen += 1
      if (a.entwarnung && z) entwarnungen.push({ boxId: z.boxId, ereignis: { art: 'entwarnung', stufe: stufeVon(z.stufe), code: z.code, text: z.text } })
    }
  }

  // ---- 4. Benachrichtigen ---------------------------------------------------------------------------------
  const nachBox = new Map<string, AlarmEreignis[]>()
  for (const z of zustellungen) nachBox.set(z.boxId, [...(nachBox.get(z.boxId) ?? []), z.ereignis])
  for (const e of entwarnungen) nachBox.set(e.boxId, [...(nachBox.get(e.boxId) ?? []), e.ereignis])

  const erreicht = new Set<string>() // Boxen, deren Nachricht mindestens einen Kanal erreicht hat
  for (const [boxId, ereignisse] of nachBox) {
    const info = boxInfo.get(boxId)
    if (!info) { erreicht.add(boxId); continue } // Box nicht mehr überwacht: nichts zu senden
    const box: BoxEreignisse = { boxId, ...info, ereignisse }
    if (await sendeAnAlleKanaele(dep.kanaele, baueNachricht(box, { portalUrl: ein.portalUrl, pushMitNamen: ein.pushMitNamen }), dep.log)) erreicht.add(boxId)
    else ergebnis.zustellFehler += 1
  }

  // Zustellung vermerken — nur wo sie gelungen ist; sonst versucht der nächste Durchlauf es erneut
  const gelungen = zustellungen.filter(z => erreicht.has(z.boxId))
  if (gelungen.length > 0) {
    await db.update(portalAlarme).set({
      ausgeloestAm: sql`COALESCE(${portalAlarme.ausgeloestAm}, ${zeitpunkt(jetzt)})`, letzteBenachrichtigungAm: jetzt,
    }).where(inArray(portalAlarme.id, gelungen.map(z => z.alarmId)))
  }
  ergebnis.ausgeloest = gelungen.filter(z => z.ereignis.art === 'neu' || z.ereignis.art === 'verschlechtert').length
  ergebnis.erinnert   = gelungen.filter(z => z.ereignis.art === 'erinnerung').length
  ergebnis.entwarnt   = entwarnungen.filter(e => erreicht.has(e.boxId)).length

  return ergebnis
}

/** Schickt an jeden Kanal einzeln (ein Fehler hält die anderen nicht auf). true = mindestens ein Kanal erreicht (oder keiner eingerichtet). */
async function sendeAnAlleKanaele(kanaele: readonly Kanal[], nachricht: ReturnType<typeof baueNachricht>, log?: Logger): Promise<boolean> {
  if (kanaele.length === 0) return true
  let erreicht = false
  for (const kanal of kanaele) {
    try {
      await kanal.sende(nachricht)
      erreicht = true
    } catch (err) {
      log?.warn({ err, kanal: kanal.name }, `Alarm-Benachrichtigung über ${kanal.name} fehlgeschlagen`)
    }
  }
  return erreicht
}

// ---- Abfrage für die Oberfläche -------------------------------------------------------------------------------------

export const BEHOBENE_ANZEIGE_TAGE = 7

function alsAlarm(z: AlarmZeile, boxName: string, betriebId: string, betriebName: string): Alarm {
  return {
    id: z.id, boxId: z.boxId, boxName, betriebId, betriebName, code: z.code, ziel: z.ziel, stufe: stufeVon(z.stufe), text: z.text,
    erkanntAm: z.erkanntAm.toISOString(),
    ausgeloestAm: z.ausgeloestAm ? z.ausgeloestAm.toISOString() : null,
    quittiertAm:  z.quittiertAm ? z.quittiertAm.toISOString() : null,
    quittiertVon: z.quittiertVon,
    behobenAm:    z.behobenAm ? z.behobenAm.toISOString() : null,
  }
}

export async function listeAlarme(db: Db, kanaele: AlarmKanaele, jetzt: Date): Promise<AlarmeAntwort> {
  const grundlage = () => db
    .select({ alarm: portalAlarme, boxName: portalBoxen.name, betriebId: portalBetriebe.id, betriebName: portalBetriebe.name })
    .from(portalAlarme)
    .innerJoin(portalBoxen, eq(portalBoxen.id, portalAlarme.boxId))
    .innerJoin(portalBetriebe, eq(portalBetriebe.id, portalBoxen.betriebId))

  const offen = await grundlage().where(isNull(portalAlarme.behobenAm))
  const seit = new Date(jetzt.getTime() - BEHOBENE_ANZEIGE_TAGE * 86_400_000)
  const behoben = await grundlage().where(gte(portalAlarme.behobenAm, seit)).orderBy(desc(portalAlarme.behobenAm)).limit(50)

  const alsListe = (zeilen: typeof offen) => zeilen.map(r => alsAlarm(r.alarm, r.boxName, r.betriebId, r.betriebName))
  return {
    // Kritisches zuerst, dann der ältere (länger bestehende) zuerst
    offen: alsListe(offen).sort((a, b) => (a.stufe === b.stufe ? a.erkanntAm.localeCompare(b.erkanntAm) : a.stufe === 'kritisch' ? -1 : 1)),
    behoben: alsListe(behoben),
    kanaele,
  }
}

export async function quittiereAlarm(db: Db, id: string, benutzerEmail: string, jetzt: Date): Promise<void> {
  const geaendert = await db.update(portalAlarme)
    .set({ quittiertAm: sql`COALESCE(${portalAlarme.quittiertAm}, ${zeitpunkt(jetzt)})`, quittiertVon: sql`COALESCE(${portalAlarme.quittiertVon}, ${benutzerEmail})` })
    .where(and(eq(portalAlarme.id, id), isNull(portalAlarme.behobenAm)))
    .returning({ id: portalAlarme.id })
  if (geaendert.length === 0) throw new PortalFehler(404, 'Alarm nicht gefunden oder schon behoben.')
}

/** Schickt eine Testnachricht an jeden Kanal und meldet je Kanal, ob es geklappt hat. */
export async function sendeTestnachricht(kanaele: readonly Kanal[], portalUrl: string | null): Promise<AlarmTestErgebnis> {
  const nachricht = baueTestNachricht(portalUrl)
  const ergebnisse: AlarmTestErgebnis['kanaele'] = []
  for (const kanal of kanaele) {
    try {
      await kanal.sende(nachricht)
      ergebnisse.push({ kanal: kanal.name, ok: true, fehler: null })
    } catch (err) {
      // Die Meldung des Mailservers/ntfy hilft beim Einrichten; sie enthält keine Geheimnisse (Zugangsdaten stehen nie darin)
      ergebnisse.push({ kanal: kanal.name, ok: false, fehler: (err instanceof Error ? err.message : String(err)).slice(0, 300) })
    }
  }
  return { kanaele: ergebnisse }
}

