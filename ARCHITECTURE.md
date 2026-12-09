# Architektur und Datenmodell

## Aktueller Implementierungsstand

Ein TypeScript-Paket enthält den React-Client, den lokalen Fastify-Prozess und gemeinsam verwendete Verträge unter `src/`. Die Datenbank verwendet `node:sqlite` aus Node 24 und SQL-Migrationen, damit für Windows kein separates natives npm-Datenbankmodul gebaut werden muss. Recharts rendert das Dashboard. PDFKit zeichnet Berichte und Diagramme lokal, und die Vorschau zeigt das erzeugte PDF. Dadurch entfällt Chromium als Abhängigkeit der Auslieferung.

Der Code setzt die Einzelplatzgrenze mit einem Arbeitsbereich und einer lokalen Betreiberkennung um. Rollen, Benutzersitzungen und sichere Bereitstellung im Netzwerk sind Ausbauphasen. Der Scheduler nutzt SQLite und einen einzelnen Prozess. Regeln wiederholen sich an Kalendertagen ihrer Zeitzone. Fälligkeiten werden als UTC-Zeitpunkte gespeichert. Die folgenden Abschnitte beschreiben den fachlichen Entwurf. Ausbauschritte wie granularere Zeitpläne, differenzierte Berechtigungen und erweiterte Plattformberichte bleiben Teil der Roadmap.

## 1. Tech-Stack

| Bereich | Empfehlung | Begründung |
|---|---|---|
| Sprache und Laufzeit | TypeScript im strikten Modus, Node.js 24 LTS, npm-Workspaces mit Lockfile | Gemeinsame Typen und ein Toolchain-Workflow für Windows und Linux. Unterstützte Node-, Paket- und Browser-Versionen nach dem Windows-Test konkret festschreiben. |
| Backend | Fastify, REST unter `/api/v1`, JSON-Schema-Validierung und OpenAPI | Kleiner HTTP-Prozess mit klaren Eingabe- und Ausgabegrenzen. Im Auslieferungsbetrieb liefert derselbe Prozess das gebaute Frontend aus. |
| Frontend | React, Vite, Hash-Navigation, CSS-Variablen und `Intl` | Getrennte Ansichten für Dashboard, Inhalte, Reports und Einstellungen. Einheitliche Formatierung und Design-Tokens für Light/Dark. |
| Diagramme | Recharts | Linien, Balken und Ringdiagramme aus denselben fachlichen Zeitreihen und Plattformwerten wie das PDF. |
| Datenbank | SQLite mit `node:sqlite` und versioniertem SQL | Transaktionen, Indizes und lokale Backups aus der Node-Laufzeit. Datenträgerpfade und Dateirechte auf Windows und später für die Zielhardware prüfen. |
| PDF und Mail | PDFKit und Nodemailer für SMTP | Die Vorschau zeigt den PDF-Inhalt. Lokale Assets machen den PDF-Export offline möglich. |
| Dateien und Tests | Dedizierter CSV-Parser, ExcelJS für XLSX, Vitest, Fastify-Injection und Playwright | Importfehler, Datenbanklogik und API-Verträge lassen sich isoliert testen. Browser-Tests decken die Hauptabläufe und PDF-Erstellung unter Windows und Linux ab. |

Ein modularer Monolith vereinfacht Start, Updates und Backups. Ein separater PostgreSQL-Server erhöht den Betriebsaufwand und lohnt sich bei nachgewiesenem Bedarf an konkurrierenden Schreibprozessen oder mehreren Instanzen. Für den lokalen Einstieg ist SQLite ausreichend, sofern Messwerte gebündelt geschrieben und stark genutzte Abfragen indiziert werden. Ein Electron- oder Tauri-Wrapper wäre erst bei konkretem Bedarf an nativer Installation oder Systemintegration zu prüfen. Das erste Release wird über eine dokumentierte lokale Startsequenz betrieben.

## 2. Module und Abhängigkeiten

```mermaid
flowchart LR
    Browser["Browser · React"] --> HTTP["Fastify · REST und statische Dateien"]
    HTTP --> Customers["Kunden und Accounts"]
    HTTP --> Analysis["Dashboard und Analyse"]
    HTTP --> Reports["Reports und Archiv"]
    HTTP --> Ingestion["Import und Verbindungen"]
    HTTP --> Operations["Einstellungen und Betrieb"]
    Jobs["Persistenter Scheduler"] --> Ingestion
    Jobs --> Reports
    Jobs --> Operations
    Jobs --> Alerts["Ziele und Benachrichtigungen"]
    Ingestion --> Adapters["Offizielle API-Adapter"]
    Ingestion --> Metrics["Messwerte und Metrikdefinitionen"]
    Analysis --> Metrics
    Reports --> Analysis
    Reports --> Delivery["PDF und SMTP"]
    Alerts --> Analysis
    Customers --> Store[("SQLite und lokaler Dateispeicher")]
    Metrics --> Store
    Jobs --> Store
    Reports --> Store
    Operations --> Store
```

Vorgeschlagene Struktur nach Freigabe: `apps/web` für die Oberfläche, `apps/server` für HTTP, Fachmodule und Jobs, `packages/contracts` für gemeinsame öffentliche Schemas. Ein Modul verwaltet seine Schreiboperationen und bietet typisierte Anwendungsfunktionen an. Dashboard und Reports nutzen denselben Analysecode. API-Adapter kennen Plattformformate, Plattform-IDs, Scopes und Quoten. Sie liefern normalisierte Daten an das Importmodul und schreiben keine Reports oder Einschätzungen. Ein ausgewiesener Funktionsumfang je Verbindung beschreibt Account-Erkennung, Inhaltslisten, Snapshots, Tagesberichte und tatsächlich freigegebene Kennzahlen. Der Authentifizierungsweg ist vom Abruf getrennt. Damit kann derselbe Adapter später mit einem freigegebenen Server-Callback betrieben werden. [Lokale API-Authentifizierung](LOCAL_AUTH.md)

Der Browser bezieht Daten von derselben Origin. Plattformzugriffe, Token und SMTP bleiben im Backend. Der Scheduler läuft zunächst im selben Prozess. Längere Aufträge werden über eine persistente Lauf-ID gestartet und können über die Oberfläche abgefragt werden. Ein begrenzter Pool verhindert, dass parallele Abrufe, Exporte oder Chromium-Prozesse den Rechner überlasten.

### Schnittstellen für den Ausbau zur Management Suite

Der Ausbau ergänzt die vorhandenen TypeScript-Module im modularen Monolithen. Der Fastify-Prozess, SQLite, die lokale Dateiverwaltung und der Scheduler bleiben gemeinsam nutzbar. Neue Ansichten verwenden die bestehende React-Navigation und die vorhandenen Design-Komponenten. Ein Adapter implementiert nur Fähigkeiten, für die das jeweilige API-Produkt vorgesehen ist. Der effektive Funktionsumfang ergibt sich aus Produkt, Kontotyp, freigegebenen Berechtigungen und tatsächlicher Verfügbarkeit.

| Fachliche Schnittstelle | Verantwortung |
|---|---|
| **Account-Verwaltung und Autorisierung** | Entwickler-App je Plattform einmal pro Installation konfigurieren und die Zugangsdaten verschlüsselt ablegen. Mit **Account verbinden** den offiziellen Browser-Login starten, zugelassene Accounts ermitteln und die bestätigte externe ID dem Kundenprofil zuordnen. Account-Grants mit Scopes, Ablauf und Status getrennt von der App-Konfiguration speichern. Token-Erneuerung, Rotation und Widerruf je Produkt behandeln. Ein fehlerhafter oder widerrufener Grant soll nur die betroffene Verbindung sperren. |
| **Analytics** | Für öffentliche Monitoring-Accounts offizielle Abfragen per API-Schlüssel, App-Token oder zulässiger Betreiberautorisierung ausführen, sofern das Zielkonto selbst keine Einwilligung erteilen muss. Für OAuth-Konten nur freigegebene Endpunkte und Datenfelder abrufen. Der Adapter übergibt normalisierte Messwerte, Zeitfenster, Quelle, Datenstatus und bekannte Limits an den bestehenden Import- und Analysepfad. |
| **Publishing** | Inhalte gegen Formate, Mediengrenzen und effektive Schreibrechte des Zielkontos prüfen. Veröffentlichungen, Anbieterstatus und Remote-ID je Ziel erfassen. Der Scheduler nutzt dieselbe fachliche Operation wie sofortige Veröffentlichungen. Lokale Auftrags-ID, Anbieterstatus und explizite Ergebnisse je Ziel helfen, Doppelsendungen und unklare Teilerfolge zu behandeln. |
| **Community Management** | Berechtigte Kommentare, Antworten und Erwähnungen lesen. Spätere Antworten und Moderation als eigene Schreiboperationen führen. Private Nachrichten kommen als gesonderte Fähigkeit hinzu, falls Zugriff und Speicherdauer dafür geklärt sind. |

- **Account-Modi.** Öffentliche Monitoring-Accounts kennzeichnen Quelle und Beobachtungszeit ihrer verfügbaren Kennzahlen. OAuth-Accounts zeigen die je Konto bewilligten Fähigkeiten. Manuell erfasste und importierte Daten können weiterhin eigenständig vorliegen. Beim Verbinden eines bereits beobachteten Accounts bleiben Kundenreferenz und Historie nach Abgleich der externen Identität erhalten, soweit die Anbieterregeln es erlauben. Öffentliche Bestandsmessungen und private Tageswerte behalten ihre jeweilige Herkunft und Zeitsemantik. Sie werden bei Überlappungen nicht addiert.
- **Berechtigungen.** Der Verbindungsdialog fordert zunächst nur die benötigten Lesescopes an. Analytics, Publishing und Moderation haben eigene serverseitige Berechtigungsprüfungen. Zusätzliche Scopes werden erst für die vom Betreiber gewählte Schreibfunktion per inkrementeller Einwilligung oder erneuter Autorisierung angefragt, je nach Anbieter. Eine Ablehnung oder ein Widerruf deaktiviert die betroffene Funktion. Zulässige Lesezugriffe bleiben wirksam. Zeitplan und Hintergrundjob prüfen Schreibrecht und Zielkonto vor Ausführung erneut.
- **Lokaler Verbindungsablauf.** Die Entwickler-App-Einstellungen sind unter **Einstellungen → Plattform-Integrationen** gebündelt. Die installierte Einzelplatz-App verwendet weiterhin die lokale Betreiberidentität. Der OAuth-Start bindet die gewählte Kunden-ID und bei bestehenden Import-Accounts die interne Account-ID an den kurzlebigen OAuth-Vorgang. Gibt der Anbieter mehrere Accounts zurück, bestätigt der Betreiber einen davon anhand der angezeigten Metadaten. Die temporären Zugangsdaten bleiben serverseitig. Datenbankschema 3 ergänzt das optionale Profilbild und bewahrt bestehende Kunden, Accounts, Entwickler-App-Konfigurationen und verschlüsselte Zugänge.
- **Account-Erstellung.** Schema 4 ergänzt `accounts.createdAt` als optionalen UTC-Zeitstempel. YouTube liefert das Datum in `channels.list` über `snippet.publishedAt`. Bei bestehenden OAuth-Verbindungen fragt der Adapter fehlende Datumswerte gezielt ab. Der Adapter verwendet gespeicherte Werte auch nach einem Neustart weiter. Für die Tagesanalyse wird der Zeitpunkt in den jeweiligen Berichtstag umgerechnet. Bei unbekannter Erstellung bleibt das Feld leer.
- **Öffentliches YouTube-Monitoring.** Schema 6 ergänzt den Account-Modus sowie Tabellen für öffentliche Tagesstände und die Ablauffrist betroffener PDFs. Der lokale Schlüssel liegt in der bestehenden verschlüsselten Plattform-Konfiguration. Der Adapter verwendet die Data API für die Kanalsuche, Kanalstände und gebündelte öffentliche Videodaten. Dashboard und PDF stellen die jeweils letzten Kanalstände der beiden gewählten Fenster nebeneinander. Der vorhandene Scheduler ruft einen aktuellen Stand ab. Das Löschen, die Umstellung auf OAuth, Änderungen an der Sichtbarkeit und der Ablauf der 30-Tage-Frist bereinigen die betroffenen Messdaten und Berichte. App-Backups kopieren die Kanalkonfiguration ohne öffentliche Antwortdaten. [Datenaufbewahrung](https://developers.google.com/youtube/terms/developer-policies#e-handling-youtube-data-and-content)
- **YouTube-Upload-Inventar.** Schema 7 ergänzt den Fortschritt je Account und die Video-Ressource je Inhalt. Der gemeinsame Abruf für API-Schlüssel und OAuth schreibt Metadaten, Zähler und Fortsetzungsmarker für jede vollständige API-Seite in einer Transaktion. Wiederholungen aktualisieren den Eintrag anhand von Account und Video-ID. Bei öffentlichen Kanälen laufen Metadaten und Zähler je Video separat ab. Der PDF-Export iteriert alle Videos im Veröffentlichungsfenster und begrenzt die Archivdauer anhand des ältesten enthaltenen öffentlichen Stands. Die bestehende Inhaltsliste paginiert ihre Ansicht und nutzt SQLite-Indizes für Veröffentlichungsdatum und Aufrufe.
- **Umsetzung in Etappen.** Zuerst Analytics und den bestehenden Login am YouTube-Adapter stabilisieren. Eine gemeinsame Schnittstelle wird mit den tatsächlich benötigten Abruf- und Statusoperationen eingeführt. Content Studio, Entwürfe und Kalender verwenden danach die bestehenden Kunden- und Medienbezüge. Der erste Publishing-Adapter ergänzt den persistenten Scheduler um einen belegten Anwendungsfall. Die Module verwenden die vorhandene Arbeitsbereichs- und Akteursgrenze für Treffer, Exporte, Medien und Jobs. [Prioritäten und Abnahme](ROADMAP.md#nächste-schritte-für-analytics-und-account-verbindungen)

### Einzelplatz und spätere Mehrbenutzernutzung

- **MVP:** Eine Installation startet mit einem Arbeitsbereich und einer stabilen lokalen Betreiberidentität. Kundenprofile bündeln Kanäle innerhalb dieses Arbeitsbereichs. Sie sind von den Anmeldeidentitäten getrennt.
- **Modulgrenze:** Jede geschützte Anwendungsoperation erhält einen serverseitig bestimmten Arbeitsbereich und einen Akteur. Dies gilt auch für Exporte, Reports, Dateizugriffe und Jobs. Oberflächenfilter sind kein Zugriffsschutz. Schlüssel und referenzielle Integrität halten Kunden, Verbindungen und zugehörige Daten im Arbeitsbereich. Jobs handeln als Systemakteur mit definiertem Bereich. Personenbezogene Einstellungen wie Dashboard-Layout haben einen Akteursbezug.
- **Spätere Erweiterung:** An derselben Grenze können echte Sitzungen, Arbeitsbereichsmitgliedschaften und bei Bedarf Kundenzugriffe geprüft werden. Der vorhandene Arbeitsbereich und seine Daten bleiben dabei erhalten. Der erste Betreiber kann einer echten Benutzeridentität zugeordnet werden. Vor Netzwerkbetrieb werden Rollen, Sitzungen, Berechtigungsprüfung für Hintergrundjobs und Tests über Arbeitsbereichsgrenzen eingeführt. Eine Mehrbenutzeroberfläche, ein externer Identitätsdienst und eine zweite Datenbank gehören erst bei entsprechendem Bedarf zur Ausbaustufe.

## 3. Relationales Datenmodell

Tabellennamen und Eindeutigkeitsregeln sind ein Entwurf. Technische Zeitpunkte werden in UTC gespeichert. Fachliche Tageswerte behalten das Datum und die Quellzeitzone. Kundenzeitzonen verwenden IANA-Kennungen. FKs und Statuswerte werden in der Datenbank abgesichert.

| Entität | Wesentliche Felder und Regeln |
|---|---|
| `workspaces`, `users` | Im MVP ein Arbeitsbereich und eine lokale Betreiberidentität mit stabilen IDs. Kunden, Verbindungen, Automatisierungsregeln, Berichte und weitere Fachdaten sind direkt oder über eindeutige Elternbeziehungen einem Arbeitsbereich zugeordnet. Spätere Mitgliedschaften und Sitzungen lassen sich über die vorhandenen IDs ergänzen. |
| `customer_groups`, `customers` | ID, Name, optionale Gruppe, Kundenzone, Sprache für Reports, optionales Logo. Pro Kunde zunächst höchstens eine Gruppe. |
| `social_accounts` | Kunde, Plattform, eindeutige externe ID je Plattform und Arbeitsbereich, Anzeigename und Accounttyp. Lokal importierte Accounts erhalten eine stabile lokale ID. Verknüpfung mit einer späteren API-Identität erfordert explizite Zuordnung. |
| `api_connections`, `connection_accounts` | Anbieter, gesicherte Zugangsdatenreferenz, freigegebene Scopes, Ablauf, Capability-Stand, letzter Versuch, letzter Erfolg, Status und letzter bereinigter Fehler. Zuordnung mehrerer Accounts bei gemeinsam autorisiertem Anbieterzugang möglich. |
| `content_items` | Account, externe oder lokale Inhalts-ID, Typ, Titel, URL, Veröffentlichung, optionaler Elternbezug für Varianten. Eindeutigkeit pro Account. Erlaubt einen unbekannten Typ. |
| `analysis_subjects` | Einheitliches Messziel mit FK auf genau einen Account oder einen Inhalt. Ein eindeutiges Messziel je Account bzw. Inhalt verhindert mehrdeutige Zuordnungen. |
| `metric_definitions` | Stabile Metrik-ID und Versionsnummer, Plattformdefinition, Einheit, zeitliche Semantik, Aggregationsregel, Verfügbarkeit, Definition des Nenners bei Raten und Vergleichsgruppe. Änderungen an Definition oder Zählweise erzeugen eine neue Version. |
| `metric_observations` | Messziel, Metrikversion, fachlicher Zeitraum oder deterministischer Snapshot-Slot, Segment, Einheit/Währung, Wert und Status, Quelltyp, Quellreferenz, tatsächlicher Beobachtungs- bzw. Abrufzeitpunkt. Eindeutig je Kombination aus Messziel, Metrik, Fenster, Segment, Einheit und Quelle. Idempotenter API-Upsert und nachvollziehbare Importkorrektur. |
| `data_batches`, `sync_state` | Importcharge oder Job, Quellformat, Schema-Version, Status, Summen, betroffene Bereiche und Fehler. Synchronisationsstatus hält Cursor, geprüfte Fenster, letzte gesicherte Werte und gegebenenfalls Quotenbeobachtungen. |
| `dashboard_configs` | Bereich, Widget-Reihenfolge, Metrik, Diagrammtyp, Filtervoreinstellungen. Versionierte JSON-Konfiguration für Layout. |
| `report_templates`, `report_artifacts` | Versionierte Vorlagen mit Kennzahlen, Diagrammen, Filtern, Layout, Sprache, Farben und Logo. Archiv referenziert die konkrete Version, Datenstand, Abdeckung, PDF-Datei und Prüfsumme. |
| `automation_rules`, `job_runs`, `report_deliveries` | Regel mit genau einem Geltungsbereich, Aufgabe, Zeitplan, Zone, Aktivstatus und Nachholmodus. Persistente Läufe mit Fälligkeit, Fenster, angewandtem Modus, Status, Lease und Versuchen. Versandstatus und Versandhistorie je Report und Empfänger, inklusive ausstehender Freigabe. |
| `kpi_targets`, `notification_events` | Messbereich, Metrik, Schwelle, Vergleichsfenster, Mindestabdeckung, Statuswechsel und eindeutiger Ereignisschlüssel gegen Wiederholungen. |
| `assets`, `backup_runs` | Generierte Dateischlüssel, Prüfsummen und referenzierte Logos oder PDFs. Backup-Metadaten dokumentieren Schema, Ergebnis und Wiederherstellungskompatibilität. |

Metrikdaten verwenden typisierte numerische Spalten, Währungen mit festgelegter Dezimalpräzision und separate Statuswerte. Ein belegter Wert 0 bleibt 0. Für `unavailable`, `pending`, `restricted` und `not_applicable` bleibt der Wert leer. Eine unterbliebene Erhebung kann aus Abdeckung und Abrufhistorie erklärt werden, ohne für alle unbekannten Kombinationen Datenbankzeilen zu erzeugen. Versionsnummer und Datenherkunft bleiben bei Korrekturen nachvollziehbar. JSON dient Layouts, kleinen versionierten Einstellungen und begrenzten Metadaten.

### Zeitreihen und Vergleiche

- **Periodenwerte** wie tägliche Views sind über disjunkte Zeitfenster summierbar, sofern die Metrikdefinition das erlaubt. **Bestandswerte** wie Followerzahl verwenden den letzten geeigneten Snapshot und ein vergleichbares Vorfenster. Eine Lücke bei einem nicht mehr abrufbaren Snapshot bleibt eine Lücke.
- **Kumulierte Inhaltswerte** bilden Bestände. Zuwachs ist nur aus zwei tatsächlich beobachteten Punkten ableitbar und gilt für deren Messabstand. Negative Korrekturen bleiben sichtbar. Ein erstmalig beobachteter Bestand ist kein Tageszuwachs.
- **Reichweite und eindeutige Zuschauer** lassen sich anhand von Tages- oder Accountwerten in der Regel nicht deduplizieren. Plattformwerte für das exakte Fenster nutzen oder separat ausweisen. **Raten** aus passenden Summen von Zähler und Nenner berechnen, sofern die Definition das zulässt. Unterschiedliche Nenner explizit beschriften.
- Standardvergleiche verwenden die letzten 1, 2 oder mehrere abgeschlossene Tage gegen das jeweils gleich lange Vorfenster. Letzter abgeschlossener Kalendermonat bzw. letztes abgeschlossenes Kalenderjahr und Vorjahreszeitraum erhalten eindeutig benannte Presets. Frei gewählte Fenster, Account-, Plattform- und Kundenvergleiche zeigen Abdeckung und genaue Grenzen. Quellenlatenz kennzeichnet unvollständige Tage.
- Absolute Änderung ist aktueller minus Vergleichswert. Prozentuale Änderung setzt eine positive, vergleichbare Basis voraus. EUR- und USD-Werte bleiben getrennt. Engagement-Quoten und Anteile benötigen einen gemeinsamen Nenner oder werden nebeneinander dargestellt. Rankings weisen fehlende Werte und ausgeschlossene Inhalte aus.
- Bei API, Dateiimport und manueller Eingabe für dieselbe Beobachtung wird ein kanonischer Wert gewählt. Expliziter manueller Override mit Begründung hat Vorrang, danach offizieller API-Wert, danach Import. Berichte dokumentieren die wirksame Quelle und addieren keine überlappenden Quellen.

### Datenabdeckung im Dashboard und im PDF

- Die gemeinsame Analyseabfrage berechnet die erwarteten Account-Tage je Kennzahl und Zeitraum anhand des Schnitts mit der bestätigten Lebensdauer jedes Accounts. Bei Bestandskennzahlen gilt diese Prüfung für den Stichtag. Die Abdeckung zählt erfasste Werte einschließlich belegter Nullen, weist ausgeschlossene Tage separat aus und ignoriert importierte Messpunkte vor der bestätigten Erstellung.
- „Daten fehlen“, „ausstehend“, „Zugriff fehlt“ und „nicht verfügbar“ werden durch Text erklärt. Eine fachlich nicht anwendbare Kombination zählt nicht zum Nenner. Für einen gewählten Account, den eine Plattform für die Kennzahl nicht unterstützt, zeigt die Ansicht die Einschränkung neben der Abdeckung der berechtigten Accounts.
- Dashboard und PDF verwenden dieselben Angaben und Werte. Zeitreihen lassen Lücken sichtbar. Tagesdurchschnitte verwenden Kalendertage mit vollständigen Messwerten der jeweils bestehenden Accounts. Ein zeitlicher Vergleich mit wechselndem Account-Bestand zeigt die Einzelwerte und kennzeichnet die fehlende Vergleichbarkeit. Explizite Vergleiche zwischen verschiedenen Accounts bleiben bei vollständiger Abdeckung möglich.

### Betrieb und Leistung

SQLite läuft mit Foreign Keys, WAL, kurzer Schreibtransaktion und konfiguriertem Busy-Timeout. Indizes beginnen mit den häufigsten Zugriffswegen, etwa Account und Veröffentlichungszeit, Messziel und Metrikversion mit Fenster sowie Jobstatus und Fälligkeit. Inhalte und Listen werden paginiert. Abrufe nutzen Batches, inkrementelle Zeitfenster und eine begrenzte Auswahl aktiver Inhalte je Konto. Erst Lastmessungen entscheiden über Voraggregation, zusätzliche Indizes oder eine separate Datenbank.

Mehrjährige Analysen lesen die ausgewählten Messzeilen über den Schlüssel aus Account und Datum. Die erwartete Abdeckung berücksichtigt Kalendergrenzen und bestätigte Erstellungsdaten. Diagramme verwenden Tageswerte für kurze Fenster, Monatswerte für längere Fenster und gebündelte Jahresabschnitte für sehr lange Fenster. Zeitabschnitte ohne Messwerte bleiben leer. Historische API-Abschnitte werden nach erfolgreichem Abruf einzeln per Upsert gespeichert. Ein späteres Ratenlimit lässt den bereits gespeicherten Stand nutzbar. [Lange Zeiträume abrufen](HANDBUCH.md#lange-zeiträume-abrufen)

Der lokale Nachladevorgang ermittelt die Accounts und Vergleichsfenster mit derselben Auswahl wie die Analyse. Er berücksichtigt bereits beobachtete Kennzahlen sowie ältere Tagesabfragen ohne Anbieterwert. Zusammengefasste Lücken werden innerhalb der zulässigen Anbieterfenster abgerufen. Der Vorgang meldet den Fortschritt im laufenden Prozess, während die SQLite-Messwerte abschnittsweise persistiert werden. Nach einem Neustart kann der gespeicherte Stand bei der nächsten Auswertung wiederverwendet werden. PDF-Vorschau, manuelle PDF-Erstellung und geplante Berichte verwenden die gleiche Nachladefunktion.

Schema 5 führt `notReturned` für erfolgreich abgefragte YouTube-Tage ohne Wert ein und ordnet die bisher als `unavailable` gespeicherten YouTube-Tageslücken diesem Status zu. Frühe oder verspätete Daten bleiben anhand der jeweiligen Kennzahl und des YouTube-Berichtstags erkennbar. Für additive ganzzahlige YouTube-Kennzahlen speichert `youtube_totals` das Ergebnis einer Abfrage ohne Dimension nach Account, Kennzahl und exaktem Zeitraum für sieben Tage. Eine Prüfung setzt ein bestätigtes Startdatum, bearbeitete Tagesabfragen und einen datierten API-Wert am oder nach dem Zeitraumende voraus. Die Anzeige vergleicht den gespeicherten API-Gesamtwert mit der aktuell wirksamen Summe, sodass manuelle Überschreibungen oder neue Messwerte keine unpassende Bestätigung erben. Tagesabdeckung, Tagesdurchschnitte und Zeitreihen bleiben unabhängig von der Bestätigung.

## 4. Automatisierungen, Berichte und Wiederanlauf

Die lokale Implementierung verwendet den optionalen Gruppennamen im Kundenprofil für die Berichtsauswahl und Zeitplanvererbung. Ein Gruppen-PDF kombiniert Kennzahlen und führt jedes Profil separat auf. Einzel-PDFs verwenden dieselbe Vorlage mit eigenem Kundengeltungsbereich. Das Archiv speichert neben dem PDF die Kunden-IDs seines Erstellungsstands. Der manuelle Versand prüft diese Zuordnung und die aktuell bestätigte Kundenadresse. Geplante Berichte lösen die Kundenadresse je Lauf auf und können feste Empfänger ergänzen. Das Datenbankschema ab Version 2 ergänzt die Berichtskontakte, archivierten Kundenzuordnungen und Anzeigenamen der verbundenen Plattformkonten.

1. Pro Regel und Aufgabe gilt die spezifischste Einstellung mit explizitem Aus-Schalter in der Reihenfolge **Kunde → Gruppe → global**. Ein Kundenstatus zeigt den effektiven Zeitplan, dessen Herkunft und den nächsten Lauf. Frequenz, Zeitzone, Ziele und Empfänger sind getrennte fachliche Einstellungen.
2. Der Scheduler legt Läufe anhand eines eindeutigen Schlüssels aus Aufgabe, Regel, Ziel und Sollzeit bzw. Datenfenster an. Transaktionen und Leases schützen vor paralleler Übernahme, nach Ablauf kann ein unterbrochener Job erneut übernommen werden. API-Abruf und manueller Abruf verwenden dieselbe Logik und Konfliktprüfung.
3. Beim Start werden ab einem persistenten Fortschritt die verpassten, zulässigen Abruffenster bestimmt. Historisch abrufbare Zeiträume können in Batches nachgezogen werden. Fehlende Snapshot-Zeitpunkte, nicht mehr abrufbare Fenster und temporäre Limits erscheinen als eigene Statusfälle. Wiederholungen respektieren `Retry-After` und Backoff.
4. Ein Berichtslauf erzeugt zuerst einen unveränderlichen Datenstand für das Berichtsfenster. Vorschau und PDF teilen dieselbe Vorlage mit sicheren lokalen Assets. Das Erstellen, Speichern und Versenden sind getrennte Schritte mit wiederaufnehmbaren Statusübergängen. Die wirksame Nachholregel entscheidet über Archivierung und Versand.
5. Je Empfänger wird der Versand einzeln protokolliert. Ein SMTP-Abbruch nach serverseitiger Annahme kann einen unklaren Zustellstatus erzeugen. Diesen Fall sichtbar machen und eine bewusste Wiederholung ermöglichen. Ein eindeutiger Schlüssel und stabile Message-ID helfen bei der Zuordnung, SMTP garantiert keine einmalige Zustellung.
6. Benachrichtigungen werden bei Zustandsübergängen für Zielerreichung, Grenzwertverletzung und Laufprobleme protokolliert. Mindestdatenmenge, Abklingzeit und Deduplizierung begrenzen Wiederholungen. In-App-Meldungen sind der Standard, E-Mail kann später ergänzt werden.

### Nachholmodi

| Modus für verpasste Berichte | Archiv | Versand |
|---|---|---|
| Nur archivieren | Alle nachholbaren Berichte erstellen | Kein automatischer Versand |
| Jüngsten versenden **(Standard)** | Alle nachholbaren Berichte erstellen | Nur den jüngsten versandfähigen Bericht je wirksamer Regel und Ziel aus diesem Wiederanlauf versenden |
| Alle versenden | Alle nachholbaren Berichte erstellen | Alle versandfähigen Berichte in chronologischer Reihenfolge versenden |
| Manuelle Freigabe | Alle nachholbaren Berichte zur Prüfung erstellen | Ausgewählte Berichte nach Vorschau und bewusster Versandfreigabe versenden |
| Überspringen | Verpasste Läufe mit Grund protokollieren | Kein Versand für diese Läufe |

Regeln vererben den Modus global, pro Gruppe und pro Kunde. Abruf-, Backup- und andere Aufgaben haben fachlich passende eigene Optionen. Automatische Abrufe können zulässige Zeitfenster nachziehen, nach Freigabe nachziehen oder auslassen. Verpasste Backups werden durch einen aktuellen Sicherungspunkt nachgeholt oder übersprungen. Laufhistorie und UI unterscheiden nicht mehr abrufbare Zeitfenster, bewusst übersprungene Aufgaben und fehlgeschlagene Läufe.

Ein Wiederanlauf erfasst zunächst die Fälligkeiten bis zu einem festen Zeitpunkt. Für „Jüngsten versenden“ wird erst nach Auswahl des jüngsten versandfähigen Sollzeitpunkts ein Versand freigegeben. Ein verspätet fertiggestellter älterer Bericht löst keinen weiteren automatischen Versand aus. Abdeckung und Datenstand bleiben auch bei nachgeholten Berichten sichtbar. Regulär fällige Läufe verwenden weiterhin ihren normalen Versandplan. Wiederholungen verwenden vorhandene Artefakte und Versandstatus.

## 5. Sicherheit, Backup und Migration

- **Netzwerk.** Lokaler Standard ist Bindung an Loopback, mit Host-/Origin-Prüfung, CSRF-Schutz für Änderungen und gehärteten Sitzungen, sobald Benutzeranmeldung erforderlich ist. Keine CORS-Freigabe für fremde Origins. Vor LAN- oder Interneterreichbarkeit sind Betreiber-Anmeldung, HTTPS, Zugriffskontrolle auf Kundendaten und serverseitige Autorisierung verbindlich. Lokale Benutzerkonten des Betriebssystems und lokale Prozesse bilden im ersten Einzelplatzmodus die Vertrauensgrenze.
- **Zugangsdaten.** OAuth mit minimalen Scopes, Systembrowser, `state` und PKCE, wo unterstützt. Pro Installation werden Tokens, App-Secrets und SMTP-Zugänge serverseitig authentifiziert verschlüsselt, beispielsweise mit AES-256-GCM. Schlüssel über Betriebssystem-Speicher oder eine separat ACL-geschützte Schlüsseldatei außerhalb des Datenverzeichnisses verwalten. Auf Linux restriktive Owner-Rechte verwenden. Keine Secrets in Client-Bundles, Fixture-Daten, Logs oder Git. Refresh, Widerruf, Neuverbindung und Schlüsselverlust als eigene Zustände behandeln.
- **Dateien und HTML.** Größe, Format und Inhalt von Bildern und Tabellendateien begrenzen. API-Titel und manuelle Texte korrekt escapen. Chromium rendert lokale freigegebene Assets ohne externe Skripte oder frei aufrufbare URLs. Dateipfade werden serverseitig generiert. Exportierte Textzellen gegen Formelausführung absichern.
- **Aufbewahrung und Datenschutz.** Erforderliche Metriken und aggregierte Daten speichern. Kopien von Post-Inhalten und Einzelnutzerprofilen sind für den MVP entbehrlich. Backups und Archive unterliegen den plattformspezifischen Vorgaben zur Aktualisierung und Löschung. Ein Widerruf kann daher auch betroffene Reports und Backups erfassen.
- **Backup.** SQLite-Online-Backup-API erzeugt einen konsistenten Datenbankstand. Assets, Vorlagen und Berichtspdfs werden mit Prüfsummen und Schema-Version exportiert. Backup und Asset-Löschung koordinieren, damit referenzierte Dateien im Backup bleiben. Standardmäßig keine wiederverwendbaren Zugangsdaten mit exportieren. Nach Restore werden Verbindungen erneut autorisiert. Einen migrationsfähigen Secret-Transfer nur nach separater Entscheidung und mit verschlüsseltem Export anbieten.
- **Wiederherstellung.** Export zunächst in temporäres Verzeichnis entpacken und Prüfsummen, SQLite-Integrität und Schema prüfen. Vor Wechsel die Anwendung stoppen und ein Wiederherstellungsbackup erstellen. Im Restore den Versand bis zur Bestätigung pausieren, um historische Jobs und E-Mails nicht doppelt auszuführen. Testfälle umfassen defekte Archive, Asset-Verweise und Migrationen.
- **Server/NAS.** Anwendung und Daten per Export/Import migrieren. SQLite-Datei auf einem Dateisystem mit ausreichender Unterstützung für Dateisperren und WAL direkt beim Serverprozess betreiben. Ein SMB-/NFS-Verzeichnis eignet sich als Ziel für abgeschlossene Backup-Archive. NAS-CPU, Node-Native-Module und Chromium testen. Auf einem Server kann ein Dienst oder ein Container mit persistentem Volume laufen. Parallele Instanzen auf derselben SQLite-Datei sind außerhalb des Betriebsmodells.

## 6. Prüfung und Wartung

Die CI soll Format und Typen, Unit-/Integrations-Tests sowie Build prüfen. Fachtests decken fehlende Werte, Definitionen, Zeitgrenzen, DST, Quellenpriorität und Prozentänderungen ab. Integrations-Tests nutzen temporäre SQLite-Datenbanken und anonymisierte Anbieter-Fixtures für Seitenwechsel, Limits, Ablauf und Teilfehler. Scheduler und SMTP-Fehler werden mit kontrollierter Uhr und Test-Mailserver geprüft. End-to-End-Tests prüfen vom Kundenprofil bis zu Import, Dashboard und PDF. PDF-Prüfungen prüfen Inhalt und Layout für beide Sprachen, Windows-Abnahmen zusätzlich Neustart, Verzeichnisse mit Umlauten, Chromium-Start und Restore auf einer zweiten Installation.

Live-API-Abnahmen benötigen autorisierte Testkonten und erfolgen außerhalb der regulären CI. Release-Freigaben dokumentieren getestete Anbieterprodukte und konkrete Capability-Ergebnisse. [API-Abnahme](PLATFORM_APIS.md#abnahme-pro-konnektor) · [Roadmap](ROADMAP.md)
