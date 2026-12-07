# Social Media Tracker – Handbuch

## Auf einem Windows-PC testen

1. **Node.js 24 LTS installieren.** Wähle auf der Downloadseite **Version 24**, **Windows** und den **MSI-Installer** für deinen Systemtyp. **x64** passt zu den meisten PCs mit Intel- oder AMD-Prozessor. **ARM64** ist für Windows auf ARM. Der Installer enthält npm. [Node.js herunterladen](https://nodejs.org/en/download)
2. **Projekt herunterladen.** Öffne das GitHub-Repository und wähle **Code → Download ZIP**. Entpacke die ZIP-Datei vollständig. Git ist optional. [Repository öffnen](https://github.com/Katanakiri/Social-Media-Tracker) · [ZIP von main herunterladen](https://github.com/Katanakiri/Social-Media-Tracker/archive/refs/heads/main.zip)
3. Öffne im Explorer den entpackten Ordner, in dem `package.json` liegt. Tippe `powershell` in die Adresszeile des Explorers und drücke Enter. Führe die folgenden Befehle in diesem Fenster aus.

```powershell
node --version
npm.cmd --version
npm.cmd ci
npm.cmd run build
npm.cmd start -- --demo
```

`node --version` sollte mit `v24.` beginnen. Warte nach dem Start, bis im Terminal die lokale Adresse angezeigt wird. Öffne dann die App in Edge, Chrome oder Firefox. [Social Media Tracker auf diesem PC öffnen](http://127.0.0.1:3000/)

**Der Demo-Modus bringt Beispieldaten mit.** Die App verwendet eine integrierte SQLite-Datenbank. Für den Test reichen Node.js, die Projekt-ZIP und dein Browser. `npm.cmd ci` lädt die Abhängigkeiten über das Internet. Die Demo läuft nach der Installation lokal ohne Plattform-Zugangsdaten. Live-Abrufe und E-Mail-Versand benötigen die jeweiligen Zugänge sowie eine Internetverbindung.

Lass das Terminal offen, solange du die App nutzt. **Strg+C** beendet den Server. Für weitere Starts nach dem ersten Build genügt `npm.cmd start` im Projektordner. Die Daten bleiben im Verzeichnis `data` erhalten. Für einen frischen Start mit eigener Datenerfassung kannst du **Einstellungen → Demo entfernen** verwenden oder von Anfang an `npm.cmd start` auf einem leeren Datenverzeichnis ausführen.

### Wenn der Start auf Windows hakt

| Meldung | Prüfen |
|---|---|
| `node` oder `npm.cmd` wird nicht gefunden | PowerShell nach der Node-Installation schließen und neu öffnen. Mit `node --version` prüfen, welche Version aufgerufen wird. |
| `package.json` wurde nicht gefunden | Das Terminal im entpackten Ordner mit `package.json` öffnen. |
| PowerShell blockiert `npm.ps1` | Die Befehle mit `npm.cmd` wie oben ausführen. |
| Port 3000 wird bereits verwendet | In PowerShell `$env:SMT_PORT = '3001'` setzen, erneut starten und [Port 3001 im Browser öffnen](http://127.0.0.1:3001/). Bei bereits eingerichtetem OAuth muss die registrierte Rückrufadresse zum verwendeten Port passen. |
| Der Browser meldet, dass die Seite nicht erreichbar ist | Prüfen, ob `npm.cmd ci` und `npm.cmd run build` erfolgreich waren und der Server im offenen Terminal läuft. |

## Schnelltest mit Beispieldaten

1. Öffne **Dashboard**. Wähle bei Bedarf **Studio Nord** im Kundenfilter, damit du Beispieldaten siehst. Sobald eigene Kundenprofile existieren, zeigt die Gesamtauswahl die eigenen Profile.
2. Wähle **Letzte 4 volle Monate** und **Gleiche Daten im Vorjahr**. Schau dir die Monatskurve und die Tabelle **Tagesdurchschnitt im Vergleich** an.
3. Öffne **Berichte**, wähle die Kennzahlen und klicke **Vorschau**. Mit **PDF erstellen** landet der Bericht im Berichtsarchiv und kann dort heruntergeladen werden.
4. Lege unter **Kunden & Accounts** einen eigenen Testkunden und einen Plattform-Account an. Importiere die Beispielwerte aus dem Abschnitt zur Datenverwaltung. Den Testkunden kannst du anschließend gezielt wieder löschen.

## Kunden und Plattform-Accounts

- **Neuer Kunde** legt ein Profil an. Du kannst einen Namen, eine Gruppe, eine Akzentfarbe und ein Logo im PNG- oder JPEG-Format hinterlegen. Gruppen sind später auch für gemeinsame Zeitpläne nutzbar.
- **Account hinzufügen** ordnet dem Kunden eine Plattform und einen Accountnamen zu. Mit diesem Schritt stehen Dateiimport und manuelle Erfassung bereit. Der Live-Abruf wird separat unter **Verbindungen** eingerichtet.
- Über das Zahnrad bearbeitest du die Kundendaten. **Kunde löschen** öffnet eine Bestätigung. Dabei werden verknüpfte Accounts, Messwerte, Zugangsdaten, Ziele und Kundenzeitpläne entfernt. Bestehende PDFs bleiben im Archiv. Ausstehende automatische Sendungen des Kunden werden gestoppt.

## Dashboard und Inhalte

- Filtere nach **Kunde**, **Plattform**, **Account** und **Zeitraum**. Unter **Anpassen** legst du fest, welche Kennzahlenkarten du sehen möchtest. Wähle für den Verlauf eine Kennzahl und ein Linien- oder Balkendiagramm. Der Plattform-Mix zeigt die Aufrufe als Ringdiagramm, wenn die ausgewählten Plattformwerte vollständig vorliegen.
- Wähle als Vergleich den **vorherigen Zeitraum**, den **Monat vor dem Zeitraum**, die **gleichen Daten im Vorjahr** oder eigene Datumsgrenzen. Unter **Benutzerdefiniert** kannst du zusätzlich einen anderen Kunden, eine andere Plattform oder einen anderen Account als Vergleich wählen.
- Die Tabelle **Tagesdurchschnitt im Vergleich** berücksichtigt Tage, an denen für jeden ausgewählten Account ein Messwert vorliegt. Eine erfasste Null zählt dazu. Eine absolute oder prozentuale Änderung erscheint bei vollständiger, vergleichbarer Abdeckung beider Zeiträume. Für die Prozentänderung braucht der Vergleichswert einen positiven Ausgangswert. **Neue Abos / Follows** misst Zugänge im Zeitraum. **Follower** zeigt einen Bestand.
- Unter **Inhalte** findest du Beiträge, Videos und Reels der ausgewählten Veröffentlichungszeit. Suche und Sortierung helfen beim Ranking. Angezeigt werden die zuletzt erfassten kumulierten Kennzahlen. Ein Klick auf einen Inhalt öffnet seine Details und vorhandenen historischen Messpunkte. Über **Inhalt** kannst du einen eigenen Eintrag anlegen.

## Datenverwaltung

1. Wähle unter **Datenverwaltung** den **Ziel-Account** und eine CSV- oder XLSX-Datei. Die erste Zeile enthält die Spaltennamen. Bei Excel verwendet die App das erste Arbeitsblatt.
2. Wähle **Eine Spalte pro Kennzahl** für tägliche Tabellen oder **Eine Kennzahl pro Zeile** für einzelne Messwerte. Ordne die Spalten zu und klicke **Datei prüfen**.
3. Kontrolliere die Vorschau. Klicke **Daten übernehmen**, um die Werte zu speichern. Zeilenfehler verhindern das Speichern des gesamten Imports.

Speichere beispielsweise die folgenden Zeilen als UTF-8-Datei `beispiel.csv`. Wähle danach im Dashboard einen Zeitraum vom 30. November bis 2. Dezember 2026.

```csv
Datum;Aufrufe;Klicks;Likes;Impressionen
30.11.2026;120;16;8;430
01.12.2026;0;0;0;0
02.12.2026;180;23;14;610
```

Leere Kennzahlzellen in dieser Tabellenform bleiben unberücksichtigt. In der Zeilenform kannst du `day,metric,value,status,currency` zuordnen und Datenlücken mit `missing`, `pending`, `restricted` oder `unavailable` markieren. Beobachtete Werte haben den Status `observed`. Bei Erlösen ist ein Währungscode erforderlich. [Kennzahlschlüssel im Quellcode](src/shared/model.ts)

Über **Kennzahl erfassen** ergänzt du einzelne Werte oder markierst eine Datenlücke. Unter **Daten exportieren** kannst du die Messwerte für den ausgewählten Account als CSV oder XLSX herunterladen.

## Berichte und PDF

1. Öffne **Berichte** und lege Titel, Kunde, Plattform oder Account fest. Wähle den Zeitraum, den Vergleich und die Kennzahlen. Unter **Anderen Kunden oder Account vergleichen** stehen weitere Vergleichsfilter bereit.
2. Wähle Sprache, Akzentfarbe, Layout und Diagramm. Bei einem Kunden mit hinterlegtem Logo erscheint es im Bericht. Die PDF-Übersicht zeigt Kennzahlenkarten und ein Diagramm. Die Detailseite enthält Vergleichswerte, durchschnittliche Tageswerte und Datenabdeckung.
3. **Vorschau** zeigt das erzeugte PDF. **PDF erstellen** speichert es im **Berichtsarchiv**. Über **Vorlage speichern** kannst du die Konfiguration später wieder laden oder für geplante Berichte verwenden.

Automatische Berichte berechnen ihre Zeiträume je Lauf. Bei festen Vergleichsdaten in der gespeicherten Vorlage verwenden geplante Berichte den relativen Vorzeitraum.

## Plattformen verbinden

| Plattform | Zugang und verfügbare Daten |
|---|---|
| YouTube | Google Desktop-OAuth. Kanalberichte, Videozahlen und neue Abos. Erlöse und aggregierte Zielgruppendaten hängen von den Berechtigungen ab. |
| Instagram | Meta Facebook Login für ein professionelles Instagram-Konto, das mit einer Facebook-Seite verbunden ist. Verfügbare Reichweiten-, Follower- und Inhaltszahlen. |
| Facebook | Meta Facebook Login für verwaltete Seiten. Follower und verfügbare Beiträge, Reaktionen, Kommentare und Shares. |
| TikTok | Login Kit und Display API. Öffentliche Videos des autorisierten Kontos und ihre verfügbaren Kennzahlen. |
| LinkedIn, X, Twitch, Threads und weitere | Import und manuelle Erfassung. |

1. Lege den Kunden und den Plattform-Account unter **Kunden & Accounts** an.
2. Registriere eine passende OAuth-App beim Anbieter. Öffne **Verbindungen** im Tracker und hinterlege die Client-ID und das Client-Secret für die jeweilige Plattform. Verwende die angezeigte lokale Rückrufadresse. Sie enthält den exakten Plattformnamen, zum Beispiel `http://127.0.0.1:3000/api/oauth/callback/YouTube`.
3. Klicke beim Account auf **Anmelden** und bestätige den Zugriff beim Anbieter. Falls mehrere zulässige Plattformkonten zur Auswahl stehen, kannst du die offizielle Konto- oder Seiten-ID angeben.
4. Klicke **Jetzt abrufen**. Das **Protokoll** zeigt Abrufe und Fehler. Die Tabelle zeigt den Verbindungsstatus und, bei aktivem Zeitplan, den nächsten Abruf.

Die verfügbaren Kennzahlen hängen von Freigaben, Kontotyp und Scopes ab. Die Live-Adapter sind mit nachgebildeten Anbieterantworten geprüft. Eine Abnahme mit echten Plattformzugängen steht separat aus. [OAuth-Einrichtung](LOCAL_AUTH.md) · [Plattformen und API-Grenzen](PLATFORM_APIS.md)

## Automatisierungen, KPI-Ziele und E-Mail

- Unter **Automatisierungen → Zeitplan** wählst du **Berichte**, **Datensynchronisation** oder **Backup**. Lege fest, ob die Regel für alle Kunden, eine Gruppe oder einen einzelnen Kunden gilt. Kundenspezifische Regeln haben Vorrang vor Gruppen- und globalen Regeln.
- Lege ein Intervall in Tagen, eine lokale Stunde und die Zeitzone fest. Für Berichte wählst du zusätzlich eine Vorlage. Verpasste Berichtsläufe kannst du nur archivieren, alle oder nur den jüngsten versenden, manuell freigeben oder überspringen. Das Standardverhalten archiviert nachholbare PDFs und versendet den jüngsten versandfähigen Bericht, sobald Empfänger und SMTP eingerichtet sind.
- **SMTP** öffnet die Einstellungen für Server, Port, Absender und Zugangsdaten. Trage die Angaben deines Mailanbieters ein. Plane einen Test mit deiner eigenen Adresse ein, bevor du Kunden als Empfänger einträgst.
- Die App muss für pünktliche geplante Läufe geöffnet sein. Der Neustart verarbeitet verpasste Läufe nach der jeweiligen Regel. Abrufe lassen sich nur innerhalb der verfügbaren Historie des Anbieters nachholen. Unter **Laufhistorie** siehst du erledigte, übersprungene und fehlgeschlagene Läufe.
- Unter **KPI-Ziele → Ziel** kannst du für einen Kunden eine Kennzahl und einen Schwellenwert festlegen. Die Prüfung verwendet abgeschlossene Sieben-Tage-Fenster. Treffer und Laufprobleme erscheinen unter **Benachrichtigungen**.

## Einstellungen, Backup und Wiederherstellung

- Unter **Einstellungen** stellst du Sprache und Farbschema um. Dort kannst du auch Beispieldaten laden oder entfernen.
- **Backup herunterladen** speichert eine SQLite-Kopie mit Historie, Kundenlogos und Berichten. Geplante Backups werden standardmäßig unter `data/backups` abgelegt. Für einen anderen Rechner verwende die exportierte Kopie und autorisiere die Plattformverbindungen dort erneut.
- Für eine Wiederherstellung stoppe zuerst den Server mit **Strg+C**. Starte dann im Projektordner den folgenden Befehl und ersetze den Beispielpfad durch den Speicherort deiner Datei.

```powershell
npm.cmd start -- --restore "C:\Pfad\zum\tracker-backup.sqlite"
npm.cmd start
```

Der Restore legt eine Sicherung der vorherigen Datenbank an. Zugangsdaten sind in exportierten Backups ausgespart. Nach dem Wiederherstellen sind die Automatisierungen pausiert. Prüfe Zeitpläne und Empfänger, bevor du sie wieder aktivierst.
