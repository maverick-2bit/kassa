/**
 * Bonier-Service: Nimmt eine Bestellung (vor RKSV-Rechnung) entgegen,
 * sendet Bonierbons parallel an:
 *   - KDS-Stationen (Küche/Schank/...) wenn kdsAktiv = true
 *   - ESC/POS-Bonierdrucker je nach Artikel- oder Kategorie-Zuweisung
 *   - Zweitdrucker (empfangen ALLE Positionen automatisch als Kopie; ein Backup-Drucker dagegen springt
 *     nur ein, wenn sein Drucker nicht erreichbar ist — siehe sendeMitErsatz)
 *
 * Dies ist KEIN RKSV-Vorgang — es wird kein Beleg signiert oder persistiert.
 */

import { and, eq, inArray, lt, sql } from 'drizzle-orm'
import { hatBonRouting, type BonierungErgebnis, type BonierungInput, type Station } from '@kassa/shared'
import type { Db } from '../db/client.js'
import { artikel, bonierdrucker, bonierLagerabzuege, kategorien, kassen, kasseBonierdruckerSichtbarkeit } from '../db/schema.js'
import { bestandNachVerkauf } from './lagerbuchung.service.js'

/** Gemerkte Lagerabzüge von Bonierungen: so lange kann ein Beleg sie noch verrechnen */
const LAGERABZUG_AUFBEWAHRUNG_MS = 14 * 24 * 60 * 60_000
import { baueBonierbon, generiereBonNummer } from './kds/bonierbon.js'
import { sendeBonierbon, type KdsZiel } from './kds/sender.js'
import { druckeBonierbonDirekt, druckeBonierbonMitErsatz } from './bonierdrucker.service.js'
import { emitKasseEvent } from '../sse/event-bus.js'
import { logBonierEreignis } from './tisch-tab.service.js'
import { kdsBonErstellen } from './kds/kds-store.service.js'
import { dekrementiereBestandteile, ladeRezepte } from './bestandteil.service.js'
import { baueBonRouting, ladeKasseRoutingAusnahmen, ladeKategorieRoutingZeilen, wirksamesRoutingVonArtikel } from './kategorie-routing.service.js'
import { beanspruche, gibFrei, speichereErgebnis } from './bonier-bestellung.service.js'
import { bereinigeStationsIp } from './kds/station-ip.js'

export class BonierError extends Error {
  constructor(public readonly httpStatus: number, message: string) {
    super(message)
  }
}

export interface BonierServiceDeps {
  db: Db
}

interface BonierbonPosition {
  menge:       number
  bezeichnung: string
  details?:    string
}

type DruckerRow = typeof bonierdrucker.$inferSelect

export interface BonierOptionen {
  /**
   * SB-Terminal-Bestellung: Browser-KDS-Bons entstehen IMMER (auch ohne
   * kdsAktiv; Positionen ohne Station landen auf 'kueche'), mit
   * Bestellnummern-Badge. TCP-KDS/ESC-POS-Verhalten bleibt unverändert.
   */
  sb?: { bestellungId: string; bestellNummer: string }
  /**
   * Storno-Bon: dieselben Routing-Wege (Stationen/Bonierdrucker), aber die Bons
   * sind unübersehbar als STORNO markiert — Küche/Schank wissen sofort, dass
   * diese Positionen NICHT (mehr) zuzubereiten sind.
   */
  storno?: boolean
  /**
   * Nur drucken (KDS + Bonierdrucker), KEIN Lagerabzug. Für Tisch-Bonierungen
   * (Parken/Sofort-Kassieren, Gang abrufen, Nachschicken): dort ist der
   * Lagerstand die alleinige Sache von aktualisiereStockDeltas
   * (Positionsänderung) — sonst Doppel-Abzug.
   */
  ohneLagerabzug?: boolean
}

/**
 * Die Bestellung ohne Steuer-Flags. ohneLagerabzug und storno stehen zwar in
 * BonierungInput (so kommen sie über POST /bestellung/bonieren herein), wirken
 * aber nur als BonierOptionen. `never` macht ein Flag im Input zum
 * Compilerfehler — auch in einem ganzen BonierungInput-Objekt, nicht nur im
 * Objekt-Literal. Vorher wurde es still ignoriert: Gang-Abruf und Nachschicken
 * zogen so den Lagerstand ein zweites Mal ab.
 */
export type BonierBestellung = Omit<BonierungInput, 'ohneLagerabzug' | 'storno'> & {
  ohneLagerabzug?: never
  storno?:         never
}

export async function bonierBestellung(
  input: BonierBestellung,
  deps:  BonierServiceDeps,
  optionen: BonierOptionen = {},
): Promise<BonierungErgebnis> {
  // Tisch-Label: leer = Direktverkauf an der Schank (ohne Tisch)
  const tischLabel = input.tisch?.trim() || 'Direkt'

  // 1. Kasse laden
  const [kasse] = await deps.db
    .select()
    .from(kassen)
    .where(eq(kassen.id, input.kasseId))
    .limit(1)
  if (!kasse) throw new BonierError(404, 'Kasse nicht gefunden')

  // 2. Artikel laden (mit kategorieId und bonierdruckerId)
  const artikelIds  = [...new Set(input.positionen.map((p) => p.artikelId))]
  const artikelRows = await deps.db
    .select()
    .from(artikel)
    .where(and(
      inArray(artikel.id, artikelIds),
      eq(artikel.mandantId, kasse.mandantId),
      eq(artikel.aktiv, true),
    ))
  if (artikelRows.length !== artikelIds.length) {
    throw new BonierError(404, 'Mindestens ein Artikel ist nicht (mehr) verfügbar')
  }
  const artikelById = new Map(artikelRows.map((a) => [a.id, a]))

  // 3. Vorgaben der Warengruppen (Station/Bonierdrucker werden von der Elterngruppe geerbt, wenn die
  //    Untergruppe nichts eigenes hat). Das Routing DIESER Kasse (Kassen-Ausnahmen) wird unten gerechnet,
  //    sobald alle Lesezugriffe durch sind.
  const kategorieZeilen = artikelRows.some(a => a.kategorieId !== null)
    ? await ladeKategorieRoutingZeilen(deps.db, kasse.mandantId)
    : []

  // 4. Alle aktiven Bonierdrucker laden — je Kasse ggf. auf die gewählten filtern
  const alleBonierdruckerRoh = await deps.db
    .select()
    .from(bonierdrucker)
    .where(and(
      eq(bonierdrucker.mandantId, kasse.mandantId),
      eq(bonierdrucker.aktiv, true),
    ))
  // Bonierdrucker-Sichtbarkeit dieser Kasse. Kein Eintrag = alle sichtbar
  // (abwärtskompatibel); mit Auswahl nur die gewählten Drucker verwenden.
  const sichtbareIds = new Set(
    (await deps.db
      .select({ id: kasseBonierdruckerSichtbarkeit.bonierdruckerId })
      .from(kasseBonierdruckerSichtbarkeit)
      .where(eq(kasseBonierdruckerSichtbarkeit.kasseId, kasse.id))
    ).map(r => r.id),
  )
  const alleBonierdrucker = sichtbareIds.size === 0
    ? alleBonierdruckerRoh
    : alleBonierdruckerRoh.filter(d => sichtbareIds.has(d.id))
  const backupDrucker     = alleBonierdrucker.filter(d => d.istBackup)
  const nichtBackupMap    = new Map<string, DruckerRow>(
    alleBonierdrucker.filter(d => !d.istBackup).map(d => [d.id, d]),
  )

  // 4a. Kassen-Ausnahmen: an dieser Kasse darf eine Warengruppe / ein Artikel auf einen anderen Drucker bzw.
  //     eine andere KDS-Station gehen als allgemein vorgegeben. Rangfolge: Artikel an der Kasse → Artikel →
  //     Warengruppe an der Kasse → Warengruppe (siehe @kassa/shared wirksamesArtikelRouting).
  const bonRouting = baueBonRouting(kategorieZeilen, await ladeKasseRoutingAusnahmen(deps.db, kasse.id))
  const routingVon = (a: (typeof artikelRows)[number]) => wirksamesRoutingVonArtikel(bonRouting, a)

  // 5. Bonnummer + Zeitstempel (gemeinsam für alle Bons dieser Bestellung)
  let bonNummer     = generiereBonNummer()
  const belegnummer = Math.floor(Date.now() / 1000) % 100
  const uhrzeit     = new Date()

  // 5a. Bestell-ID (Idempotenz): derselbe Aufruf noch einmal ("Nochmal senden") ist eine
  //     WIEDERHOLUNG — kein zweiter KDS-Bon, kein zweiter Lagerabzug, nur die Ziele erneut
  //     bedienen, die vorher scheiterten. Ohne ID: wie bisher, jeder Aufruf ist neu.
  const bestellId = input.bestellId
  let wiederholung: BonierungErgebnis | null = null
  let anspruch = false
  if (bestellId) {
    const a = await beanspruche(deps.db, { bestellId, mandantId: kasse.mandantId, kasseId: kasse.id, bonNummer })
    if (a.art === 'fremd')  throw new BonierError(409, 'Die Bestell-ID gehört zu einer anderen Bestellung')
    if (a.art === 'laeuft') throw new BonierError(409, 'Diese Bestellung wird gerade gesendet — bitte einen Moment warten')
    bonNummer = a.bonNummer
    if (a.art === 'wiederholung') wiederholung = a.vorher
    else anspruch = true
  }

  try {

  // 6. Positionen aufbereiten + Routing bestimmen
  const kdsStationen = kasse.kdsStationen as Record<string, string>
  const kdsPort      = kasse.kdsPort

  const proStation = new Map<Station, BonierbonPosition[]>()
  const proDrucker = new Map<string, { drucker: DruckerRow; positionen: BonierbonPosition[] }>()
  const allePositionen: BonierbonPosition[] = []
  /** Positionen, die SOFORT auf Papier gehören (kein KDS-Bildschirm zuständig) */
  const sofortDruckPositionen: BonierbonPosition[] = []

  for (const p of input.positionen) {
    const a   = artikelById.get(p.artikelId)!
    const pos: BonierbonPosition = {
      menge:       p.menge,
      bezeichnung: a.bezeichnung,
      ...(p.details && { details: p.details }),
    }
    allePositionen.push(pos)

    // Effektives Routing dieses Artikels an dieser Kasse (Artikel geht der Warengruppe vor, die Kassen-Ausnahme beiden)
    const routing = routingVon(a)
    const effektiveStation = routing.station as Station | null

    // KDS-Routing. SB-Bestellungen: immer KDS — ohne Station → 'kueche'.
    if (kasse.kdsAktiv || optionen.sb) {
      const station = effektiveStation ?? (optionen.sb ? 'kueche' : null)
      if (station) {
        const liste = proStation.get(station) ?? []
        liste.push(pos)
        proStation.set(station, liste)
      }
    }

    // Bei aktivem KDS läuft die Stations-Position über den Bildschirm — der
    // Papierbon entsteht erst beim (Teil-)Erledigen als Runner-Beleg, NICHT
    // parallel beim Bestellen. Storno-Korrekturbons drucken weiterhin sofort
    // (die Küche muss sofort stoppen). Positionen OHNE Station drucken sofort.
    const druckErstBeimErledigen = kasse.kdsAktiv && !optionen.storno && effektiveStation !== null
    if (!druckErstBeimErledigen) sofortDruckPositionen.push(pos)

    // Bonierdrucker-Routing: Kassen-Ausnahme → artikel.bonierdruckerId → kategorie.bonierdruckerId → nichts
    const effektiverDruckerId = druckErstBeimErledigen ? null : routing.bonierdruckerId

    if (effektiverDruckerId) {
      const drucker = nichtBackupMap.get(effektiverDruckerId)
      if (drucker) {
        const entry = proDrucker.get(effektiverDruckerId) ?? { drucker, positionen: [] }
        entry.positionen.push(pos)
        proDrucker.set(effektiverDruckerId, entry)
      }
    }
  }

  // Mindestens etwas zu tun?
  if (proStation.size === 0 && proDrucker.size === 0 && backupDrucker.length === 0) {
    throw new BonierError(
      400,
      'Kein Artikel hat eine KDS-Station oder einen Bonierdrucker — nichts zu bonieren',
    )
  }

  // 7. KDS senden (pro Station)
  const stationenErgebnisse: BonierungErgebnis['stationen'] = []
  for (const [station, positionen] of proStation) {
    // TCP-KDS nur wenn das KDS an der Kasse aktiv ist (SB füllt proStation
    // auch ohne kdsAktiv — dann existiert nur der Browser-KDS-Bon).
    if (!kasse.kdsAktiv) break
    // Wiederholung: was schon zugestellt wurde, nicht noch einmal senden
    const stationFrueher = wiederholung?.stationen.find(s => s.station === station)
    if (stationFrueher?.erfolgreich) { stationenErgebnisse.push(stationFrueher); continue }
    // Nur eine gültige IP (ohne Port/URL) löst einen TCP-Versuch aus; ein Eintrag wie
    // "192.168.1.5:8080" (Web-Adresse des Browser-KDS) wird wie "keine IP" behandelt.
    const ip = bereinigeStationsIp(kdsStationen[station])
    if (!ip) {
      // Keine IP = Browser-KDS-Betrieb: der Bon liegt in der DB und geht per
      // SSE an jeden verbundenen Bildschirm dieser Station — das IST die
      // Zustellung. Die frühere Fehlermeldung („Keine IP konfiguriert")
      // schickte die Kasse auf eine falsche IP-Fährte, obwohl alles ankam.
      // Eine IP wird NUR für alte TCP-Hardware-Displays eingetragen.
      stationenErgebnisse.push({
        station,
        ip:          '',
        positionen:  positionen.length,
        erfolgreich: true,
      })
      continue
    }
    const text = baueBonierbon({
      bonNummer,
      belegnummer,
      uhrzeit,
      tisch:   tischLabel,
      ...(input.bereich && { bereich: input.bereich }),
      kellner: input.kellner,
      ...(optionen.storno ? { storno: true } : {}),
      positionen,
    })
    const ziel: KdsZiel = { ip, port: kdsPort }
    try {
      await sendeBonierbon(text, ziel)
      stationenErgebnisse.push({ station, ip, positionen: positionen.length, erfolgreich: true })
    } catch (err) {
      stationenErgebnisse.push({
        station,
        ip,
        positionen:  positionen.length,
        erfolgreich: false,
        fehler:      err instanceof Error ? err.message : String(err),
      })
    }
  }

  // 8. Bonierdrucker senden (nicht-Backup, je nach Zuweisung)
  const druckerErgebnisse: BonierungErgebnis['drucker'] = []

  const sendeAnDrucker = async (drucker: DruckerRow, positionen: BonierbonPosition[], istBackup: boolean) => {
    // Wiederholung: ein Drucker, der den Bon schon hat, bekommt ihn nicht ein zweites Mal
    const druckerFrueher = wiederholung?.drucker.find(d => d.druckerId === drucker.id && d.istBackup === istBackup)
    if (druckerFrueher?.erfolgreich) { druckerErgebnisse.push(druckerFrueher); return }
    const zeilen = positionen.map(p => ({
      menge:       p.menge,
      bezeichnung: p.bezeichnung,
      preisLabel:  '',
    }))
    try {
      // Hauptdrucker: bei Ausfall an den eigenen Backup-Drucker bzw. den festen Fallback-Drucker umleiten —
      // so geht kein Bon verloren. Die Kopie des Zweitdruckers bleibt ohne Umleitung (sonst käme sie doppelt an).
      let benutzt = drucker
      if (istBackup) {
        await druckeBonierbonDirekt(drucker.ip, drucker.port, tischLabel, input.kellner, zeilen, optionen.storno === true)
      } else {
        benutzt = await druckeBonierbonMitErsatz(deps.db, drucker, tischLabel, input.kellner, zeilen, optionen.storno === true)
      }
      const umgeleitet = benutzt.id !== drucker.id
      druckerErgebnisse.push({
        druckerId:   drucker.id,
        name:        umgeleitet ? `${drucker.name} → ${benutzt.name}` : drucker.name,
        ip:          benutzt.ip,
        positionen:  positionen.length,
        erfolgreich: true,
        // Zugestellt, aber nicht auf dem vorgesehenen Gerät — der Hinweis erscheint in der Ergebnisliste;
        // `umleitung` ist der maschinenlesbare Teil davon (bonierUmleitungen → Hinweis für das Personal)
        ...(umgeleitet
          ? {
              fehler:    `${drucker.name} nicht erreichbar — Bon wurde an ${benutzt.name} umgeleitet`,
              umleitung: { von: drucker.name, an: benutzt.name },
            }
          : {}),
        istBackup,
      })
    } catch (err) {
      druckerErgebnisse.push({
        druckerId:   drucker.id,
        name:        drucker.name,
        ip:          drucker.ip,
        positionen:  positionen.length,
        erfolgreich: false,
        fehler:      err instanceof Error ? err.message : String(err),
        istBackup,
      })
    }
  }

  for (const [, { drucker, positionen }] of proDrucker) {
    await sendeAnDrucker(drucker, positionen, false)
  }

  // 9. Zweitdrucker: erhalten alle SOFORT zu druckenden Positionen —
  //    KDS-Positionen (Druck erst beim Erledigen) gehören auch hier nicht drauf.
  for (const backup of backupDrucker) {
    if (sofortDruckPositionen.length === 0) break
    await sendeAnDrucker(backup, sofortDruckPositionen, true)
  }

  // 10. Lagerstand dekrementieren (atomar, direkt in der DB)
  //     Countdown-Artikel: Menge beim Bonieren abziehen, nicht erst beim Kassieren.
  //     Der Bestand geht dabei nicht unter 0.
  //     ohneLagerabzug: Tisch-Bonierung (Parken/Sofort-Kassieren) — der Lagerstand
  //     läuft dort allein über aktualisiereStockDeltas, hier NICHT abziehen.
  //     Wiederholung ("Nochmal senden"): der Lagerstand wurde beim ersten Mal schon abgezogen.
  const zuDekrementieren = (optionen.ohneLagerabzug || wiederholung ? [] : input.positionen)
    .map(p => ({ a: artikelById.get(p.artikelId)!, menge: p.menge }))
    .filter(({ a }) => a.lagerstandAktiv && a.lagerstandMenge !== null)
    // SB-Bestellung: der RKSV-Beleg (bereits erstellt) dekrementiert Artikel OHNE
    // Bonierrouting selbst — hier nur echte geroutete Positionen abziehen, sonst
    // würden ungeroutete (Kueche-Fallback) doppelt gezählt.
    .filter(({ a }) => !optionen.sb || hatBonRouting(routingVon(a)))

  // Bestandteil-Abbuchung (Rezepte): gleiche Gates wie der Artikel-Abzug, aber
  // unabhängig vom artikel-eigenen Lagerstand — zusammengesetzte Artikel führen
  // selbst keinen Lagerstand, ihre Verfügbarkeit ergibt sich aus den Bestandteilen.
  const bestandteilPositionen = (optionen.ohneLagerabzug || wiederholung ? [] : input.positionen)
    .filter(p => !optionen.sb || hatBonRouting(routingVon(artikelById.get(p.artikelId)!)))
    .map(p => ({ artikelId: p.artikelId, menge: p.menge }))
  const rezepte = bestandteilPositionen.length > 0
    ? await ladeRezepte(deps.db, kasse.mandantId, [...new Set(bestandteilPositionen.map(p => p.artikelId))])
    : new Map()

  if (zuDekrementieren.length > 0 || rezepte.size > 0) {
    await deps.db.transaction(async (tx) => {
      for (const { a, menge } of zuDekrementieren) {
        await tx
          .update(artikel)
          .set({
            lagerstandMenge: bestandNachVerkauf(menge),
            updatedAt:       new Date(),
          })
          .where(and(eq(artikel.id, a.id), eq(artikel.mandantId, kasse.mandantId)))
      }
      await dekrementiereBestandteile(tx, kasse.mandantId, bestandteilPositionen, rezepte)
      // Bonierung an der Kasse mit Bestell-ID: den Abzug merken — der Beleg dieses Warenkorbs verrechnet ihn
      // (jede Ware genau einmal vom Lager). SB/Gast bonieren erst nach dem Beleg und ziehen nichts ab.
      if (bestellId && !optionen.sb) {
        const jeArtikel = new Map<string, number>()
        for (const p of input.positionen) jeArtikel.set(p.artikelId, (jeArtikel.get(p.artikelId) ?? 0) + p.menge)
        await tx.delete(bonierLagerabzuege).where(lt(bonierLagerabzuege.createdAt, new Date(Date.now() - LAGERABZUG_AUFBEWAHRUNG_MS)))
        await tx.insert(bonierLagerabzuege).values({
          bestellId, mandantId: kasse.mandantId, kasseId: kasse.id,
          positionen: [...jeArtikel].map(([artikelId, menge]) => ({ artikelId, menge })),
        }).onConflictDoNothing()
      }
    })

    // Lagerstand-Warnungen emittieren wenn Bestand ≤ Mindestbestand nach Dekrement
    for (const { a, menge } of zuDekrementieren) {
      const neueMenge = Math.max(0, (a.lagerstandMenge ?? 0) - menge)
      if (a.mindestbestand !== null && neueMenge <= a.mindestbestand) {
        emitKasseEvent(kasse.mandantId, {
          typ:            'lagerstand_warnung',
          artikelId:      a.id,
          bezeichnung:    a.bezeichnung,
          menge:          neueMenge,
          mindestbestand: a.mindestbestand,
          ausverkauft:    neueMenge === 0,
        })
      }
    }
  }

  // 11. Ergebnis zusammenbauen + Events
  const ergebnis: BonierungErgebnis = {
    bonNummer,
    stationen: stationenErgebnisse,
    drucker:   druckerErgebnisse,
  }

  // 11a. KDS-Bons in DB schreiben (Browser-Display) — parallel, Fehler nicht fatal.
  //      SB-Bestellungen erzeugen die Browser-Bons immer (Grundlage für Badge + Auto-„bereit").
  //      Wiederholung: der Browser-KDS-Bon liegt schon in der DB — kein zweiter Bon am Display.
  if ((kasse.kdsAktiv || optionen.sb) && proStation.size > 0 && !wiederholung) {
    const schreibPromises = [...proStation.entries()].map(([station, positionen]) =>
      kdsBonErstellen(deps.db, {
        mandantId:  kasse.mandantId,
        bonNummer,
        station,
        tisch:      tischLabel,
        ...(input.bereich ? { bereich: input.bereich } : {}),
        kellner:    input.kellner,
        // Browser-KDS kennt kein Storno-Feld — das Präfix macht den Bon am
        // Display unmissverständlich (ESC/POS-Bons haben den STORNO-Kopf).
        positionen: positionen.map(p => ({
          bezeichnung: optionen.storno ? `✕ STORNO: ${p.bezeichnung}` : p.bezeichnung,
          menge:       p.menge,
          ...(p.details ? { details: p.details } : {}),
        })),
        ...(optionen.sb ? {
          sbBestellungId:  optionen.sb.bestellungId,
          sbBestellNummer: optionen.sb.bestellNummer,
        } : {}),
      }).catch(err => { console.error('KDS-DB-Fehler:', err) })
    )
    await Promise.all(schreibPromises)
  }

  if (!wiederholung) {
    emitKasseEvent(kasse.mandantId, {
      typ:       'bonierbon',
      bonNummer,
      tisch:     tischLabel,
      kellner:   input.kellner,
      stationen: stationenErgebnisse,
    })
  }

  // Verlauf-Eintrag wenn Bonierung einem Tab zugeordnet ist (bei einer Wiederholung nicht noch einmal)
  if (input.tabId && !wiederholung) {
    const positionen = input.positionen.map(p => ({
      bezeichnung: artikelById.get(p.artikelId)?.bezeichnung ?? p.artikelId,
      menge:       p.menge,
    }))
    await logBonierEreignis(input.tabId, kasse.mandantId, {
      bonNummer,
      positionen,
      stationen: stationenErgebnisse,
    }, deps.db)
  }

  // Stand je Ziel festhalten: ein weiteres "Nochmal senden" bedient nur noch, was weiter fehlt
  if (bestellId) await speichereErgebnis(deps.db, bestellId, ergebnis)

  return ergebnis
  } catch (err) {
    // Erste Bonierung gescheitert (z. B. "nichts zu bonieren"): ID freigeben, der nächste Versuch startet frisch
    if (anspruch && bestellId) await gibFrei(deps.db, bestellId).catch(() => undefined)
    throw err
  }
}
