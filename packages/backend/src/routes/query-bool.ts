/**
 * Boolescher Query-Parameter, z. B. `?nurAktive=true|false`.
 *
 * Query-Werte kommen immer als String an. `z.coerce.boolean()` taugt dafür
 * NICHT: es rechnet `Boolean("false")`, und das ist `true` — `?nurAktive=false`
 * lieferte so still nur aktive Einträge.
 *
 * Erlaubt sind genau "true" und "false" (alles andere → Validierungsfehler/400);
 * fehlt der Parameter, gilt `standard`.
 */

import { z } from 'zod'

export const queryBool = (standard: boolean) =>
  z.enum(['true', 'false']).optional().transform(v => (v === undefined ? standard : v === 'true'))
