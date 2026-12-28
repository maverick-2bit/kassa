import { test } from 'node:test'
import assert from 'node:assert/strict'
import waechter, { bewerte, durchlauf, dauerText, istWochenminute, lebenszeichen, leseZiele, pruefeZiel } from './waechter.js'

const MIN = 60_000
const H = 60 * MIN
const T0 = Date.UTC(2026, 11, 26, 9, 0)
const PORTAL = 'https://portal.example.at/api/health'
const KASSA = 'https://kasse.example.at/api/health'

/** Umgebung mit Speicher und einem Netz, in dem sich Ziele und der Push-Dienst abschalten lassen. */
function aufbau(extra = {}) {
  const speicher = new Map()
  const u = {
    weg: new Set(), pushKaputt: false, nachrichten: [], schreibvorgaenge: 0,
    env: {
      ZIELE: JSON.stringify([{ name: 'Serviceportal', url: PORTAL }, { name: 'Kassa-Server', url: KASSA }]),
      NTFY_URL: 'https://push.example.at', NTFY_TOPIC: 'geheim',
      STAND: { get: async k => speicher.get(k) ?? null, put: async (k, v) => { u.schreibvorgaenge++; speicher.set(k, v) } },
      ...extra,
    },
    fetch: async (url, opt) => {
      if (url === 'https://push.example.at') {
        if (u.pushKaputt) return new Response('', { status: 500 })
        u.nachrichten.push(JSON.parse(opt.body)); return new Response('{}')
      }
      if (u.weg.has(url)) throw new TypeError('connect failed')
      return new Response('{"status":"ok"}')
    },
    lauf: (minute) => durchlauf(u.env, T0 + minute * MIN, u.fetch),
    titel: () => u.nachrichten.map(n => n.title),
  }
  return u
}

test('alles in Ordnung: keine Nachricht, nichts geschrieben', async () => {
  const u = aufbau()
  for (let m = 0; m < 10; m++) await u.lauf(m)
  assert.deepEqual(u.nachrichten, [])
  assert.equal(u.schreibvorgaenge, 0)
})

test('ein kurzer Aussetzer (Neustart, Update) bleibt still', async () => {
  const u = aufbau()
  u.weg.add(KASSA)
  await u.lauf(0); await u.lauf(1)
  u.weg.clear()
  await u.lauf(2)
  assert.deepEqual(u.nachrichten, [])
})

test('Ausfall nach drei Fehlversuchen, Erinnerung nach vier Stunden, Entwarnung', async () => {
  const u = aufbau()
  u.weg.add(KASSA)
  for (let m = 0; m < 240; m++) await u.lauf(m)
  assert.deepEqual(u.titel(), ['Kassa-Server ist ausgefallen'])
  assert.equal(u.nachrichten[0].priority, 5)
  // 3 Fehlversuche, dann ändert sich nichts mehr: das Schreiblimit bleibt auch bei langem Ausfall unberührt
  assert.equal(u.schreibvorgaenge, 3)
  await u.lauf(242)
  assert.equal(u.titel()[1], 'Kassa-Server ist immer noch weg')
  u.weg.clear()
  await u.lauf(243); await u.lauf(244)
  assert.deepEqual(u.titel().slice(2), ['Kassa-Server ist wieder da'])
  assert.match(u.nachrichten[2].message, /4 Stunden/)
})

test('fallen beide zugleich aus (Rechenzentrum), wird beides gemeldet', async () => {
  const u = aufbau()
  u.weg.add(KASSA); u.weg.add(PORTAL)
  for (let m = 0; m < 3; m++) await u.lauf(m)
  assert.deepEqual(u.titel(), ['Serviceportal ist ausgefallen', 'Kassa-Server ist ausgefallen'])
})

test('kommt der Push nicht durch, wird er nachgeholt — Ausfall und Entwarnung', async () => {
  const u = aufbau()
  u.weg.add(KASSA); u.pushKaputt = true
  for (let m = 0; m < 5; m++) await u.lauf(m)
  assert.deepEqual(u.nachrichten, [])
  u.pushKaputt = false
  await u.lauf(5)
  assert.deepEqual(u.titel(), ['Kassa-Server ist ausgefallen'])
  u.weg.clear(); u.pushKaputt = true
  await u.lauf(6)
  u.pushKaputt = false
  await u.lauf(7); await u.lauf(8)
  assert.deepEqual(u.titel().slice(1), ['Kassa-Server ist wieder da'])
})

test('Nachrichten verraten keine Adressen', async () => {
  const u = aufbau()
  u.weg.add(KASSA)
  for (let m = 0; m < 3; m++) await u.lauf(m)
  assert.doesNotMatch(JSON.stringify(u.nachrichten), /example\.at/)
})

test('Fehlerantwort und Zeitüberschreitung gelten als Ausfall, eine Umleitung auch', async () => {
  assert.equal(await pruefeZiel(KASSA, async () => new Response('{}')), null)
  assert.equal(await pruefeZiel(KASSA, async () => new Response('', { status: 502 })), 'antwortet mit Fehler 502')
  assert.equal(await pruefeZiel(KASSA, async () => new Response('', { status: 302 })), 'antwortet mit Fehler 302')
  assert.match(await pruefeZiel(KASSA, async () => { throw new DOMException('', 'TimeoutError') }), /Zeit abgelaufen/)
})

test('Lebenszeichen nennt, was gerade ausgefallen ist', async () => {
  const u = aufbau()
  await lebenszeichen(u.env, u.fetch)
  assert.match(u.nachrichten[0].message, /^2 Ziele .* alle in Ordnung/)
  u.weg.add(KASSA)
  for (let m = 0; m < 3; m++) await u.lauf(m)
  await lebenszeichen(u.env, u.fetch)
  assert.equal(u.nachrichten.at(-1).message, 'Ausgefallen: Kassa-Server.')
})

test('das Lebenszeichen kommt genau einmal pro Woche, und zwar über den Minutentakt', async () => {
  let n = 0
  for (let m = 0; m < 7 * 24 * 60; m++) if (istWochenminute(T0 + m * MIN)) n++
  assert.equal(n, 1)
  const u = aufbau()
  const echt = globalThis.fetch
  globalThis.fetch = u.fetch
  try {
    await waechter.scheduled({ scheduledTime: Date.UTC(2026, 11, 28, 8, 0) }, u.env)
    await waechter.scheduled({ scheduledTime: Date.UTC(2026, 11, 28, 8, 1) }, u.env)
  } finally { globalThis.fetch = echt }
  assert.deepEqual(u.titel(), ['Wächter läuft'])
})

test('falsche Einstellungen fallen sofort auf', () => {
  assert.throws(() => leseZiele(undefined))
  assert.throws(() => leseZiele('[]'), /leer/)
  assert.throws(() => leseZiele('[{"name":"A","url":"http://a.at"}]'), /https/)
  assert.throws(() => leseZiele('[{"name":"A","url":"https://a.at"},{"name":"A","url":"https://b.at"}]'), /eindeutig/)
})

test('Dauer lesbar; bewerte ohne Vorgeschichte', () => {
  assert.equal(dauerText(20_000), '1 Minute')
  assert.equal(dauerText(3 * H), '3 Stunden')
  assert.equal(dauerText(72 * H), '3 Tagen')
  assert.deepEqual(bewerte('A', null, null, T0, { ausfallNach: 3, erinnerungMs: H }), { stand: null, nachricht: null })
})
