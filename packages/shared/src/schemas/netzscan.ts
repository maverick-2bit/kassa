import { z } from 'zod'

/**
 * Netzscan: Geräte (vor allem Bon- und Bonierdrucker) im LAN einer Box finden.
 *
 * Gescannt wird nur, was hier erlaubt ist — die Box prüft es selbst, egal ob der Auftrag aus dem Serviceportal
 * (signiert, Auftragsart `netz-scannen`) oder aus den Kassa-Einstellungen kommt:
 *   - nur private Netze nach RFC 1918 (10/8, 172.16/12, 192.168/16),
 *   - je Bereich höchstens ein /24 (254 Adressen), höchstens MAX_SCAN_BEREICHE Bereiche je Scan,
 *   - nur TCP-Verbindungsaufbau auf SCAN_PORTS (es werden keine Daten an Drucker geschickt — nichts wird gedruckt)
 *     und eine SNMP-Abfrage (Gerätebeschreibung/-name) bei Geräten, die geantwortet haben.
 */

/** Höchstens so viele Bereiche je Scan. */
export const MAX_SCAN_BEREICHE = 4
/** Kleinste erlaubte Präfixlänge: /24 = 256 Adressen. Größere Netze (/16 …) müssen in /24-Stücken gescannt werden. */
export const MIN_SCAN_PRAEFIX = 24
/** Geprüfte TCP-Ports: RAW/ESC-POS, LPD, IPP, Weboberfläche (http/https). */
export const SCAN_PORTS = [9100, 515, 631, 80, 443] as const
/** Wer einen dieser Ports offen hat, gilt als Drucker. */
export const DRUCKER_PORTS = [9100, 515, 631] as const
/** Obergrenze der gemeldeten Geräte (MAX_SCAN_BEREICHE × 254 + Luft). */
export const MAX_SCAN_GERAETE = 1024

// ---------------------------------------------------------------------------
// IPv4-Hilfen (rein)
// ---------------------------------------------------------------------------

const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/

/** „192.168.1.5" → Zahl (0 … 2³²−1), sonst null. */
export function ipZuZahl(ip: string): number | null {
  const m = IPV4.exec(ip.trim())
  if (!m) return null
  const teile = m.slice(1).map(Number)
  if (teile.some(t => t > 255 || !Number.isInteger(t))) return null
  return ((teile[0]! * 256 + teile[1]!) * 256 + teile[2]!) * 256 + teile[3]!
}

export function zahlZuIp(n: number): string {
  return [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.')
}

/** Private Adresse nach RFC 1918? */
export function istPrivateIp(ip: string | number): boolean {
  const n = typeof ip === 'number' ? ip : ipZuZahl(ip)
  if (n === null) return false
  const a = n >>> 24, b = (n >>> 16) & 255
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)
}

export interface ScanBereich {
  /** Normalisiert, z. B. „192.168.1.0/24" */
  netz:    string
  /** Die zu prüfenden Host-Adressen (ohne Netz- und Broadcast-Adresse, außer bei /31 und /32) */
  hosts:   string[]
}

export type BereichLesen = { ok: true; bereich: ScanBereich } | { ok: false; fehler: string }

/**
 * Liest einen Bereich: „192.168.1.0/24", „192.168.1.64/26" oder eine einzelne Adresse „192.168.1.50".
 * Host-Bits werden genullt („192.168.1.17/24" → „192.168.1.0/24").
 */
export function leseScanBereich(text: string): BereichLesen {
  const t = text.trim()
  const [adresse = '', praefixText] = t.split('/')
  const ip = ipZuZahl(adresse)
  if (ip === null) return { ok: false, fehler: `„${t}" ist keine IPv4-Adresse und kein Bereich (z. B. 192.168.1.0/24).` }
  let praefix = 32
  if (praefixText !== undefined) {
    if (!/^\d{1,2}$/.test(praefixText)) return { ok: false, fehler: `„${t}": ungültige Präfixlänge.` }
    praefix = Number(praefixText)
    if (praefix > 32) return { ok: false, fehler: `„${t}": ungültige Präfixlänge.` }
  }
  if (praefix < MIN_SCAN_PRAEFIX) {
    return { ok: false, fehler: `„${t}" ist zu groß — höchstens /${MIN_SCAN_PRAEFIX} (256 Adressen) je Bereich.` }
  }
  const maske = praefix === 0 ? 0 : (0xffffffff << (32 - praefix)) >>> 0
  const netz = (ip & maske) >>> 0
  const anzahl = 2 ** (32 - praefix)
  const letzte = netz + anzahl - 1
  if (!istPrivateIp(netz) || !istPrivateIp(letzte)) {
    return { ok: false, fehler: `„${t}" liegt nicht in einem privaten Netz (10.x, 172.16–31.x, 192.168.x).` }
  }
  const hosts: string[] = []
  const [von, bis] = praefix >= 31 ? [netz, letzte] : [netz + 1, letzte - 1]
  for (let n = von; n <= bis; n++) hosts.push(zahlZuIp(n))
  return { ok: true, bereich: { netz: praefix === 32 ? zahlZuIp(netz) : `${zahlZuIp(netz)}/${praefix}`, hosts } }
}

/** Mehrere Bereiche lesen; Doppelte (auch überlappende Adressen) fallen weg. */
export function leseScanBereiche(texte: readonly string[]): { ok: true; bereiche: ScanBereich[]; hosts: string[] } | { ok: false; fehler: string } {
  if (texte.length > MAX_SCAN_BEREICHE) return { ok: false, fehler: `Höchstens ${MAX_SCAN_BEREICHE} Bereiche je Scan.` }
  const bereiche: ScanBereich[] = []
  const gesehen = new Set<string>()
  const hosts: string[] = []
  for (const t of texte) {
    const b = leseScanBereich(t)
    if (!b.ok) return b
    if (bereiche.some(x => x.netz === b.bereich.netz)) continue
    bereiche.push(b.bereich)
    for (const h of b.bereich.hosts) if (!gesehen.has(h)) { gesehen.add(h); hosts.push(h) }
  }
  return { ok: true, bereiche, hosts }
}

/**
 * Vorschlag: die /24-Netze der angegebenen (privaten) Adressen, z. B. aus den bekannten Druckern oder der Adresse
 * der Kassa. Reihenfolge wie die Eingabe, höchstens MAX_SCAN_BEREICHE.
 */
export function bereichVorschlag(ips: readonly string[]): string[] {
  const netze: string[] = []
  for (const ip of ips) {
    const n = ipZuZahl(ip)
    if (n === null || !istPrivateIp(n)) continue
    const netz = `${zahlZuIp((n & 0xffffff00) >>> 0)}/24`
    if (!netze.includes(netz)) netze.push(netz)
    if (netze.length >= MAX_SCAN_BEREICHE) break
  }
  return netze
}

/** Drucker = ein Druckerport ist offen, oder die SNMP-Beschreibung nennt sich Drucker. */
export function istDrucker(ports: readonly number[], modell: string | null | undefined): boolean {
  if (ports.some(p => (DRUCKER_PORTS as readonly number[]).includes(p))) return true
  return !!modell && /printer|drucker|\bprint\b/i.test(modell)
}

/** Adressen numerisch sortieren (192.168.1.9 vor 192.168.1.10). */
export function vergleicheIp(a: string, b: string): number {
  return (ipZuZahl(a) ?? 0) - (ipZuZahl(b) ?? 0)
}

// ---------------------------------------------------------------------------
// Schemas
// ---------------------------------------------------------------------------

/** Ein Bereich, wie ihn das Portal oder die Einstellungen schicken. */
export const ScanBereichTextSchema = z.string().trim().min(1).max(40).superRefine((v, ctx) => {
  const b = leseScanBereich(v)
  if (!b.ok) ctx.addIssue({ code: 'custom', message: b.fehler })
})

export const ScanBereicheSchema = z.array(ScanBereichTextSchema).max(MAX_SCAN_BEREICHE)

/** Ein gefundenes Gerät (hat auf mindestens einem Port oder per SNMP geantwortet). */
export const ScanGeraetSchema = z.object({
  ip:      z.string().max(15),
  /** Offene Ports aus SCAN_PORTS, aufsteigend */
  ports:   z.array(z.number().int().min(1).max(65535)).max(SCAN_PORTS.length),
  drucker: z.boolean(),
  /** SNMP sysDescr (Hersteller/Modell), bereinigt; null = keine Antwort */
  modell:  z.string().max(200).nullable(),
  /** SNMP sysName */
  name:    z.string().max(100).nullable(),
})
export type ScanGeraet = z.infer<typeof ScanGeraetSchema>

/** Lokaler Scan aus den Kassa-Einstellungen. */
export const NetzScanAnfrageSchema = z.object({
  bereiche: ScanBereicheSchema.min(1, 'Mindestens einen Bereich angeben'),
})
export type NetzScanAnfrage = z.infer<typeof NetzScanAnfrageSchema>

export interface NetzScanErgebnis {
  /** Die tatsächlich gescannten Bereiche (normalisiert) */
  bereiche: string[]
  /** Anzahl geprüfter Adressen */
  adressen: number
  dauerMs:  number
  /** Geräte, die geantwortet haben, Drucker zuerst, sonst nach Adresse */
  geraete:  ScanGeraet[]
}

/** Antwort von GET /api/netzscan/vorschlag (Kassa). */
export interface NetzScanVorschlag {
  bereiche: string[]
}
