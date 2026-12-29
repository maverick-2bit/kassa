/**
 * E-Mail-Service — versendet Belege als HTML-E-Mail.
 *
 * Wird nur aktiv wenn SMTP_HOST in der Umgebung gesetzt ist.
 * Ohne SMTP-Konfiguration gibt isEmailAktiv() false zurück.
 */

import { firmaMitUid, uidZeile } from '@kassa/shared'
import nodemailer, { type SendMailOptions } from 'nodemailer'
import {
  berechneSteueraufteilungVonPositionen,
  einzelbetrag,
  einzelpreis,
  esc,
  eventZeitText,
  formatBelegnummer,
  formatMenge,
  formatMwstProzent,
  formatRabatt,
  istNettobeleg,
  type AngebotPosition,
  ticketGueltigkeitsHinweis,
  ticketTitel,
} from '@kassa/shared'
import type { Config } from '../config.js'
import { erzeugeQrPng, erzeugeTicketPdf, type TicketPdfDaten } from './ticket-pdf.service.js'

export function isEmailAktiv(config: Config): boolean {
  return !!config.SMTP_HOST && !!config.SMTP_USER && !!config.SMTP_PASS
}

/**
 * Der Mailserver hat den Versand abgelehnt oder war nicht erreichbar (Anmeldung,
 * Verbindung, Empfänger …). Seine Meldung ist für die Oberfläche gedacht — anders
 * als Fehler beim Zusammenstellen der Mail (DB, PDF), die nur ins Log gehören.
 */
export class EmailVersandError extends Error {
  readonly httpStatus = 502
  constructor(ursache: unknown) {
    super(ursache instanceof Error ? ursache.message : String(ursache), { cause: ursache })
  }
}

function erstelleTransporter(config: Config) {
  const transporter = nodemailer.createTransport({
    host:   config.SMTP_HOST!,
    port:   config.SMTP_PORT,
    secure: config.SMTP_PORT === 465,
    auth: {
      user: config.SMTP_USER!,
      pass: config.SMTP_PASS!,
    },
  })
  return {
    async sendMail(mail: SendMailOptions): Promise<void> {
      try {
        await transporter.sendMail(mail)
      } catch (err) {
        throw new EmailVersandError(err)
      }
    },
  }
}

export interface BelegEmailDaten {
  belegNummer:  number
  belegDatum:   string
  firmenname:   string
  uid:          string
  positionen:   Array<{
    bezeichnung: string
    menge:       number
    preisBruttoCent: number
    mwstSatz:    string
    /** EAN des Artikels zum Verkaufszeitpunkt */
    ean?:        string | undefined
  }>
  summeCent:    number
  signaturwert: string
  /** Voller RKSV-Maschinencode — macht die Mail zum rechtlich vollständigen elektronischen Beleg */
  maschinenlesbareCode?: string
}

export async function sendeBelegEmail(
  empfaenger: string,
  daten:      BelegEmailDaten,
  config:     Config,
): Promise<void> {
  const transporter = erstelleTransporter(config)
  const from        = config.SMTP_FROM ?? config.SMTP_USER!

  const betragEuro = (daten.summeCent / 100).toFixed(2).replace('.', ',')
  const datum      = new Date(daten.belegDatum).toLocaleDateString('de-AT', {
    day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
  })

  const zeilenHtml = daten.positionen.map(p => {
    const preis    = (p.preisBruttoCent / 100).toFixed(2).replace('.', ',')
    const gesamt   = (p.preisBruttoCent * p.menge / 100).toFixed(2).replace('.', ',')
    return `
      <tr>
        <td style="padding:6px 12px;border-bottom:1px solid #e5e7eb">${p.menge}× ${p.bezeichnung}${p.ean && /^\d+$/.test(p.ean) ? `<div style="font-size:11px;color:#6b7280;font-family:monospace;margin-top:2px">EAN ${p.ean}</div>` : ''}</td>
        <td style="padding:6px 12px;border-bottom:1px solid #e5e7eb;text-align:right;font-family:monospace">${preis} €</td>
        <td style="padding:6px 12px;border-bottom:1px solid #e5e7eb;text-align:right;font-family:monospace;font-weight:600">${gesamt} €</td>
      </tr>`
  }).join('')

  const html = `<!DOCTYPE html>
<html lang="de">
<head><meta charset="utf-8"><title>Beleg #${daten.belegNummer}</title></head>
<body style="margin:0;padding:0;background:#f3f4f6;font-family:Arial,sans-serif">
  <div style="max-width:520px;margin:32px auto;background:#fff;border-radius:12px;overflow:hidden;box-shadow:0 2px 8px rgba(0,0,0,.08)">

    <div style="background:#1d4ed8;padding:24px 28px">
      <h1 style="margin:0;color:#fff;font-size:20px">Beleg #${daten.belegNummer}</h1>
      <p style="margin:4px 0 0;color:#bfdbfe;font-size:13px">${datum}</p>
    </div>

    <div style="padding:20px 28px">
      <p style="margin:0 0 4px;font-size:13px;color:#6b7280">Aussteller</p>
      <p style="margin:0;font-weight:600;color:#111827">${daten.firmenname}</p>
      <p style="margin:2px 0 0;font-size:12px;color:#6b7280">${uidZeile(daten.uid)}</p>
    </div>

    <table style="width:100%;border-collapse:collapse">
      <thead>
        <tr style="background:#f9fafb">
          <th style="padding:8px 12px;text-align:left;font-size:12px;color:#6b7280;font-weight:600;text-transform:uppercase">Artikel</th>
          <th style="padding:8px 12px;text-align:right;font-size:12px;color:#6b7280;font-weight:600;text-transform:uppercase">Preis</th>
          <th style="padding:8px 12px;text-align:right;font-size:12px;color:#6b7280;font-weight:600;text-transform:uppercase">Gesamt</th>
        </tr>
      </thead>
      <tbody>${zeilenHtml}</tbody>
    </table>

    <div style="padding:16px 28px;border-top:2px solid #1d4ed8;display:flex;justify-content:space-between;align-items:center">
      <span style="font-size:16px;font-weight:700;color:#111827">Gesamt</span>
      <span style="font-size:20px;font-weight:800;color:#1d4ed8;font-family:monospace">${betragEuro} €</span>
    </div>

    <div style="padding:12px 28px 24px;background:#f9fafb">
      <p style="margin:0 0 4px;font-size:10px;color:#6b7280;font-weight:600">RKSV-Maschinencode</p>
      <p style="margin:0;font-size:10px;color:#9ca3af;font-family:monospace;word-break:break-all">
        ${daten.maschinenlesbareCode ?? `Sig: ${daten.signaturwert.substring(0, 40)}…`}
      </p>
    </div>
  </div>
</body>
</html>`

  await transporter.sendMail({
    from,
    to:      empfaenger,
    subject: `Beleg #${daten.belegNummer} — ${daten.firmenname}`,
    html,
    text:    `Beleg #${daten.belegNummer}\n${datum}\n${daten.firmenname}\nGesamt: ${betragEuro} €`,
  })
}

// ---------------------------------------------------------------------------
// Reservierungs-Bestätigung
// ---------------------------------------------------------------------------

export interface ReservierungsEmailDaten {
  firmenname:     string
  name:           string
  datum:          string  // YYYY-MM-DD
  zeitVon:        string  // HH:MM
  dauer:          number  // Minuten
  personenAnzahl: number
  tischLabel:     string | null
  notiz:          string | null
  stornierUrl?:   string
}

export async function sendeReservierungsBestaetigung(
  empfaenger: string,
  daten:      ReservierungsEmailDaten,
  config:     Config,
): Promise<void> {
  const transporter = erstelleTransporter(config)
  const from        = config.SMTP_FROM ?? config.SMTP_USER!

  const datumFormatiert = new Date(daten.datum + 'T00:00:00').toLocaleDateString('de-AT', {
    weekday: 'long', day: '2-digit', month: 'long', year: 'numeric',
  })
  const dauerStd = Math.floor(daten.dauer / 60)
  const dauerMin = daten.dauer % 60
  const dauerText = dauerStd > 0
    ? dauerMin > 0 ? `${dauerStd} Std. ${dauerMin} Min.` : `${dauerStd} Stunde${dauerStd > 1 ? 'n' : ''}`
    : `${dauerMin} Min.`

  const storniereBlock = daten.stornierUrl
    ? `<div style="margin:20px 0;text-align:center">
        <a href="${esc(daten.stornierUrl)}" style="background:#ef4444;color:#fff;padding:10px 24px;border-radius:8px;text-decoration:none;font-size:14px;font-weight:600">
          Reservierung stornieren
        </a>
       </div>`
    : ''

  const html = `<!DOCTYPE html>
<html lang="de">
<head><meta charset="utf-8"><title>Reservierungsbestätigung</title></head>
<body style="margin:0;padding:0;background:#f3f4f6;font-family:Arial,sans-serif">
  <div style="max-width:520px;margin:32px auto;background:#fff;border-radius:12px;overflow:hidden;box-shadow:0 2px 8px rgba(0,0,0,.08)">
    <div style="background:#1d4ed8;padding:24px 28px">
      <h1 style="margin:0;color:#fff;font-size:20px">Reservierungsbestätigung</h1>
      <p style="margin:4px 0 0;color:#bfdbfe;font-size:13px">${esc(daten.firmenname)}</p>
    </div>
    <div style="padding:24px 28px">
      <p style="margin:0 0 20px;font-size:16px;color:#111827">
        Hallo <strong>${esc(daten.name)}</strong>,<br>
        Ihre Reservierung wurde bestätigt!
      </p>
      <table style="width:100%;border-collapse:collapse">
        <tr><td style="padding:8px 0;color:#6b7280;font-size:13px;width:40%">Datum</td>
            <td style="padding:8px 0;font-weight:600;font-size:13px">${esc(datumFormatiert)}</td></tr>
        <tr><td style="padding:8px 0;color:#6b7280;font-size:13px">Uhrzeit</td>
            <td style="padding:8px 0;font-weight:600;font-size:13px">${esc(daten.zeitVon)} Uhr (${esc(dauerText)})</td></tr>
        <tr><td style="padding:8px 0;color:#6b7280;font-size:13px">Personen</td>
            <td style="padding:8px 0;font-weight:600;font-size:13px">${Number(daten.personenAnzahl)} Personen</td></tr>
        ${daten.tischLabel ? `<tr><td style="padding:8px 0;color:#6b7280;font-size:13px">Tisch</td>
            <td style="padding:8px 0;font-weight:600;font-size:13px">${esc(daten.tischLabel)}</td></tr>` : ''}
        ${daten.notiz ? `<tr><td style="padding:8px 0;color:#6b7280;font-size:13px">Anmerkung</td>
            <td style="padding:8px 0;font-size:13px;color:#374151">${esc(daten.notiz)}</td></tr>` : ''}
      </table>
      ${storniereBlock}
      <p style="margin:20px 0 0;font-size:12px;color:#9ca3af">Bei Fragen wenden Sie sich bitte direkt an ${esc(daten.firmenname)}.</p>
    </div>
  </div>
</body>
</html>`

  await transporter.sendMail({
    from,
    to:      empfaenger,
    subject: `Reservierungsbestätigung — ${daten.firmenname}`,
    html,
    text:    `Reservierungsbestätigung\n${daten.firmenname}\n\nDatum: ${datumFormatiert}\nUhrzeit: ${daten.zeitVon} Uhr\nPersonen: ${daten.personenAnzahl}\n`,
  })
}

// ---------------------------------------------------------------------------
// Tagesabschluss-E-Mail
// ---------------------------------------------------------------------------

export interface TagesabschlussEmailDaten {
  firmenname:              string
  kassenId:                string
  datum:                   string
  nettoUmsatzCent:         number
  barCent:                 number
  karteCent:               number
  sonstigCent:             number
  anzahlBarzahlungsbelege: number
  anzahlStornobelege:      number
  mwst: Array<{ satz: string; nettoCent: number; steuerCent: number; bruttoCent: number }>
  /** Beim Versand noch offene Tische — werden am Folgetag abgerechnet (Auto-Abschluss) */
  offeneTische?:           number
  /** true = vom Auto-Abschluss-Cron versendet (Betreff-Kennzeichnung) */
  automatisch?:            boolean
  /** Ausgeschriebener Zeitraum des Geschäftstags — nur bei verschobenem Tagesbeginn (z. B. „Geschäftstag 02.10.2026, 06:00 – 03.10.2026, 06:00") */
  zeitraumText?:           string
}

export async function sendeTagesabschlussEmail(
  empfaenger: string,
  daten:      TagesabschlussEmailDaten,
  config:     Config,
): Promise<void> {
  const transporter = erstelleTransporter(config)
  const from        = config.SMTP_FROM ?? config.SMTP_USER!

  const fmt = (cent: number) => (cent / 100).toFixed(2).replace('.', ',') + ' €'
  const datumFormatiert = new Date(daten.datum + 'T00:00:00').toLocaleDateString('de-AT', {
    weekday: 'long', day: '2-digit', month: 'long', year: 'numeric',
  })

  const mwstZeilen = daten.mwst.map(m => `
    <tr>
      <td style="padding:6px 12px;border-bottom:1px solid #e5e7eb;font-size:13px">${m.satz}</td>
      <td style="padding:6px 12px;border-bottom:1px solid #e5e7eb;text-align:right;font-family:monospace;font-size:13px">${fmt(m.nettoCent)}</td>
      <td style="padding:6px 12px;border-bottom:1px solid #e5e7eb;text-align:right;font-family:monospace;font-size:13px">${fmt(m.steuerCent)}</td>
      <td style="padding:6px 12px;border-bottom:1px solid #e5e7eb;text-align:right;font-family:monospace;font-size:13px">${fmt(m.bruttoCent)}</td>
    </tr>`).join('')

  const html = `<!DOCTYPE html>
<html lang="de">
<head><meta charset="utf-8"><title>Tagesabschluss ${daten.datum}</title></head>
<body style="margin:0;padding:0;background:#f3f4f6;font-family:Arial,sans-serif">
  <div style="max-width:560px;margin:32px auto;background:#fff;border-radius:12px;overflow:hidden;box-shadow:0 2px 8px rgba(0,0,0,.08)">
    <div style="background:#1d4ed8;padding:24px 28px">
      <h1 style="margin:0;color:#fff;font-size:20px">Tagesabschluss</h1>
      <p style="margin:4px 0 0;color:#bfdbfe;font-size:13px">${datumFormatiert} — Kasse ${daten.kassenId}</p>
      ${daten.zeitraumText ? `<p style="margin:4px 0 0;color:#bfdbfe;font-size:12px">${daten.zeitraumText}</p>` : ''}
    </div>
    <div style="padding:20px 28px">
      <p style="margin:0 0 4px;font-size:13px;color:#6b7280">Betrieb</p>
      <p style="margin:0;font-weight:600;color:#111827">${daten.firmenname}</p>
    </div>

    <!-- Zahlungsarten -->
    <div style="padding:0 28px 16px">
      <h2 style="font-size:14px;color:#374151;margin:0 0 8px;text-transform:uppercase;letter-spacing:.05em">Umsatz nach Zahlungsart</h2>
      <table style="width:100%;border-collapse:collapse">
        <tr style="background:#f9fafb">
          <th style="padding:8px 12px;text-align:left;font-size:12px;color:#6b7280;font-weight:600">Art</th>
          <th style="padding:8px 12px;text-align:right;font-size:12px;color:#6b7280;font-weight:600">Betrag</th>
        </tr>
        <tr>
          <td style="padding:6px 12px;border-bottom:1px solid #e5e7eb;font-size:13px">Bar</td>
          <td style="padding:6px 12px;border-bottom:1px solid #e5e7eb;text-align:right;font-family:monospace;font-size:13px">${fmt(daten.barCent)}</td>
        </tr>
        <tr>
          <td style="padding:6px 12px;border-bottom:1px solid #e5e7eb;font-size:13px">Karte</td>
          <td style="padding:6px 12px;border-bottom:1px solid #e5e7eb;text-align:right;font-family:monospace;font-size:13px">${fmt(daten.karteCent)}</td>
        </tr>
        ${daten.sonstigCent > 0 ? `<tr>
          <td style="padding:6px 12px;border-bottom:1px solid #e5e7eb;font-size:13px">Sonstige</td>
          <td style="padding:6px 12px;border-bottom:1px solid #e5e7eb;text-align:right;font-family:monospace;font-size:13px">${fmt(daten.sonstigCent)}</td>
        </tr>` : ''}
      </table>
      <div style="padding:12px 12px;border-top:2px solid #1d4ed8;display:flex;justify-content:space-between">
        <span style="font-weight:700;font-size:15px;color:#111827">Netto-Umsatz gesamt</span>
        <span style="font-weight:800;font-size:18px;color:#1d4ed8;font-family:monospace">${fmt(daten.nettoUmsatzCent)}</span>
      </div>
    </div>

    <!-- MwSt-Tabelle -->
    <div style="padding:0 28px 16px">
      <h2 style="font-size:14px;color:#374151;margin:0 0 8px;text-transform:uppercase;letter-spacing:.05em">Steuerübersicht</h2>
      <table style="width:100%;border-collapse:collapse">
        <thead><tr style="background:#f9fafb">
          <th style="padding:8px 12px;text-align:left;font-size:12px;color:#6b7280;font-weight:600">Steuersatz</th>
          <th style="padding:8px 12px;text-align:right;font-size:12px;color:#6b7280;font-weight:600">Netto</th>
          <th style="padding:8px 12px;text-align:right;font-size:12px;color:#6b7280;font-weight:600">Steuer</th>
          <th style="padding:8px 12px;text-align:right;font-size:12px;color:#6b7280;font-weight:600">Brutto</th>
        </tr></thead>
        <tbody>${mwstZeilen}</tbody>
      </table>
    </div>

    <!-- Belegzähler -->
    <div style="padding:12px 28px 24px;background:#f9fafb;display:flex;gap:24px">
      <div style="text-align:center">
        <p style="margin:0;font-size:24px;font-weight:800;color:#111827">${daten.anzahlBarzahlungsbelege}</p>
        <p style="margin:4px 0 0;font-size:12px;color:#6b7280">Belege</p>
      </div>
      <div style="text-align:center">
        <p style="margin:0;font-size:24px;font-weight:800;color:#ef4444">${daten.anzahlStornobelege}</p>
        <p style="margin:4px 0 0;font-size:12px;color:#6b7280">Stornos</p>
      </div>
    </div>
    ${(daten.offeneTische ?? 0) > 0 ? `
    <div style="padding:12px 28px;background:#fffbeb;border-top:1px solid #fde68a">
      <p style="margin:0;font-size:13px;color:#92400e">⚠ ${daten.offeneTische} offene${daten.offeneTische === 1 ? 'r' : ''} Tisch${daten.offeneTische === 1 ? '' : 'e'} zum Abschlusszeitpunkt — die Beträge erscheinen im Abschluss des Abrechnungstags.</p>
    </div>` : ''}
  </div>
</body>
</html>`

  await transporter.sendMail({
    from,
    to:      empfaenger,
    subject: `Tagesabschluss ${daten.datum} — ${daten.firmenname}${daten.automatisch ? ' (automatisch)' : ''}`,
    html,
    text:    `Tagesabschluss ${daten.datum}\n${daten.firmenname} / Kasse ${daten.kassenId}\n${daten.zeitraumText ? `${daten.zeitraumText}\n` : ''}\nNetto-Umsatz: ${fmt(daten.nettoUmsatzCent)}\nBar: ${fmt(daten.barCent)}\nKarte: ${fmt(daten.karteCent)}\nBelege: ${daten.anzahlBarzahlungsbelege}\nStornos: ${daten.anzahlStornobelege}\n${(daten.offeneTische ?? 0) > 0 ? `Offene Tische: ${daten.offeneTische}\n` : ''}`,
  })
}

// ---------------------------------------------------------------------------
// Inventur-Protokoll per E-Mail (Zusammenfassung + CSV-Anhang)
// ---------------------------------------------------------------------------

export interface InventurEmailDaten {
  firmenname:       string
  bezeichnung:      string
  datum:            string   // ISO
  erstelltVon:      string
  gesamtPositionen: number
  gezaehlt:         number
  abweichungen:     number
  zwischenstand:    boolean
  csvDateiname:     string
  csvInhalt:        string
}

export async function sendeInventurEmail(
  empfaenger: string,
  daten:      InventurEmailDaten,
  config:     Config,
): Promise<void> {
  const transporter = erstelleTransporter(config)
  const from        = config.SMTP_FROM ?? config.SMTP_USER!
  const datum       = new Date(daten.datum).toLocaleDateString('de-AT', {
    day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
  })

  const html = `<!DOCTYPE html>
<html lang="de"><head><meta charset="utf-8"><title>Inventur</title></head>
<body style="margin:0;padding:0;background:#f3f4f6;font-family:Arial,sans-serif">
  <div style="max-width:520px;margin:32px auto;background:#fff;border-radius:12px;overflow:hidden;box-shadow:0 2px 8px rgba(0,0,0,.08)">
    <div style="background:#1d4ed8;padding:24px 28px">
      <h1 style="margin:0;color:#fff;font-size:20px">Inventur${daten.zwischenstand ? ' (Zwischenstand)' : ''}</h1>
      <p style="margin:4px 0 0;color:#bfdbfe;font-size:13px">${daten.bezeichnung} · ${datum}</p>
    </div>
    <div style="padding:20px 28px">
      <p style="margin:0 0 4px;font-size:13px;color:#6b7280">${daten.firmenname} · erfasst von ${daten.erstelltVon}</p>
    </div>
    <div style="display:flex;padding:0 28px 20px;gap:12px">
      <div style="flex:1;background:#f9fafb;border-radius:8px;padding:12px;text-align:center">
        <p style="margin:0;font-size:24px;font-weight:800;color:#111827">${daten.gesamtPositionen}</p>
        <p style="margin:4px 0 0;font-size:12px;color:#6b7280">Positionen</p>
      </div>
      <div style="flex:1;background:#f9fafb;border-radius:8px;padding:12px;text-align:center">
        <p style="margin:0;font-size:24px;font-weight:800;color:#111827">${daten.gezaehlt}</p>
        <p style="margin:4px 0 0;font-size:12px;color:#6b7280">Gezählt</p>
      </div>
      <div style="flex:1;background:#f9fafb;border-radius:8px;padding:12px;text-align:center">
        <p style="margin:0;font-size:24px;font-weight:800;color:${daten.abweichungen > 0 ? '#ef4444' : '#16a34a'}">${daten.abweichungen}</p>
        <p style="margin:4px 0 0;font-size:12px;color:#6b7280">Abweichungen</p>
      </div>
    </div>
    <div style="padding:12px 28px 24px">
      <p style="margin:0;font-size:12px;color:#6b7280">Das vollständige Protokoll liegt als CSV bei.</p>
    </div>
  </div>
</body></html>`

  await transporter.sendMail({
    from,
    to:      empfaenger,
    subject: `Inventur-Protokoll: ${daten.bezeichnung} — ${daten.firmenname}`,
    html,
    text: `Inventur ${daten.bezeichnung} (${datum})\n${daten.firmenname}\nPositionen: ${daten.gesamtPositionen} · Gezählt: ${daten.gezaehlt} · Abweichungen: ${daten.abweichungen}\nVollständiges Protokoll im CSV-Anhang.`,
    attachments: [{ filename: daten.csvDateiname, content: '﻿' + daten.csvInhalt, contentType: 'text/csv; charset=utf-8' }],
  })
}

// ---------------------------------------------------------------------------
// Wareneingang per E-Mail (Positions-Tabelle)
// ---------------------------------------------------------------------------

export interface WareneingangEmailDaten {
  firmenname: string
  lieferant?: string | undefined
  datum:      string   // ISO
  erfasstVon: string
  positionen: Array<{ bezeichnung: string; menge: number }>
}

export async function sendeWareneingangEmail(
  empfaenger: string,
  daten:      WareneingangEmailDaten,
  config:     Config,
): Promise<void> {
  const transporter = erstelleTransporter(config)
  const from        = config.SMTP_FROM ?? config.SMTP_USER!
  const datum       = new Date(daten.datum).toLocaleDateString('de-AT', {
    day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
  })

  const zeilen = daten.positionen.map(p => `
      <tr>
        <td style="padding:6px 12px;border-bottom:1px solid #e5e7eb">${p.bezeichnung}</td>
        <td style="padding:6px 12px;border-bottom:1px solid #e5e7eb;text-align:right;font-family:monospace;font-weight:600">+${p.menge}</td>
      </tr>`).join('')

  const html = `<!DOCTYPE html>
<html lang="de"><head><meta charset="utf-8"><title>Wareneingang</title></head>
<body style="margin:0;padding:0;background:#f3f4f6;font-family:Arial,sans-serif">
  <div style="max-width:520px;margin:32px auto;background:#fff;border-radius:12px;overflow:hidden;box-shadow:0 2px 8px rgba(0,0,0,.08)">
    <div style="background:#1d4ed8;padding:24px 28px">
      <h1 style="margin:0;color:#fff;font-size:20px">Wareneingang</h1>
      <p style="margin:4px 0 0;color:#bfdbfe;font-size:13px">${daten.lieferant ? daten.lieferant + ' · ' : ''}${datum}</p>
    </div>
    <div style="padding:20px 28px 8px">
      <p style="margin:0;font-size:13px;color:#6b7280">${daten.firmenname} · erfasst von ${daten.erfasstVon}</p>
    </div>
    <table style="width:100%;border-collapse:collapse">
      <thead><tr style="background:#f9fafb">
        <th style="padding:8px 12px;text-align:left;font-size:12px;color:#6b7280;font-weight:600;text-transform:uppercase">Artikel</th>
        <th style="padding:8px 12px;text-align:right;font-size:12px;color:#6b7280;font-weight:600;text-transform:uppercase">Menge</th>
      </tr></thead>
      <tbody>${zeilen}</tbody>
    </table>
    <div style="padding:16px 28px 24px">
      <p style="margin:0;font-size:12px;color:#6b7280">${daten.positionen.length} Position${daten.positionen.length === 1 ? '' : 'en'} — Lagerstände wurden entsprechend erhöht.</p>
    </div>
  </div>
</body></html>`

  await transporter.sendMail({
    from,
    to:      empfaenger,
    subject: `Wareneingang${daten.lieferant ? ' ' + daten.lieferant : ''} — ${daten.firmenname}`,
    html,
    text: `Wareneingang (${datum})${daten.lieferant ? '\nLieferant: ' + daten.lieferant : ''}\n${daten.firmenname}\n\n${daten.positionen.map(p => `+${p.menge} ${p.bezeichnung}`).join('\n')}`,
  })
}

// ---------------------------------------------------------------------------
// Einkaufsbestellung an den Lieferanten (PDF im Anhang)
// ---------------------------------------------------------------------------

export interface BestellungEmailDaten {
  firmenname:   string
  nummer:       string
  lieferant:    string
  liefertermin: string | null   // z. B. 31.12.2026
  bemerkung:    string | null
}

export async function sendeBestellungEmail(
  empfaenger: string,
  daten:      BestellungEmailDaten,
  pdf:        Buffer,
  config:     Config,
): Promise<void> {
  const transporter = erstelleTransporter(config)
  const from        = config.SMTP_FROM ?? config.SMTP_USER!
  const termin      = daten.liefertermin ? ` Wunschtermin: ${daten.liefertermin}.` : ''
  const text =
    `Guten Tag,\n\nanbei unsere Bestellung ${daten.nummer}.${termin}\n` +
    (daten.bemerkung ? `\n${daten.bemerkung}\n` : '') +
    `\nBitte bestätigen Sie den Eingang und den Liefertermin.\n\nFreundliche Grüße\n${daten.firmenname}`
  const html = `<!DOCTYPE html>
<html lang="de"><head><meta charset="utf-8"><title>Bestellung ${esc(daten.nummer)}</title></head>
<body style="margin:0;padding:24px;background:#f3f4f6;font-family:Arial,sans-serif;color:#111827">
  <div style="max-width:520px;margin:0 auto;background:#fff;border-radius:12px;padding:24px 28px">
    <p style="margin:0 0 12px">Guten Tag,</p>
    <p style="margin:0 0 12px">anbei unsere Bestellung <strong>${esc(daten.nummer)}</strong>.${daten.liefertermin ? ` Wunschtermin: <strong>${esc(daten.liefertermin)}</strong>.` : ''}</p>
    ${daten.bemerkung ? `<p style="margin:0 0 12px;white-space:pre-line">${esc(daten.bemerkung)}</p>` : ''}
    <p style="margin:0 0 12px">Bitte bestätigen Sie den Eingang und den Liefertermin.</p>
    <p style="margin:0">Freundliche Grüße<br>${esc(daten.firmenname)}</p>
  </div>
</body></html>`

  await transporter.sendMail({
    from,
    to:      empfaenger,
    subject: `Bestellung ${daten.nummer} — ${daten.firmenname}`,
    html,
    text,
    attachments: [{ filename: `Bestellung-${daten.nummer}.pdf`, content: pdf, contentType: 'application/pdf' }],
  })
}

// ---------------------------------------------------------------------------
// Belegzweig: Lieferschein / Rechnung per E-Mail
// ---------------------------------------------------------------------------

export interface BelegzweigEmailDaten {
  art:        'lieferschein' | 'rechnung'
  firmenname: string
  nummer:     number
  datum:      string   // ISO
  kundeName?: string | undefined
  positionen: AngebotPosition[]
  gesamtbetragCent?: number | undefined
  /** Fester Rechnungshinweis des Kunden (nur Rechnung), z. B. Übergang der Steuerschuld */
  hinweis?: string | undefined
  /** Zahlungsangaben (nur Rechnung): erscheinen unter der Summe */
  zahlung?: {
    iban?:             string | undefined
    bic?:              string | undefined
    zahlungszielTage:  number
    faelligAm:         string   // ISO
  } | undefined
}

/** „Netto 100,00 € + 20 % MwSt 20,00 €" je Steuersatz */
function steuerZeilen(positionen: AngebotPosition[]): string[] {
  const fmt = (c: number) => (c / 100).toFixed(2).replace('.', ',') + ' €'
  return berechneSteueraufteilungVonPositionen(positionen)
    .map(z => `Netto ${fmt(z.nettoCent)} + ${formatMwstProzent(z.satz)} % MwSt ${fmt(z.ustCent)}`)
}

export async function sendeBelegzweigEmail(
  empfaenger: string,
  daten:      BelegzweigEmailDaten,
  config:     Config,
): Promise<void> {
  const transporter = erstelleTransporter(config)
  const from        = config.SMTP_FROM ?? config.SMTP_USER!
  const istRechnung = daten.art === 'rechnung'
  const titel       = istRechnung ? 'Rechnung' : 'Lieferschein'
  const kuerzel     = formatBelegnummer(istRechnung ? 'rechnung' : 'lieferschein', daten.nummer)
  const netto       = istNettobeleg(daten.positionen)
  const datum       = new Date(daten.datum).toLocaleDateString('de-AT', {
    day: '2-digit', month: '2-digit', year: 'numeric',
  })
  const fmt = (c: number) => (c / 100).toFixed(2).replace('.', ',') + ' €'

  const zeilen = daten.positionen.map(p => `
      <tr>
        <td style="padding:6px 12px;border-bottom:1px solid #e5e7eb">${formatMenge(p.menge)}× ${esc(p.bezeichnung)}${p.zusatz ? `<div style="font-size:11px;color:#6b7280;margin-top:2px">${esc(p.zusatz).replace(/\n/g, '<br>')}</div>` : ''}${p.seriennummern && p.seriennummern.length > 0 ? `<div style="font-size:11px;color:#6b7280;font-family:monospace;margin-top:2px">SN: ${p.seriennummern.map(esc).join(', ')}</div>` : ''}</td>
        ${istRechnung ? `
        <td style="padding:6px 12px;border-bottom:1px solid #e5e7eb;text-align:right;font-family:monospace">${fmt(einzelpreis(p))}${p.rabattProzent ? `<div style="font-size:11px;color:#6b7280">− ${formatRabatt(p.rabattProzent)}</div>` : ''}</td>
        <td style="padding:6px 12px;border-bottom:1px solid #e5e7eb;text-align:right;font-family:monospace;font-weight:600">${fmt(einzelbetrag(p))}</td>` : ''}
      </tr>`).join('')

  const faellig = daten.zahlung
    ? new Date(daten.zahlung.faelligAm).toLocaleDateString('de-AT', { day: '2-digit', month: '2-digit', year: 'numeric' })
    : ''
  const hinweis     = istRechnung ? daten.hinweis : undefined
  const hinweisHtml = hinweis ? `
    <div style="padding:14px 28px;border-top:1px solid #e5e7eb;font-size:13px;color:#374151">${esc(hinweis).replace(/\n/g, '<br>')}</div>` : ''
  const zahlungsHtml = istRechnung && daten.zahlung ? `
    <div style="padding:14px 28px 22px;border-top:1px solid #e5e7eb;font-size:13px;color:#374151;line-height:1.6">
      <strong>Zahlbar bis ${faellig}</strong> (${daten.zahlung.zahlungszielTage} Tage)<br>
      ${daten.zahlung.iban ? `IBAN: <span style="font-family:monospace">${daten.zahlung.iban}</span><br>` : ''}
      ${daten.zahlung.bic ? `BIC: <span style="font-family:monospace">${daten.zahlung.bic}</span><br>` : ''}
      Verwendungszweck: ${kuerzel}
    </div>` : ''
  const zahlungsText = istRechnung && daten.zahlung
    ? `\n\nZahlbar bis ${faellig}${daten.zahlung.iban ? `\nIBAN: ${daten.zahlung.iban}` : ''}${daten.zahlung.bic ? `\nBIC: ${daten.zahlung.bic}` : ''}\nVerwendungszweck: ${kuerzel}`
    : ''

  const html = `<!DOCTYPE html>
<html lang="de"><head><meta charset="utf-8"><title>${titel} ${kuerzel}</title></head>
<body style="margin:0;padding:0;background:#f3f4f6;font-family:Arial,sans-serif">
  <div style="max-width:520px;margin:32px auto;background:#fff;border-radius:12px;overflow:hidden;box-shadow:0 2px 8px rgba(0,0,0,.08)">
    <div style="background:#1d4ed8;padding:24px 28px">
      <h1 style="margin:0;color:#fff;font-size:20px">${titel} ${kuerzel}</h1>
      <p style="margin:4px 0 0;color:#bfdbfe;font-size:13px">${datum}</p>
    </div>
    <div style="padding:20px 28px 8px">
      <p style="margin:0;font-size:13px;color:#6b7280">${daten.firmenname}${daten.kundeName ? ` · für ${daten.kundeName}` : ''}</p>
    </div>
    <table style="width:100%;border-collapse:collapse">
      <thead><tr style="background:#f9fafb">
        <th style="padding:8px 12px;text-align:left;font-size:12px;color:#6b7280;font-weight:600;text-transform:uppercase">Position</th>
        ${istRechnung ? `
        <th style="padding:8px 12px;text-align:right;font-size:12px;color:#6b7280;font-weight:600;text-transform:uppercase">${netto ? 'Preis netto' : 'Preis'}</th>
        <th style="padding:8px 12px;text-align:right;font-size:12px;color:#6b7280;font-weight:600;text-transform:uppercase">${netto ? 'Gesamt netto' : 'Gesamt'}</th>` : ''}
      </tr></thead>
      <tbody>${zeilen}</tbody>
    </table>
    ${istRechnung && netto ? `
    <div style="padding:10px 28px;font-size:13px;color:#374151;line-height:1.7">${steuerZeilen(daten.positionen).map(z => `${z}<br>`).join('')}</div>` : ''}
    ${istRechnung && daten.gesamtbetragCent !== undefined ? `
    <div style="padding:16px 28px;border-top:2px solid #111827;display:flex;justify-content:space-between">
      <span style="font-size:16px;font-weight:700;color:#111827">Summe${netto ? ' inkl. MwSt' : ''}</span>
      <span style="font-size:16px;font-weight:700;color:#111827;font-family:monospace">${fmt(daten.gesamtbetragCent)}</span>
    </div>` : `
    <div style="padding:16px 28px">
      <p style="margin:0;font-size:12px;color:#6b7280">${daten.positionen.length} Position${daten.positionen.length === 1 ? '' : 'en'} — die Abrechnung erfolgt über die Rechnung.</p>
    </div>`}
    ${hinweisHtml}${zahlungsHtml}
  </div>
</body></html>`

  await transporter.sendMail({
    from,
    to:      empfaenger,
    subject: `${titel} ${kuerzel} — ${daten.firmenname}`,
    html,
    text: `${titel} ${kuerzel} (${datum})\n${daten.firmenname}\n\n${daten.positionen.map(p => `${formatMenge(p.menge)}x ${p.bezeichnung}${p.seriennummern && p.seriennummern.length > 0 ? ` (SN: ${p.seriennummern.join(', ')})` : ''}${istRechnung ? ` — ${fmt(einzelbetrag(p))}${netto ? ' netto' : ''}` : ''}`).join('\n')}${istRechnung && netto ? `\n\n${steuerZeilen(daten.positionen).join('\n')}` : ''}${istRechnung && daten.gesamtbetragCent !== undefined ? `\n\nSumme: ${fmt(daten.gesamtbetragCent)}` : ''}${hinweis ? `\n\n${hinweis}` : ''}${zahlungsText}`,
  })
}

// ---------------------------------------------------------------------------
// Stornorechnung per E-Mail (zu einer bereits verschickten Sammelrechnung)
// ---------------------------------------------------------------------------

export interface StornoRechnungEmailDaten {
  firmenname:     string
  stornoNummer:   number
  rechnungNummer: number
  rechnungDatum:  string   // ISO
  datum:          string   // ISO (Storno)
  kundeName?:     string | undefined
  positionen:     AngebotPosition[]
  gesamtbetragCent: number
}

/**
 * Teilt dem Kunden mit, dass die Rechnung storniert wurde, und enthält die Stornorechnung (alle Positionen mit
 * negativem Betrag). Die korrigierte Rechnung folgt in einem eigenen Mail.
 */
export async function sendeStornoRechnungEmail(
  empfaenger: string,
  daten:      StornoRechnungEmailDaten,
  config:     Config,
): Promise<void> {
  const transporter = erstelleTransporter(config)
  const from        = config.SMTP_FROM ?? config.SMTP_USER!
  const stNr        = formatBelegnummer('storno', daten.stornoNummer)
  const srNr        = formatBelegnummer('rechnung', daten.rechnungNummer)
  const netto       = istNettobeleg(daten.positionen)
  const fmtDatum    = (iso: string) => new Date(iso).toLocaleDateString('de-AT', { day: '2-digit', month: '2-digit', year: 'numeric' })
  const fmt         = (c: number) => (c / 100).toFixed(2).replace('.', ',') + ' €'
  const minus       = (c: number) => fmt(-c)

  const zeilen = daten.positionen.map(p => `
      <tr>
        <td style="padding:6px 12px;border-bottom:1px solid #e5e7eb">${formatMenge(p.menge)}× ${esc(p.bezeichnung)}</td>
        <td style="padding:6px 12px;border-bottom:1px solid #e5e7eb;text-align:right;font-family:monospace">${minus(einzelpreis(p))}</td>
        <td style="padding:6px 12px;border-bottom:1px solid #e5e7eb;text-align:right;font-family:monospace;font-weight:600">${minus(einzelbetrag(p))}</td>
      </tr>`).join('')

  const html = `<!DOCTYPE html>
<html lang="de"><head><meta charset="utf-8"><title>Stornorechnung ${stNr}</title></head>
<body style="margin:0;padding:0;background:#f3f4f6;font-family:Arial,sans-serif">
  <div style="max-width:560px;margin:32px auto;background:#fff;border-radius:12px;overflow:hidden;box-shadow:0 2px 8px rgba(0,0,0,.08)">
    <div style="background:#b91c1c;padding:24px 28px">
      <h1 style="margin:0;color:#fff;font-size:20px">Stornorechnung ${stNr}</h1>
      <p style="margin:4px 0 0;color:#fecaca;font-size:13px">${fmtDatum(daten.datum)}</p>
    </div>
    <div style="padding:20px 28px 8px;font-size:14px;color:#374151;line-height:1.5">
      <p style="margin:0 0 10px">Guten Tag${daten.kundeName ? ` ${daten.kundeName}` : ''},</p>
      <p style="margin:0 0 10px">unsere Rechnung <strong>${srNr}</strong> vom ${fmtDatum(daten.rechnungDatum)} wurde <strong>storniert</strong>.
      Bitte überweisen Sie dazu nichts. Die korrigierte Rechnung erhalten Sie in einem eigenen E-Mail.</p>
      <p style="margin:0;font-size:12px;color:#6b7280">${daten.firmenname}</p>
    </div>
    <table style="width:100%;border-collapse:collapse;margin-top:8px">
      <thead><tr style="background:#f9fafb">
        <th style="padding:8px 12px;text-align:left;font-size:12px;color:#6b7280;font-weight:600;text-transform:uppercase">Position (Storno zu ${srNr})</th>
        <th style="padding:8px 12px;text-align:right;font-size:12px;color:#6b7280;font-weight:600;text-transform:uppercase">${netto ? 'Preis netto' : 'Preis'}</th>
        <th style="padding:8px 12px;text-align:right;font-size:12px;color:#6b7280;font-weight:600;text-transform:uppercase">${netto ? 'Gesamt netto' : 'Gesamt'}</th>
      </tr></thead>
      <tbody>${zeilen}</tbody>
    </table>
    <div style="padding:16px 28px;border-top:2px solid #111827;display:flex;justify-content:space-between">
      <span style="font-size:16px;font-weight:700;color:#111827">Storno gesamt${netto ? ' inkl. MwSt' : ''}</span>
      <span style="font-size:16px;font-weight:700;color:#b91c1c;font-family:monospace">${minus(daten.gesamtbetragCent)}</span>
    </div>
  </div>
</body></html>`

  await transporter.sendMail({
    from,
    to:      empfaenger,
    subject: `Stornorechnung ${stNr} zu Rechnung ${srNr} — ${daten.firmenname}`,
    html,
    text: `Stornorechnung ${stNr} (${fmtDatum(daten.datum)})\n${daten.firmenname}\n\nUnsere Rechnung ${srNr} vom ${fmtDatum(daten.rechnungDatum)} wurde storniert. Bitte überweisen Sie dazu nichts. Die korrigierte Rechnung erhalten Sie in einem eigenen E-Mail.\n\n${daten.positionen.map(p => `${formatMenge(p.menge)}x ${p.bezeichnung} — ${minus(einzelbetrag(p))}${netto ? ' netto' : ''}`).join('\n')}\n\nStorno gesamt${netto ? ' inkl. MwSt' : ''}: ${minus(daten.gesamtbetragCent)}`,
  })
}

// ---------------------------------------------------------------------------
// Ticket-E-Mail
// ---------------------------------------------------------------------------

/** Online-Kauf (Ticketshop): Bestellübersicht + Kassenbeleg für die Ticket-E-Mail */
export interface TicketKaufInfo {
  summeCent:  number
  positionen: Array<{ bezeichnung: string; menge: number; preisCent: number }>
  /** Bestellseite — dort sind die Tickets jederzeit wieder abrufbar */
  bestellUrl: string | null
  /** RKSV-Beleg; mit dem Maschinencode ist die Mail ein vollständiger elektronischer Beleg */
  beleg: null | {
    belegNummer: number
    belegDatum:  string
    firmenname:  string
    uid:         string
    steuer:      Array<{ label: string; nettoCent: number; ustCent: number; bruttoCent: number }>
    maschinenlesbareCode: string
    /** A4-Rechnung zum Drucken/Speichern */
    rechnungUrl: string | null
  }
}

const euro = (cent: number) => `€ ${(cent / 100).toFixed(2).replace('.', ',')}`

function kaufBloecke(kauf: TicketKaufInfo): { oben: string; unten: string } {
  const zeilen = kauf.positionen.map(p => `
        <tr>
          <td style="padding:4px 0;font-size:13px;color:#374151">${p.menge} × ${esc(p.bezeichnung)}</td>
          <td style="padding:4px 0;font-size:13px;color:#374151;text-align:right;white-space:nowrap">${p.preisCent === 0 ? 'kostenlos' : euro(p.preisCent * p.menge)}</td>
        </tr>`).join('')
  const oben = `
    <div style="padding:6px 28px 14px">
      <table style="width:100%;border-collapse:collapse">
        ${zeilen}
        <tr>
          <td style="padding:8px 0 0;border-top:1px solid #e5e7eb;font-size:14px;font-weight:700;color:#1a2027">Gesamt</td>
          <td style="padding:8px 0 0;border-top:1px solid #e5e7eb;font-size:14px;font-weight:700;color:#1a2027;text-align:right">${euro(kauf.summeCent)}</td>
        </tr>
      </table>
      ${kauf.bestellUrl ? `<div style="margin-top:10px;font-size:12px;color:#6b7280">Ihre Bestellung jederzeit wieder aufrufen: <a href="${esc(kauf.bestellUrl)}" style="color:#1f2a52">${esc(kauf.bestellUrl)}</a></div>` : ''}
    </div>`

  const b = kauf.beleg
  if (!b) return { oben, unten: '' }
  const datum = new Date(b.belegDatum).toLocaleString('de-AT', {
    day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Vienna',
  })
  const steuer = b.steuer.map(z => `
          <tr>
            <td style="padding:2px 0">${esc(z.label)}</td>
            <td style="padding:2px 0;text-align:right">netto ${euro(z.nettoCent)}</td>
            <td style="padding:2px 0;text-align:right">MwSt ${euro(z.ustCent)}</td>
          </tr>`).join('')
  const unten = `
    <div style="border-top:1px solid #e5e7eb;padding:16px 28px;background:#f9fafb">
      <div style="font-size:13px;font-weight:700;color:#1a2027">Beleg Nr. ${b.belegNummer} · ${esc(datum)}</div>
      <div style="font-size:12px;color:#6b7280;margin-top:2px">${esc(firmaMitUid(b.firmenname, b.uid))} · bezahlt mit Karte/online</div>
      <table style="width:100%;border-collapse:collapse;margin-top:8px;font-size:11px;color:#6b7280">${steuer}</table>
      ${b.rechnungUrl ? `<div style="margin-top:10px"><a href="${esc(b.rechnungUrl)}" style="font-size:12px;color:#1f2a52">Rechnung (A4) öffnen</a></div>` : ''}
      <div style="margin-top:10px;font-size:9px;color:#9ca3af;font-family:Consolas,monospace;word-break:break-all">${esc(b.maschinenlesbareCode)}</div>
    </div>`
  return { oben, unten }
}

/**
 * Tickets per E-Mail: je Ticket QR-Code (eingebettetes PNG — Vektor-QR zeigen
 * viele Mail-Programme nicht an) + Link zur Ticketseite, dazu alle Tickets als
 * PDF im Anhang zum Ausdrucken. Alle Tickets müssen zum selben Event gehören.
 * Mit `kauf` (Ticketshop) kommen Bestellübersicht und Kassenbeleg dazu.
 */
export async function sendeTicketEmail(
  empfaenger: string,
  ticketsDaten: TicketPdfDaten[],
  config: Config,
  kauf?: TicketKaufInfo,
): Promise<void> {
  const erstes = ticketsDaten[0]
  if (!erstes) throw new Error('Keine Tickets zum Versenden')
  const transporter = erstelleTransporter(config)
  const from        = config.SMTP_FROM ?? config.SMTP_USER!
  const event       = erstes.event
  const zeit        = eventZeitText(event.beginn)
  const ort         = event.adresse ? `${event.ort}, ${event.adresse}` : event.ort

  const qrBilder = await Promise.all(ticketsDaten.map(async (t) => ({
    filename: `qr-${t.code}.png`,
    content:  await erzeugeQrPng(t.url),
    cid:      `qr-${t.code}@kassa`,
  })))

  const ticketBloecke = ticketsDaten.map((t) => {
    const hinweis = ticketGueltigkeitsHinweis(t.typ)
    const band = t.band
      ? `<span style="display:inline-block;background:${esc(t.band.farbe)};color:#fff;font-size:12px;font-weight:700;padding:3px 10px;border-radius:999px">Band ${esc(t.band.bezeichnung)} · ${esc(t.band.altersText)}</span>`
      : ''
    const link = t.url.startsWith('http')
      ? `<a href="${esc(t.url)}" style="display:inline-block;margin-top:12px;background:#1f2a52;color:#fff;padding:10px 22px;border-radius:8px;text-decoration:none;font-size:14px;font-weight:600">Ticket öffnen</a>`
      : ''
    return `
      <div style="border-top:2px dashed #cbd2e1;padding:20px 28px">
        <div style="font-size:16px;font-weight:700;color:#1a2027">${esc(ticketTitel(t))}</div>
        ${t.name ? `<div style="font-size:13px;color:#6b7280;margin-top:2px">${esc(t.name)}</div>` : ''}
        <div style="margin-top:8px">${band}</div>
        <div style="text-align:center;margin-top:16px">
          <img src="cid:qr-${esc(t.code)}@kassa" width="220" height="220" alt="QR-Code ${esc(t.code)}" style="display:block;margin:0 auto">
          <div style="display:inline-block;margin-top:8px;background:#eceef1;font-family:Consolas,monospace;font-size:13px;padding:3px 10px;border-radius:6px">${esc(t.code)}</div>
          <div>${link}</div>
        </div>
        <div style="margin-top:16px;background:#fef3c7;border:1px solid #fcd34d;border-radius:8px;padding:10px 12px;font-size:12px;color:#78350f">
          <strong>${esc(hinweis.titel)}</strong> ${esc(hinweis.text)}
        </div>
      </div>`
  }).join('')

  const anzahlText = ticketsDaten.length === 1 ? 'Ihr Ticket' : `Ihre ${ticketsDaten.length} Tickets`
  const fuss = event.veranstalter === erstes.verkaeufer
    ? `Veranstalter &amp; Verkäufer: ${esc(erstes.verkaeufer)}`
    : `Veranstalter: ${esc(event.veranstalter)} · Verkauf: ${esc(erstes.verkaeufer)}`
  const kaufHtml = kauf ? kaufBloecke(kauf) : { oben: '', unten: '' }

  const html = `<!DOCTYPE html>
<html lang="de">
<head><meta charset="utf-8"><title>${esc(event.titel)} — Tickets</title></head>
<body style="margin:0;padding:0;background:#f3f4f6;font-family:Arial,sans-serif">
  <div style="max-width:520px;margin:32px auto;background:#fff;border-radius:14px;overflow:hidden;box-shadow:0 2px 8px rgba(0,0,0,.08)">
    <div style="background:#1f2a52;padding:22px 28px;color:#fff">
      ${event.status === 'test' ? '<div style="font-size:12px;color:#c7cde0;margin-bottom:6px">Interner Test · nicht veröffentlichen</div>' : ''}
      <div style="font-size:22px;font-weight:700">${esc(event.titel)}</div>
      <div style="font-size:14px;margin-top:8px">${esc(zeit)}</div>
      <div style="font-size:14px;margin-top:2px">${esc(ort)}</div>
      ${event.hinweis ? `<div style="display:inline-block;margin-top:12px;background:#d4a72c;color:#1a1a1a;font-size:13px;font-weight:700;padding:5px 12px;border-radius:999px">${esc(event.hinweis)}</div>` : ''}
    </div>
    <div style="padding:18px 28px 4px;font-size:14px;color:#374151">
      ${kauf ? 'Vielen Dank für Ihre Bestellung! ' : ''}${anzahlText} für <strong>${esc(event.titel)}</strong>. Am Einlass einfach den QR-Code vorzeigen —
      am Handy oder ausgedruckt (PDF im Anhang).
    </div>
    ${kaufHtml.oben}
    ${ticketBloecke}
    ${kaufHtml.unten}
    <div style="border-top:1px solid #e5e7eb;padding:14px 28px;font-size:11px;color:#9ca3af;text-align:center">${fuss}</div>
  </div>
</body>
</html>`

  const pdf = await erzeugeTicketPdf(ticketsDaten)
  const text = [
    `${event.titel} — ${zeit}, ${ort}`,
    '',
    ...ticketsDaten.map(t => `${ticketTitel(t)}: ${t.url}`),
    '',
    ticketGueltigkeitsHinweis(erstes.typ).titel,
    ...(kauf ? [
      '',
      ...kauf.positionen.map(p => `${p.menge} × ${p.bezeichnung}: ${euro(p.preisCent * p.menge)}`),
      `Gesamt: ${euro(kauf.summeCent)}`,
      ...(kauf.beleg ? [`Beleg Nr. ${kauf.beleg.belegNummer} · ${firmaMitUid(kauf.beleg.firmenname, kauf.beleg.uid)}`] : []),
      ...(kauf.bestellUrl ? [`Bestellung: ${kauf.bestellUrl}`] : []),
    ] : []),
  ].join('\n')

  await transporter.sendMail({
    from,
    to:      empfaenger,
    subject: `${ticketsDaten.length === 1 ? 'Ihr Ticket' : 'Ihre Tickets'}: ${event.titel}`,
    html,
    text,
    attachments: [
      ...qrBilder,
      {
        filename:    ticketsDaten.length === 1 ? `Ticket-${erstes.code}.pdf` : `Tickets-${event.titel.replace(/[^\p{L}\p{N}]+/gu, '-')}.pdf`,
        content:     pdf,
        contentType: 'application/pdf',
      },
    ],
  })
}

// ---------------------------------------------------------------------------
// Passwort vergessen / Zugangsdaten
// ---------------------------------------------------------------------------

/** Rahmen der Konto-Mails: schlicht, ohne Bilder — sie sollen nicht wie Werbung aussehen */
function kontoMailHtml(titel: string, firmenname: string, inhalt: string): string {
  return `<!DOCTYPE html>
<html lang="de">
<head><meta charset="utf-8"><title>${esc(titel)}</title></head>
<body style="margin:0;padding:0;background:#f3f4f6;font-family:Arial,sans-serif">
  <div style="max-width:520px;margin:32px auto;background:#fff;border-radius:12px;overflow:hidden;box-shadow:0 2px 8px rgba(0,0,0,.08)">
    <div style="background:#1d4ed8;padding:20px 28px">
      <h1 style="margin:0;color:#fff;font-size:19px">${esc(titel)}</h1>
      <p style="margin:4px 0 0;color:#bfdbfe;font-size:13px">${esc(firmenname)}</p>
    </div>
    <div style="padding:24px 28px;font-size:14px;line-height:1.5;color:#111827">${inhalt}</div>
  </div>
</body>
</html>`
}

export interface PasswortLinkEmailDaten {
  firmenname: string
  name:       string
  /** Vollständiger Link mit Schlüssel — kommt aus der Konfiguration (basis-url.ts), nie aus der Anfrage */
  link:       string
  minuten:    number
}

/** „Passwort vergessen": Link zum Setzen eines neuen Passworts. */
export async function sendePasswortLinkEmail(empfaenger: string, daten: PasswortLinkEmailDaten, config: Config): Promise<void> {
  const inhalt = `
      <p style="margin:0 0 12px">Hallo ${esc(daten.name)},</p>
      <p style="margin:0 0 16px">für dein Konto in der Kassa wurde ein neues Passwort angefordert. Über den Knopf legst du es fest:</p>
      <div style="margin:20px 0;text-align:center">
        <a href="${esc(daten.link)}" style="background:#1d4ed8;color:#fff;padding:11px 26px;border-radius:8px;text-decoration:none;font-size:14px;font-weight:600">
          Neues Passwort festlegen
        </a>
      </div>
      <p style="margin:0 0 12px;color:#4b5563;font-size:13px">Der Link gilt ${daten.minuten} Minuten und nur einmal.</p>
      <p style="margin:0;color:#4b5563;font-size:13px">Hast du nichts angefordert? Dann diese Mail einfach ignorieren — dein Passwort bleibt, wie es ist.</p>`
  await erstelleTransporter(config).sendMail({
    from:    config.SMTP_FROM ?? config.SMTP_USER!,
    to:      empfaenger,
    subject: `Neues Passwort für die Kassa – ${daten.firmenname}`,
    html:    kontoMailHtml('Neues Passwort festlegen', daten.firmenname, inhalt),
    text:    `Hallo ${daten.name},\n\nfür dein Konto in der Kassa wurde ein neues Passwort angefordert:\n${daten.link}\n\n`
           + `Der Link gilt ${daten.minuten} Minuten und nur einmal. Hast du nichts angefordert, ignoriere diese Mail.`,
  })
}

export interface ZugangEmailDaten {
  firmenname: string
  name:       string
  email:      string
  passwort:   string
  /** Anmeldeseite der Kassa (aus der Konfiguration) — null, wenn keine Adresse bekannt ist */
  anmeldung:  string | null
}

/** Zugangsdaten mit Erstpasswort (neues Konto bzw. „Passwort zurücksetzen" durch einen Admin). */
export async function sendeZugangEmail(empfaenger: string, daten: ZugangEmailDaten, config: Config): Promise<void> {
  const knopf = daten.anmeldung
    ? `<div style="margin:20px 0;text-align:center">
        <a href="${esc(daten.anmeldung)}" style="background:#1d4ed8;color:#fff;padding:11px 26px;border-radius:8px;text-decoration:none;font-size:14px;font-weight:600">Zur Anmeldung</a>
       </div>`
    : ''
  const inhalt = `
      <p style="margin:0 0 12px">Hallo ${esc(daten.name)},</p>
      <p style="margin:0 0 12px">hier sind deine Zugangsdaten für die Kassa:</p>
      <table style="margin:0 0 16px;border-collapse:collapse;font-size:14px">
        <tr><td style="padding:4px 12px 4px 0;color:#6b7280">E-Mail</td><td style="padding:4px 0">${esc(daten.email)}</td></tr>
        <tr><td style="padding:4px 12px 4px 0;color:#6b7280">Passwort</td><td style="padding:4px 0;font-family:monospace;font-size:15px">${esc(daten.passwort)}</td></tr>
      </table>
      ${knopf}
      <p style="margin:0;color:#4b5563;font-size:13px">Bei der ersten Anmeldung legst du ein eigenes Passwort fest — dieses hier gilt nur bis dahin.</p>`
  await erstelleTransporter(config).sendMail({
    from:    config.SMTP_FROM ?? config.SMTP_USER!,
    to:      empfaenger,
    subject: `Deine Zugangsdaten für die Kassa – ${daten.firmenname}`,
    html:    kontoMailHtml('Zugangsdaten', daten.firmenname, inhalt),
    text:    `Hallo ${daten.name},\n\nE-Mail: ${daten.email}\nPasswort: ${daten.passwort}\n`
           + (daten.anmeldung ? `Anmeldung: ${daten.anmeldung}\n` : '')
           + `\nBei der ersten Anmeldung legst du ein eigenes Passwort fest.`,
  })
}
