/**
 * Netzscan (Box): SNMP-Kodierung, Scan-Ablauf mit nachgebauten Werkzeugen, echter TCP- und UDP-Weg über 127.0.0.1,
 * Prüfung der Portal-Aufträge mit der neuen Art und der Schalter PORTAL_NETZSCAN_AKTIV.
 */

import { describe, it, expect, afterEach } from 'vitest'
import { createServer, type Server } from 'node:net'
import { createSocket, type Socket as UdpSocket } from 'node:dgram'
import type { AddressInfo } from 'node:net'
import { generateKeyPairSync, sign } from 'node:crypto'
import type { PortalAuftrag } from '@kassa/shared'
import {
  baueSnmpGet, bereinige, frageSnmp, leseSnmpAntwort, OID_SYS_DESCR, OID_SYS_NAME,
} from '../src/services/netzscan/snmp.js'
import { NetzscanFehler, scanAktiv, scanneNetz, verbindeTcp, type ScanWerkzeuge } from '../src/services/netzscan/netzscan.service.js'
import { pruefeAuftrag, tokenHash } from '../src/services/portal-auftrag-pruefung.js'
import { loadConfig } from '../src/config.js'

// ---------------------------------------------------------------------------
// Eine SNMP-Antwort wie von einem Drucker (Hilfskodierung nur für den Test)
// ---------------------------------------------------------------------------

const tlv = (typ: number, inhalt: Buffer): Buffer => {
  const l = inhalt.length < 0x80 ? Buffer.from([inhalt.length]) : Buffer.from([0x81, inhalt.length])
  return Buffer.concat([Buffer.from([typ]), l, inhalt])
}
const zahl = (n: number) => tlv(0x02, Buffer.from(n === 0 ? [0] : [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]))
const oidRoh = (o: string) => {
  const t = o.split('.').map(Number)
  return tlv(0x06, Buffer.from([40 * t[0]! + t[1]!, ...t.slice(2)]))
}
function snmpAntwort(id: number, werte: [string, string][], fehler = 0, typ = 0xa2): Buffer {
  const vbs = tlv(0x30, Buffer.concat(werte.map(([o, w]) => tlv(0x30, Buffer.concat([oidRoh(o), tlv(0x04, Buffer.from(w, 'utf8'))])))))
  const pdu = tlv(typ, Buffer.concat([zahl(id), zahl(fehler), zahl(0), vbs]))
  return tlv(0x30, Buffer.concat([zahl(0), tlv(0x04, Buffer.from('public')), pdu]))
}

describe('SNMP (minimal, nur lesen)', () => {
  it('baut einen GetRequest (SNMPv1, Community public) mit beiden OIDs', () => {
    const p = baueSnmpGet(0x1234, [OID_SYS_DESCR, OID_SYS_NAME])
    expect(p[0]).toBe(0x30)
    // Version 0, Community „public", PDU-Typ GetRequest
    expect(p.subarray(2, 5)).toEqual(Buffer.from([0x02, 0x01, 0x00]))
    expect(p.includes(Buffer.from('public'))).toBe(true)
    expect(p.includes(Buffer.from([0xa0]))).toBe(true)
    // OID 1.3.6.1.2.1.1.1.0 kodiert
    expect(p.includes(Buffer.from([0x06, 0x08, 0x2b, 0x06, 0x01, 0x02, 0x01, 0x01, 0x01, 0x00]))).toBe(true)
    expect(p.includes(Buffer.from([0x06, 0x08, 0x2b, 0x06, 0x01, 0x02, 0x01, 0x01, 0x05, 0x00]))).toBe(true)
  })

  it('liest Beschreibung und Name aus der Antwort, bereinigt Steuerzeichen', () => {
    const a = snmpAntwort(77, [[OID_SYS_DESCR, 'EPSON TM-T88VI\r\n  Receipt'], [OID_SYS_NAME, 'Kueche']])
    expect(leseSnmpAntwort(a, 77)).toEqual({ beschreibung: 'EPSON TM-T88VI Receipt', name: 'Kueche' })
  })

  it('verwirft fremde Anfrage-IDs, Fehlerantworten, falsche PDU-Typen und Unsinn', () => {
    expect(leseSnmpAntwort(snmpAntwort(77, [[OID_SYS_DESCR, 'x']]), 78)).toBeNull()
    expect(leseSnmpAntwort(snmpAntwort(77, [[OID_SYS_DESCR, 'x']], 2), 77)).toBeNull()
    expect(leseSnmpAntwort(snmpAntwort(77, [[OID_SYS_DESCR, 'x']], 0, 0xa0), 77)).toBeNull()
    expect(leseSnmpAntwort(Buffer.from([0x30, 0x82, 0xff, 0xff]), 77)).toBeNull()
    expect(leseSnmpAntwort(Buffer.alloc(0), 77)).toBeNull()
  })

  it('bereinigt: leer wird null, lange Texte werden gekürzt', () => {
    expect(bereinige('\x00\x01 ', 10)).toBeNull()
    expect(bereinige('a'.repeat(300), 200)).toHaveLength(200)
  })

  let agent: UdpSocket | null = null
  afterEach(() => { agent?.close(); agent = null })

  it('echter UDP-Weg: fragt einen (nachgebauten) Agenten ab', async () => {
    agent = createSocket('udp4')
    agent.on('message', (anfrage, rinfo) => {
      // Anfrage-ID steht als erstes INTEGER in der PDU: Antwort mit derselben ID bauen
      const pduStart = anfrage.indexOf(0xa0)
      const idLaenge = anfrage[pduStart + 3]!
      const id = anfrage.subarray(pduStart + 4, pduStart + 4 + idLaenge).reduce((n, b) => n * 256 + b, 0)
      agent!.send(snmpAntwort(id, [[OID_SYS_DESCR, 'Star TSP143IIIW'], [OID_SYS_NAME, 'Schank']]), rinfo.port, rinfo.address)
    })
    await new Promise<void>(r => agent!.bind(0, '127.0.0.1', () => r()))
    const port = (agent.address() as AddressInfo).port
    expect(await frageSnmp('127.0.0.1', 1000, port)).toEqual({ beschreibung: 'Star TSP143IIIW', name: 'Schank' })
  })

  it('ohne Antwort: null nach der Zeitgrenze', async () => {
    agent = createSocket('udp4')
    await new Promise<void>(r => agent!.bind(0, '127.0.0.1', () => r()))
    const port = (agent.address() as AddressInfo).port
    expect(await frageSnmp('127.0.0.1', 150, port)).toBeNull()
  })
})

describe('TCP-Verbindungsaufbau', () => {
  let server: Server | null = null
  afterEach(async () => { await new Promise<void>(r => (server ? server.close(() => r()) : r())); server = null })

  it('offener Port: true — und es kommen keine Daten beim Gerät an', async () => {
    const empfangen: Buffer[] = []
    server = createServer(s => { s.on('data', d => empfangen.push(d)) })
    await new Promise<void>(r => server!.listen(0, '127.0.0.1', () => r()))
    const port = (server.address() as AddressInfo).port
    expect(await verbindeTcp('127.0.0.1', port, 1000)).toBe(true)
    await new Promise(r => setTimeout(r, 50))
    expect(empfangen).toHaveLength(0)
  })

  it('geschlossener Port: false', async () => {
    server = createServer()
    await new Promise<void>(r => server!.listen(0, '127.0.0.1', () => r()))
    const port = (server.address() as AddressInfo).port
    await new Promise<void>(r => server!.close(() => r()))
    server = null
    expect(await verbindeTcp('127.0.0.1', port, 1000)).toBe(false)
  })
})

describe('scanneNetz', () => {
  /** Ein nachgebautes LAN: Adresse → offene Ports und SNMP-Antwort */
  function lan(geraete: Record<string, { ports: number[]; snmp?: { beschreibung: string | null; name: string | null } }>) {
    const versuche: string[] = []
    const werkzeuge: ScanWerkzeuge = {
      verbinde: async (ip, port) => { versuche.push(`${ip}:${port}`); return geraete[ip]?.ports.includes(port) ?? false },
      snmp:     async (ip) => geraete[ip]?.snmp ?? null,
    }
    return { werkzeuge, versuche }
  }

  it('findet Geräte, kennzeichnet Drucker, Drucker zuerst und numerisch sortiert', async () => {
    const { werkzeuge, versuche } = lan({
      '192.168.1.1':  { ports: [80, 443] },
      '192.168.1.10': { ports: [9100, 80], snmp: { beschreibung: 'EPSON TM-T20III', name: null } },
      '192.168.1.9':  { ports: [631] },
      '192.168.1.30': { ports: [80], snmp: { beschreibung: 'Brother HL-L2350DW Printer', name: 'buero' } },
    })
    const e = await scanneNetz(['192.168.1.0/24'], { werkzeuge })
    expect(e.bereiche).toEqual(['192.168.1.0/24'])
    expect(e.adressen).toBe(254)
    expect(versuche).toHaveLength(254 * 5)
    expect(e.geraete).toEqual([
      { ip: '192.168.1.9',  ports: [631],       drucker: true,  modell: null, name: null },
      { ip: '192.168.1.10', ports: [80, 9100],  drucker: true,  modell: 'EPSON TM-T20III', name: null },
      { ip: '192.168.1.30', ports: [80],        drucker: true,  modell: 'Brother HL-L2350DW Printer', name: 'buero' },
      { ip: '192.168.1.1',  ports: [80, 443],   drucker: false, modell: null, name: null },
    ])
  })

  it('fragt nur Geräte per SNMP, die geantwortet haben — und gar nicht, wenn abgeschaltet', async () => {
    const gefragt: string[] = []
    const verbinde = async (ip: string, port: number) => ip === '10.0.0.5' && port === 9100
    await scanneNetz(['10.0.0.0/29'], { werkzeuge: { verbinde, snmp: async ip => { gefragt.push(ip); return null } } })
    expect(gefragt).toEqual(['10.0.0.5'])
    gefragt.length = 0
    await scanneNetz(['10.0.0.0/29'], { snmp: false, werkzeuge: { verbinde, snmp: async ip => { gefragt.push(ip); return null } } })
    expect(gefragt).toEqual([])
  })

  it('ein SNMP-Fehler bricht den Scan nicht ab', async () => {
    const e = await scanneNetz(['10.0.0.5'], { werkzeuge: { verbinde: async () => true, snmp: async () => { throw new Error('kaputt') } } })
    expect(e.geraete[0]).toMatchObject({ ip: '10.0.0.5', modell: null })
  })

  it('lehnt unerlaubte Bereiche ab, bevor irgendetwas verbunden wird', async () => {
    const { werkzeuge, versuche } = lan({})
    for (const b of [['192.168.0.0/16'], ['8.8.8.0/24'], ['127.0.0.1'], []]) {
      await expect(scanneNetz(b, { werkzeuge })).rejects.toMatchObject({ httpStatus: 400 })
    }
    await expect(scanneNetz(['10.0.0.0/24', '10.0.1.0/24', '10.0.2.0/24', '10.0.3.0/24', '10.0.4.0/24'], { werkzeuge }))
      .rejects.toBeInstanceOf(NetzscanFehler)
    expect(versuche).toHaveLength(0)
  })

  it('nur ein Scan zugleich', async () => {
    let freigeben!: () => void
    const warte = new Promise<void>(r => { freigeben = r })
    const erster = scanneNetz(['10.0.0.1'], { werkzeuge: { verbinde: async () => { await warte; return false }, snmp: async () => null } })
    expect(scanAktiv()).toBe(true)
    await expect(scanneNetz(['10.0.0.2'], { werkzeuge: { verbinde: async () => false, snmp: async () => null } }))
      .rejects.toMatchObject({ httpStatus: 409 })
    freigeben()
    await erster
    expect(scanAktiv()).toBe(false)
  })

  it('hält die Parallelität ein', async () => {
    let gleichzeitig = 0, hoechstens = 0
    const verbinde = async () => {
      gleichzeitig++; hoechstens = Math.max(hoechstens, gleichzeitig)
      await new Promise(r => setTimeout(r, 1))
      gleichzeitig--
      return false
    }
    await scanneNetz(['10.0.0.0/26'], { parallel: 7, werkzeuge: { verbinde, snmp: async () => null } })
    expect(hoechstens).toBe(7)
  })
})

describe('Portal-Auftrag netz-scannen: Prüfung auf der Box', () => {
  const TOKEN = `kpt_${'n'.repeat(43)}`
  const JETZT = new Date('2026-12-05T10:00:00.000Z')
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  const oeffentlich = publicKey.export({ type: 'spki', format: 'der' }).toString('base64')
  const roh = (bereiche: string[]) => {
    const a = {
      schema: 1, id: '00000000-0000-4000-8000-000000000901', boxTokenHash: tokenHash(TOKEN), mandantId: '00000000-0000-4000-8000-000000000001',
      erstelltAm: JETZT.toISOString(), gueltigBis: new Date(JETZT.getTime() + 3_600_000).toISOString(),
      aktion: { art: 'netz-scannen', bereiche },
    } as PortalAuftrag
    const inhalt = JSON.stringify(a)
    return { id: a.id, inhalt, signatur: sign(null, Buffer.from(inhalt), privateKey).toString('base64') }
  }

  it('erlaubte Bereiche: angenommen', () => {
    expect(pruefeAuftrag(roh(['192.168.1.0/24']), { oeffentlich, token: TOKEN, jetzt: JETZT }).ok).toBe(true)
    expect(pruefeAuftrag(roh([]), { oeffentlich, token: TOKEN, jetzt: JETZT }).ok).toBe(true)
  })

  it('ein signierter Auftrag mit öffentlichem oder zu großem Netz wird trotzdem abgelehnt', () => {
    for (const b of [['8.8.8.0/24'], ['10.0.0.0/8'], ['192.168.0.0/23']]) {
      expect(pruefeAuftrag(roh(b), { oeffentlich, token: TOKEN, jetzt: JETZT })).toMatchObject({ ok: false, grund: expect.stringContaining('Form') })
    }
  })
})

describe('Konfiguration des Netzscans', () => {
  const basis = { DATABASE_URL: 'postgresql://t:t@localhost:5432/t', JWT_SECRET: 'j'.repeat(40), MASTER_PASSPHRASE: 'm'.repeat(40) }
  it('Standard: aus; nur „true" oder „1" schaltet ein', () => {
    expect(loadConfig(basis as never).PORTAL_NETZSCAN_AKTIV).toBe(false)
    expect(loadConfig({ ...basis, PORTAL_NETZSCAN_AKTIV: 'true' } as never).PORTAL_NETZSCAN_AKTIV).toBe(true)
    expect(loadConfig({ ...basis, PORTAL_NETZSCAN_AKTIV: '1' } as never).PORTAL_NETZSCAN_AKTIV).toBe(true)
    expect(loadConfig({ ...basis, PORTAL_NETZSCAN_AKTIV: 'ja' } as never).PORTAL_NETZSCAN_AKTIV).toBe(false)
  })
})
