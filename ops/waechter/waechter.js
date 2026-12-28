/**
 * Wächter: prüft jede Minute von außen, ob Portal und Kassa-Server antworten, und meldet Ausfall und Rückkehr aufs Handy.
 *
 * Läuft als Cloudflare Worker — also bei einem anderen Anbieter als die Server, die er bewacht. Fällt das Rechenzentrum
 * samt Serviceportal aus, bleibt sonst niemand übrig, der Alarm schlägt.
 *
 * - Gemeldet wird erst nach AUSFALL_NACH Fehlversuchen in Folge (Neustart und Update dauern unter zwei Minuten)
 * - Solange etwas steht, erinnert er alle ERINNERUNG_STUNDEN
 * - Einmal pro Woche ein Lebenszeichen: Bleibt es aus, steht der Wächter selbst
 * - Nachrichten enthalten nur die Namen aus ZIELE, nie Adressen
 */

const TIMEOUT_MS = 10_000
export const STANDARD = { AUSFALL_NACH: 3, ERINNERUNG_STUNDEN: 4 }

/** ZIELE = JSON: [{ "name": "Serviceportal", "url": "https://…/api/health" }, …] */
export function leseZiele(text) {
  const ziele = JSON.parse(text ?? '')
  if (!Array.isArray(ziele) || ziele.length === 0) throw new Error('ZIELE ist leer')
  for (const z of ziele) {
    if (typeof z?.name !== 'string' || z.name === '' || !/^https:\/\//.test(z?.url ?? '')) throw new Error('ZIELE: jedes Ziel braucht name und eine https-Adresse')
  }
  if (new Set(ziele.map(z => z.name)).size !== ziele.length) throw new Error('ZIELE: Namen müssen eindeutig sein')
  return ziele
}

/** null = in Ordnung, sonst ein kurzer Grund. */
export async function pruefeZiel(url, fetchFn = fetch) {
  try {
    const res = await fetchFn(url, { signal: AbortSignal.timeout(TIMEOUT_MS), redirect: 'manual', headers: { 'user-agent': 'kassa-waechter' } })
    await res.body?.cancel()
    return res.ok ? null : `antwortet mit Fehler ${res.status}`
  } catch (e) {
    return e?.name === 'TimeoutError' ? 'antwortet nicht (Zeit abgelaufen)' : 'nicht erreichbar'
  }
}

export function dauerText(ms) {
  const min = Math.max(1, Math.round(ms / 60_000))
  if (min < 60) return `${min} ${min === 1 ? 'Minute' : 'Minuten'}`
  const h = Math.round(min / 60)
  if (h < 48) return `${h} ${h === 1 ? 'Stunde' : 'Stunden'}`
  return `${Math.round(h / 24)} Tagen`
}

/**
 * Ein Durchlauf für ein Ziel, ohne Netz und Uhr: alter Stand + Prüfergebnis → neuer Stand + Nachricht (oder keine).
 * Stand: { fehler, seit, gemeldet } — fehler = Fehlversuche in Folge, seit = erster davon, gemeldet = letzte Meldung.
 */
export function bewerte(name, alt, problem, jetzt, { ausfallNach, erinnerungMs }) {
  if (problem === null) {
    const nachricht = alt?.gemeldet
      ? { titel: `${name} ist wieder da`, text: `War rund ${dauerText(jetzt - alt.seit)} weg.`, prioritaet: 3, tags: ['white_check_mark'] }
      : null
    return { stand: null, nachricht }
  }
  const stand = { fehler: Math.min((alt?.fehler ?? 0) + 1, ausfallNach), seit: alt?.seit ?? jetzt, gemeldet: alt?.gemeldet ?? null }
  if (stand.fehler < ausfallNach) return { stand, nachricht: null }
  if (stand.gemeldet !== null && jetzt - stand.gemeldet < erinnerungMs) return { stand, nachricht: null }
  const erinnerung = stand.gemeldet !== null
  return {
    stand: { ...stand, gemeldet: jetzt },
    nachricht: {
      titel: erinnerung ? `${name} ist immer noch weg` : `${name} ist ausgefallen`,
      text:  `${problem[0].toUpperCase()}${problem.slice(1)}, seit rund ${dauerText(jetzt - stand.seit)}.`,
      prioritaet: 5, tags: ['rotating_light'],
    },
  }
}

export async function sendePush(env, n, fetchFn = fetch) {
  const res = await fetchFn(env.NTFY_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(env.NTFY_TOKEN ? { authorization: `Bearer ${env.NTFY_TOKEN}` } : {}) },
    body: JSON.stringify({ topic: env.NTFY_TOPIC, title: n.titel, message: n.text, priority: n.prioritaet, tags: n.tags }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
  if (!res.ok) throw new Error(`Push fehlgeschlagen: HTTP ${res.status}`)
}

export async function durchlauf(env, jetzt = Date.now(), fetchFn = fetch) {
  const ziele = leseZiele(env.ZIELE)
  const zahl = (name) => { const n = Number(env[name]); return Number.isFinite(n) && n > 0 ? n : STANDARD[name] }
  const regeln = { ausfallNach: zahl('AUSFALL_NACH'), erinnerungMs: zahl('ERINNERUNG_STUNDEN') * 3_600_000 }

  const altText = await env.STAND.get('stand')
  const alt = altText ? JSON.parse(altText) : {}
  const neu = {}
  const probleme = await Promise.all(ziele.map(z => pruefeZiel(z.url, fetchFn)))
  for (const [i, ziel] of ziele.entries()) {
    const vorher = alt[ziel.name] ?? null
    const { stand, nachricht } = bewerte(ziel.name, vorher, probleme[i], jetzt, regeln)
    let merken = stand
    if (nachricht) {
      // Kam die Nachricht nicht hinaus, bleibt der alte Vermerk stehen — der nächste Durchlauf versucht es wieder
      try { await sendePush(env, nachricht, fetchFn) } catch (e) {
        console.error(String(e?.message ?? e))
        merken = stand ? { ...stand, gemeldet: vorher?.gemeldet ?? null } : vorher
      }
    }
    if (merken) neu[ziel.name] = merken
  }
  // Nur bei Änderung schreiben: der kostenlose Tarif erlaubt 1000 Schreibvorgänge am Tag, geprüft wird 1440-mal
  const neuText = JSON.stringify(neu)
  if (neuText !== (altText ?? '{}')) await env.STAND.put('stand', neuText)
  return neu
}

export async function lebenszeichen(env, fetchFn = fetch) {
  const alt = JSON.parse((await env.STAND.get('stand')) ?? '{}')
  const weg = Object.entries(alt).filter(([, s]) => s.gemeldet).map(([name]) => name)
  await sendePush(env, {
    titel: 'Wächter läuft', prioritaet: 2, tags: ['eyes'],
    text: weg.length === 0 ? `${leseZiele(env.ZIELE).length} Ziele werden überwacht, alle in Ordnung.` : `Ausgefallen: ${weg.join(', ')}.`,
  }, fetchFn)
}

/** Montag 8:00 UTC. Kein eigener Zeitplan: der kostenlose Tarif erlaubt nur fünf je Konto. */
export function istWochenminute(zeit) {
  const d = new Date(zeit)
  return d.getUTCDay() === 1 && d.getUTCHours() === 8 && d.getUTCMinutes() === 0
}

export default {
  async scheduled(ereignis, env) {
    await durchlauf(env, ereignis.scheduledTime)
    if (istWochenminute(ereignis.scheduledTime)) await lebenszeichen(env)
  },
}
