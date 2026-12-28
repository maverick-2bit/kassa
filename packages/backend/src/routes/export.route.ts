/**
 * Buchhaltungs-Export-Routen
 *
 *  GET /api/export/bmd?kasseId=&vonDatum=&bisDatum=&rechnungen=true
 *    → CSV im BMD NTCS-Format (Buchungsjournal). Mit `rechnungen=true` zusätzlich die Rechnungen aus dem
 *      Angebotszweig (SR-/ST-Nummern) gegen das Forderungskonto.
 */

import type { FastifyPluginAsync } from 'fastify'
import { z } from 'zod'
import { and, eq, inArray, sql } from 'drizzle-orm'
import { MWST_PROZENT_SATZ, geschaeftstagVon, heuteGeschaeftstag, istStandardRegel, type MwStSatz } from '@kassa/shared'
import type { Db } from '../db/client.js'
import { datumsBereich } from '../db/datum.js'
import { belege, kassen, mandanten } from '../db/schema.js'
import { pruefeKasseGehoertZuMandant } from '../auth/scope.js'
import { ladeTagesRegel } from '../services/geschaeftstag.service.js'
import { holeRechnungsBuchungen } from '../services/rechnungs-buchungen.service.js'

export interface ExportRouteOptions { db: Db }

const BmdQuerySchema = z.object({
  kasseId:  z.string().guid(),
  vonDatum: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  bisDatum: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  /** Rechnungen aus dem Angebotszweig mit ausgeben */
  rechnungen: z.enum(['true', 'false']).default('false').transform(v => v === 'true'),
})

// BMD-Konten (vereinfachte Standardzuordnung)
const ZAHLUNGSART_KONTO: Record<string, string> = {
  bar:      '2000', // Kasse
  karte:    '2600', // Bank
  sonstige: '3800', // Sonstige Verbindlichkeiten → Gutscheine etc.
}

/** Gegenkonto der Zielrechnungen — eigenes Konto, weil 2000 in dieser Zuordnung schon die Kasse ist */
const FORDERUNGEN_KONTO = '2001'

/** Freitext im CSV: Trennzeichen, Anführungszeichen und Umbrüche entfernen; führendes =+-@ nicht als Formel öffnen */
const csvText = (t: string) => t.replace(/[;"\s]+/g, ' ').replace(/^[=+\-@]+/, '').trim()

/**
 * EIN wiederverwendeter Formatter statt `toLocaleDateString` je Beleg — der
 * Aufruf baut sonst jedes Mal einen neuen Intl-Formatter (an 54 750 Zeilen
 * gemessen 3 450 ms gegen 103 ms). Gleiche Optionen, gleiche Ausgabe.
 */
const WIENER_DATUM = new Intl.DateTimeFormat('de-AT', {
  day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Europe/Vienna',
})

const MWST_ERLOES_KONTO: Record<string, { konto: string; steuercode: string }> = {
  '20%':  { konto: '4000', steuercode: '022' },
  '10%':  { konto: '4010', steuercode: '011' },
  '13%':  { konto: '4013', steuercode: '013' },
  // 4,9 % (ausgewählte Nahrungsmittel, ab 1.7.2026): Standardzuordnung wie die übrigen Sätze —
  // Konto und Steuercode im Kontenplan des Betriebs bei Bedarf anpassen.
  '4.9%': { konto: '4049', steuercode: '049' },
  '19%':  { konto: '4019', steuercode: '019' },
  '0%':   { konto: '4020', steuercode: '000' },
}

export const exportRoute: FastifyPluginAsync<ExportRouteOptions> = async (fastify, opts) => {
  const guard = { onRequest: [fastify.authenticate] }

  fastify.get('/export/bmd', guard, async (request, reply) => {
    const q = BmdQuerySchema.safeParse(request.query)
    if (!q.success) return reply.status(400).send({ fehler: q.error.issues })

    const ok = await pruefeKasseGehoertZuMandant(opts.db, q.data.kasseId, request.user.mandantId)
    if (!ok) return reply.status(404).send({ fehler: 'Kasse nicht gefunden' })

    const [kasse]   = await opts.db.select().from(kassen).where(eq(kassen.id, q.data.kasseId)).limit(1)
    const [mandant] = await opts.db.select().from(mandanten).where(eq(mandanten.id, request.user.mandantId)).limit(1)
    if (!kasse || !mandant) return reply.status(404).send({ fehler: 'Nicht gefunden' })

    // Beleg-Rohdaten laden (barzahlung + storno, kein Null/Monats/Jahresbeleg).
    // Datumsvergleich in Europe/Vienna — berücksichtigt Sommer-/Winterzeit korrekt.
    // von/bis sind Geschäftstage des Mandanten (Tagesbeginn 00:00 = Kalendertage, wie
    // bisher); "heute" ist der aktuelle Geschäftstag.
    const regel = await ladeTagesRegel(opts.db, request.user.mandantId)
    const standardRegel = istStandardRegel(regel)
    const heuteWien = heuteGeschaeftstag(regel)
    const von = q.data.vonDatum ?? `${heuteWien.slice(0, 4)}-01-01`
    const bis = q.data.bisDatum ?? heuteWien

    const rows = await opts.db
      .select()
      .from(belege)
      .where(and(
        eq(belege.kasseId, q.data.kasseId),
        inArray(belege.belegTyp, ['Barzahlungsbeleg', 'Stornobeleg']),
        datumsBereich(sql`${belege.belegDatum}`, von, bis, regel),
      ))
      .orderBy(belege.belegDatum)

    // CSV-Zeilen aufbauen
    // BMD NTCS CSV-Format:
    // Belegdatum;Belegnummer;Buchungstext;Betrag;Steuercode;Netto;Steuer;Konto;Gegenkonto
    const csvZeilen: string[] = [
      'Belegdatum;Belegnummer;Buchungstext;BruttoBetrag;Steuercode;NettoBetrag;MwStBetrag;Konto;Gegenkonto',
    ]

    const fmt = (cent: number) => (cent / 100).toFixed(2).replace('.', ',')
    const fmtDatum = (d: Date) => WIENER_DATUM.format(d)

    for (const beleg of rows) {
      // Stornobelege speichern ihre Betraege bereits negiert (negierte Positionen
      // + negierte Zahlungsaufteilung, siehe erstelleStornobeleg). Die gespeicherten
      // Werte werden daher direkt uebernommen — KEINE zusaetzliche Vorzeichen-
      // Multiplikation, sonst hoebe sich die Negation auf und der Storno erschiene
      // positiv (Umsatz wuerde verdoppelt statt aufgehoben).
      // Buchungstag: bei verschobenem Tagesbeginn der Geschäftstag des Belegs — die
      // Tagessummen der Buchhaltung stimmen dann mit dem Z-Bon überein. Der Beleg
      // selbst behält seinen exakten Zeitstempel (RKSV).
      const datum      = fmtDatum(standardRegel
        ? new Date(beleg.belegDatum)
        : new Date(`${geschaeftstagVon(regel, new Date(beleg.belegDatum))}T12:00:00Z`))
      const nr         = String(beleg.belegNummer)
      const text       = beleg.belegTyp === 'Stornobeleg' ? `Storno Beleg #${nr}` : `Kassenbon #${nr}`

      // Zahlungsart-Zeile(n)
      const zahlungsarten: { art: string; cent: number }[] = []
      if (beleg.summeBarCent   !== 0) zahlungsarten.push({ art: 'bar',     cent: beleg.summeBarCent })
      if (beleg.summeKarteCent !== 0) zahlungsarten.push({ art: 'karte',   cent: beleg.summeKarteCent })
      if (beleg.summeSonstigeCent !== 0) zahlungsarten.push({ art: 'sonstige', cent: beleg.summeSonstigeCent })

      // Pro Steuersatz eine Zeile
      const satzFelder: { konto: string; steuercode: string; nettoCent: number; ustCent: number; bruttoCent: number }[] = []

      const normal      = beleg.betragNormalCent
      const ermaessigt1 = beleg.betragErmaessigt1Cent
      const ermaessigt2 = beleg.betragErmaessigt2Cent
      const ermaessigt3 = beleg.betragErmaessigt3Cent
      const nullSatz    = beleg.betragNullCent
      const besonders   = beleg.betragBesondersCent

      const addSatz = (brutto: number, satz: number, labelKey: string) => {
        if (brutto === 0) return
        const netto = Math.round(brutto / (1 + satz / 100))
        const ust   = brutto - netto
        const cfg   = MWST_ERLOES_KONTO[`${satz}%`] ?? { konto: '4000', steuercode: '000' }
        satzFelder.push({ konto: cfg.konto, steuercode: cfg.steuercode, nettoCent: netto, ustCent: ust, bruttoCent: brutto })
      }

      addSatz(normal,      20, '20%')
      addSatz(ermaessigt1, 10, '10%')
      addSatz(ermaessigt2, 13, '13%')
      addSatz(ermaessigt3, 4.9, '4.9%')
      addSatz(nullSatz,     0,  '0%')
      addSatz(besonders,   19, '19%')

      // Gegenkonto = Zahlungsart-Konto (erstes, falls mehrere)
      const gegenkonto = ZAHLUNGSART_KONTO[zahlungsarten[0]?.art ?? 'bar'] ?? '2000'

      for (const sf of satzFelder) {
        csvZeilen.push(
          [datum, nr, text, fmt(sf.bruttoCent), sf.steuercode, fmt(sf.nettoCent), fmt(sf.ustCent), sf.konto, gegenkonto].join(';')
        )
      }
    }

    // Zielrechnungen: stehen in keinem Kassenbeleg, sind also nie schon oben enthalten
    const rechnungen = q.data.rechnungen
      ? await holeRechnungsBuchungen(opts.db, request.user.mandantId, [q.data.kasseId], von, bis)
      : []
    for (const r of rechnungen) {
      const kunde = r.kunde ? ` ${csvText(r.kunde)}` : ''
      const text  = `${r.art === 'storno' ? 'Stornorechnung' : 'Rechnung'} ${r.nummer}${kunde}`
      for (const z of r.mwst) {
        const cfg = MWST_ERLOES_KONTO[`${MWST_PROZENT_SATZ[z.satzKey as MwStSatz]}%`] ?? { konto: '4000', steuercode: '000' }
        csvZeilen.push([
          fmtDatum(new Date(r.datum)), r.nummer, text, fmt(z.bruttoCent), cfg.steuercode, fmt(z.nettoCent), fmt(z.ustCent),
          cfg.konto, FORDERUNGEN_KONTO,
        ].join(';'))
      }
    }

    const dateiname = `BMD_${kasse.kassenId}_${von}_${bis}.csv`

    return reply
      .header('Content-Type', 'text/csv; charset=utf-8')
      .header('Content-Disposition', `attachment; filename="${dateiname}"`)
      .header('X-Anzahl-Belege', String(rows.length + rechnungen.length))
      .send(String.fromCharCode(0xFEFF) + csvZeilen.join('\r\n'))  // BOM für Excel-UTF-8-Erkennung
  })
}
