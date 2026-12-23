/**
 * Nachgebauter Geräte-Schlüssel (WebAuthn, ES256, Attestation „none") für Tests ohne Browser. Der echte Ablauf im
 * Browser steht in frontend/e2e/zz-geraet-schluessel.spec.ts.
 */

import { createHash, generateKeyPairSync, randomBytes, sign, type KeyObject } from 'node:crypto'

const b64 = (b: Buffer) => b.toString('base64url')
const sha = (b: Buffer | string) => createHash('sha256').update(b).digest()

/** Nur die paar CBOR-Formen, die hier vorkommen */
function kopf(art: number, n: number): Buffer {
  if (n < 24) return Buffer.from([(art << 5) | n])
  if (n < 256) return Buffer.from([(art << 5) | 24, n])
  return Buffer.from([(art << 5) | 25, n >> 8, n & 0xff])
}
const zahl  = (n: number) => (n >= 0 ? kopf(0, n) : kopf(1, -1 - n))
const bytes = (b: Buffer) => Buffer.concat([kopf(2, b.length), b])
const text  = (s: string) => Buffer.concat([kopf(3, s.length), Buffer.from(s)])
const karte = (...paare: Buffer[][]) => Buffer.concat([kopf(5, paare.length), ...paare.flat()])

export class TestSchluessel {
  readonly id = randomBytes(32)
  zaehler = 0
  private readonly privat: KeyObject
  private readonly cose: Buffer

  constructor(readonly origin: string, readonly host = new URL(origin).hostname) {
    const paar = generateKeyPairSync('ec', { namedCurve: 'P-256' })
    this.privat = paar.privateKey
    const jwk = paar.publicKey.export({ format: 'jwk' })
    this.cose = karte(
      [zahl(1), zahl(2)], [zahl(3), zahl(-7)], [zahl(-1), zahl(1)],
      [zahl(-2), bytes(Buffer.from(jwk.x!, 'base64url'))], [zahl(-3), bytes(Buffer.from(jwk.y!, 'base64url'))],
    )
  }

  private kopfdaten(flags: number): Buffer {
    const z = Buffer.alloc(4)
    z.writeUInt32BE(this.zaehler)
    return Buffer.concat([sha(this.host), Buffer.from([flags]), z])
  }

  private client(type: string, challenge: string): Buffer {
    return Buffer.from(JSON.stringify({ type, challenge, origin: this.origin, crossOrigin: false }))
  }

  /** @param geprueft hat das Gerät PIN/Finger/Gesicht geprüft? */
  einrichten(challenge: string, geprueft = true) {
    const laenge = Buffer.from([0, this.id.length])
    const authData = Buffer.concat([this.kopfdaten(geprueft ? 0x45 : 0x41), Buffer.alloc(16), laenge, this.id, this.cose])
    return {
      id: b64(this.id), rawId: b64(this.id), type: 'public-key', clientExtensionResults: {},
      response: {
        clientDataJSON:    b64(this.client('webauthn.create', challenge)),
        attestationObject: b64(karte([text('fmt'), text('none')], [text('attStmt'), karte()], [text('authData'), bytes(authData)])),
      },
    }
  }

  ausweisen(challenge: string, geprueft = true) {
    this.zaehler++
    const authData = this.kopfdaten(geprueft ? 0x05 : 0x01)
    const client   = this.client('webauthn.get', challenge)
    return {
      id: b64(this.id), rawId: b64(this.id), type: 'public-key', clientExtensionResults: {},
      response: {
        clientDataJSON:    b64(client),
        authenticatorData: b64(authData),
        signature:         b64(sign('sha256', Buffer.concat([authData, sha(client)]), this.privat)),
      },
    }
  }
}
