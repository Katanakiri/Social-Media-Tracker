# Architektur und Datenmodell

## 1. Tech-Stack

| Bereich | Empfehlung | Begründung |
|---|---|---|
| Sprache und Laufzeit | TypeScript im strikten Modus, Node.js 24 LTS, npm-Workspaces mit Lockfile | Gemeinsame Typen und ein Toolchain-Workflow für Windows und Linux. Unterstützte Node-, Paket- und Browser-Versionen nach dem Windows-Test konkret festschreiben. |
| Backend | Fastify, REST unter `/api/v1`, JSON-Schema-Validierung und OpenAPI | Kleiner HTTP-Prozess mit klaren Eingabe- und Ausgabegrenzen. Im Auslieferungsbetrieb liefert derselbe Prozess das gebaute Frontend aus. |
| Frontend | React, Vite, React Router, TanStack Query, CSS-Variablen, i18next und `Intl` | Getrennte Routen für Dashboard, Inhalte, Reports und Einstellungen. Zentraler Abfragecache, konsistente Übersetzungen, Design-Tokens für Light/Dark. |
| Diagramme | Apache ECharts | Linien, Balken und Ringdiagramme mit gemeinsamen Diagrammdaten für Vorschau und PDF. Tabellenansicht als zugängliche Alternative. |
| Datenbank | SQLite mit `better-sqlite3`, Drizzle und versionierten SQL-Migrationen | Transaktionen, Indizes und lokale Backups ohne separaten Datenbankdienst. Native Binärpakete und Datenträgerpfade für Windows x64 und später für die Zielhardware prüfen. |
| PDF und Mail | HTML/CSS-Druckvorlagen, Playwright Chromium, Nodemailer für SMTP | Vorschau und PDF nutzen dasselbe Berichtsmodell. Lokale Schriften und Assets machen den Export offline möglich. Chromium ist die größte zusätzliche Laufzeitabhängigkeit und wird pro Zielsystem geprüft. |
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

Vorgeschlagene Struktur nach Freigabe: `apps/web` für die Oberfläche, `apps/server` für HTTP, Fachmodule und Jobs, `packages/contracts` für gemeinsame öffentliche Schemas. Ein Modul verwaltet seine Schreiboperationen und bietet typisierte Anwendungsfunktionen an. Dashboard und Reports nutzen denselben Analysecode. API-Adapter kennen Plattformformate, Plattform-IDs, Scopes und Quoten. Sie liefern normalisierte Daten an das Importmodul und schreiben keine Reports oder Einschätzungen. Ein Adapter kann schrittweise Authentifizierung, Account-Erkennung, Inhaltslisten, Snapshots oder Tagesberichte unterstützen.

Der Browser bezieht Daten von derselben Origin. Plattformzugriffe, Token und SMTP bleiben im Backend. Der Scheduler läuft zunächst im selben Prozess. Längere Aufträge werden über eine persistente Lauf-ID gestartet und können über die Oberfläche abgefragt werden. Ein begrenzter Pool verhindert, dass parallele Abrufe, Exporte oder Chromium-Prozesse den Rechner überlasten.

## 3. Relationales Datenmodell

Tabellennamen und Eindeutigkeitsregeln sind ein Entwurf. Technische Zeitpunkte werden in UTC gespeichert. Fachliche Tageswerte behalten das Datum und die Quellzeitzone. Kundenzeitzonen verwenden IANA-Kennungen. FKs und Statuswerte werden in der Datenbank abgesichert.

| Entität | Wesentliche Felder und Regeln |
|---|---|
| `customer_groups`, `customers` | ID, Name, optionale Gruppe, Kundenzone, Sprache für Reports, optionales Logo. Pro Kunde zunächst höchstens eine Gruppe. |
| `social_accounts` | Kunde, Plattform, eindeutige externe ID innerhalb der Plattform, Anzeigename und Accounttyp. Lokal importierte Accounts erhalten eine stabile lokale ID. Verknüpfung mit einer späteren API-Identität erfordert explizite Zuordnung. |
| `api_connections`, `connection_accounts` | Anbieter, gesicherte Zugangsdatenreferenz, freigegebene Scopes, Ablauf, Capability-Stand, letzter Versuch, letzter Erfolg, Status und letzter bereinigter Fehler. Zuordnung mehrerer Accounts bei gemeinsam autorisiertem Anbieterzugang möglich. |
| `content_items` | Account, externe oder lokale Inhalts-ID, Typ, Titel, URL, Veröffentlichung, optionaler Elternbezug für Varianten. Eindeutigkeit pro Account. Erlaubt einen unbekannten Typ. |
| `analysis_subjects` | Einheitliches Messziel mit FK auf genau einen Account oder einen Inhalt. Ein eindeutiges Messziel je Account bzw. Inhalt verhindert mehrdeutige Zuordnungen. |
| `metric_definitions` | Stabile Metrik-ID und Versionsnummer, Plattformdefinition, Einheit, zeitliche Semantik, Aggregationsregel, Verfügbarkeit, Definition des Nenners bei Raten und Vergleichsgruppe. Änderungen an Definition oder Zählweise erzeugen eine neue Version. |
| `metric_observations` | Messziel, Metrikversion, fachlicher Zeitraum oder deterministischer Snapshot-Slot, Segment, Einheit/Währung, Wert und Status, Quelltyp, Quellreferenz, tatsächlicher Beobachtungs- bzw. Abrufzeitpunkt. Eindeutig je Kombination aus Messziel, Metrik, Fenster, Segment, Einheit und Quelle. Idempotenter API-Upsert und nachvollziehbare Importkorrektur. |
| `data_batches`, `sync_state` | Importcharge oder Job, Quellformat, Schema-Version, Status, Summen, betroffene Bereiche und Fehler. Synchronisationsstatus hält Cursor, geprüfte Fenster, letzte gesicherte Werte und gegebenenfalls Quotenbeobachtungen. |
| `dashboard_configs` | Bereich, Widget-Reihenfolge, Metrik, Diagrammtyp, Filtervoreinstellungen. Versionierte JSON-Konfiguration für Layout. |
| `report_templates`, `report_artifacts` | Versionierte Vorlagen mit Kennzahlen, Diagrammen, Filtern, Layout, Sprache, Farben und Logo. Archiv referenziert die konkrete Version, Datenstand, Abdeckung, PDF-Datei und Prüfsumme. |
| `automation_rules`, `job_runs`, `report_deliveries` | Regel mit genau einem Geltungsbereich, Aufgabe, Zeitplan, Zone und Aktivstatus. Persistente Läufe mit Fälligkeit, Fenster, Status, Lease und Versuchen. Versandstatus und Versandhistorie je Report und Empfänger. |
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

### Betrieb und Leistung

SQLite läuft mit Foreign Keys, WAL, kurzer Schreibtransaktion und konfiguriertem Busy-Timeout. Indizes beginnen mit den häufigsten Zugriffswegen, etwa Account und Veröffentlichungszeit, Messziel und Metrikversion mit Fenster sowie Jobstatus und Fälligkeit. Inhalte und Listen werden paginiert. Abrufe nutzen Batches, inkrementelle Zeitfenster und eine begrenzte Auswahl aktiver Inhalte je Konto. Erst Lastmessungen entscheiden über Voraggregation, zusätzliche Indizes oder eine separate Datenbank.

## 4. Automatisierungen, Berichte und Wiederanlauf

1. Pro Regel und Aufgabe gilt die spezifischste Einstellung mit explizitem Aus-Schalter in der Reihenfolge **Kunde → Gruppe → global**. Ein Kundenstatus zeigt den effektiven Zeitplan, dessen Herkunft und den nächsten Lauf. Frequenz, Zeitzone, Ziele und Empfänger sind getrennte fachliche Einstellungen.
2. Der Scheduler legt Läufe anhand eines eindeutigen Schlüssels aus Aufgabe, Regel, Ziel und Sollzeit bzw. Datenfenster an. Transaktionen und Leases schützen vor paralleler Übernahme, nach Ablauf kann ein unterbrochener Job erneut übernommen werden. API-Abruf und manueller Abruf verwenden dieselbe Logik und Konfliktprüfung.
3. Beim Start werden ab einem persistenten Fortschritt die verpassten, zulässigen Abruffenster bestimmt. Historisch abrufbare Zeiträume können in Batches nachgezogen werden. Fehlende Snapshot-Zeitpunkte, nicht mehr abrufbare Fenster und temporäre Limits erscheinen als eigene Statusfälle. Wiederholungen respektieren `Retry-After` und Backoff.
4. Ein Berichtslauf erzeugt zuerst einen unveränderlichen Datenstand für das Berichtsfenster. Vorschau und PDF teilen dieselbe Vorlage mit sicheren lokalen Assets. Das Erstellen, Speichern und Versenden sind getrennte Schritte mit wiederaufnehmbaren Statusübergängen. Nachgeholte PDFs werden archiviert. Standardvorschlag für verpasste E-Mails ist der jüngste gültige Bericht je Regel, weitere nur nach expliziter Einstellung.
5. Je Empfänger wird der Versand einzeln protokolliert. Ein SMTP-Abbruch nach serverseitiger Annahme kann einen unklaren Zustellstatus erzeugen. Diesen Fall sichtbar machen und eine bewusste Wiederholung ermöglichen. Ein eindeutiger Schlüssel und stabile Message-ID helfen bei der Zuordnung, SMTP garantiert keine einmalige Zustellung.
6. Benachrichtigungen werden bei Zustandsübergängen für Zielerreichung, Grenzwertverletzung und Laufprobleme protokolliert. Mindestdatenmenge, Abklingzeit und Deduplizierung begrenzen Wiederholungen. In-App-Meldungen sind der Standard, E-Mail kann später ergänzt werden.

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
