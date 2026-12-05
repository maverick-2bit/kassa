/**
 * Minimales SNMPv1 — nur GET von sysDescr und sysName, um Hersteller/Modell eines gefundenen Geräts zu nennen.
 *
 * Bewusst ohne Bibliothek: Es geht um zwei feste Werte; die BER-Kodierung dafür ist klein und hier vollständig testbar.
 * Community „public" (Werkseinstellung fast aller Drucker). Nur lesen; ein SET gibt es hier nicht.
 */

import { createSocket } from 'node:dgram'

export const OID_SYS_DESCR = '1.3.6.1.2.1.1.1.0'
export const OID_SYS_NAME  = '1.3.6.1.2.1.1.5.0'

export interface SnmpInfo {
  beschreibung: string | null
  name:         string | null
}

// ---------------------------------------------------------------------------
// BER
// ---------------------------------------------------------------------------

function laenge(n: number): Buffer {
  if (n < 0x80) return Buffer.from([n])
  const bytes: number[] = []
  for (let r = n; r > 0; r = Math.floor(r / 256)) bytes.unshift(r & 0xff)
  return Buffer.from([0x80 | bytes.length, ...bytes])
}

const tlv = (typ: number, inhalt: Buffer): Buffer => Buffer.concat([Buffer.from([typ]), laenge(inhalt.length), inhalt])

function ganzzahl(n: number): Buffer {
  const bytes: number[] = []
  let r = n
  do { bytes.unshift(r & 0xff); r = Math.floor(r / 256) } while (r > 0)
  if (bytes[0]! & 0x80) bytes.unshift(0) // positiv bleiben
  return tlv(0x02, Buffer.from(bytes))
}

function oid(text: string): Buffer {
  const teile = text.split('.').map(Number)
  const bytes: number[] = [40 * teile[0]! + teile[1]!]
  for (const t of teile.slice(2)) {
    const stueck: number[] = [t & 0x7f]
    for (let r = Math.floor(t / 128); r > 0; r = Math.floor(r / 128)) stueck.unshift((r & 0x7f) | 0x80)
    bytes.push(...stueck)
  }
  return tlv(0x06, Buffer.from(bytes))
}

/** GetRequest (SNMPv1) für die angegebenen OIDs. */
export function baueSnmpGet(anfrageId: number, oids: readonly string[], community = 'public'): Buffer {
  const varbinds = tlv(0x30, Buffer.concat(oids.map(o => tlv(0x30, Buffer.concat([oid(o), Buffer.from([0x05, 0x00])])))))
  const pdu = tlv(0xa0, Buffer.concat([ganzzahl(anfrageId), ganzzahl(0), ganzzahl(0), varbinds]))
  return tlv(0x30, Buffer.concat([ganzzahl(0), tlv(0x04, Buffer.from(community, 'latin1')), pdu]))
}

interface Knoten { typ: number; inhalt: Buffer }

/** Liest die TLV-Folge eines Puffers; wirft bei Unsinn. */
function lese(puffer: Buffer): Knoten[] {
  const knoten: Knoten[] = []
  let i = 0
  while (i < puffer.length) {
    const typ = puffer[i++]!
    let len = puffer[i++]
    if (len === undefined) throw new Error('kurz')
    if (len & 0x80) {
      const n = len & 0x7f
      if (n === 0 || n > 3) throw new Error('Länge')
      len = 0
      for (let k = 0; k < n; k++) {
        const b = puffer[i++]
        if (b === undefined) throw new Error('kurz')
        len = len * 256 + b
      }
    }
    if (i + len > puffer.length) throw new Error('kurz')
    knoten.push({ typ, inhalt: puffer.subarray(i, i + len) })
    i += len
  }
  return knoten
}

function leseOid(b: Buffer): string {
  if (b.length === 0) return ''
  const teile = [Math.floor(b[0]! / 40), b[0]! % 40]
  let wert = 0
  for (const byte of b.subarray(1)) {
    wert = wert * 128 + (byte & 0x7f)
    if (!(byte & 0x80)) { teile.push(wert); wert = 0 }
  }
  return teile.join('.')
}

const leseZahl = (b: Buffer): number => b.reduce((n, x) => n * 256 + x, 0)

/** Text für die Anzeige: nur druckbare Zeichen, Leerraum zusammengezogen, gekürzt. */
export function bereinige(text: string, max: number): string | null {
  // eslint-disable-next-line no-control-regex
  const t = text.replace(/[\x00-\x1f\x7f-\x9f]+/g, ' ').replace(/\s+/g, ' ').trim()
  return t === '' ? null : t.slice(0, max)
}

/** Liest eine GetResponse; null, wenn es keine passende Antwort ist. */
export function leseSnmpAntwort(puffer: Buffer, anfrageId: number): SnmpInfo | null {
  try {
    const [nachricht] = lese(puffer)
    if (!nachricht || nachricht.typ !== 0x30) return null
    const [, , pdu] = lese(nachricht.inhalt)
    if (!pdu || pdu.typ !== 0xa2) return null
    const [id, fehler, , varbinds] = lese(pdu.inhalt)
    if (!id || leseZahl(id.inhalt) !== anfrageId || !fehler || leseZahl(fehler.inhalt) !== 0 || !varbinds) return null
    const info: SnmpInfo = { beschreibung: null, name: null }
    for (const vb of lese(varbinds.inhalt)) {
      const [o, wert] = lese(vb.inhalt)
      if (!o || !wert || wert.typ !== 0x04) continue
      const text = wert.inhalt.toString('utf8')
      const kennung = leseOid(o.inhalt)
      if (kennung === OID_SYS_DESCR) info.beschreibung = bereinige(text, 200)
      if (kennung === OID_SYS_NAME)  info.name = bereinige(text, 100)
    }
    return info
  } catch {
    return null
  }
}

// ---------------------------------------------------------------------------
// Abfrage
// ---------------------------------------------------------------------------

let naechsteId = Math.floor(Math.random() * 0x3fffffff)

/** Fragt sysDescr und sysName ab (UDP 161). null = keine (gültige) Antwort innerhalb der Zeit. */
export function frageSnmp(ip: string, timeoutMs = 800, port = 161): Promise<SnmpInfo | null> {
  naechsteId = (naechsteId + 1) & 0x3fffffff
  const id = naechsteId
  return new Promise(resolve => {
    const socket = createSocket('udp4')
    let fertig = false
    const ende = (info: SnmpInfo | null) => {
      if (fertig) return
      fertig = true
      clearTimeout(uhr)
      try { socket.close() } catch { /* schon zu */ }
      resolve(info)
    }
    const uhr = setTimeout(() => ende(null), timeoutMs)
    socket.on('error', () => ende(null))
    socket.on('message', (nachricht, absender) => {
      if (absender.address !== ip) return
      const info = leseSnmpAntwort(nachricht, id)
      if (info) ende(info)
    })
    socket.send(baueSnmpGet(id, [OID_SYS_DESCR, OID_SYS_NAME]), port, ip, (err) => { if (err) ende(null) })
  })
}
