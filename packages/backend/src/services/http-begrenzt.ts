/**
 * Eine HTTP-Antwort höchstens bis zu einer Obergrenze lesen.
 *
 * Eine Gegenstelle (oder etwas, das sich dazwischenschiebt) darf die Box nicht mit einer
 * riesigen Antwort beschäftigen: gelesen wird Stück für Stück, bei Überschreitung bricht das
 * Lesen ab und die Verbindung wird verworfen.
 */

export type BegrenzteAntwort =
  | { art: 'ok'; text: string }
  | { art: 'zu-gross' }

export async function leseBegrenzt(res: Response, maxBytes: number): Promise<BegrenzteAntwort> {
  // Schon die Angabe im Kopf verrät oft, dass es zu viel wird
  const angekuendigt = Number(res.headers.get('content-length'))
  if (Number.isFinite(angekuendigt) && angekuendigt > maxBytes) {
    await res.body?.cancel().catch(() => undefined)
    return { art: 'zu-gross' }
  }
  if (!res.body) return { art: 'ok', text: '' }

  const leser = res.body.getReader()
  const stuecke: Uint8Array[] = []
  let gesamt = 0
  for (;;) {
    const { done, value } = await leser.read()
    if (done) break
    gesamt += value.byteLength
    if (gesamt > maxBytes) {
      await leser.cancel().catch(() => undefined)
      return { art: 'zu-gross' }
    }
    stuecke.push(value)
  }
  return { art: 'ok', text: Buffer.concat(stuecke).toString('utf8') }
}
