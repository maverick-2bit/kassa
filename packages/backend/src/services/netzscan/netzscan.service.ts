/**
 * Netzscan: Geräte im LAN der Box finden, vor allem Bon- und Bonierdrucker.
 *
 * - nur Bereiche, die leseScanBereiche (shared) erlaubt: private Netze, höchstens /24 je Bereich, höchstens vier Bereiche
 * - je Adresse ein TCP-Verbindungsaufbau auf SCAN_PORTS (9100 RAW, 515 LPD, 631 IPP, 80/443 Weboberfläche). Es werden
 *   KEINE Daten gesendet — an einem Drucker kommt nichts aus dem Papier.
 * - wer geantwortet hat, wird einmal per SNMP (sysDescr/sysName, Community „public") nach Hersteller/Modell gefragt
 * - begrenzte Parallelität und kurze Zeitgrenzen; ein /24 dauert wenige Sekunden
 * - es läuft immer nur EIN Scan zugleich (Portal-Auftrag oder Einstellungen), ein zweiter wird abgewiesen
 *
 * Im Docker-Betrieb sieht die Box ihr eigenes LAN-Subnetz nicht (nur die Docker-Bridge); Verbindungen ins LAN gehen
 * trotzdem hinaus. Deshalb schlägt vorschlagBereiche die Netze der bekannten Drucker vor.
 */

import { Socket } from 'node:net'
import { eq } from 'drizzle-orm'
import {
  bereichVorschlag, istDrucker, leseScanBereiche, SCAN_PORTS, vergleicheIp,
  type NetzScanErgebnis, type ScanGeraet,
} from '@kassa/shared'
import type { Db } from '../../db/client.js'
import { bonierdrucker, drucker, kassen } from '../../db/schema.js'
import { frageSnmp, type SnmpInfo } from './snmp.js'

export class NetzscanFehler extends Error {
  constructor(public readonly httpStatus: number, message: string) {
    super(message)
  }
}

export interface ScanWerkzeuge {
  /** true = Port offen (Verbindung kam zustande) */
  verbinde: (ip: string, port: number, timeoutMs: number) => Promise<boolean>
  snmp:     (ip: string, timeoutMs: number) => Promise<SnmpInfo | null>
}

export interface ScanOptionen {
  /** Zeitgrenze je Verbindungsversuch (Standard 800 ms) */
  timeoutMs?: number
  /** Gleichzeitige Verbindungsversuche (Standard 96) */
  parallel?:  number
  /** SNMP-Abfrage der gefundenen Geräte (Standard an) */
  snmp?:      boolean
  werkzeuge?: Partial<ScanWerkzeuge>
  /** Für Tests: eigene Adressen der Kassa (für den Vorschlag) statt der Netzwerkschnittstellen */
  eigeneAdressen?: () => Promise<string[]>
}

/** TCP-Verbindungsaufbau ohne Daten; schließt sofort wieder. */
export function verbindeTcp(ip: string, port: number, timeoutMs: number): Promise<boolean> {
  return new Promise(resolve => {
    const socket = new Socket()
    let fertig = false
    const ende = (offen: boolean) => {
      if (fertig) return
      fertig = true
      socket.destroy()
      resolve(offen)
    }
    socket.setTimeout(timeoutMs)
    socket.once('connect', () => ende(true))
    socket.once('error', () => ende(false))
    socket.once('timeout', () => ende(false))
    socket.connect(port, ip)
  })
}

/** Führt `aufgaben` mit höchstens `parallel` gleichzeitig aus. */
async function mitGrenze<T>(aufgaben: readonly (() => Promise<T>)[], parallel: number): Promise<T[]> {
  const ergebnisse: T[] = new Array(aufgaben.length)
  let naechste = 0
  async function arbeiter(): Promise<void> {
    while (naechste < aufgaben.length) {
      const i = naechste++
      ergebnisse[i] = await aufgaben[i]!()
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, Math.min(parallel, aufgaben.length)) }, arbeiter))
  return ergebnisse
}

let scanLaeuft = false

/** true, solange ein Scan läuft (für Tests und Anzeige). */
export const scanAktiv = (): boolean => scanLaeuft

/**
 * Scannt die Bereiche. Wirft NetzscanFehler(400) bei unzulässigen Bereichen und NetzscanFehler(409), wenn schon ein
 * Scan läuft.
 */
export async function scanneNetz(bereichTexte: readonly string[], opt: ScanOptionen = {}): Promise<NetzScanErgebnis> {
  const gelesen = leseScanBereiche(bereichTexte)
  if (!gelesen.ok) throw new NetzscanFehler(400, gelesen.fehler)
  if (gelesen.bereiche.length === 0) throw new NetzscanFehler(400, 'Kein Bereich angegeben.')
  if (scanLaeuft) throw new NetzscanFehler(409, 'Es läuft gerade schon ein Netzscan. Bitte warten, bis er fertig ist.')
  scanLaeuft = true
  const start = Date.now()
  try {
    const verbinde = opt.werkzeuge?.verbinde ?? verbindeTcp
    const snmp = opt.werkzeuge?.snmp ?? frageSnmp
    const timeoutMs = opt.timeoutMs ?? 800

    const offen = new Map<string, number[]>()
    const aufgaben = gelesen.hosts.flatMap(ip => SCAN_PORTS.map(port => async () => {
      if (await verbinde(ip, port, timeoutMs)) offen.set(ip, [...(offen.get(ip) ?? []), port])
    }))
    await mitGrenze(aufgaben, opt.parallel ?? 96)

    const gefunden = [...offen.keys()]
    const infos = opt.snmp === false
      ? gefunden.map(() => null)
      : await mitGrenze(gefunden.map(ip => () => snmp(ip, timeoutMs).catch(() => null)), 32)

    const geraete: ScanGeraet[] = gefunden.map((ip, i) => {
      const ports = [...offen.get(ip)!].sort((a, b) => a - b)
      const info = infos[i] ?? null
      return { ip, ports, drucker: istDrucker(ports, info?.beschreibung), modell: info?.beschreibung ?? null, name: info?.name ?? null }
    })
    geraete.sort((a, b) => Number(b.drucker) - Number(a.drucker) || vergleicheIp(a.ip, b.ip))

    return { bereiche: gelesen.bereiche.map(b => b.netz), adressen: gelesen.hosts.length, dauerMs: Date.now() - start, geraete }
  } finally {
    scanLaeuft = false
  }
}

/** Adressen dieser Kassa im LAN — außerhalb von Docker; im Container gibt es nur die Bridge (leer). */
async function eigeneAdressen(): Promise<string[]> {
  const { existsSync } = await import('node:fs')
  if (existsSync('/.dockerenv')) return []
  const os = await import('node:os')
  const ips: string[] = []
  for (const [name, schnittstellen] of Object.entries(os.networkInterfaces())) {
    if (/vethernet|wsl|docker|virtualbox|vmware|hyper-v|loopback/i.test(name)) continue
    for (const s of schnittstellen ?? []) if (s.family === 'IPv4' && !s.internal) ips.push(s.address)
  }
  return ips
}

/**
 * Vorschlag für die zu scannenden Bereiche: die /24-Netze der Drucker, die der Betrieb schon kennt (Bondrucker,
 * Bonierdrucker, Kassen), danach die eigenen Adressen der Kassa (nur außerhalb von Docker).
 */
export async function vorschlagBereiche(db: Db, mandantId: string, eigene: () => Promise<string[]> = eigeneAdressen): Promise<string[]> {
  const [bon, bonier, kasse] = await Promise.all([
    db.select({ ip: drucker.ip }).from(drucker).where(eq(drucker.mandantId, mandantId)),
    db.select({ ip: bonierdrucker.ip }).from(bonierdrucker).where(eq(bonierdrucker.mandantId, mandantId)),
    db.select({ ip: kassen.druckerIp }).from(kassen).where(eq(kassen.mandantId, mandantId)),
  ])
  const ips = [...bon, ...bonier, ...kasse].map(z => z.ip).filter((ip): ip is string => !!ip)
  return bereichVorschlag([...ips, ...(await eigene())])
}
