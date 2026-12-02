/**
 * Signatur der Aufträge an die Boxen (Ed25519).
 *
 * Der PRIVATE Schlüssel liegt nur in der Konfiguration des Portals (PORTAL_AUFTRAG_SCHLUESSEL), der ÖFFENTLICHE in der der
 * Boxen (PORTAL_AUFTRAG_OEFFENTLICH). Wer das Portal übernimmt, ohne den Schlüssel zu bekommen, kann keinen Auftrag
 * unterschreiben — und die Boxen führen nichts Unsigniertes aus.
 *
 * Schlüssel als base64 der DER-Form (PKCS#8 privat, SPKI öffentlich): eine Zeile, passt in eine .env-Datei.
 */

import { createPrivateKey, createPublicKey, generateKeyPairSync, sign, verify, type KeyObject } from 'node:crypto'

export interface Schluesselpaar {
  /** für die Konfiguration des Portals */
  privat:     string
  /** für die Konfiguration der Boxen */
  oeffentlich: string
}

export function erzeugeSchluesselpaar(): Schluesselpaar {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  return {
    privat:      privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64'),
    oeffentlich: publicKey.export({ type: 'spki', format: 'der' }).toString('base64'),
  }
}

function privaterSchluessel(base64: string): KeyObject {
  return createPrivateKey({ key: Buffer.from(base64, 'base64'), format: 'der', type: 'pkcs8' })
}

/** Gehört der öffentliche Schlüssel zu diesem privaten? Zeigt der Start eine Fehlkonfiguration früh an. */
export function oeffentlicherSchluesselZu(privatBase64: string): string {
  return createPublicKey(privaterSchluessel(privatBase64)).export({ type: 'spki', format: 'der' }).toString('base64')
}

/** Ist der Wert ein brauchbarer privater Ed25519-Schlüssel? */
export function istPrivaterSchluessel(base64: string): boolean {
  try { return privaterSchluessel(base64).asymmetricKeyType === 'ed25519' } catch { return false }
}

/** Unterschreibt den Text (UTF-8) und gibt die Signatur als base64 zurück. */
export function signiereAuftrag(privatBase64: string, text: string): string {
  return sign(null, Buffer.from(text, 'utf8'), privaterSchluessel(privatBase64)).toString('base64')
}

/** Prüft eine Signatur — im Portal nur für Tests und die Selbstprüfung; die Prüfung der Box steht im Backend. */
export function pruefeAuftragSignatur(oeffentlichBase64: string, text: string, signatur: string): boolean {
  try {
    const schluessel = createPublicKey({ key: Buffer.from(oeffentlichBase64, 'base64'), format: 'der', type: 'spki' })
    return verify(null, Buffer.from(text, 'utf8'), schluessel, Buffer.from(signatur, 'base64'))
  } catch {
    return false
  }
}
