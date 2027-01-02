/**
 * Hilfetexte der Kassa (Backoffice): je Seite ein Thema mit Zweck, Handgriffen und Tipps.
 *
 * Für Menschen, die die Kassa nicht kennen — z. B. Mieter einer Leih-Kassa. Die Texte nennen die Beschriftungen, die auf
 * dem Bildschirm stehen („+ Neuer Tisch", „Z-Bon drucken"), und die Reihenfolge der Handgriffe. Wird eine Beschriftung in der
 * Oberfläche geändert, gehört der Text hier mit angepasst. Die Zuordnung zur Seite steht in `pfade` (Adressen wie in App.tsx).
 */

import type { HilfeThema } from '@kassa/shared'

export const HILFE_START = 'erste-schritte'

export const HILFE_THEMEN: HilfeThema[] = [
  {
    id: HILFE_START,
    titel: 'Erste Schritte',
    zweck: 'Der Weg durch einen normalen Tag mit der Kassa — vom Anmelden bis zum Tagesabschluss.',
    schritte: [
      'Anmelden: mit E-Mail und Passwort (Chef/Admin) oder mit deiner PIN (Personal).',
      'Oben rechts siehst du die Kasse, an der du arbeitest. Gibt es mehrere, wechselst du dort mit einem Klick.',
      'Verkaufen: im Menü „Verkauf" auf „Kasse" (Direktverkauf) oder auf „Tische" (Gastro, Rechnung am Tisch).',
      'Bezahlen: unten im Warenkorb auf „Bar" oder „Karte". Der Beleg wird gedruckt oder digital ausgegeben, je nach Einstellung.',
      'Falsch gebucht? Unter „Auswertung → Belege" den Beleg öffnen und stornieren (siehe Thema „Belege & Storno").',
      'Am Ende des Tages: „Auswertung → Abschluss" und „Z-Bon drucken" (siehe Thema „Tagesabschluss").',
    ],
    abschnitte: [
      {
        titel: 'Wenn etwas nicht klappt',
        schritte: [
          'Der Bon druckt nicht: „Einstellungen → Kassen & Drucker", beim Drucker auf „Testdruck" klicken. Meldet er einen Fehler, Netzwerkkabel und Strom des Druckers prüfen.',
          'Steht „Kasse arbeitet im Offline-Modus": Es gibt gerade keine Verbindung zum Kassen-PC — Verbindung prüfen (WLAN/Kabel). Normale Verkäufe (bar oder Karte) werden gespeichert und gebucht, sobald die Verbindung zurück ist; erst dann kommt auch der Bon. Storno, Gutschein, Kredit und Sonderbelege gehen nur mit Verbindung.',
          'Ein roter Balken „… offline erfasster Verkauf wurde nicht gebucht": Der Kassen-PC hat den Verkauf beim Nachbuchen abgelehnt (z. B. Artikel inzwischen gelöscht). Auf „Anzeigen" klicken: Grund lesen, dann „Erneut senden" oder den Verkauf bewusst „Verwerfen" und von Hand neu kassieren.',
          'Die Seite sieht seltsam aus oder zeigt „Neu laden": auf „Neu laden" klicken oder die Seite neu laden (Taste F5).',
          'Ein Menüpunkt fehlt: Dafür fehlt dir die Berechtigung — die Chefin oder der Chef kann sie unter „Personal → Benutzer" vergeben.',
        ],
      },
    ],
    tipps: [
      'Mit dem „? Hilfe"-Knopf oben rechts erreichst du auf jeder Seite die passende Erklärung.',
      'Alle Beträge sind Bruttobeträge (inklusive Steuer).',
    ],
    stichworte: ['anfang', 'einstieg', 'anleitung', 'mieter', 'start'],
  },

  // ── Verkauf ────────────────────────────────────────────────────────────────
  {
    id: 'kasse',
    titel: 'Kasse (Direktverkauf)',
    zweck: 'Artikel antippen, kassieren, Beleg ausgeben — ohne Tisch, wie an einer Bar oder einem Verkaufsstand.',
    pfade: ['/kasse'],
    stichworte: ['kassieren', 'verkaufen', 'bon', 'warenkorb', 'rabatt', 'bar', 'karte', 'scanner', 'barcode', 'ean'],
    schritte: [
      'Oben im Raster die Warengruppe wählen (oder den Reiter „Favoriten") und die Artikel antippen. Jeder Tipp legt den Artikel in den Warenkorb.',
      'Barcode-Scanner: Artikel mit EAN einfach scannen — der Artikel landet im Warenkorb (wie angetippt). Unbekannte EAN: oben erscheint ein Hinweis, nichts wird gebucht.',
      'Hat ein Artikel Optionen (z. B. pur/gespritzt), öffnet sich ein Fenster: Optionen antippen. „Pflicht" muss gewählt werden, „Optional" darf leer bleiben. Eine Option mehrfach antippen = mehrfach.',
      'Rechts im „Warenkorb" Menge ändern oder einzelne Zeilen entfernen. Mit dem Papierkorb-Knopf wird der ganze Warenkorb verworfen (mit Rückfrage).',
      'Bezahlen: unten auf „Bar (€ …)" oder „Karte (€ …)". Bei Karte läuft die Zahlung über das Kartenterminal, falls eines eingerichtet ist.',
      'Der Beleg wird gedruckt oder digital ausgegeben (Einstellung der Kasse). Danach ist der Warenkorb leer für den nächsten Gast.',
    ],
    abschnitte: [
      {
        titel: 'Rabatt geben',
        schritte: [
          'Auf eine Artikelzeile den Rabatt-Knopf tippen (nur dieser Artikel) oder unten auf „+ Rabatt hinzufügen" (ganze Rechnung).',
          'Prozent oder Betrag wählen, Wert eingeben, bestätigen. Der Rabatt erscheint als eigene Zeile und kann mit × wieder entfernt werden.',
          'Über einer bestimmten Höhe verlangt die Kassa die PIN einer berechtigten Person.',
        ],
      },
      {
        titel: 'Bar mit Rückgeld oder gemischt bezahlen',
        schritte: [
          'Gibt der Gast mehr Bargeld: Betrag unter dem Bar-Knopf eingeben, die Kassa zeigt das Rückgeld.',
          '„Bar + Karte aufteilen…": Bar-Anteil eingeben, der Rest geht auf Karte.',
        ],
      },
      {
        titel: 'Gutschein einlösen oder Kunde zuordnen',
        schritte: [
          'Gutschein: im Warenkorb den Gutschein-Knopf wählen, Code eingeben, „Prüfen", dann „Einlösen".',
          'Kunde (für Rechnungen auf Namen): im Kopf des Warenkorbs den Kunden suchen oder neu anlegen.',
        ],
      },
    ],
    tipps: [
      'Steht der Artikel nicht im Raster, ist die Warengruppe an dieser Kasse vielleicht ausgeblendet: „Einstellungen → Kassen & Drucker → Warengruppen-Verteilung".',
      'Artikel ohne Optionsfenster? An dieser Kasse ist die Abfrage abgeschaltet (Einstellung „Optionen im Direktverkauf").',
    ],
  },
  {
    id: 'tische',
    titel: 'Tische',
    zweck: 'Offene Tische im Überblick: Tisch öffnen, bestellen, später am Tisch kassieren.',
    pfade: ['/tische'],
    stichworte: ['tisch', 'gastro', 'kellner'],
    schritte: [
      'Neuen Tisch öffnen: „+ Neuer Tisch", Tischnummer oder -bezeichnung eintippen, „Tisch öffnen".',
      'Einen offenen Tisch antippen: dort bestellst du, siehst die Positionen und kassierst.',
      'Ist keiner offen, steht „Keine offenen Tische" da — dann einfach einen neuen öffnen.',
    ],
    abschnitte: [
      {
        titel: 'Tische zusammenlegen oder teilen',
        schritte: [
          '„Gruppen zusammenführen" bzw. „Zusammenführen": mehrere Tische zu einer Rechnung vereinen.',
          '„Tisch teilen (Artikel umbuchen / Rechnung teilen)": einzelne Artikel auf einen anderen Tisch verschieben oder die Rechnung auf mehrere Zahler aufteilen.',
        ],
      },
    ],
    tipps: ['Die Kellner-App am Handy zeigt dieselben Tische — Bestellungen von dort erscheinen hier sofort.'],
  },
  {
    id: 'tisch',
    titel: 'Tisch bedienen und abrechnen',
    zweck: 'Ein offener Tisch: Artikel bestellen, bonieren, umbuchen und bezahlen.',
    pfade: ['/tische/:tabId'],
    stichworte: ['rechnung', 'teilen', 'umbuchen', 'bonieren', 'gang'],
    schritte: [
      'Artikel im Raster antippen — sie landen als Positionen am Tisch (bei Optionen öffnet sich das Fenster; hier fragt die Kassa immer nach).',
      'Die Bestellung geht an Küche oder Schank (Bonierdrucker/KDS) — je nach Einrichtung beim Speichern oder beim Antippen von „Bonieren".',
      'Zum Kassieren: Zahlart wählen — „Bar", „Karte" oder „Bar + Karte". Der Tisch wird danach geschlossen.',
    ],
    abschnitte: [
      {
        titel: 'Artikel auf einen anderen Tisch umbuchen',
        schritte: [
          'Oben „Aktueller Tisch:" prüfen, den Zieltisch wählen.',
          'Positionen mit „Artikel → Tisch" verschieben, mit „Artikel ← Tisch" zurückholen.',
        ],
      },
      {
        titel: 'Rechnung teilen',
        schritte: [
          'Positionen den Zahlern zuordnen, bis nichts mehr als „noch nicht vollständig verteilt" gemeldet wird.',
          'Je Zahler bar oder mit Karte kassieren.',
        ],
      },
    ],
    tipps: ['Mit Namen am Tisch („Name / Kellner") ist später nachvollziehbar, wer bestellt hat.'],
  },
  {
    id: 'gutscheine',
    titel: 'Gutscheine',
    zweck: 'Wertgutscheine ausgeben, den Restwert verwalten und an der Kasse einlösen.',
    pfade: ['/gutscheine'],
    schritte: [
      '„+ Neuer Gutschein": Betrag (oder Schnellbetrag) wählen, optional Code/EAN, Inhaber, Gültig bis und Notiz — speichern.',
      'Der Gutschein lässt sich drucken (Drucker für Gutscheine) und verkaufen wie ein Artikel.',
      'Einlösen: an der Kasse im Warenkorb den Gutschein-Code eingeben, „Prüfen", dann „Einlösen". Bleibt ein Rest, wird ein Restgutschein ausgegeben.',
      'Das Gutschein-Journal zeigt alle Bewegungen und die offenen Gutscheine insgesamt.',
    ],
    tipps: ['Teileingelöste Gutscheine behalten ihren Restwert.'],
  },
  {
    id: 'angebote',
    titel: 'Angebote & Auftragsbelege',
    zweck: 'Angebote, Aufträge und Lieferscheine erstellen und später in eine Rechnung übernehmen.',
    pfade: ['/angebote', '/auftraege', '/beleg-archiv'],
    stichworte: ['lieferschein', 'angebot', 'auftrag', 'teillieferung', 'seriennummer', 'beleg-archiv', 'auftragsbelege'],
    schritte: [
      'Ein Angebot erstellst du mit „Neues Angebot“ oder an der Kasse im Angebot-Modus. Mit „Auftrag anlegen“ wird daraus ein Auftrag; unter „Aufträge“ kannst du einen Auftrag oder einen direkten Lieferschein auch ohne Angebot erfassen.',
      'Im Auftrag gibst du je Position die Liefermenge ein und erstellst den Lieferschein, auch in Teillieferungen. Führt ein Artikel Seriennummern, tippst oder scannst du sie dabei ein. Der Lieferschein bucht die Ware vom Lager ab, ein Storno bucht sie zurück.',
      'Aus offenen Lieferscheinen entsteht mit „Rechnung erstellen“ die Rechnung.',
      'Ein Angebot änderst du mit „Bearbeiten“: Artikel hinzufügen, Mengen, Preise, Rabatt, Kunde. Das geht, solange daraus kein Auftrag oder Lieferschein geworden ist; danach änderst du den Auftrag, bis zur ersten Lieferung.',
      'Hier siehst du die Angebote, kannst den Status ändern, „Gültig bis" prüfen und ein Angebot in einen Lieferschein übernehmen.',
      'Unter „Auftragsbelege" (früher „Beleg-Archiv") suchst du alle Belege nach Nummer, Kunde oder Seriennummer. Die Kassenbelege (Bons) stehen unter „Auswertung → Belege".',
      'Eine Rechnung stornierst du unter „Auftragsbelege" (Reiter „Rechnungen" → Rechnung öffnen → „Rechnung stornieren"). Sie bleibt mit ihrer Nummer als „storniert" erhalten, ihre Lieferscheine sind wieder offen und lassen sich neu verrechnen. Dabei wählst du, ob der Lieferschein wieder offen ist oder gleich mitstorniert wird; dann kommen Lagerstand und Seriennummern zurück. Ist schon eine Zahlung erfasst, nimmst du sie vorher bei der Rechnung mit „Zahlung zurücknehmen“ zurück.',
      'Lieferschein korrigieren: Solange er nicht verrechnet ist, änderst du ihn mit „Bearbeiten“ (im Auftrag oder unter „Auftragsbelege“): Artikel, Mengen, Preise und Seriennummern. Lagerstand und Auftrag gehen mit.',
      'Rechnung korrigieren: „Auftragsbelege“ → Rechnung öffnen → „Korrigieren“. Die alte Rechnung wird storniert und bleibt erhalten, die korrigierte bekommt eine neue Nummer.',
      'Rechnungsdatum: Neben „Rechnung erstellen“ steht das Datum, du kannst es vor dem Erstellen ändern. Danach geht es unter „Auftragsbelege“ → Rechnung öffnen → „Datum ändern“. Passt das Datum nicht zur Reihenfolge der Nummern, warnt die Kassa; mit „Trotzdem buchen“ gilt es dennoch. Jede Änderung steht danach bei der Rechnung.',
      'Zahlungseingang: Rechnung öffnen → „Bezahlt …“, Datum und Betrag eingeben. Das Datum steht danach bei der Rechnung. Die offenen Rechnungen siehst und druckst du unter „Offene Posten“.',
    ],
  },
  {
    id: 'wartungsvertraege',
    titel: 'Wartungsverträge',
    zweck: 'Wiederkehrende Leistungen je Kunde (z. B. Kassa-Miete, Support, Zertifikat) automatisch als Lieferschein erfassen und gesammelt verrechnen.',
    pfade: ['/wartungsvertraege'],
    stichworte: ['wartung', 'vertrag', 'abo', 'monatlich', 'intervall', 'sammelrechnung', 'lieferschein'],
    schritte: [
      '„Neuer Vertrag": Kunde, Beginn und das Abrechnungsintervall wählen (monatlich, vierteljährlich, halbjährlich oder jährlich). Mit der Häufigkeit legst du die Laufzeit fest, z. B. monatlich × 12 = 1 Jahr; leer bedeutet unbefristet.',
      'Positionen hinzufügen: Artikel wählen oder frei eintippen. Standard ist „Wie Vertrag"; bei einzelnen Artikeln kannst du ein abweichendes Intervall einstellen — z. B. das RKSV-Zertifikat läuft ein Jahr und wird nur 1× jährlich im gewählten Monat verrechnet.',
      'Zum Monatswechsel erzeugt die Kassa automatisch je Vertrag einen Wartungslieferschein mit den Positionen, die in diesem Monat fällig sind. „Monatslauf" zeigt vorab, was erzeugt würde, und startet ihn auch von Hand.',
      'Reiter „Zur Verrechnung": Hier stehen die Verträge, deren Rechnungsblock abgeschlossen ist. „Sammelrechnung erstellen" fasst die offenen Wartungslieferscheine zu einer Rechnung zusammen.',
      'Reiter „Rechnungen": Hier siehst du alle Wartungsrechnungen mit den verrechneten Lieferscheinen und ihrem Stand (wartet auf Freigabe, Mail gesendet, Ausdruck offen, storniert). Neue Rechnungen gehen NIE von selbst raus — erst nach deiner Freigabe: Rechnungen auswählen → „Freigeben".',
      'Bei der Freigabe: Kunden mit „Rechnungen per E-Mail senden" (im Kunden unter Bearbeiten) bekommen das Mail sofort und du druckst 1 Exemplar für die Buchhaltung. Alle anderen werden gedruckt — 2 Exemplare: Kundenexemplar und Kopie für die Buchhaltung. Die Rechnungen für Mail-Kunden erstellt die Kassa automatisch, sobald sie fällig sind; sie warten dann hier auf deine Freigabe.',
      'Fehler in einer verschickten Rechnung: „Stornieren". Der Kunde bekommt dann automatisch ein Mail mit der Stornorechnung (eigene Nummer ST-…); die Lieferscheine sind wieder offen. Die korrigierte Rechnung erstellst du neu und gibst sie frei — sie geht in einem eigenen Mail raus.',
    ],
    tipps: [
      'Die A4-Sammelrechnung zeigt vor den Positionen jedes Lieferscheins „LS Nummer vom Datum", danach zwei Leerzeilen. Über mehrere Seiten steht unten jeder Seite die Zwischensumme und oben auf der nächsten der Übertrag.',
      'Nach einem Storno verrechnet die Automatik die Lieferscheine nicht von selbst neu — du erstellst die neue Rechnung bewusst per Klick unter „Zur Verrechnung".',
      'Damit IBAN, BIC und Zahlungsziel auf Rechnung und Mail stehen, trägst du sie unter Einstellungen → Rechnungslayout ein. Die Anschrift kommt aus dem Kopftext.',
      'Die automatische Rechnung braucht den eingerichteten Mailversand (SMTP). Ohne ihn entstehen keine automatischen Rechnungen — das Erstellen per Klick bleibt möglich.',
      'Der Startmonat wird nie verrechnet — die erste Abrechnung ist der Monat nach dem Beginn. Der Endmonat wird immer verrechnet, auch wenn er nur angefangen ist.',
      'Ein beendeter Vertrag erzeugt keine neuen Lieferscheine; offene können weiter verrechnet werden.',
      'Der Beginn lässt sich nur ändern, solange noch kein Lieferschein erzeugt wurde.',
    ],
  },
  {
    id: 'lieferungen',
    titel: 'Lieferungen',
    zweck: 'Eingehende Bestellungen von Lieferando, Mergeport und eigenen Quellen.',
    pfade: ['/lieferungen'],
    schritte: [
      'Neue Bestellungen erscheinen hier mit Kunde, Telefon, Adresse und Hinweis.',
      'Mit „Drucker für Lieferbons" legst du fest, wo der Bon ausgedruckt wird.',
    ],
  },
  {
    id: 'reservierungen',
    titel: 'Reservierungen',
    zweck: 'Tische für bestimmte Tage und Uhrzeiten reservieren, auch online.',
    pfade: ['/reservierungen'],
    schritte: [
      '„+ Neu": Datum, Uhrzeit, Dauer, Personen und Name eintragen — die Kassa prüft die Verfügbarkeit anhand des Tischplans.',
      'Online-Buchung: Ist sie aktiv, können Gäste über den Buchungs-Link selbst reservieren. Den Link als QR-Code oder auf der Website teilen.',
    ],
    tipps: ['Ohne angelegte Tische im Tischplan (Einstellungen → Gastro) gibt es keine Verfügbarkeit.'],
  },
  {
    id: 'sb-bestellungen',
    titel: 'SB-Bestellungen',
    zweck: 'Bestellungen vom Selbstbedienungs-Terminal im Überblick.',
    pfade: ['/sb-bestellungen'],
    schritte: ['Hier erscheinen die Bestellungen der Gäste vom Terminal. Sie wandern automatisch an Küche oder Schank und auf den Abholmonitor.'],
  },
  {
    id: 'gaeste-bildschirme',
    titel: 'Bildschirme für Gäste',
    zweck: 'Gast-Bestellung, SB-Terminal, Kundendisplay und Abholmonitor: wozu sie dienen und wie du sie einrichtest.',
    stichworte: ['gast', 'qr', 'terminal', 'kundendisplay', 'abholmonitor', 'selbstbedienung', 'tisch-qr', 'bildschirm'],
    schritte: [
      'Diese Bildschirme sind für Gäste gedacht und haben bewusst keinen Hilfe-Knopf. Alles Weitere stellst du hier in der Kassa ein.',
    ],
    abschnitte: [
      {
        titel: 'Gast-Bestellung (QR am Tisch)',
        schritte: [
          'Der Gast scannt den QR-Code am Tisch und bestellt mit dem eigenen Handy. Die Karte gibt es auf Deutsch, Englisch und Italienisch.',
          'Je nach Einstellung landet die Bestellung auf dem offenen Tisch (bezahlt wird später) oder der Gast zahlt gleich online.',
          'Den QR-Code holst du unter „Einstellungen → Geräte". Ist die Gast-Bestellung für eine Kasse ausgeschaltet, zeigt die Seite keine Karte.',
        ],
      },
      {
        titel: 'SB-Terminal (Selbstbedienung)',
        schritte: [
          'Gäste bestellen am Terminal selbst. Die Bestellungen siehst du unter „SB-Bestellungen"; sie gehen automatisch an Küche oder Schank.',
          'Ist eine Bestellung fertig, erscheint ihre Nummer auf dem Abholmonitor. Holt der Gast sie ab, tippt die Küche die Nummer am KDS an („✓ abgeholt").',
        ],
      },
      {
        titel: 'Kundendisplay und Abholmonitor',
        schritte: [
          'Das Kundendisplay zeigt dem Gast beim Kassieren die Positionen und den Betrag; ohne Verkauf laufen die Werbefolien.',
          'Der Abholmonitor zeigt die Nummern der Bestellungen, die zur Abholung bereit sind.',
          'Das Kundendisplay richtest du über den QR-Code unter „Einstellungen → Geräte" ein.',
        ],
      },
    ],
  },
  {
    id: 'tickets',
    titel: 'Events & Tickets',
    zweck: 'Veranstaltungen anlegen, Tickets ausstellen oder online verkaufen und am Einlass prüfen.',
    pfade: ['/tickets', '/tickets/:eventId'],
    stichworte: ['event', 'einlass', 'veranstaltung'],
    schritte: [
      '„+ Neues Event": Titel, Ort, Datum und Ticketarten (z. B. Stehplatz) anlegen.',
      'Tickets lassen sich im Backoffice ausstellen oder online verkaufen; der Käufer bekommt Tickets und Rechnung per E-Mail.',
      'Am Eingang prüft die Einlass-App (Handy) die Tickets per QR-Code — jedes Ticket gilt nur einmal.',
      'Die Besucherzahl und die Bestellungen siehst du im Event.',
    ],
  },

  // ── Artikel & Lager ────────────────────────────────────────────────────────
  {
    id: 'artikel',
    titel: 'Artikel',
    zweck: 'Artikelstamm pflegen: Bezeichnung, Preis, Steuersatz, Warengruppe, Allergene.',
    pfade: ['/artikel'],
    stichworte: ['preis', 'warengruppe', 'kategorie', 'allergene', 'import', 'excel', 'favorit', 'ean', 'barcode'],
    schritte: [
      'Neuer Artikel: „+ Neuer Artikel", Bezeichnung und Preis (brutto) eintragen, MwSt-Satz und Warengruppe wählen, speichern.',
      'Allergene: im Artikelfenster die zutreffenden Allergene antippen — sie erscheinen später auf der Kachel und in der Liste.',
      'Bearbeiten: Artikel in der Liste wählen. Mit dem Schalter lässt sich ein Artikel deaktivieren (er verschwindet aus der Kasse, bleibt aber im Stamm).',
      'Suchen: oben „Suchen (Bezeichnung, Nummer, EAN)…".',
      'EAN: im Artikel unter „Einkauf & Identifikation" — EAN-8, EAN-13, UPC-A oder GTIN-14 mit gültiger Prüfziffer, je Artikel eine, und jede EAN nur bei einem Artikel. Sie steht dann auf dem Bon und lässt sich an der Kasse scannen.',
      'Favoriten: der Stern macht einen Artikel zum Favoriten (Reiter „Favoriten" in der Kasse).',
    ],
    abschnitte: [
      {
        titel: 'Warengruppen',
        schritte: [
          '„+ Neue Kategorie" legt eine Warengruppe an (Name, Farbe, übergeordnete Gruppe). Sie erscheint in der Kasse als Reiter.',
          'Pro Warengruppe lässt sich festlegen, ob nach Optionen gefragt wird („Optionen/Varianten abfragen").',
        ],
      },
      {
        titel: 'Viele Artikel auf einmal',
        schritte: [
          'Excel: „Exportieren" gibt die Liste als Excel aus, „Importieren" liest eine Excel-Datei (Vorlage laden) ein.',
          '„Layout importieren (JSON)": Warengruppen samt Artikeln, Optionen und Anordnung aus einer Layout-Datei übernehmen — fehlende Optionen werden angelegt. „Layout exportieren (JSON)" macht dasselbe in die andere Richtung.',
        ],
      },
      {
        titel: 'Sprachbestellung (nur mit Modul)',
        schritte: [
          'In der Zeile des Artikels auf „Sprache" tippen: dort trägst du die Namen ein, die Kellner wirklich sagen — z. B. „Seidl" oder „Krügerl". Mehrere gehen mit Komma getrennt.',
          'Mit „Speichern" gilt die Liste sofort. Die Zahl in Klammern zeigt, wie viele Synonyme ein Artikel hat.',
          'Meint ein Name auch einen anderen Artikel, bekommst du eine Warnung: gespeichert wird trotzdem, die Sprachbestellung fragt bei diesem Namen aber nach, statt zu raten.',
        ],
      },
    ],
    tipps: ['Die Reihenfolge der Artikel an der Kasse stellst du mit den Pfeilen in der Spalte „Sort." ein.'],
  },
  {
    id: 'optionen',
    titel: 'Optionen (Varianten & Extras)',
    zweck: 'Auswahlmöglichkeiten bei Artikeln: pur/gespritzt, Größe, Beilage, Sauce …',
    pfade: ['/modifikatoren'],
    stichworte: ['variante', 'modifikator', 'beilage', 'aufpreis', 'extra', 'spritzer'],
    schritte: [
      'Gruppe anlegen: „+ Neue Gruppe", Name (z. B. „Beilage"), Typ „Pflicht" (muss gewählt werden) oder „Optional".',
      'Optionen eintragen: Namen oben eintippen und mit der Eingabetaste anlegen; bei Bedarf einen Aufpreis (auch negativ) angeben.',
      'Artikel zuweisen: „Artikel zuweisen →" und die Artikel wählen, bei denen die Gruppe angeboten werden soll.',
      'Fertig: beim Antippen des Artikels in der Kasse erscheint das Optionsfenster.',
    ],
    abschnitte: [
      {
        titel: 'Aus jeder Auswahl einen eigenen Artikel machen',
        schritte: [
          'Beim Spritzer sind „süß", „Sommer" und „weiß" drei Getränke, nicht ein Artikel mit drei Optionen.',
          'Dafür in der Gruppe den Schalter „Jede Auswahl = eigener Artikel" einschalten: dann wird jede gewählte Option (samt Anzahl) eine eigene Position.',
        ],
      },
      {
        titel: 'Nicht fragen, wenn du selbst herrichtest',
        schritte: [
          'An einer Bar-Kasse stellst du unter „Einstellungen → Kassen & Drucker" bei „Optionen im Direktverkauf" auf „Nicht abfragen". Küche oder einzelne Artikel können davon abweichen.',
        ],
      },
    ],
  },
  {
    id: 'preisregeln',
    titel: 'Aktionen (Happy Hour & Co.)',
    zweck: 'Zeitlich begrenzte Aktionen: Prozentrabatt, fixer Aktionspreis oder „X zum Preis von Y".',
    pfade: ['/preisregeln'],
    stichworte: ['happy hour', 'rabatt', 'aktionspreis', '3 für 2', 'mengenaktion', 'wiederholung'],
    schritte: [
      '„+ Neue Aktion": Namen vergeben.',
      'Wann: Wochentage wählen (wiederkehrend, z. B. immer montags) und/oder konkrete Datumstage (einmalig), dazu ein oder mehrere Zeitfenster von–bis.',
      'Beginn und Ende: „Aktion ab" setzen und festlegen, wann es endet — kein Ende, bis zu einem Datum oder nach einer Anzahl Aktionstage (jeder Tag, an dem die Aktion läuft, zählt einmal; das Enddatum rechnet die Kassa aus).',
      'Art: „Preis" = Rabatt (%) oder fixer Aktionspreis je Artikel. „Mengenaktion" = kaufe X, zahle Y (z. B. 3 für 2).',
      'Warengruppen oder Artikel wählen, für die die Aktion gilt. Ohne Auswahl gilt sie für alle Artikel.',
    ],
    abschnitte: [
      {
        titel: 'Mengenaktion „X zum Preis von Y"',
        schritte: [
          '„Gezählt wird je gleichem Artikel": 3 gleiche Pizzen im Warenkorb, eine davon ist gratis.',
          '„Über die ganze Auswahl": aus allen Artikeln der Auswahl bilden je 3 Stück eine Gruppe, der günstigste ist gratis (z. B. beliebige 3 Eissorten).',
          'An der Kasse erscheint eine grüne Rabattzeile mit dem Steuersatz des Artikels; sie steht so auch auf dem Beleg.',
          'Eine Mengenaktion kann nicht zugleich einen Prozent-Rabatt oder Aktionspreise haben — dafür eine eigene Aktion anlegen.',
        ],
      },
    ],
    tipps: [
      'Läuft eine Aktion, zeigt die Kachel in der Kasse ein Aktions-Zeichen und den neuen Preis.',
      'Positionen, auf die du an der Kasse von Hand einen Rabatt gegeben hast, nehmen an einer Mengenaktion nicht teil.',
      'Eine Mengenaktion gilt an der Kasse (Direktverkauf). Am Tisch-Tab wird sie derzeit nicht abgezogen.',
    ],
  },
  {
    id: 'wareneingang',
    titel: 'Wareneingang & Inventur',
    zweck: 'Lagerstand erhöhen (Lieferung) oder nach Zählung korrigieren.',
    pfade: ['/wareneingang', '/inventur'],
    stichworte: ['bestand', 'lager', 'zählen', 'lieferung'],
    schritte: [
      'Nur Artikel mit aktiviertem Lagerstand erscheinen hier. Lagerstand schaltest du im Artikel ein.',
      'Wareneingang: Artikel oder Variante suchen, gelieferte Menge eintragen, speichern.',
      'Inventur: eine Inventur anlegen, die gezählten Mengen je Artikel eintragen und abschließen — die Kassa korrigiert den Bestand und hält den Warenwert zum Einkaufspreis fest.',
      'Nur einen Artikel nachgezählt? Das geht unter „Schwund & Korrektur" mit „Bestand korrigieren".',
    ],
  },
  {
    id: 'eingangsrechnungen',
    titel: 'Eingangsrechnungen',
    zweck: 'Lieferungen mit Lieferant, Rechnung, Einkaufspreisen und Seriennummern einbuchen und Zahlungen im Blick behalten.',
    pfade: ['/eingangsrechnungen'],
    stichworte: ['lieferant', 'einkauf', 'wareneingang', 'rechnung', 'bezahlt', 'seriennummer', 'garantie'],
    schritte: [
      '„+ Wareneingang erfassen": Lieferant wählen, Artikel suchen, Menge und Einkaufspreis eintragen, einbuchen. Artikel ohne Lagerführung bekommen dabei eine.',
      'Seriennummern sind freiwillig. Was du hier erfasst, steht beim Lieferschein zur Auswahl.',
      'Die Rechnungsdaten kannst du später ergänzen: Nummer des Wareneingangs antippen.',
      '„Als bezahlt markieren" hält den Zahlungstag fest. „Offene drucken" gibt alle offenen Eingangsrechnungen aus.',
      '„Je Lieferant" zeigt Warenwert, Rechnungen und offene Beträge für einen Zeitraum.',
    ],
    tipps: [
      'Falsch eingebucht? Wareneingang öffnen, stornieren und mit „Berichtigt neu erfassen" noch einmal buchen.',
      'Von wem ein Gerät stammt, findest du unter „Auftragsbelege" über seine Seriennummer.',
      'Hast du etwas geliefert, bevor der Wareneingang gebucht war, zeigt der Bestand eine Minuszahl. Mit dem Nachbuchen stimmt er wieder.',
    ],
  },
  {
    id: 'lagerbuchungen',
    titel: 'Schwund & Korrektur',
    zweck: 'Schwund, Bruch und Eigenverbrauch ausbuchen, einzelne Bestände korrigieren und die Aufstellung für die Buchhaltung ausgeben.',
    pfade: ['/lagerbuchungen'],
    stichworte: ['schwund', 'bruch', 'eigenverbrauch', 'korrektur', 'einzelinventur', 'einkaufswert', 'buchhaltung'],
    schritte: [
      '„+ Schwund, Bruch, Eigenverbrauch": Art wählen, Artikel suchen, Menge und Datum eintragen, buchen.',
      '„Bestand korrigieren": Artikel suchen und den gezählten Bestand eintragen. Die Kassa bucht die Differenz.',
      'Zeitraum einstellen und mit „Aufstellung drucken" oder „CSV" für die Buchhaltung ausgeben.',
    ],
    tipps: ['Der Einkaufspreis wird beim Buchen festgehalten. Spätere Preisänderungen verändern alte Aufstellungen nicht.'],
  },
  {
    id: 'lagerstand',
    titel: 'Lagerstand',
    zweck: 'Übersicht über Bestände, Mindestbestände und wie lange der Bestand voraussichtlich reicht.',
    pfade: ['/lagerstand'],
    schritte: [
      'Die Liste zeigt je Artikel den aktuellen Bestand. „Suche…" grenzt sie ein.',
      '„Reicht" ist die erwartete Reichweite in Tagen: Lagerstand geteilt durch den Ø-Verbrauch der letzten 14 Tage (einstellbar). Rot unter einer Woche. Ist schon Ware bestellt, steht darunter, wie lange es samt Bestellung reicht.',
      '„Sortieren nach: Reichweite" stellt die Artikel nach oben, die zuerst ausgehen.',
      '„CSV-Export", „PDF" und „Drucken" geben die Liste samt Reichweite aus.',
      '„Warengruppe in Lagerführung aufnehmen" schaltet den Lagerstand für eine ganze Warengruppe ein.',
      'Abgebucht wird jede verkaufte Ware genau einmal — auch ohne Bon (z. B. eine Speisen-Bar ohne Küchendrucker). Wird an der Kasse erst boniert und dann kassiert, zählt der Beleg das Bonierte nicht noch einmal. Am Tisch bucht das Erfassen der Positionen ab.',
    ],
  },
  {
    id: 'bestellliste',
    titel: 'Bestellliste',
    zweck: 'Bestellvorschlag aus dem Verbrauch — was nachbestellt werden muss.',
    pfade: ['/bestellliste'],
    schritte: [
      'Der Vorschlag rechnet je Artikel: Verbrauch der letzten 14 Tage hochgerechnet auf die Reichweite („Bestellen für"), plus Mindestbestand, minus Lagerstand, minus schon bestellte und noch nicht gelieferte Ware.',
      'Verbrauch = Verkäufe minus Stornos aller Kassen; Rohstoffe zählen über die Rezepturen ihrer Artikel mit.',
      'Die Menge in „Bestellen" kannst du ändern. „Bestellung anlegen" macht daraus je Lieferant eine Bestellung.',
      '„CSV-Export", „PDF" und „Drucken" geben den Vorschlag aus.',
    ],
    tipps: [
      'Den Mindestbestand trägst du beim Artikel ein (Lagerstand aktivieren); er bleibt als Sicherheitsbestand übrig.',
      'Nur Bestellungen mit Status „gesendet" oder „teilgeliefert" zählen als unterwegs, Entwürfe nicht.',
    ],
  },
  {
    id: 'lieferanten',
    titel: 'Lieferanten',
    zweck: 'Kontaktdaten der Lieferanten für Einkauf und Bestellliste.',
    pfade: ['/lieferanten'],
    schritte: [
      '„+ Lieferant anlegen": Name, Adresse, UID, E-Mail, Telefon, deine Kundennummer beim Lieferanten, Zahlungsbedingung und Lieferzeit eintragen.',
      'Beim Artikel wählst du den Lieferanten — die Bestellliste gruppiert danach.',
      'Einkaufspreis, EAN, Artikelnummer beim Lieferanten und Hersteller pflegst du im Artikel unter „Einkauf & Identifikation".',
    ],
  },
  {
    id: 'preislisten',
    titel: 'Preislisten (Sonderpreise für Kunden)',
    zweck: 'Bestimmten Kunden eigene Preise geben, z. B. einem Großkunden mit Rahmenvertrag.',
    pfade: ['/preislisten'],
    schritte: [
      '„+ Neue Preisliste": einen Namen vergeben (z. B. den Kunden).',
      'In der Liste Artikel hinzufügen und den Sonderpreis (brutto) eintragen, dann „Speichern".',
      'Im Kunden (Seite „Kunden") die Preisliste auswählen — erst dann gilt sie für diesen Kunden.',
      'An der Kasse den Kunden wählen: Artikel mit Sonderpreis werden sofort zum Listenpreis verrechnet, alle anderen zum normalen Preis.',
    ],
    tipps: [
      'Ein Sonderpreis ersetzt den normalen Preis; Aktionen (Happy Hour) kommen darauf nicht zusätzlich.',
      'Einen Rabatt, den du an der Kasse von Hand auf eine Position gibst, behält seine Wirkung auch beim Kundenwechsel.',
      'Eine Preisliste kannst du deaktivieren, ohne sie zu löschen — dann gelten wieder die normalen Preise.',
    ],
  },
  {
    id: 'einkaufsbestellungen',
    titel: 'Bestellungen beim Lieferanten',
    zweck: 'Waren beim Lieferanten bestellen: Bestellung anlegen, als PDF drucken oder per E-Mail senden und den Stand verfolgen.',
    pfade: ['/einkaufsbestellungen'],
    schritte: [
      '„+ Neue Bestellung": Lieferant wählen, Artikel hinzufügen, Menge und Einkaufspreis eintragen, „Anlegen".',
      'Aus der Bestellliste legst du mit „Bestellung anlegen" in einem Schritt eine Bestellung für alle Artikel eines Lieferanten an.',
      'Im Entwurf kannst du alles ändern. „Per E-Mail senden" schickt das PDF an den Lieferanten und setzt den Status auf „Gesendet"; „Als gesendet markieren" ist für Bestellungen per Telefon oder Portal.',
      '„Erledigt" setzt du, wenn die Ware da ist. Eine falsche Bestellung kannst du stornieren (Entwurf auch löschen).',
    ],
    tipps: [
      'Die E-Mail-Adresse des Lieferanten steht im Lieferanten-Stamm; für eine einzelne Bestellung kannst du eine andere Adresse eingeben.',
      'Einkaufspreis und Artikelnummer beim Lieferanten kommen aus dem Artikel — so sind sie beim Bestellen schon ausgefüllt.',
    ],
  },
  {
    id: 'datenuebernahme',
    titel: 'Datenübernahme',
    zweck: 'Lieferanten, Kunden, Artikel mit Preisen und Wartungsverträge aus der bisherigen Warenwirtschaft (SelectLine) per Excel übernehmen.',
    pfade: ['/uebernahme'],
    schritte: [
      'Der Reihe nach vorgehen: 1. Lieferanten, 2. Kunden, 3. Artikel, 4. Sonderpreise, 5. Wartungsverträge.',
      'Bei den Wartungsverträgen die Hinweise lesen und nur die laufenden Verträge angehakt lassen; abgerechnet wird ab dem angezeigten ersten Monat.',
      'Excel-Datei wählen, die Vorschau prüfen und „… übernehmen" klicken.',
      'Dieselbe Datei kann nochmal übernommen werden — Vorhandenes wird erkannt und übersprungen.',
    ],
    tipps: [
      'Die alte Kundennummer steht danach in den Notizen des Kunden, die alte Artikelnummer als „Artikelnummer beim Lieferanten" am Artikel.',
    ],
  },

  // ── Kunden ─────────────────────────────────────────────────────────────────
  {
    id: 'kunden',
    titel: 'Kunden',
    zweck: 'Kundenstamm für Rechnungen, Lieferscheine und offene Posten.',
    pfade: ['/kunden'],
    stichworte: ['crm', 'rechnung', 'uid'],
    schritte: [
      '„+ Neuer Kunde": Name oder Firma, Adresse, E-Mail und bei Firmen die UID eintragen.',
      'Kundennummer: leer lassen, dann zählt die Kassa von der zuletzt eingegebenen weiter und überspringt vergebene. Oder selbst eine eintragen. Den Startwert stellst du unter Einstellungen → Nummerierungen ein.',
      'Suchen: „Suchen (Name, Firma, E-Mail, Nummer…)".',
      '„Profil →" zeigt Rechnungen, Lieferscheine und offene Posten des Kunden.',
      '„Zahlungsziel (Tage)" gilt nur für diesen Kunden; leer = Vorgabe aus Einstellungen → Rechnungslayout. „Hinweis auf jeder Rechnung" druckt einen festen Satz, z. B. bei steuerfreien EU-Rechnungen. Beides gilt für neue Rechnungen.',
      'An der Kasse ordnest du einen Kunden einer Rechnung zu (Rechnung auf Namen).',
    ],
  },
  {
    id: 'offene-posten',
    titel: 'Offene Posten',
    zweck: 'Rechnungen, die noch nicht bezahlt sind (Zielrechnungen).',
    pfade: ['/offene-posten'],
    schritte: [
      'Jede Rechnung aus einem Angebot oder Wartungsvertrag mit Kunde legt ihren offenen Posten selbst an. Mit dem Storno der Rechnung entfällt er.',
      'Suche nach Kunde oder Nummer.',
      'Zahlung erfassen: Posten auswählen („Alle offenen auswählen" bei vielen), Betrag unter „Zahlung (€)" eintragen oder „Vollständig" wählen.',
      'Mahnen: Bei einer überfälligen Rechnung „Mahnen …“ wählen. Alle überfälligen Rechnungen des Kunden kommen in einen Brief; Stufe und Datum stehen danach beim Posten.',
    ],
  },

  // ── Auswertung ─────────────────────────────────────────────────────────────
  {
    id: 'belege',
    titel: 'Belege & Storno',
    zweck: 'Die Belege jeder Kasse des Betriebs (Barkasse, Kellner-Geräte) ansehen, nachdrucken, stornieren, zurückholen und die RKSV-Spezialbelege auslösen.',
    pfade: ['/belege'],
    stichworte: ['storno', 'bon', 'rechnung', 'jahresbeleg', 'nullbeleg', 'kontrollbeleg', 'nachdruck', 'zurückholen', 'kellner'],
    schritte: [
      'Oben die Kasse wählen: jede Kasse (Barkasse, Kellner-Gerät …) hat ihre eigenen Belege und Nummern. Ohne Einstellungs-Recht siehst du nur die dir zugeordneten Kassen (Benutzerverwaltung → Kassen-Zuordnung). Vorausgewählt ist die Kasse dieses Geräts.',
      'Belege suchen: unter „Suche" Belegnummer, Betrag (z. B. 12,50) oder Kunde eingeben, dazu „Von"/„Bis" und den Kunden-Filter; „Filter zurücksetzen" zeigt wieder alle.',
      'Mit „Ältere →" und „← Neuere" blätterst du durch alle Belege der Kasse.',
      'Beleg anklicken, um Details zu sehen. „Ausgeben" druckt den Bon nach oder erzeugt die A4-Rechnung bzw. eine E-Mail.',
    ],
    abschnitte: [
      {
        titel: 'Einen Beleg stornieren',
        schritte: [
          'Den falschen Beleg öffnen und „Storno" wählen.',
          'Unter „Storno-Grund" kurz eintragen, warum.',
          'Unter „Lager" ist je Position angehakt, ob sie zurück ins Lager geht: Ware (Flasche, Dose) ja, Zubereitetes (Artikel mit Rezeptur) nein. Ein reklamiertes Schnitzel bleibt so verbraucht. Die Vorgabe stellst du beim Artikel unter „Bei Storno zurück ins Lager" ein, hier lässt sie sich je Storno ändern.',
          'Verlangt die Kassa die „Freigabe — PIN eines Berechtigten", gibt eine berechtigte Person ihre PIN ein.',
          '„Storno bestätigen". Es entsteht ein eigener Stornobeleg — der Originalbeleg wird nie gelöscht (Vorschrift).',
          'Der Stornobeleg entsteht immer auf der Kasse des Originalbelegs (deren RKSV-Kette), auch wenn du ihn an einem anderen Gerät auslöst.',
        ],
      },
      {
        titel: 'Einen Beleg zurückholen (korrigieren)',
        schritte: [
          'Beim falschen Beleg „Zurückholen" wählen.',
          'Die Kassa storniert ihn wie oben (gegebenenfalls mit Freigabe-PIN) und legt seine Positionen in den Warenkorb dieses Geräts.',
          'Im Warenkorb korrigieren und wie gewohnt neu kassieren. Bis dahin bleibt er auf diesem Gerät gespeichert, auch nach dem Neuladen; „Verwerfen" fragt nach.',
          'Belege, die mit Gutschein oder auf Kredit bezahlt wurden, lassen sich nicht zurückholen. Eine Kartenzahlung buchst du am Terminal selbst zurück.',
          'Die Positionen kommen mit Bezeichnung, Preis und Steuersatz wie gebucht zurück. Lagerstand und Küchenbons werden dabei nicht noch einmal gebucht — der Storno beim Zurückholen bucht darum auch nichts ins Lager zurück.',
        ],
      },
      {
        titel: 'RKSV-Spezialbelege',
        schritte: [
          '„Kontrollbeleg (Nullbeleg)": ein Beleg über 0 € zum Testen der Signatur.',
          'Jahresbeleg (gesetzlich Pflicht): erstellen, ausdrucken, den QR-Code mit der BMF-FinanzOnline-App prüfen und das Ergebnis auf „OK" bestätigen. Bitte so früh wie möglich im Jahr.',
        ],
      },
    ],
  },
  {
    id: 'tagesabschluss',
    titel: 'Tagesabschluss (Z-Bon)',
    zweck: 'Umsatz des Tages nach Zahlart und Steuersatz — der Kassenschluss.',
    pfade: ['/tagesabschluss'],
    stichworte: ['z-bon', 'abschluss', 'kassensturz', 'tagesumsatz'],
    schritte: [
      'Den Geschäftstag wählen (standardmäßig heute).',
      'Prüfen: Umsatz bar und mit Karte, Steueraufteilung und Anzahl der Belege.',
      '„Z-Bon drucken" druckt den Tagesabschluss (Drucker lässt sich wählen).',
      'Bargeld zählen und mit dem Barumsatz auf dem Z-Bon abgleichen. Einlagen und Entnahmen stehen im Kassenbuch.',
    ],
    tipps: [
      'Der Geschäftstag kann nach Mitternacht noch zum Vortag gehören (Einstellung „Tagesbeginn").',
      'Den Z-Bon aufheben — er gehört zu den Aufzeichnungen.',
    ],
  },
  {
    id: 'berichte',
    titel: 'Berichte',
    zweck: 'Umsätze und Verkäufe auswerten — am Bildschirm ansehen, drucken oder exportieren.',
    pfade: ['/berichte'],
    stichworte: ['umsatz', 'artikel', 'auswertung', 'pdf', 'excel', 'csv', 'statistik'],
    schritte: [
      'Oben den Bericht wählen: Übersicht, Umsatz, Zahlungsart, Warengruppe, Artikel, Tageszeit, Wochentag, Kellner, Küche, Vergleich oder Kassen.',
      'Zeitraum wählen (Heute, Gestern, Woche, Monat …) oder ein eigenes Datum eintragen, bei mehreren Kassen die Kasse(n) wählen.',
      '„Bericht laden" — die Zahlen erscheinen direkt am Bildschirm.',
      'Mit „Ansehen" öffnet sich der Bericht als Seite, mit „Bon drucken" kommt er auf den Bondrucker, „PDF", „CSV" und „Excel" speichern ihn als Datei.',
    ],
    tipps: [
      'Der Artikelbericht zählt den Hauptartikel — egal ob mit Pommes oder Kartoffelsalat, pur oder gespritzt (für Belege ab Version 0.8.63).',
      'Die Übersicht zeigt unter den Umsatzsummen auch gleich die Artikelliste.',
    ],
  },
  {
    id: 'kassenbuch',
    titel: 'Kassenbuch',
    zweck: 'Bar-Einlagen und Entnahmen aus der Kasse festhalten (z. B. Wechselgeld, Trinkgeld, Einkauf).',
    pfade: ['/kassenbuch'],
    stichworte: ['einlage', 'entnahme', 'wechselgeld'],
    schritte: [
      '„+ Neue Buchung": Art wählen (Einlage oder Entnahme), Betrag und Datum eintragen, einen Grund dazuschreiben.',
      'Den Zeitraum oben wählen (Heute, Gestern, Woche, Monat). Die Liste zeigt alle Buchungen und den Saldo.',
      'Ausdruck: auf den Thermodrucker oder als PDF.',
    ],
    tipps: ['Das Kassenbuch erscheint auch im Tagesabschluss desselben Tages.'],
  },
  {
    id: 'dashboard',
    titel: 'Dashboard',
    zweck: 'Der Tag auf einen Blick: Umsatz, Top-Artikel, offene Bons in der Küche.',
    pfade: ['/dashboard'],
    schritte: [
      '„Kassen im Überblick": Umsatz und Belege der heutigen Kassen.',
      '„Top-Artikel heute" und „Umsatz nach Tageszeit" zeigen, was gut läuft.',
      '„KDS — Offene Bons" und „Küche/Schank heute" zeigen die Zubereitung.',
      '„Geräte verbinden" zeigt die Adresse der Kassa und QR-Codes für Handys und Displays.',
    ],
    tipps: ['Erinnert die Kassa an den Jahresbeleg, bitte unter „Belege" erstellen (gesetzliche Pflicht).'],
  },

  // ── Personal ───────────────────────────────────────────────────────────────
  {
    id: 'benutzer',
    titel: 'Benutzer',
    zweck: 'Wer darf mit der Kassa arbeiten und was darf er?',
    pfade: ['/benutzer', '/keine-berechtigung'],
    stichworte: ['pin', 'berechtigung', 'rolle', 'mitarbeiter', 'passwort', 'passwort vergessen', 'zurücksetzen'],
    schritte: [
      '„+ Neuer Benutzer": Name eintragen, Rolle und Berechtigungen wählen. Ohne angehakte Berechtigung sieht die Person nach der Anmeldung nur einen Hinweis.',
      'Personal meldet sich mit einer PIN an (zweimal eingeben); Chefs können sich mit E-Mail und Passwort anmelden.',
      'Passwort leer lassen: die Kassa erzeugt ein vorläufiges und zeigt es einmal an (auf Wunsch per Mail). Bei der ersten Anmeldung legt die Person ein eigenes fest.',
      '„Passwort zurücksetzen": neues vorläufiges Passwort für jemanden, der seines vergessen hat — seine laufenden Anmeldungen enden sofort.',
      '„Kassen-Zuordnung": festlegen, an welchen Kassen der Benutzer arbeiten darf.',
    ],
    tipps: [
      'Wer einen Menüpunkt nicht sieht, hat dafür keine Berechtigung.',
      'Passwort vergessen? Auf der Anmeldeseite „Passwort vergessen?" — die Kassa schickt einen Link, der 30 Minuten gilt (nur wenn der Mailversand eingerichtet ist).',
      'Eigenes Passwort ändern: oben rechts auf den eigenen Namen tippen.',
    ],
  },
  {
    id: 'zeiterfassung',
    titel: 'Zeiterfassung',
    zweck: 'Wer wann gearbeitet hat — Ein- und Ausstempeln und Stundenübersicht.',
    pfade: ['/zeiterfassung'],
    schritte: [
      'Die Übersicht zeigt, wer gerade eingestempelt ist, und die Einträge der Woche.',
      '„+ Manuell anlegen": einen Eintrag nachtragen (Mitarbeiter, Beginn, Ende, Pause in Minuten).',
      'Schichten über Mitternacht zählen zum Tag, an dem sie begonnen haben.',
    ],
  },
  {
    id: 'dienstplan',
    titel: 'Dienstplan',
    zweck: 'Schichten planen.',
    pfade: ['/dienstplan'],
    schritte: [
      'Mitarbeiter wählen, „Schicht hinzufügen" und Zeiten eintragen (optional Position und Notiz).',
      'Schichten lassen sich über „Löschen" wieder entfernen.',
    ],
  },

  // ── Einstellungen ──────────────────────────────────────────────────────────
  {
    id: 'einstellungen',
    titel: 'Einstellungen',
    zweck: 'Kassen, Drucker, Belege, Geräte und Systemeinstellungen.',
    pfade: ['/einstellungen'],
    stichworte: ['drucker', 'ip', 'kasse anlegen', 'geräte', 'qr', 'update', 'sicherung', 'bonierdrucker'],
    schritte: [
      'Oben gibt es die Bereiche: „Kassen & Drucker", „Geräte", „Beleg & Layout", „RKSV", „Gastro", „SB-Terminal" (wenn aktiv) und „System".',
    ],
    abschnitte: [
      {
        titel: 'Kassen & Drucker',
        schritte: [
          'Einen Drucker einrichten: „+ weiteren Drucker einrichten", Name, IP-Adresse und Port (meist 9100) eintragen. Als Anhaltspunkt zeigt die Kassa die Adresse des Kassen-PCs — der Drucker beginnt meist mit denselben drei Zahlen.',
          'IP-Adresse unbekannt? „Drucker im Netz suchen" (nur Admins) durchsucht das Netz der Kassa (z. B. 192.168.1.0/24) und zeigt die gefundenen Drucker samt Modell; „Einrichten" übernimmt Adresse und Port. Gedruckt wird dabei nichts.',
          '„Testdruck" prüft, ob der Drucker antwortet.',
          'In der Tabelle „Kassen" legst du je Kasse Startseite, Belegausgabe, Rechnungsdrucker und Bonierdrucker fest.',
          '„Optionen im Direktverkauf": ob an dieser Kasse nach Optionen gefragt wird.',
          '„Warengruppen-Verteilung": welche Warengruppen an welcher Kasse erscheinen. Dort lassen sich auch Warengruppen und Artikel importieren/exportieren.',
        ],
      },
      {
        titel: 'Geräte',
        schritte: [
          'QR-Codes für Kellner-Handys, Küchen-Bildschirm (KDS), Kundendisplay und Gast-Bestellung. Handy scannen, fertig.',
          'Nur wenn die Kassa im Internet läuft: „Freigegebene Geräte". Jedes neue Gerät braucht einmal einen Code — Name eingeben, „Code erzeugen", am neuen Gerät anmelden und den Code eintippen. Ist ein Gerät weg, hier „Sperren": Es ist sofort abgemeldet.',
        ],
      },
      {
        titel: 'System',
        schritte: [
          'Zeigt die installierte Version. Gibt es eine neuere, erscheint „Neu laden" bzw. „Jetzt aktualisieren".',
          'Aktualisieren darf jeder Admin. Die Datenbank-Sicherungen (sie enthalten die Daten aller Mandanten), die Systemwerte und „Weiteren Mandanten anlegen" sieht und darf nur der Betreiber der Kassa — der erste Admin der Installation. In der Benutzerverwaltung trägt er ein „Betreiber"-Schild. Alle anderen Admins sehen dort nur ihren eigenen Betrieb (Drucker, Mandant übertragen).',
          'Serviceportal (nur Betreiber): Zeigt, ob diese Kassa ihren technischen Zustand (Erreichbarkeit, Version, Sicherungen, Geräte, Serverfehler — nie Umsätze oder Belege) an das Serviceportal meldet, und wann der letzte Kontakt war. Eingeschaltet wird es in der .env der Box mit PORTAL_URL und PORTAL_TOKEN.',
          'Dieselbe E-Mail-Adresse darf in mehreren Betrieben vorkommen (z. B. wenn du mehrere Betriebe führst). Bei der Anmeldung erkennt die Kassa den Betrieb am Passwort. Hast du in mehreren Betrieben dasselbe Passwort, fragt sie nach, wo du dich anmelden möchtest. Innerhalb eines Betriebs bleibt die E-Mail eindeutig.',
        ],
      },
    ],
    tipps: ['Änderungen wirken sofort, ein Speichern-Knopf ist meist nicht nötig.'],
  },
  {
    id: 'pos-konfiguration',
    titel: 'POS-Konfiguration',
    zweck: 'Aussehen und Verhalten der Kasse: Zahlungsarten, Raster, Favoriten, Kellner-App.',
    pfade: ['/pos-konfiguration'],
    stichworte: ['favoriten', 'raster', 'zahlungsarten', 'startseite'],
    schritte: [
      'Oben die Kasse wählen, die du einstellen willst.',
      'Zahlungsarten erlauben oder sperren, Anzahl der Artikel je Zeile und Artikelbilder festlegen.',
      'Favoriten und die Anordnung der Artikel je Warengruppe einstellen.',
      'Kellner-App: Betriebsart (Tische oder Theke), Tischauswahl und Favoriten-Reiter.',
    ],
  },
  {
    id: 'module',
    titel: 'Module',
    zweck: 'Zusatzfunktionen ein- und ausschalten und Gänge einstellen.',
    pfade: ['/module'],
    schritte: [
      'Hier siehst du die Module des Betriebs (z. B. Gastro, Angebote, Reservierungen, Tickets, Zeiterfassung).',
      'Bei Gängen die „Anzahl Gänge" und die „Umrüstzeit" einstellen.',
    ],
  },
  {
    id: 'dep-export',
    titel: 'DEP-Export',
    zweck: 'Datenerfassungsprotokoll für die Finanzprüfung (gesetzliche Aufzeichnungen).',
    pfade: ['/dep-export'],
    stichworte: ['finanzamt', 'rksv', 'dep', 'sicherung'],
    schritte: [
      'Die Kasse wählen. Ohne Zeitraum werden alle Belege der Kasse exportiert; mit „Zeitraum (optional)" eingrenzen.',
      'Format wählen (z. B. „Lesbar + strukturiert") und herunterladen.',
      'Frühere Sicherungen stehen in der Liste darunter.',
    ],
    tipps: ['Die Aufzeichnungen sind 7 Jahre aufzubewahren.'],
  },
  {
    id: 'bmd-export',
    titel: 'Buchhaltungs-Export (BMD)',
    zweck: 'Belege im BMD-NTCS-CSV-Format für die Buchhaltung.',
    pfade: ['/bmd-export'],
    stichworte: ['buchhaltung', 'datev', 'steuerberater'],
    schritte: [
      'Zeitraum wählen und exportieren.',
      'Die Konten (z. B. Bar → 2000, Karte → 2600) vorher mit der Buchhaltung abstimmen.',
      'Rechnungen aus Angeboten und Wartungsverträgen (SR-…) kommen mit, solange der Haken gesetzt ist — sie buchen gegen 2001 (Forderungen). Stornorechnungen (ST-…) stehen negativ am Tag des Stornos.',
    ],
  },
  {
    id: 'werbefolien',
    titel: 'Werbefolien',
    zweck: 'Bilder, die das Kundendisplay zeigt, wenn nicht kassiert wird.',
    pfade: ['/werbefolien'],
    schritte: [
      '„Folie hinzufügen": Bild wählen (JPEG, PNG, WebP), optional Titel und Anzeigedauer in Sekunden.',
      'Folien lassen sich mit „Löschen" wieder entfernen.',
    ],
  },
  {
    id: 'finanzpruefung',
    titel: 'Finanzprüfungs-Modus',
    zweck: 'Dem Prüfer einen zeitlich begrenzten Lesezugang geben.',
    pfade: ['/finanzpruefung'],
    stichworte: ['prüfer', 'betriebsprüfung'],
    schritte: [
      '„Neuen Prüfer-Link erstellen": Gültigkeitsdauer und Beschreibung wählen, „Prüfer-Link erstellen".',
      'Den Link dem Prüfer geben. Er sieht die Belege, kann aber nichts ändern.',
      'Mit „Öffnen →" siehst du, was der Prüfer sieht.',
    ],
  },
]
