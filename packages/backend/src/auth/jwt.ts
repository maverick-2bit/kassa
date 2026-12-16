/**
 * JWT-Payload-Typen und Fastify-Typ-Erweiterungen.
 *
 * Der Payload steckt im JWT und ist nach Verifikation als `request.user` verfügbar.
 */

import type { Berechtigung, Rolle } from '@kassa/shared'

export interface JwtPayload {
  sub:            string
  mandantId:      string
  rolle:          Rolle
  name:           string
  berechtigungen: Berechtigung[]
  /**
   * Geräte-Token (fest verbauter KDS-Bildschirm, Einlass-Scanner): langlebig,
   * aber auf seine Geräte-Routen beschränkt — die authenticate/require*-
   * Decorators lehnen ihn überall sonst ab. Beim Einlass-Gerät ist `sub` die
   * Geräte-ID (einzeln sperrbar über einlass_geraete.widerrufen_at).
   */
  typ?:           'kds_geraet' | 'einlass_geraet'
  /** Freigegebenes Gerät (app_geraete) — nur mit GERAETE_FREIGABE=true gesetzt und dann Pflicht */
  geraetId?:      string
  /**
   * Anmeldung mit einem Erstpasswort (bzw. einem vom Admin vergebenen): erst ein eigenes Passwort setzen, bis dahin
   * gilt der Token nur für /api/auth/me und /api/auth/passwort-aendern (auth/plugin.ts)
   */
  pwPflicht?:     true
  /** Ausgestellt um (Sekunden) — setzt @fastify/jwt selbst; die Sitzungsgrenze vergleicht damit */
  iat?:           number
}

declare module '@fastify/jwt' {
  interface FastifyJWT {
    payload: JwtPayload
    user:    JwtPayload
  }
}

declare module 'fastify' {
  interface FastifyInstance {
    authenticate: (request: import('fastify').FastifyRequest, reply: import('fastify').FastifyReply) => Promise<void>
    requireRolle: (...rollen: Rolle[]) =>
      (request: import('fastify').FastifyRequest, reply: import('fastify').FastifyReply) => Promise<void>
    /** Mehrere Berechtigungen = „oder"; Admin darf immer. */
    requireBerechtigung: (...berechtigungen: Berechtigung[]) =>
      (request: import('fastify').FastifyRequest, reply: import('fastify').FastifyReply) => Promise<void>
    /** Geräte-Merkmal der PIN-Bremse ausstellen/prüfen (kein Anmelde-Token) */
    geraetVertrauen: import('./geraet-vertrauen.js').GeraetVertrauenSigner
    /** Gerätefreigabe für Kassen im Internet (ausgeschaltet: lässt alles durch) */
    geraeteFreigabe: import('../services/geraete-freigabe.service.js').GeraeteFreigabe
  }
}
