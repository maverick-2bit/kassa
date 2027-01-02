/**
 * @kassa/shared – Geteilte Typen und Zod-Schemas
 *
 * Wird von Backend (Validierung der API-Eingaben) und Frontend (Formular-Validierung)
 * gemeinsam verwendet. Single source of truth.
 */

// Lieferanten
export {
  LieferantSchema,
  LieferantInputSchema,
  LieferantUpdateSchema,
} from './schemas/lieferant.js'
export type {
  Lieferant,
  LieferantInput,
  LieferantUpdate,
} from './schemas/lieferant.js'

// Preislisten (Sonderpreise je Kunde)
export {
  PreislisteSchema,
  PreislistePreisSchema,
  PreislisteDetailSchema,
  PreislisteInputSchema,
  PreislisteUpdateSchema,
  PreislistePreiseSetzenSchema,
  PreislisteFuerKundeSchema,
} from './schemas/preisliste.js'
export type {
  Preisliste,
  PreislistePreis,
  PreislisteDetail,
  PreislisteInput,
  PreislisteUpdate,
  PreislistePreiseSetzen,
  PreislisteFuerKunde,
} from './schemas/preisliste.js'

// Sprachbestellung (optionales Modul): Synonyme je Artikel
export {
  SYNONYME_MAX_JE_ARTIKEL,
  SynonymTextSchema,
  ArtikelSynonymeSchema,
  ArtikelSynonymeSetzenSchema,
  SynonymKonfliktSchema,
  ArtikelSynonymeErgebnisSchema,
  SPRACHE_TEXT_MAX,
  SpracheBestellungInputSchema,
  SprachVorschlagStatusSchema,
  SprachVorschlagSchema,
  SpracheBestellungErgebnisSchema,
} from './schemas/sprache.js'
export type {
  ArtikelSynonyme,
  ArtikelSynonymeSetzen,
  SynonymKonflikt,
  ArtikelSynonymeErgebnis,
  SpracheBestellungInput,
  SprachVorschlagStatus,
  SprachVorschlag,
  SpracheBestellungErgebnis,
} from './schemas/sprache.js'

// Einkaufsbestellungen (Bestellung beim Lieferanten)
export {
  EINKAUF_BESTELLSTATUS,
  EINKAUF_BESTELLSTATUS_LABELS,
  EINKAUF_BESTELLSTATUS_UEBERGAENGE,
  EinkaufBestellstatusSchema,
  EinkaufBestellpositionSchema,
  EinkaufBestellungSchema,
  EinkaufBestellpositionInputSchema,
  EinkaufBestellungInputSchema,
  EinkaufBestellungUpdateSchema,
  EinkaufBestellungEmailSchema,
  summeBestellung,
} from './schemas/einkaufsbestellung.js'
export type {
  EinkaufBestellstatus,
  EinkaufBestellposition,
  EinkaufBestellung,
  EinkaufBestellungKurz,
  EinkaufBestellpositionInput,
  EinkaufBestellungInput,
  EinkaufBestellungUpdate,
  EinkaufBestellungEmail,
} from './schemas/einkaufsbestellung.js'

// Bestellvorschlag aus dem Verbrauch
export {
  BESTELLVORSCHLAG_STANDARD_TAGE,
  BestellvorschlagQuerySchema,
  BestellvorschlagZeileSchema,
  BestellvorschlagSchema,
  berechneVorschlag,
} from './schemas/bestellvorschlag.js'
export type { BestellvorschlagQuery, BestellvorschlagZeile, Bestellvorschlag } from './schemas/bestellvorschlag.js'

// Mandanten-Module + Stammdaten
export {
  MandantModulSchema,
  MANDANT_MODUL_LABELS,
  MANDANT_MODUL_BESCHREIBUNGEN,
  MandantModuleSchema,
  MandantModuleUpdateSchema,
  MandantStammdatenSchema,
  MandantStammdatenUpdateSchema,
  normalisiereIban,
  istGueltigeIban,
  formatiereIban,
  MandantFreigabenSchema,
  MandantFreigabenUpdateSchema,
  MandantPinLaengeSchema,
  MandantPinLaengeUpdateSchema,
  KasseBezeichnungUpdateSchema,
} from './schemas/mandant.js'
export type {
  MandantModul,
  MandantModule,
  MandantModuleUpdate,
  MandantStammdaten,
  MandantStammdatenUpdate,
  Nummernkreise,
  MandantFreigaben,
  MandantFreigabenUpdate,
  MandantPinLaenge,
  MandantPinLaengeUpdate,
  KasseBezeichnungUpdate,
} from './schemas/mandant.js'

// Auth
export {
  LoginInputSchema,
  LoginAuswahlSchema,
  PinLoginInputSchema,
  LoginResponseSchema,
  UserSchema,
  UserCreateInputSchema,
  UserUpdateInputSchema,
  RolleSchema,
  ROLLE_LABELS,
  BerechtigungSchema,
  ALLE_BERECHTIGUNGEN,
  BERECHTIGUNG_LABELS,
  AdminUserInputSchema,
  PinLaengeSchema,
  PinSchema,
  PinInfoSchema,
  GeraetTokenSchema,
  PIN_GESPERRT_CODE,
  PIN_LAENGE_CODE,
  ErstPasswortSchema,
  UserAngelegtSchema,
  PasswortZuruecksetzenInputSchema,
  KASSA_PASSWORT_MIN_LAENGE,
  NeuesPasswortSchema,
  PASSWORT_AENDERN_CODE,
  PasswortVergessenInputSchema,
  PasswortVergessenAntwortSchema,
  PASSWORT_LINK_MINUTEN,
  PasswortNeuInputSchema,
  PasswortAendernInputSchema,
  PasswortAendernAntwortSchema,
} from './schemas/auth.js'
export type {
  LoginInput,
  LoginAuswahl,
  PinLoginInput,
  LoginResponse,
  User,
  Rolle,
  Berechtigung,
  UserCreateInput,
  UserUpdateInput,
  AdminUserInput,
  PinLaenge,
  PinInfo,
  ErstPasswort,
  UserAngelegt,
  PasswortZuruecksetzenInput,
  PasswortVergessenInput,
  PasswortVergessenAntwort,
  PasswortNeuInput,
  PasswortAendernInput,
  PasswortAendernAntwort,
} from './schemas/auth.js'

// Setup
export {
  SetupModuleSchema,
  SignaturWahlSchema,
  SIGNATUR_WEG_LABELS,
  loeseSignaturAuf,
  SetupInputSchema,
  SetupResponseSchema,
  EinrichtungsSchrittSchema,
  FinanzOnlineCredentialsSchema,
  WeitereKasseInputSchema,
  WeitereKasseResponseSchema,
  KasseListeItemSchema,
} from './schemas/setup.js'

export type {
  SetupModule,
  SetupInput,
  SignaturWahl,
  SetupResponse,
  EinrichtungsSchrittDto,
  FinanzOnlineCredentialsInput,
  WeitereKasseInput,
  WeitereKasseResponse,
  KasseListeItem,
} from './schemas/setup.js'

// Artikel
export {
  ArtikelSchema,
  ArtikelInputSchema,
  EanEingabeSchema,
  ArtikelUpdateSchema,
  ArtikelBestandteilSchema,
  ArtikelBestandteilInputSchema,
  MwStSatzSchema,
  MWST_LABELS,
  MWST_PROZENT_SATZ,
} from './schemas/artikel.js'
export type {
  Artikel,
  ArtikelInput,
  ArtikelUpdate,
  ArtikelBestandteil,
  MwStSatz,
} from './schemas/artikel.js'

// Modifikatoren
export {
  ModifikatorSchema,
  ModifikatorGruppeSchema,
  ModifikatorGruppeTypSchema,
  ModifikatorGruppeErstellenSchema,
  ModifikatorGruppeAktualisierenSchema,
  ModifikatorErstellenSchema,
  ModifikatorAktualisierenSchema,
  ModifikatorAuswahlSchema,
  ArtikelGruppenZuweisungSchema,
  OptionenImportSchema,
  OptionenImportEintragSchema,
  VariantenAufloesenSchema,
} from './schemas/modifikator.js'
export type {
  Modifikator,
  ModifikatorGruppe,
  ModifikatorGruppeTyp,
  ModifikatorGruppeErstellen,
  ModifikatorGruppeAktualisieren,
  ModifikatorErstellen,
  ModifikatorAktualisieren,
  ModifikatorAuswahl,
  ArtikelGruppenZuweisung,
  OptionenImport,
  OptionenImportEintrag,
  OptionenImportErgebnis,
  VarianteErledigt,
  VariantenAufloesen,
  VariantenAufloesenErgebnis,
} from './schemas/modifikator.js'

// Kategorie
export {
  KategorieSchema,
  KategorieInputSchema,
  KategorieUpdateSchema,
  KategorieFarbeSchema,
  KategorieFarbeNameSchema,
  HexFarbeSchema,
  KATEGORIE_FARBE_LABELS,
  KATEGORIE_FARBE_HEX,
  KATEGORIE_MAX_TIEFE,
  farbeZuHex,
} from './schemas/kategorie.js'
export type {
  Kategorie,
  KategorieInput,
  KategorieUpdate,
  KategorieFarbe,
  KategorieFarbeName,
} from './schemas/kategorie.js'

// Layout-Import (Gruppenbaum + Raster + Farben + Favoriten aus JSON)
export {
  LayoutArtikelSchema,
  LayoutOptionsgruppeSchema,
  LayoutGruppeSchema,
  LayoutFavoritSchema,
  LayoutImportSchema,
  layoutGroesse,
} from './schemas/layout-import.js'
export type {
  LayoutArtikel,
  LayoutOptionsgruppe,
  LayoutGruppe,
  LayoutFavorit,
  LayoutImport,
  LayoutExport,
  LayoutBericht,
  LayoutImportOptionen,
} from './schemas/layout-import.js'

// Geräte-seitige UUID (auch ohne HTTPS), z. B. als Bestell-ID beim Bonieren
export { neueUuid } from './uuid.js'

// Warengruppen-Baum: Reihenfolge, Pfade, Anzeige-Namen, Sichtbarkeit je Kasse
export {
  wurzelgruppen,
  untergruppenVon,
  geschwisterVon,
  nachkommenIds,
  pfadIds,
  wurzelIdVon,
  sichtbarkeitsMengen,
  istErreichbar,
  artikelErlaubt,
  sichtbareGruppenFlach,
  baumFlach,
  KATEGORIE_PFAD_TRENNER,
  kategoriePfadNamen,
  kategoriePfad,
  kategorieAnzeigeNamen,
  kategorieAnzeigeName,
  normalisiereKategoriePfad,
  kategoriePfadNormalisiert,
  loeseKategorieAuf,
  kategorieSchluessel,
  wirksamesKategorieRouting,
  wirksamesArtikelRouting,
  hatBonRouting,
} from './kategorie-baum.js'
export type {
  KategorieKnoten,
  KategorieBenannt,
  KategorieSortierbar,
  KategorieAufloesung,
  SichtbarkeitsMengen,
  KategorieRouting,
  KasseRoutingAusnahme,
} from './kategorie-baum.js'

// Start-Reiter der Artikelwahl (Kasse, Tisch, Kellner-App): eine Definition für alle
export {
  FAVORITEN_TAB_ID,
  SONSTIGE_TAB_ID,
  reiterGueltig,
  einzigeWarengruppe,
  startReiter,
} from './start-reiter.js'
export type { ReiterLage, StartEinstellung } from './start-reiter.js'

// Wischen zwischen den Warengruppen-Reitern (Kasse, Tisch, Kellner-App)
export { swipeRichtung, nachbarReiter, SWIPE_MIN_PX } from './swipe.js'
export type { SwipePunkt, SwipeRichtung } from './swipe.js'

// Optionen-Dialog: Auswahl → Positionen (optional je Auswahl ein eigener Artikel)
export { baueAuswahlPositionen, auswahlGueltig, gruppenSumme } from './optionen-auswahl.js'
export type { AuswahlPosition, OptionenMengen } from './optionen-auswahl.js'

// Hilfe-Fenster der Apps: Themen, Zuordnung zur Adresse, Suche
export { findeHilfe, passtPfad, suchHilfe } from './hilfe.js'
export type { HilfeAbschnitt, HilfeThema } from './hilfe.js'

// Optionen-/Varianten-Abfrage im Direktverkauf (Artikel → Warengruppe → Kasse)
export { fragtNachOptionen, warengruppenWahl } from './optionen-abfrage.js'
export type { OptionenAbfrageLage, OptionenAbfrageWahl } from './optionen-abfrage.js'

// Bepreiste Varianten: Artikel, deren Preis an der Option hängt (Bier 0,00 + „0,5l" +5,00)
export {
  findeBepreisteVarianten, istAkut, planeVariantenArtikel,
  ursprungDeaktivieren, variantenBezeichnung, variantenPreisCent,
} from './bepreiste-varianten.js'
export type {
  BepreisteOption, BetroffeneGruppe, BetroffenerArtikel, VariantenArtikel,
  VariantenGruppe, VariantenKasse, VariantenKategorie, VariantenPlanEintrag,
} from './bepreiste-varianten.js'

// EAN/GTIN als Artikelkennzeichnung (Prüfziffer, Vergleichsschlüssel)
export { EAN_LAENGEN, eanFehler, eanPruefziffer, eanSchluessel, istGueltigeEan } from './ean.js'

// Raster-Platzierung (Untergruppen-Kacheln, Slots, Leerfelder)
export { baueRaster, baueKassenRaster, loeseAnordnungAuf, ausgeblendeteArtikelIds, kompakteArtikelListe, RASTER_MAX_SLOT } from './raster.js'
export type { RasterZelle, RasterArtikel, RasterArtikelMitId, RasterAnordnung, KassenAnordnungEintrag } from './raster.js'

// Artikel-Anordnung je Kasse + Warengruppe (eigenes Kachel-Raster; sonst gilt der Standard)
export {
  KASSEN_LAYOUT_MAX_POSITION,
  KASSEN_LAYOUT_MAX_EINTRAEGE,
  STANDARD_RASTER_MAX_POSITION,
  KasseArtikelLayoutEintragSchema,
  KasseArtikelLayoutSchema,
  KasseArtikelLayoutUpdateSchema,
  StandardRasterEintragSchema,
  StandardRasterUpdateSchema,
} from './schemas/artikel-layout.js'
export type {
  KasseArtikelLayoutEintrag,
  KasseArtikelLayout,
  KasseArtikelLayoutUpdate,
  StandardRasterEintrag,
  StandardRasterUpdate,
} from './schemas/artikel-layout.js'

// Stationen + Bonierung
export {
  StationSchema,
  STATION_LABELS,
  ALLE_STATIONEN,
} from './schemas/station.js'
export type { Station } from './schemas/station.js'

export {
  BonierungInputSchema,
  BonierungErgebnisSchema,
  BonierungPositionSchema,
  bonierFehlschlaege,
  bonierUmleitungen,
  bonRueckmeldung,
  bonStand,
  bonProblemTitel,
  BonProblemQuelleSchema,
  vereinigeUmleitungen,
} from './schemas/bonierung.js'
export type {
  BonierungInput,
  BonierungErgebnis,
  BonierZielFehler,
  BonierUmleitung,
  BonRueckmeldung,
  BonProblem,
  BonProblemQuelle,
} from './schemas/bonierung.js'

// ZVT-Kartenterminal
export {
  ZvtConfigSchema,
  ZvtConfigUpdateSchema,
  ZvtJobStatusSchema,
  ZvtErgebnisSchema,
  ZvtJobSchema,
  ZvtZahlungInputSchema,
} from './schemas/zvt.js'
export type {
  ZvtConfig,
  ZvtConfigUpdate,
  ZvtJobStatus,
  ZvtErgebnis,
  ZvtJob,
  ZvtZahlungInput,
} from './schemas/zvt.js'

// Tisch-Tab
export {
  TabPositionSchema,
  TabEreignisSchema,
  TischTabErstellenInputSchema,
  TischTabPositionenUpdateSchema,
  TischTabUmbuchenInputSchema,
  TischTabUmbenennenInputSchema,
  TischTabSplittenInputSchema,
  TischTabZusammenfuehrenInputSchema,
  TischTabVerschiebenInputSchema,
  TischTabBezahlenInputSchema,
  TischTabResponseSchema,
} from './schemas/tisch-tab.js'
export type {
  TabPosition,
  TabEreignis,
  TischTabErstellenInput,
  TischTabPositionenUpdate,
  TischTabUmbuchenInput,
  TischTabUmbenennenInput,
  TischTabSplittenInput,
  TischTabZusammenfuehrenInput,
  TischTabVerschiebenInput,
  TischTabBezahlenInput,
  TischTabResponse,
} from './schemas/tisch-tab.js'

// Bonierdrucker + POS-Konfiguration
export {
  BonierdruckerSchema,
  BonierdruckerInputSchema,
  BonierdruckerUpdateSchema,
  PosKonfigSchema,
  PosKonfigUpdateSchema,
  StartseitenEnum,
  BelegModusEnum,
  GastModusEnum,
  KellnerTischwahlEnum,
  KellnerModusEnum,
  KasseFavoritEintragSchema,
  KasseFavoritenUpdateSchema,
  ReihenfolgeUpdateSchema,
  FavoritenReihenfolgeUpdateSchema,
} from './schemas/bonierdrucker.js'
export type {
  Bonierdrucker,
  BonierdruckerInput,
  BonierdruckerUpdate,
  PosKonfig,
  PosKonfigUpdate,
  Startseite,
  BelegModus,
  GastModus,
  KellnerTischwahl,
  KellnerModus,
  KasseFavoritEintrag,
  KasseFavoritenUpdate,
  ReihenfolgeUpdate,
  FavoritenReihenfolgeUpdate,
} from './schemas/bonierdrucker.js'

// Einrichtungs-Übersicht (Kassen, Drucker, Warengruppen, KDS) + Kassen-Ausnahmen beim Bon-Routing
export {
  RoutingAusnahmeSchema,
  EinrichtungKasseSchema,
  EinrichtungSchema,
  RoutingAenderungSchema,
  RoutingAenderungenSchema,
  EinrichtungKopierenSchema,
} from './schemas/einrichtung.js'
export type {
  RoutingAusnahme,
  EinrichtungKasse,
  Einrichtung,
  RoutingAenderung,
  RoutingAenderungen,
  EinrichtungKopieren,
} from './schemas/einrichtung.js'

// Bondrucker-Bibliothek (mandantenweiter Pool)
export {
  DruckerPoolSchema,
  DruckerPoolInputSchema,
  DruckerPoolUpdateSchema,
} from './schemas/drucker-pool.js'
export type {
  DruckerPool,
  DruckerPoolInput,
  DruckerPoolUpdate,
} from './schemas/drucker-pool.js'

// Lagerstand (Wareneingang / Inventur)
export {
  LagerstandEintragSchema,
  LagerstandBulkInputSchema,
} from './schemas/lagerstand.js'
export type {
  LagerstandEintrag,
  LagerstandBulkInput,
} from './schemas/lagerstand.js'

// Inventur (dokumentierte Bestandsaufnahme)
export {
  InventurStatusEnum,
  InventurAnlageSchema,
  InventurZaehlSchema,
} from './schemas/inventur.js'
export type {
  InventurStatus,
  InventurAnlage,
  InventurZaehl,
} from './schemas/inventur.js'

// RKSV-Signatur-Selbsttest
export {
  SelbsttestStatusEnum,
  SelbsttestBelegDetailSchema,
  SignaturSelbsttestErgebnisSchema,
} from './schemas/rksv-selbsttest.js'
export type {
  SelbsttestStatus,
  SelbsttestBelegDetail,
  SignaturSelbsttestErgebnis,
} from './schemas/rksv-selbsttest.js'

// Allergene (Buchstabencodes A–R)
export { ALLERGEN_LABELS, ALLERGEN_CODES, parseAllergene, allergeneAnzeige, allergeneBeschreibung } from './allergene.js'
export type { AllergenCode, AllergenParse } from './allergene.js'

// Bericht
export {
  BerichtFilterSchema,
  BerichtGruppierungSchema,
  BerichtZeileSchema,
  BerichtGesamtSchema,
  BerichtRechnungenSchema,
  RechnungsBuchungSchema,
  BerichtResponseSchema,
  ArtikelBerichtFilterSchema,
  ArtikelBerichtZeileSchema,
  ArtikelBerichtResponseSchema,
  WarengruppeBerichtFilterSchema,
  WarengruppeBerichtZeileSchema,
  WarengruppeBerichtResponseSchema,
  StundenBerichtFilterSchema,
  StundenBerichtZeileSchema,
  StundenBerichtResponseSchema,
  KellnerBerichtFilterSchema,
  KellnerBerichtZeileSchema,
  KellnerBerichtResponseSchema,
  BuchungsjournalFilterSchema,
  KassenVergleichFilterSchema,
  KassenVergleichZeileSchema,
  KassenVergleichResponseSchema,
  KuechenBerichtFilterSchema,
  KuechenBerichtStationZeileSchema,
  KuechenBerichtArtikelZeileSchema,
  KuechenBerichtStundenZeileSchema,
  KuechenBerichtVerlaufZeileSchema,
  KuechenBerichtResponseSchema,
  BerichtDruckInputSchema,
} from './schemas/bericht.js'
export type {
  BerichtFilter,
  BerichtGruppierung,
  BerichtZeile,
  BerichtGesamt,
  BerichtResponse,
  BerichtRechnungen,
  RechnungsBuchung,
  ArtikelBerichtFilter,
  ArtikelBerichtZeile,
  ArtikelBerichtResponse,
  WarengruppeBerichtZeile,
  WarengruppeBerichtResponse,
  StundenBerichtFilter,
  StundenBerichtZeile,
  StundenBerichtResponse,
  KellnerBerichtFilter,
  KellnerBerichtZeile,
  KellnerBerichtResponse,
  BuchungsjournalFilter,
  KassenVergleichFilter,
  KassenVergleichZeile,
  KassenVergleichResponse,
  KuechenBerichtFilter,
  KuechenBerichtStationZeile,
  KuechenBerichtArtikelZeile,
  KuechenBerichtStundenZeile,
  KuechenBerichtVerlaufZeile,
  KuechenBerichtResponse,
  BerichtDruckInput,
} from './schemas/bericht.js'

// Geschäftstag: frei verschiebbarer Tagesbeginn je Mandant (Rechenkern + API-Schemas)
export {
  STANDARD_TAGESBEGINN,
  addTage,
  beginnFuer,
  beginnStunde,
  dauerStunden,
  geschaeftstagText,
  geschaeftstagVon,
  heuteGeschaeftstag,
  heuteKalendertagWien,
  istKalenderDatum,
  istKalendertag,
  istStandardRegel,
  istTagesbeginn,
  normalisiereRegel,
  stundenAchse,
  tagesBeginnZeitpunkt,
  tagesGrenzen,
  uebergangsVorschau,
  wienerZeit,
  wienerZeitpunkt,
} from './geschaeftstag.js'
export type {
  TagesbeginnEintrag,
  TagesRegel,
  UebergangsVorschau,
  WienerZeit,
} from './geschaeftstag.js'
export {
  TagesbeginnDatumSchema,
  TagesbeginnUhrzeitSchema,
  TagesbeginnEintragSchema,
  TagesbeginnInputSchema,
  TagesbeginnZeileSchema,
  TagesbeginnStandSchema,
} from './schemas/geschaeftstag.js'
export type {
  TagesbeginnInput,
  TagesbeginnZeile,
  TagesbeginnStand,
} from './schemas/geschaeftstag.js'

// Tagesabschluss
export {
  TagesabschlussSchema,
  TagesabschlussQuerySchema,
  TagesabschlussDruckenSchema,
  MwStZeileSchema,
} from './schemas/tagesabschluss.js'
export type {
  Tagesabschluss,
  TagesabschlussQuery,
  TagesabschlussDrucken,
  MwStZeile,
} from './schemas/tagesabschluss.js'

// Tischplan
export {
  TischplanFormSchema,
  TischplanFarbeSchema,
  TischplanElementSchema,
  TischplanElementErstellenSchema,
  TischplanElementAktualisierenSchema,
  TischplanBereichSchema,
  TischplanBereichErstellenSchema,
  TischplanBereichAktualisierenSchema,
  TISCHPLAN_FORM_LABELS,
  TISCHPLAN_FARBE_LABELS,
} from './schemas/tischplan.js'
export type {
  TischplanForm,
  TischplanFarbe,
  TischplanElement,
  TischplanElementErstellen,
  TischplanElementAktualisieren,
  TischplanBereich,
  TischplanBereichErstellen,
  TischplanBereichAktualisieren,
} from './schemas/tischplan.js'

// SSE-Events
export {
  BonierbonEventSchema,
  NeueBestellungEventSchema,
  LagerstandWarnungEventSchema,
  KdsNachrichtEventSchema,
  GastBestellungEventSchema,
  NeueReservierungEventSchema,
  ZahlungAngefordertEventSchema,
  SbBestellungEventSchema,
  BonProblemeEventSchema,
  KasseEventSchema,
} from './schemas/events.js'
export type {
  BonierbonEvent,
  NeueBestellungEvent,
  LagerstandWarnungEvent,
  KdsNachrichtEvent,
  GastBestellungEvent,
  NeueReservierungEvent,
  ZahlungAngefordertEvent,
  SbBestellungEvent,
  BonProblemeEvent,
  KasseEvent,
} from './schemas/events.js'

// Rechnung als druckfertiges A4-HTML (Frontend + KDS)
export {
  MWST_SAETZE,
  formatMwstProzent,
  centZuEuro,
  formatDatumDe,
  esc,
  generiereBaseCss,
  berechneSteueraufteilung,
  berechneSteueraufteilungVonPositionen,
  generiereRechnungHtml,
} from './rechnung-html.js'
export type {
  RechnungMandantInfo,
  SteuerZeile,
} from './rechnung-html.js'

// Signaturerstellungseinheit (SEE)
export {
  SeeTypSchema,
  SEE_TYP_LABELS,
  KartePinSchema,
  SeeConfigSchema,
  SeeConfigUpdateSchema,
  KartenbrueckeStatusSchema,
  SeeTestErgebnisSchema,
  FiskalisierungVorpruefungSchema,
  ATRUST_ABNAHME_URL,
  ATRUST_ADRESSE_FEHLER,
  ATRUST_ERLAUBTE_HOSTS,
  ATRUST_PRODUKTION_URL,
  istErlaubteAtrustBasisUrl,
} from './schemas/see.js'
export type {
  SeeTyp,
  SeeConfig,
  SeeConfigUpdate,
  KartenbrueckeStatus,
  SeeTestErgebnis,
  FiskalisierungVorpruefung,
} from './schemas/see.js'

// SB-Terminal (Kiosk + Abholmonitor)
export {
  SbBestellungStatusSchema,
  SB_STATUS_LABELS,
  SbPositionSchema,
  SbBestellungSchema,
  formatSbNummer,
  TerminalBestellungInputSchema,
  TerminalArtikelSchema,
  TerminalSortimentSchema,
  TerminalBestellungStatusSchema,
  AbholungEintragSchema,
  AbholungEventSchema,
} from './schemas/sb-terminal.js'
export type {
  SbBestellungStatus,
  SbPosition,
  SbBestellung,
  TerminalBestellungInput,
  TerminalArtikel,
  TerminalSortiment,
  TerminalBestellungStatus,
  AbholungEintrag,
  AbholungEvent,
} from './schemas/sb-terminal.js'

// Kunde (CRM)
export {
  KundeInputSchema,
  KundeUpdateSchema,
  KundeSchema,
  KundeSnapshotSchema,
  KundeBelegVorschauSchema,
  KundeSuchfilterSchema,
  kundeBezeichnung,
} from './schemas/kunde.js'
export type {
  KundeInput,
  KundeUpdate,
  Kunde,
  KundeSnapshot,
  KundeBelegVorschau,
  KundeSuchfilter,
} from './schemas/kunde.js'

// Lieferschein + Sammelrechnung
export {
  LiferscheinStatusSchema,
  LIEFERSCHEIN_STATUS_LABELS,
  LiferscheinInputSchema,
  LiferscheinUpdateSchema,
  LiferscheinResponseSchema,
  SerialZuweisungSchema,
  LieferMengeSchema,
  SammelrechnungInputSchema,
  RechnungsdatumAendernSchema,
  DATUM_WARNUNG_CODE,
  SammelrechnungResponseSchema,
  SammelrechnungStornoSchema,
  SammelrechnungKorrekturSchema,
  SammelrechnungFreigabeSchema,
} from './schemas/lieferschein.js'
export type {
  LiferscheinStatus,
  LiferscheinInput,
  LiferscheinUpdate,
  LiferscheinInhalt,
  LiferscheinResponse,
  SerialZuweisung,
  LieferMenge,
  SammelrechnungInput,
  RechnungsdatumAendern,
  DatumAenderung,
  SammelrechnungResponse,
  SammelrechnungStorno,
  SammelrechnungKorrektur,
  SammelrechnungFreigabe,
  SammelrechnungFreigabeErgebnis,
} from './schemas/lieferschein.js'

// Serviceportal: Meldung der Box
export {
  PortalBackupSchema,
  PortalDruckerSchema,
  PortalKasseSchema,
  PortalBetriebSchema,
  PortalKassaBenutzerSchema,
  PortalKassaGeraetSchema,
  PortalFehlerSchema,
  PortalMeldungSchema,
  PortalStatusSchema,
} from './schemas/portal.js'
export type { PortalFehler, PortalKassaBenutzer, PortalKassaGeraet, PortalMeldung, PortalStatus } from './schemas/portal.js'

// Serviceportal: Verwaltungs-API (Betriebe, Boxen, Übersicht, Anmeldung)
export {
  PORTAL_MODULE,
  PortalModulSchema,
  PORTAL_MODUL_LABELS,
  BoxStatusSchema,
  BOX_STATUS_LABELS,
  BoxGrundSchema,
  BoxKurzSchema,
  BetriebUebersichtSchema,
  UebersichtSchema,
  PortalFehlerSammlungSchema,
  BoxDetailSchema,
  BetriebAnlegenSchema,
  BetriebAktualisierenSchema,
  BoxAnlegenSchema,
  BoxAktualisierenSchema,
  BoxMitTokenSchema,
  PASSWORT_MIN_LAENGE,
  PortalAnmeldenSchema,
  PortalBenutzerSchema,
  PortalAnmeldeAntwortSchema,
  TotpEinrichtenAntwortSchema,
  TotpBestaetigenSchema,
  AlarmStufeSchema,
  AlarmSchema,
  AlarmKanaeleSchema,
  AlarmeAntwortSchema,
  AlarmTestErgebnisSchema,
} from './schemas/portal-verwaltung.js'
export type {
  PortalModul,
  BoxStatus,
  BoxGrund,
  BoxKurz,
  BetriebUebersicht,
  Uebersicht,
  PortalFehlerSammlung,
  BoxDetail,
  BetriebAnlegen,
  BetriebAktualisieren,
  BoxAnlegen,
  BoxAktualisieren,
  BoxMitToken,
  PortalAnmelden,
  PortalBenutzer,
  PortalAnmeldeAntwort,
  TotpEinrichtenAntwort,
  TotpBestaetigen,
  AlarmStufe,
  Alarm,
  AlarmKanaele,
  AlarmeAntwort,
  AlarmTestErgebnis,
} from './schemas/portal-verwaltung.js'


// Wartungsverträge
export {
  WartungsIntervallSchema,
  WARTUNGS_INTERVALL_LABELS,
  WARTUNGS_INTERVALL_MONATE,
  WartungsvertragStatusSchema,
  WARTUNGSVERTRAG_STATUS_LABELS,
  monatsIndex,
  periodeVonIndex,
  addMonate,
  ersteVertragsperiode,
  letzteVertragsperiode,
  letzterVertragsmonat,
  vertragsPerioden,
  positionFaellig,
  rechnungFaellig,
  rechnungsBlockEnde,
  WartungsPositionInputSchema,
  WartungsPositionResponseSchema,
  WartungsvertragInputSchema,
  WartungsvertragUpdateSchema,
  WartungsvertragResponseSchema,
  WartungslaufInputSchema,
  WartungslaufEintragSchema,
  WartungslaufResponseSchema,
  WartungRechnungFaelligSchema,
} from './schemas/wartungsvertrag.js'
export type {
  WartungsIntervall,
  WartungsvertragStatus,
  Laufzeit as WartungsLaufzeit,
  WartungsPositionInput,
  WartungsPositionResponse,
  WartungsvertragInput,
  WartungsvertragUpdate,
  WartungsvertragResponse,
  WartungslaufInput,
  WartungslaufEintrag,
  WartungslaufResponse,
  WartungRechnungFaellig,
} from './schemas/wartungsvertrag.js'

// Gutscheine
export {
  GutscheinStatusSchema,
  GUTSCHEIN_STATUS_LABELS,
  GutscheinBuchungTypSchema,
  GUTSCHEIN_BUCHUNG_TYP_LABELS,
  GutscheinInputSchema,
  GutscheinEinloesenSchema,
  GutscheinResponseSchema,
  GutscheinBuchungResponseSchema,
  GutscheinEinloesungResultSchema,
} from './schemas/gutschein.js'
export type {
  GutscheinStatus,
  GutscheinBuchungTyp,
  GutscheinInput,
  GutscheinEinloesen,
  GutscheinResponse,
  GutscheinBuchungResponse,
  GutscheinEinloesungResult,
} from './schemas/gutschein.js'

// Offene Posten (Kreditverkauf)
export {
  OffenerPostenStatusSchema,
  OFFENER_POSTEN_STATUS_LABELS,
  OffenerPostenInputSchema,
  OffenerPostenZahlungSchema,
  MahnungInputSchema,
  MAHNSTUFEN,
  OffenerPostenResponseSchema,
} from './schemas/offenerPosten.js'
export type {
  OffenerPostenStatus,
  OffenerPostenInput,
  OffenerPostenZahlung,
  Mahnung,
  MahnungInput,
  Zahlungseingang,
  OffenerPostenResponse,
} from './schemas/offenerPosten.js'

// Auftragsbelege: Rechenregeln, Nummern, Auftrag
export {
  runde,
  einzelpreis,
  einzelbetrag,
  istNettobeleg,
  bruttoAusNetto,
  nettoAusBrutto,
  mitPreisbasis,
  belegsumme,
  formatMenge,
  formatRabatt,
  formatBelegnummer,
  jahresnummernBereich,
  JAHRESNUMMER_AB,
} from './auftragsbeleg.js'
export type { AuftragsbelegArt, BelegnummernFormat } from './auftragsbeleg.js'
export {
  KundenauftragStatusSchema,
  KUNDENAUFTRAG_STATUS_LABELS,
  AuftragInputSchema,
  AuftragUpdateSchema,
  AuftragResponseSchema,
  BelegSucheTrefferSchema,
  SeriennummerTrefferSchema,
} from './schemas/auftrag.js'
export type {
  KundenauftragStatus,
  AuftragInput,
  AuftragUpdate,
  AuftragResponse,
  BelegSucheTreffer,
  SeriennummerTreffer,
} from './schemas/auftrag.js'

// Angebot
export {
  AngebotPositionSchema,
  AngebotInputSchema,
  AngebotStatusSchema,
  AngebotUpdateSchema,
  AngebotResponseSchema,
  ANGEBOT_STATUS_LABELS,
} from './schemas/angebot.js'
export type {
  AngebotPosition,
  AngebotInput,
  AngebotStatus,
  AngebotUpdate,
  AngebotResponse,
} from './schemas/angebot.js'

// Beleg
export {
  RabattInputSchema,
  ArtikelPositionSchema,
  FreiePositionSchema,
  BelegInputPositionSchema,
  BarzahlungsbelegInputSchema,
  StornobelegInputSchema,
  StornoLagerPositionSchema,
  NullbelegInputSchema,
  MonatsbelegInputSchema,
  JahresbelegInputSchema,
  BelegResponseSchema,
  BelegPositionSchema,
  BelegSucheQuerySchema,
  BelegListeEintragSchema,
} from './schemas/beleg.js'
export type {
  RabattInput,
  ArtikelPosition,
  FreiePosition,
  BelegInputPosition,
  BarzahlungsbelegInput,
  StornobelegInput,
  StornoLagerPosition,
  NullbelegInput,
  MonatsbelegInput,
  JahresbelegInput,
  BelegResponse,
  BelegPositionDto,
  BelegSucheQuery,
  BelegListeEintrag,
  BelegSeite,
} from './schemas/beleg.js'

// Kassenbuch
export {
  KassenbuchBuchungTypSchema,
  KASSENBUCH_TYP_LABELS,
  KassenbuchBuchungSchema,
  KassenbuchBuchungInputSchema,
  KassenbuchQuerySchema,
  KassenbuchResponseSchema,
} from './schemas/kassenbuch.js'
export type {
  KassenbuchBuchungTyp,
  KassenbuchBuchung,
  KassenbuchBuchungInput,
  KassenbuchQuery,
  KassenbuchResponse,
} from './schemas/kassenbuch.js'

// Personalzeiterfassung
export {
  Arbeitszeit_QuelleSchema,
  ArbeitszeitInputSchema,
  ArbeitszeitUpdateSchema,
  ArbeitszeitResponseSchema,
  StempelInputSchema,
  StempelResponseSchema,
} from './schemas/zeiterfassung.js'
export type {
  ArbeitszeiteQuelle,
  ArbeitszeitInput,
  ArbeitszeitUpdate,
  ArbeitszeitResponse,
  StempelInput,
  StempelResponse,
} from './schemas/zeiterfassung.js'

// Tischreservierungen
export {
  ReservierungStatusSchema,
  RESERVIERUNG_STATUS_LABELS,
  ReservierungQuelleSchema,
  ReservierungInputSchema,
  ReservierungUpdateSchema,
  ReservierungResponseSchema,
  OnlineBuchungInfoSchema,
  OnlineBuchungInputSchema,
} from './schemas/reservierung.js'
export type {
  ReservierungStatus,
  ReservierungQuelle,
  ReservierungInput,
  ReservierungUpdate,
  ReservierungResponse,
  OnlineBuchungInfo,
  OnlineBuchungInput,
} from './schemas/reservierung.js'

// Dienstplan
export {
  DienstplanStatusSchema,
  DIENSTPLAN_STATUS_LABELS,
  DienstplanSchichtInputSchema,
  DienstplanSchichtUpdateSchema,
  DienstplanSchichtResponseSchema,
} from './schemas/dienstplan.js'
export type {
  DienstplanStatus,
  DienstplanSchichtInput,
  DienstplanSchichtUpdate,
  DienstplanSchichtResponse,
} from './schemas/dienstplan.js'

// Werbefolien
export {
  WerbefolieInputSchema,
  WerbefolieUpdateSchema,
  WerbefolieResponseSchema,
} from './schemas/werbefolien.js'
export type {
  WerbefolieInput,
  WerbefolieUpdate,
  WerbefolieResponse,
} from './schemas/werbefolien.js'

// Lieferbestellungen (Lieferando / Mergeport)
export {
  LieferbestellungStatusSchema,
  LIEFERBESTELLUNG_STATUS_LABELS,
  LIEFERBESTELLUNG_PROVIDER_LABELS,
  LieferbestellungPositionSchema,
  LieferbestellungResponseSchema,
  LieferbestellungUpdateSchema,
} from './schemas/lieferbestellung.js'
export type {
  LieferbestellungStatus,
  LieferbestellungPosition,
  LieferbestellungResponse,
  LieferbestellungUpdate,
} from './schemas/lieferbestellung.js'

// Preisregeln (Happy Hour / zeitgesteuerte Preise)
export {
  WochentagSchema,
  WOCHENTAG_LABELS,
  ZeitfensterSchema,
  PreisregelInputSchema,
  PreisregelUpdateSchema,
  PreisregelSchema,
  imZeitfenster,
  imAnyZeitfenster,
  isoWochentag,
  datumISO,
  regelGiltJetzt,
  aktiverRabattProzent,
  aktiverFixpreisCent,
  aktiveAktion,
  aktionsPreisCent,
  happyHourPreisCent,
  ArtikelPreisSchema,
  preisregelFehler,
  endeNachAktionstagen,
  verbleibendeAktionstage,
  mengenRabattZeilen,
  aktiveMengenAktion,
} from './schemas/preisregel.js'
export type {
  Zeitfenster,
  ArtikelPreis,
  AktiveAktion,
  MengenPosition,
  MengenRabattZeile,
  PreisregelPruefung,
  PreisregelInput,
  PreisregelUpdate,
  Preisregel,
} from './schemas/preisregel.js'

// Lagerbuchungen und Wareneingänge
export {
  LagerAbgangArtSchema,
  LagerbuchungArtSchema,
  LAGERBUCHUNG_ART_LABELS,
  LagerAbgangInputSchema,
  LagerKorrekturInputSchema,
  LagerAnfangsbestandInputSchema,
  LagerbuchungSchema,
  WareneingangInputSchema,
  WareneingangUpdateSchema,
} from './schemas/lager.js'
export type {
  LagerAbgangArt,
  LagerbuchungArt,
  LagerAbgangInput,
  LagerKorrekturInput,
  LagerAnfangsbestandInput,
  LagerAnfangsbestandErgebnis,
  Lagerbuchung,
  WareneingangPositionInput,
  WareneingangInput,
  WareneingangUpdate,
  WareneingangPosition,
  Wareneingang,
} from './schemas/lager.js'

// Seriennummern (striktes Pool-Modell pro Artikel)
export {
  SeriennummerStatusSchema,
  SeriennummerSchema,
  SeriennummernErfassenInputSchema,
} from './schemas/seriennummer.js'
export type {
  SeriennummerStatus,
  Seriennummer,
  SeriennummernErfassenInput,
} from './schemas/seriennummer.js'

// Ticketing (Modul): Events, Bänder, Ticketarten, Tickets
export {
  TicketEventStatusSchema,
  TICKET_EVENT_STATUS_LABELS,
  TicketTypSchema,
  TicketStatusSchema,
  TICKET_ANZEIGE_STATUS_LABELS,
  MEHRFACH_ROLLEN_VORSCHLAEGE,
  TICKET_CODE_ALPHABET,
  TICKET_CODE_LAENGE,
  TICKET_CODE_REGEX,
  ticketUrl,
  ticketCodeAusScan,
  eventZeitText,
  ticketTitel,
  ticketGueltigkeitsHinweis,
  wienerTag,
  alterAm,
  bandFuerAlter,
  bandAltersText,
  TicketBandInputSchema,
  TicketBaenderSetzenSchema,
  STANDARD_BAENDER,
  GeburtsdatumSchema,
  TicketEventInputSchema,
  TicketEventUpdateSchema,
  TicketArtInputSchema,
  TicketArtUpdateSchema,
  TicketAusstellenInputSchema,
  TicketSendenInputSchema,
  TicketEinstellungenSchema,
} from './schemas/ticket.js'
export type {
  TicketEventStatus,
  TicketTyp,
  TicketStatus,
  TicketAnzeigeStatus,
  BandRegel,
  TicketBandInput,
  TicketBaenderSetzen,
  TicketEventInput,
  TicketEventUpdate,
  TicketArtInput,
  TicketArtUpdate,
  TicketAusstellenInput,
  TicketSendenInput,
  TicketEinstellungen,
  TicketBand,
  TicketBandAnzeige,
  TicketArt,
  TicketEinlassStand,
  TicketEventUebersicht,
  TicketEventDetail,
  TicketAdmin,
  TicketAusstellenAntwort,
  TicketOeffentlich,
} from './schemas/ticket.js'

// Einlass (Ticketing Release 2)
export {
  EinlassErgebnisArtSchema,
  EINLASS_ZUGELASSEN,
  EINLASS_ERGEBNIS_TITEL,
  EinlassScanInputSchema,
  EinlassGeraetAnlegenSchema,
  EinlassSyncInputSchema,
} from './schemas/einlass.js'
export { sha256Hex, ticketCodeHash } from './sha256.js'
export { istNeuereServerVersion, istNeuereVersion, istNeuererServiceWorker } from './version.js'
export type {
  EinlassErgebnisArt,
  EinlassScanInput,
  EinlassTicket,
  EinlassErgebnis,
  EinlassEvent,
  EinlassGeraetAnlegen,
  EinlassGeraet,
  EinlassGeraetAngelegt,
  EinlassIch,
  EinlassLogEintrag,
  EinlassOfflineTicket,
  EinlassOfflineListe,
  EinlassSyncInput,
  EinlassSyncErgebnis,
  EinlassSyncAntwort,
} from './schemas/einlass.js'

// Ticketshop (Ticketing Release 3)
export {
  TICKETSHOP_RESERVIERUNG_MINUTEN,
  TICKETSHOP_KAUFHINWEIS_VORSCHLAG,
  ShopTicketEingabeSchema,
  ShopRechnungSchema,
  ShopBestellungInputSchema,
  TicketShopEinstellungenSchema,
  TICKET_BESTELLUNG_STATUS_LABELS,
  TicketBestellungSendenSchema,
} from './schemas/ticketshop.js'
export type {
  ShopTicketEingabe,
  ShopRechnung,
  ShopBestellungInput,
  ShopArtStatus,
  ShopTicketArt,
  ShopRechtliches,
  ShopEvent,
  ShopEventKurz,
  ShopVeranstalter,
  ShopBestellungAntwort,
  ShopBestellStatus,
  ShopBestellung,
  TicketShopEinstellungen,
  TicketShopEinstellungenAntwort,
  TicketBestellungStatus,
  TicketBestellungAdmin,
  TicketBestellungSenden,
} from './schemas/ticketshop.js'

// Serviceportal: Aufträge an die Box (Betrieb einrichten)
export {
  AUFTRAG_SCHEMA,
  AUFTRAG_ARTEN,
  AUFTRAG_ART_NAME,
  ZUGANGS_ARTEN,
  RKSV_ARTEN,
  SONDERBELEG_ARTEN,
  SonderbelegSchema,
  DepExportSchema,
  PasswortVorlaeufigSchema,
  PasswortLinkSchema,
  GeraeteCodeSchema,
  AuftragDruckerSchema,
  AuftragKasseSchema,
  LayoutAnwendenSchema,
  BonierdruckerAnlegenSchema,
  KassenBenennenSchema,
  NetzScannenSchema,
  AuftragAktionSchema,
  PortalAuftragSchema,
  AuftragAbholungSchema,
  AuftragStatusSchema,
  AuftragErgebnisSchema,
  VorlageAnlegenSchema,
  AuftragAnlegenSchema,
} from './schemas/portal-auftraege.js'
export type {
  AuftragDrucker,
  AuftragKasse,
  AuftragAktion,
  AuftragArt,
  PortalAuftrag,
  AuftragAbholung,
  AuftragStatus,
  AuftragErgebnis,
  VorlageAnlegen,
  Vorlage,
  AuftragAnlegen,
  AuftragEintrag,
  AuftragAngelegt,
  AuftraegeAntwort,
  AuftragZiel,
  SonderbelegArt,
} from './schemas/portal-auftraege.js'

// Serviceportal: Archiv je Kasse (Sonderbelege, DEP-Exporte)
export {
  ARCHIV_BELEG_TYPEN,
  MAX_ARCHIV_PDF_BASE64,
  MAX_DEP_EXPORT_BYTES,
  DEP_EXPORT_AUFBEWAHRUNG_TAGE,
  ArchivBelegSchema,
  ArchivDepKopfSchema,
} from './schemas/portal-archiv.js'
export type {
  ArchivBelegTyp,
  ArchivBeleg,
  ArchivDepKopf,
  ArchivArt,
  ArchivEintrag,
} from './schemas/portal-archiv.js'

// Netzscan: Drucker im LAN der Box finden (Portal-Auftrag und Kassa-Einstellungen)
export {
  MAX_SCAN_BEREICHE,
  MIN_SCAN_PRAEFIX,
  SCAN_PORTS,
  DRUCKER_PORTS,
  MAX_SCAN_GERAETE,
  ipZuZahl,
  zahlZuIp,
  istPrivateIp,
  leseScanBereich,
  leseScanBereiche,
  bereichVorschlag,
  istDrucker,
  vergleicheIp,
  ScanBereichTextSchema,
  ScanBereicheSchema,
  ScanGeraetSchema,
  NetzScanAnfrageSchema,
} from './schemas/netzscan.js'
export type {
  ScanBereich,
  BereichLesen,
  ScanGeraet,
  NetzScanAnfrage,
  NetzScanErgebnis,
  NetzScanVorschlag,
} from './schemas/netzscan.js'

// Gerätefreigabe (Kassen im Internet)
export {
  GERAET_FREIGABE_CODE,
  GeraeteArtSchema,
  GeraeteCodeInputSchema,
  GeraeteCodeEinloesenSchema,
  GeraeteSchluesselAntwortSchema,
} from './schemas/geraete.js'
export type {
  GeraeteArt,
  GeraeteCodeInput,
  GeraeteCodeAntwort,
  GeraeteEinloesenAntwort,
  AppGeraet,
  GeraeteListe,
} from './schemas/geraete.js'

// Adressen der Apps unter einer Domain (Caddy davor, Zentralserver)
export { DOMAIN_APPS, domainAusHost, domainAdresse, belegLink } from './domain-adressen.js'
export type { DomainApp } from './domain-adressen.js'

export { qrRasterSvg, type QrRaster } from './qr-svg.js'
export { schreibeUndDrucke, type Druckfenster } from './druckfenster.js'
export { firmaMitUid, istSteuernummer, normalisiereFirmenkennung, uidZeile } from './firmenkennung.js'
