/**
 * Adressen der Apps, wenn die Kassa unter einer Domain im Internet steht (Caddy davor: Profil „proxy" in
 * docker-compose.yml, oder der Zentralserver in ops/zentral).
 *
 * Dort hat jede App ihren eigenen Namen statt eines Ports: https://kasse.<domain>, https://kellner.<domain> …
 * Die Namen stehen so in ops/caddy/Caddyfile (Test: frontend/src/lib/geraeteAdressen.test.ts).
 *
 * Erkannt wird das an der eigenen Adresse: https UND ein Name, der mit einer dieser Apps beginnt. Über http
 * (z. B. http://kasse.fritz.box im LAN) gelten weiter die Ports.
 */

export const DOMAIN_APPS = [
  'kasse', 'kds', 'kundendisplay', 'gast', 'kellner', 'terminal', 'abholmonitor', 'tickets', 'einlass',
] as const
export type DomainApp = (typeof DOMAIN_APPS)[number]

/** „example.com" aus „kasse.example.com" — null, wenn die Adresse keine solche ist. */
export function domainAusHost(protocol: string, host: string): string | null {
  if (protocol !== 'https:') return null
  const punkt = host.indexOf('.')
  if (punkt <= 0) return null
  const rest = host.slice(punkt + 1)
  return (DOMAIN_APPS as readonly string[]).includes(host.slice(0, punkt).toLowerCase()) && rest !== '' ? rest : null
}

/** https-Adresse einer App unter derselben Domain, ohne Schrägstrich am Ende — null im LAN-Betrieb. */
export function domainAdresse(app: DomainApp, protocol: string, host: string): string | null {
  const domain = domainAusHost(protocol, host)
  return domain ? `https://${app}.${domain}` : null
}

/**
 * Öffentliche Belegseite für den Gast (QR-Code „Beleg mitnehmen"). Nur unter einer Domain: Im LAN käme das
 * Handy des Gasts nicht hin — dort fotografiert er den Beleg ab.
 */
export function belegLink(belegId: string, protocol: string, host: string): string | null {
  const kasse = domainAdresse('kasse', protocol, host)
  return kasse ? `${kasse}/beleg/${belegId}` : null
}
