# Social Media Tracker

Lokale Webanwendung zur Analyse mehrerer Kunden und ihrer Social-Media-Accounts. Kundenprofile bündeln Plattformkonten, Logos, Kennzahlen und Berichte. Messwerte, PDF-Archiv und Einstellungen liegen in einer lokalen SQLite-Datenbank. Die Kernfunktionen arbeiten ohne KI.

## Start auf Windows oder Linux

Für Windows führt das Handbuch vom Node.js-Installer und ZIP-Download bis zum ersten Demo-Bericht. Es erklärt außerdem die Funktionen Schritt für Schritt. [Windows-Start und Funktionshandbuch](HANDBUCH.md)

Node.js 24 LTS und npm installieren. Im Repository ausführen:

```sh
npm ci
npm run build
npm start
```

Im Browser **http://127.0.0.1:3000** öffnen. Der Server lauscht auf der lokalen Schnittstelle. Beim ersten Start ist der Datenbestand leer. Mit **Demo laden** im Dashboard lassen sich gekennzeichnete Beispieldaten ansehen. Alternativ startet `npm start -- --demo` beim ersten Start direkt mit einer Demo. Sobald ein echtes Kundenprofil existiert, sind Beispielwerte nur in der expliziten Demo-Auswahl enthalten.

Für die Entwicklung laufen `npm run dev:api` und `npm run dev` in zwei Terminals. Für die OAuth-Rückrufe den lokalen Anwendungsserver auf Port 3000 benutzen. `SMT_PORT` ändert den Produktionsport. `SMT_DATA_DIR` bestimmt das Datenverzeichnis, standardmäßig `data/`. `SMT_KEY_FILE` kann auf eine getrennte, zugriffsgeschützte Schlüsseldatei zeigen. Ohne Angabe verwendet die Anwendung `data/.key`. Auf gemeinsam genutzten Windows-PCs Daten und Schlüssel im eigenen Benutzerprofil mit geeigneten Windows-Berechtigungen ablegen.

## Funktionen

- Kundenprofile mit optionaler Berichtsgruppe, Berichts-E-Mail, Akzentfarbe, Logo und mehreren Plattform-Accounts
- Dashboard und Inhalte mit Filter, Suche, Sortierung, konfigurierbaren KPIs, Linien-, Balken- und Ringdiagrammen, Zeitvergleichen und Datenabdeckung
- CSV-/XLSX-Import mit Spaltenzuordnung, Prüfung und Vorschau, manuelle Messwerte, Inhaltsmesspunkte und CSV-/XLSX-Export
- Berichte pro Kunde, Plattform oder Account und Gruppenberichte mit Aufschlüsselung je Kunde, separaten PDFs, wählbaren Diagrammen je Kennzahl, Vorschau, Vorlagen und Archiv
- Direkter PDF-Versand an die gespeicherte Kundenadresse, geplante Abrufe, Berichte und Backups mit Regeln pro Kunde, Gruppe und Installation sowie konfigurierbaren Nachholmodi
- KPI-Ziele, Meldungen, Abruf- und Laufhistorie, Deutsch/Englisch und Hell-/Dunkelmodus

### Plattformen verbinden

1. Die registrierte Entwickler-App einmal unter **Einstellungen → Plattform-Integrationen** hinterlegen. Der Dialog zeigt die lokale Standard-Callback-Adresse. Bestehende Entwickler-App-Konfigurationen können dort weiterverwendet werden.
2. Unter **Verbindungen → Account verbinden** die Plattform und das Kundenprofil auswählen, sich beim Anbieter anmelden und den Zugriff bestätigen. Der Tracker übernimmt den autorisierten Namen, die externe ID und das verfügbare Profilbild. Bei mehreren autorisierten Accounts erscheint eine Auswahl nach Namen.
3. **Jetzt abrufen** startet den ersten Abruf. Bei vorhandenem Import-Account kannst du **Account verbinden** in dessen Zeile nutzen und die bisherigen Messwerte dem bestehenden Tracker-Account zugeordnet lassen. Die Token-Erneuerung erfolgt im Backend während des Abrufs. Ein neuer Login wird bei abgelaufenem oder widerrufenem Zugriff angefordert.

Für YouTube kannst du im Tracker die JSON-Datei der Google-**Desktop-App** hochladen. Der lokale Rückruf wird dabei automatisch gesetzt. Eine Schritt-für-Schritt-Anleitung führt durch den Google-Login, den ersten Abruf und das Trennen. [YouTube auf dem eigenen PC verbinden](HANDBUCH.md#youtube-lokal-verbinden)

| Plattform | Implementierter Zugang und Datenumfang |
|---|---|
| YouTube | Google Desktop-OAuth mit PKCE für Kanalberichte und Videostatistiken. Öffentliches Monitoring mit Data-API-Schlüssel für Kanalstände und öffentliche Uploads. [Monitoring einrichten](HANDBUCH.md#öffentliche-youtube-kanäle-beobachten) |
| Instagram | Meta Facebook Login für professionelle Instagram-Konten, die mit einer Facebook-Seite verbunden sind. Reichweite, Follower und verfügbare Inhaltswerte. |
| Facebook | Meta Facebook Login für verwaltete Seiten. Follower und die verfügbaren Reaktionen, Kommentare und Shares der gelisteten Beiträge. |
| TikTok | Login Kit und Display API. Öffentliche Videos des autorisierten Kontos mit den verfügbaren kumulierten Zählern. |
| LinkedIn, X, Twitch, Threads und weitere | Kundenkonten mit Dateiimport und manueller Erfassung. |

Die Live-Abnahme mit echten Konten hängt von App-Registrierung, erlaubter lokaler Rückrufadresse, Rollen, Scopes und Anbieterfreigaben ab. Die lokale Anwendung enthält keinen externen Callback-Dienst. Für die Nutzung ist kein kostenpflichtiger Tarif vorausgesetzt. [Lokale API-Authentifizierung](LOCAL_AUTH.md) · [Plattform- und Kostenübersicht](PLATFORM_APIS.md)

### Daten und Betrieb

- **Import:** Wähle den Ziel-Account und eine CSV- oder XLSX-Datei mit Spaltennamen in der ersten Zeile. Ordne im Datumsformat ISO (`2026-12-01`) oder TT.MM.JJJJ (`01.12.2026`) erfasste Tage sowie Kennzahlspalten wie `Aufrufe` und `Likes` zu. Alternativ unterstützen die Spalten `day,metric,value,status,currency` je Zeile eine einzelne Kennzahl. Gültige Schlüssel stehen in [model.ts](src/shared/model.ts). Mögliche Statuswerte sind `observed`, `missing`, `pending`, `restricted` und `unavailable`. Erlöse brauchen einen Währungscode. Zahlen können einen Dezimalpunkt oder ein Dezimalkomma enthalten. Leere Felder in Kennzahlspalten bleiben unberücksichtigt und 0 wird importiert. Die Prüfung speichert erst nach Auswahl von **Daten übernehmen** und nur bei fehlerfreien Zeilen.
- **Kunden löschen:** Unter **Kunden & Accounts** führt **Kunde löschen** zur Bestätigung. Das Löschen entfernt Accounts, Messwerte, Zugangsdaten, Ziele, Kundenzeitpläne und betroffene Monitoring-PDFs. Die übrigen PDFs bleiben im Archiv. Ausstehende geplante Sendungen des Kunden werden gestoppt.
- **Vergleiche.** Dashboard und Berichte unterstützen frei gewählte mehrjährige Zeiträume, den gesamten gespeicherten Zeitraum und eigene Vergleichsfenster. Im Dashboard zeigt die Vergleichstabelle den Durchschnitt pro vollständig erfasstem Tag. Änderungen werden bei vollständiger Abdeckung beider Zeiträume berechnet. Bestandswerte wie Follower stehen getrennt von neu gewonnenen Abos und Follows. Der YouTube-Adapter liest neue Abos aus Analytics, sofern der Anbieter sie liefert.
- **Berichte.** Wähle je Kennzahl Zahlen, ein Linien- oder ein Balkendiagramm. Die Plattformübersicht ist separat schaltbar. Lange Verläufe werden in Monats- oder Jahresabschnitte gebündelt. PDF-Vorschau und Export zeigen auch für lückenhafte oder leere Zeiträume die Datenabdeckung. Der Standardtitel folgt der PDF-Sprache. Gespeicherte PDFs mit Kundenzuordnung lassen sich direkt aus dem Archiv an eine bestätigte Kundenadresse senden, sobald SMTP eingerichtet ist. [Berichte und direkter Versand](HANDBUCH.md#berichte-und-pdf)
- **Datenabruf.** Dashboard und Berichte laden abrufbare Tagesdaten für vorhandene Lücken automatisch nach. Mehrjährige Abrufe arbeiten in Abschnitten mit Fortschrittsanzeige. Gespeicherte Daten bleiben bei einem API-Limit nutzbar. Die Datenabdeckung steht separat bei den Kennzahlen. Die Inhaltstabelle führt Lebenszeitstände separat. [Lange Zeiträume abrufen](HANDBUCH.md#lange-zeiträume-abrufen)
- **Automatisierung:** Zeitpläne verwenden ganze Tagesintervalle und eine lokale Stunde in der gewählten Zeitzone. Neue Zeitpläne schlagen `Europe/Berlin` vor. Bestehende Regeln behalten UTC bis zur Änderung der Zeitzone. Überspringt die Zeitumstellung eine Uhrzeit, verschiebt sich der Termin um die Dauer der Umstellung nach hinten. Bei einer doppelt vorkommenden Uhrzeit gilt der erste Termin. Berichtszeiträume richten sich nach dem Kalendertag der Regel. Kundenregeln übersteuern Gruppenregeln, diese übersteuern globale Regeln. Verpasste Berichte werden standardmäßig archiviert und der jüngste verschickt, sofern SMTP und Empfänger eingerichtet sind. Modi für manuelle Freigabe, Archivieren, Versand aller Berichte und Überspringen stehen zur Verfügung.
- **Backup:** Die exportierte SQLite-Kopie enthält Historie, Assets und PDFs. Zugangsdaten sind ausgespart. Für die Wiederherstellung den laufenden Server zuerst stoppen und den Befehl unten ausführen. Die bisherige Datenbank wird gesichert. Automatisierungen starten nach einer Wiederherstellung pausiert. Verbindungen anschließend neu autorisieren.

```sh
npm start -- --restore tracker-backup.sqlite
```

## Verifikation und Ausbau

`npm run typecheck`, `npm test` und `npm run build` prüfen den Stand. Die Tests decken unter anderem Import, Nullwerte und Datenlücken, Gruppen- und Einzel-PDFs, Versand mit bestätigter Adresse, Backup, einen nachgebildeten YouTube-OAuth-Ablauf und die Nachholmodi ab. Windows- und Linux-CI ist eingerichtet. Live-Zugänge und tatsächliche SMTP-Zustellung stehen zur Abnahme aus.

[Architektur und Datenmodell](ARCHITECTURE.md) · [Roadmap](ROADMAP.md) · [Machbarkeit aller Anforderungen](REQUIREMENTS.md) · [Arbeitsanweisungen](AGENTS.md) · [Bestandsaufnahme der Projektgrenzen](GRENZEN.md)
