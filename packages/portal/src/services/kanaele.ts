/**
 * Benachrichtigungswege: E-Mail (SMTP) und Push (ntfy).
 *
 * Ein Kanal ist nur ein Objekt mit `sende(nachricht)`. Beide Wege sind optional und unabhängig; fehlt die Konfiguration,
 * gibt es den Kanal nicht. Abhängigkeiten (Mail-Transport, fetch) werden hineingereicht, damit sich alles ohne Netz testen
 * lässt — und ein weiterer Weg (SMS, Telegram …) später nur ein weiteres Objekt ist.
 */

import nodemailer from 'nodemailer'
import type { Config } from '../config.js'
import type { Nachricht } from './nachricht.js'

export interface Kanal {
  name:  string
  sende: (nachricht: Nachricht) => Promise<void>
}

// ---- E-Mail ---------------------------------------------------------------------------------------------------

export interface MailTransport {
  sendMail: (mail: { from: string; to: string; subject: string; text: string }) => Promise<unknown>
}

export interface EmailEinstellungen {
  an:  readonly string[]
  von: string
}

export function erstelleEmailKanal(einstellungen: EmailEinstellungen, transport: MailTransport): Kanal {
  return {
    name: 'email',
    sende: async (n) => {
      await transport.sendMail({ from: einstellungen.von, to: einstellungen.an.join(', '), subject: n.betreff, text: n.text })
    },
  }
}

export function erstelleSmtpTransport(c: { host: string; port: number; user: string; pass: string }): MailTransport {
  const transporter = nodemailer.createTransport({
    host: c.host, port: c.port, secure: c.port === 465, auth: { user: c.user, pass: c.pass },
    // Ein hängender Mailserver soll den Alarm-Durchlauf nicht ewig aufhalten
    connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 15_000,
  })
  return { sendMail: (mail) => transporter.sendMail(mail) }
}

// ---- ntfy ---------------------------------------------------------------------------------------------------

export interface NtfyEinstellungen {
  url:    string
  topic:  string
  token?: string | undefined
}

/**
 * Push über die JSON-Schnittstelle von ntfy (POST auf die Server-Adresse): UTF-8-sicher (Umlaute in Titel und Text),
 * anders als Header-Felder.
 */
export function erstelleNtfyKanal(e: NtfyEinstellungen, fetchFn: typeof fetch = fetch): Kanal {
  return {
    name: 'push',
    sende: async (n) => {
      const res = await fetchFn(e.url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(e.token ? { authorization: `Bearer ${e.token}` } : {}) },
        body: JSON.stringify({
          topic:    e.topic,
          title:    n.push.titel,
          message:  n.push.text,
          priority: n.push.prioritaet,
          tags:     n.push.tags,
          ...(n.push.link ? { click: n.push.link } : {}),
        }),
        signal: AbortSignal.timeout(10_000),
      })
      if (!res.ok) throw new Error(`ntfy antwortete mit HTTP ${res.status}`)
    },
  }
}

// ---- Aus der Konfiguration ---------------------------------------------------------------------------------------

type KanalConfig = Pick<Config, 'SMTP_HOST' | 'SMTP_PORT' | 'SMTP_USER' | 'SMTP_PASS' | 'SMTP_FROM' | 'ALARM_EMAIL_AN' | 'NTFY_URL' | 'NTFY_TOPIC' | 'NTFY_TOKEN'>

export function emailEingerichtet(c: KanalConfig): boolean {
  return !!c.SMTP_HOST && !!c.SMTP_USER && !!c.SMTP_PASS && c.ALARM_EMAIL_AN.length > 0
}

export function pushEingerichtet(c: KanalConfig): boolean {
  return c.NTFY_URL !== '' && c.NTFY_TOPIC !== ''
}

/** Alle eingerichteten Kanäle (leer = Alarme werden nur erkannt und in der Oberfläche gezeigt). */
export function baueKanaele(c: KanalConfig): Kanal[] {
  const kanaele: Kanal[] = []
  if (emailEingerichtet(c)) {
    kanaele.push(erstelleEmailKanal(
      { an: c.ALARM_EMAIL_AN, von: c.SMTP_FROM ?? `Kassa Serviceportal <${c.SMTP_USER}>` },
      erstelleSmtpTransport({ host: c.SMTP_HOST!, port: c.SMTP_PORT, user: c.SMTP_USER!, pass: c.SMTP_PASS! }),
    ))
  }
  if (pushEingerichtet(c)) kanaele.push(erstelleNtfyKanal({ url: c.NTFY_URL, topic: c.NTFY_TOPIC, token: c.NTFY_TOKEN }))
  return kanaele
}
