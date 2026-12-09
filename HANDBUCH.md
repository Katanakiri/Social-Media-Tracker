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

### Eine vorhandene Installation aktualisieren

1. Stoppe den Tracker mit **Strg+C** und sichere den bisherigen Ordner `data` vollständig. Er enthält auch die Schlüsseldatei `.key`, die bestehende Plattform- und Mailzugänge entschlüsselt. Bei einem abweichenden `SMT_DATA_DIR` oder `SMT_KEY_FILE` sichere die dort angegebenen Dateien.
2. Lade die neue ZIP herunter und entpacke sie in einen neuen Ordner. Kopiere den vollständigen alten Ordner `data` hinein. Wenn du das Repository mit Git geklont hast, kannst du im bestehenden Projektordner `git pull` ausführen und dort weiterarbeiten. [Aktuelle ZIP herunterladen](https://github.com/Katanakiri/Social-Media-Tracker/archive/refs/heads/main.zip)
3. Öffne PowerShell im aktualisierten Ordner und führe `npm.cmd ci`, `npm.cmd run build` und `npm.cmd start` aus. Die Datenbank wird beim Start aktualisiert.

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

- **Neuer Kunde** legt ein Profil an. Du kannst eine Akzentfarbe, ein PNG- oder JPEG-Logo und eine **E-Mail für Berichte** hinterlegen. Die **Berichtsgruppe** ist optional. Trage beispielsweise bei **Studio Nord** und **Studio West** denselben Gruppennamen **Studio-Verbund** ein. Beide Kunden behalten dabei ihre eigenen Plattform-Accounts, Logos und E-Mail-Adressen.
- **Account verbinden** startet den Anbieter-Login für ein Kundenprofil. **Manuell hinzufügen** legt einen Account für Dateiimport und manuelle Erfassung an. Ein bereits manuell hinzugefügter Account kann später in seiner Zeile unter **Verbindungen** mit dem Anbieter verbunden werden.
- Über das Zahnrad bearbeitest du die Kundendaten. **Kunde löschen** öffnet eine Bestätigung. Dabei werden verknüpfte Accounts, Messwerte, Zugangsdaten, Ziele, Kundenzeitpläne und betroffene Monitoring-PDFs entfernt. Ausstehende automatische Sendungen des Kunden werden gestoppt.

## Dashboard und Inhalte

- Filtere nach **Kunde**, **Plattform**, **Account** und **Zeitraum**. Unter **Anpassen** legst du fest, welche Kennzahlenkarten du sehen möchtest. Wähle für den Verlauf eine Kennzahl und ein Linien- oder Balkendiagramm. Der Plattform-Mix zeigt die Aufrufe als Ringdiagramm, wenn die ausgewählten Plattformwerte vollständig vorliegen.
- **Benutzerdefiniert** erlaubt mehrjährige Zeiträume. **Gesamter verfügbarer Zeitraum** berücksichtigt pro Account die gespeicherten Messwerte oder ersatzweise die Veröffentlichungsdaten. Für verbundene YouTube-Kanäle mit bekanntem Erstellungsdatum schließt die Auswahl den potenziell abrufbaren Zeitraum ab der Erstellung bis zum letzten abgeschlossenen YouTube-Tag ein. Der Tracker prüft diesen Zeitraum auf abrufbare Daten. Nach einem Filterwechsel kannst du die Schnellauswahl erneut anwenden.
- Wähle als Vergleich den **vorherigen Zeitraum**, den **Monat vor dem Zeitraum**, die **gleichen Daten im Vorjahr** oder eigene Datumsgrenzen. Unter **Benutzerdefiniert** kannst du zusätzlich einen anderen Kunden, eine andere Plattform oder einen anderen Account als Vergleich wählen.
- Die Tabelle **Tagesdurchschnitt im Vergleich** berücksichtigt Tage, an denen für jeden damals bereits bestehenden Account ein Messwert vorliegt. Eine erfasste Null zählt dazu. Änderungen setzen vollständige, vergleichbare Daten voraus. Wenn sich bei einem zeitlichen Gruppenvergleich die Zusammensetzung der Accounts ändert, zeigt der Tracker beide Werte und weist auf den geänderten Account-Bestand hin. Für die Prozentänderung braucht der Vergleichswert einen positiven Ausgangswert. **Neue Abos / Follows** misst Zugänge im Zeitraum. **Follower** zeigt einen Bestand.
- Für lange Zeiträume bündelt das Verlaufsdiagramm die Messwerte in Monats- oder Jahresabschnitte. Durchschnittswerte basieren auf den erfassten Tagen. Zeitabschnitte ohne Messwerte bleiben leer. Die Abdeckung zählt je Kennzahl die erfassten gegen die erwarteten Account-Tage. Tage vor der bestätigten Erstellung eines Accounts werden separat ausgewiesen und gehen auch in Gruppenberichten aus dem Nenner heraus. Für Bestandskennzahlen zählt der jeweilige Stichtag.
- Wenn du einen Zeitraum wählst, prüft der Tracker den gewählten und den Vergleichszeitraum auf Lücken. Bei verbundenen Konten lädt er abrufbare Tageswerte automatisch nach. Dashboard und Inhaltsansicht aktualisieren die Kennzahlen nach dem Abruf. Die Fortschrittsanzeige nennt die verarbeiteten Abschnitte.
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

1. Öffne **Berichte** und wähle Kunde oder Berichtsgruppe, Zeitraum und Vergleich. Bei Bedarf kannst du nach Plattform oder Account filtern. Für Haupt- und Vergleichszeitraum kannst du freie Datumsgrenzen oder **Gesamter verfügbarer Zeitraum** wählen. Unter **Anderen Kunden oder Account vergleichen** stehen weitere Vergleichsfilter bereit.
2. Wähle für jede Kennzahl **Ausblenden**, **Nur Zahlen**, **Zahlen + Linie** oder **Zahlen + Balken**. **Übersichtsdiagramm: Aufrufe je Plattform** schaltet ein separates Ringdiagramm ein, sobald vollständige Aufrufzahlen vorliegen. Die Detailseite zeigt Vergleiche, Tagesdurchschnitte und Datenabdeckung.
3. Wähle die Sprache des PDFs, Layout und Akzentfarbe. Der Standardtitel wechselt zwischen **Social-Media-Bericht** und **Social Media Report**. Ein eigener Titel bleibt erhalten. Das hinterlegte Kundenlogo erscheint im Einzelbericht.
4. **Vorschau** öffnet das PDF. **PDF erstellen** speichert es im **Berichtsarchiv**. Wählst du eine Berichtsgruppe, enthält das PDF die Gesamtübersicht und die Zahlen je Kunde. **Einzel-PDFs erstellen** legt für dieselbe Auswahl zusätzlich separate Berichte je Kunde im Archiv ab.
5. Über **Vorlage speichern** kannst du die Auswahl später wieder laden und in einem Zeitplan verwenden. Automatische Berichte berechnen ihre Zeiträume je Lauf. Bei festen Vergleichsdaten in der Vorlage verwenden sie den relativen Vorzeitraum.

Vor Vorschau und PDF-Erstellung prüft der Tracker dieselben Datenquellen wie das Dashboard und lädt fehlende Tageswerte nach. Berichte lassen sich auch bei lückenhafter oder leerer Historie erstellen. Die Kennzahlen erscheinen als Zahlen, die Datenabdeckung steht separat. **28/2588 erfasst** bedeutet, dass für die Kennzahl 28 von 2.588 erwarteten Tagen einen Messwert haben. Die Detailseite zeigt die Abdeckung beider Zeiträume. Ein fehlender Wert erscheint als **—**, eine gemessene Null als `0`. Erstelle ältere PDFs erneut, um die aktuelle Darstellung zu übernehmen.

Unter **Inhalte** verwenden die Aufrufe für die ausgewählten Accounts dieselben Zeitraumdaten wie Dashboard und PDF. Die Tabelle darunter filtert nach Veröffentlichungsdatum und zeigt je Video oder Beitrag den zuletzt erfassten **Lebenszeitstand**. Ein Video mit 1.909 Aufrufen über seine gesamte Laufzeit kann deshalb neben einer kleineren Aufrufzahl für den gewählten Zeitraum stehen. [YouTube-Videozähler](https://developers.google.com/youtube/v3/docs/videos#statistics) · [YouTube-Analytics-Abfrage](https://developers.google.com/youtube/analytics/reference/reports/query)

### Ein PDF direkt per E-Mail versenden

1. Öffne unter **Kunden & Accounts** mit dem Zahnrad **Kunde bearbeiten**. Hinterlege die **E-Mail für Berichte**.
2. Öffne **Automatisierungen → E-Mail einrichten**. Speichere SMTP-Host, Port, Absender und Zugangsdaten laut Mailanbieter. Öffne den Dialog erneut und klicke **Gespeicherten Zugang testen**. Der Test prüft die Verbindung, ohne eine Nachricht zu verschicken.
3. Erstelle den Bericht und öffne im Archiv **Per E-Mail senden**. Kontrolliere die vorgeschlagene Adresse und bestätige mit **PDF jetzt senden**. Dafür brauchst du keinen Zeitplan. Bei mehreren hinterlegten Gruppenadressen wählst du den Empfänger. Diese Person bekommt das vollständige Gruppen-PDF. Für je ein PDF an Studio Nord und Studio West verwende die beiden Einzelberichte.

PDFs aus älteren App-Versionen können ohne hinterlegte Kundenzuordnung im Archiv stehen. Erstelle sie für den direkten Versand erneut.

## Plattformen verbinden

| Plattform | Zugang und verfügbare Daten |
|---|---|
| YouTube | Google Desktop-OAuth. Kanalberichte, Videozahlen und neue Abos. Erlöse und aggregierte Zielgruppendaten hängen von den Berechtigungen ab. |
| Instagram | Meta Facebook Login für ein professionelles Instagram-Konto, das mit einer Facebook-Seite verbunden ist. Verfügbare Reichweiten-, Follower- und Inhaltszahlen. |
| Facebook | Meta Facebook Login für verwaltete Seiten. Follower und verfügbare Beiträge, Reaktionen, Kommentare und Shares. |
| TikTok | Login Kit und Display API. Öffentliche Videos des autorisierten Kontos und ihre verfügbaren Kennzahlen. |
| LinkedIn, X, Twitch, Threads und weitere | Import und manuelle Erfassung. |

1. Richte als Betreiber die registrierte Entwickler-App einmal unter **Einstellungen → Plattform-Integrationen** ein. Dort liegen Client-ID, Client-Secret und die Callback-Adresse. Für öffentliches YouTube-Monitoring genügt ein [YouTube-API-Schlüssel](#öffentliche-youtube-kanäle-beobachten).
2. Wähle **Verbindungen → Account verbinden**, die Plattform und das Kundenprofil. Melde dich auf der offiziellen Seite des Anbieters an und bestätige die angeforderten Rechte.
3. Der Tracker übernimmt den autorisierten Account mit Namen, externer ID und Profilbild, sofern der Anbieter eines liefert. YouTube liefert zusätzlich den Zeitpunkt der Kanalerstellung. Für bereits verbundene Kanäle wird er beim nächsten Abruf oder bei der Auswahl der verfügbaren Historie ergänzt. Unter **Verbindungen** steht das Datum in UTC. Bei mehreren verfügbaren Accounts wählst du den richtigen nach Namen aus. Ein bereits verbundener Account desselben Kunden wird anhand der externen ID wiedererkannt.
4. Klicke **Jetzt abrufen**, bestätige das gewünschte Datumsfenster und klicke **Abruf starten**. Das **Protokoll** zeigt Abrufe, Teile außerhalb der verfügbaren Historie und Fehler. Die Tabelle zeigt den Verbindungsstatus und, bei aktivem Zeitplan, den nächsten Abruf. Bei technisch notwendiger Neuautorisierung erscheint **Erneut anmelden**.

### Öffentliche YouTube-Kanäle beobachten

1. Aktiviere im eigenen Google-Cloud-Projekt die **YouTube Data API v3**. Erstelle unter **APIs und Dienste → Anmeldedaten** einen API-Schlüssel und beschränke ihn in der Google Cloud Console auf die YouTube Data API v3. Hinterlege ihn unter **Einstellungen → Plattform-Integrationen → YouTube**. Für diesen Modus können die OAuth-Felder leer bleiben. [API-Schlüssel einrichten](https://developers.google.com/youtube/v3/getting-started)
2. Wähle unter **Verbindungen → Öffentlichen Kanal hinzufügen** ein Kundenprofil. Suche mit dem Kanalnamen, `@Handle`, der `UC…`-Kanal-ID oder einem YouTube-Link. Wähle den gewünschten Treffer anhand von Name, Bild und Kanal-ID. Bei älteren `/c/…`-Adressen verwendet der Tracker die Kanalsuche. Beim Hinzufügen speichert er den ersten Stand.
3. **Jetzt abrufen** aktualisiert Profil und öffentliche Zahlen. Unter **Automatisierungen → Zeitplan → Datensynchronisation** kannst du den Abruf wie gewohnt für Kunde, Gruppe oder Installation planen. Versäumte Termine können einen aktuellen Abruf auslösen. Frühere Kanalstände sind erst ab dem ersten tatsächlichen Abruf verfügbar. Abrufe desselben UTC-Tags aktualisieren den Tagesstand. [Quoten und Methodenkosten](https://developers.google.com/youtube/v3/determine_quota_cost)
4. Wähle den Kanal im **Dashboard** oder im **Bericht**. **Gesamter verfügbarer Zeitraum** berücksichtigt bei Monitoring-Kanälen gespeicherte Kanalstände und Veröffentlichungsdaten. Der Bereich **Öffentliches YouTube-Monitoring** zeigt den jüngsten gespeicherten Kanalstand sowie die Messpunkte im ausgewählten Zeitraum und im Vergleichszeitraum. Fehlende Messpunkte werden ausdrücklich ausgewiesen. Für ausgeblendete Kennzahlen erscheint **—**. Abonnentenzahlen können von YouTube gerundet werden. [YouTube-Kanalstatistiken](https://developers.google.com/youtube/v3/docs/channels#statistics)
5. Unter **Inhalte**, im Dashboard und im PDF kannst du die im ausgewählten Zeitraum veröffentlichten öffentlichen Videos ansehen. Das Veröffentlichungsdatum filtert die Liste. Aufrufe, Likes und Kommentare sind kumulierte Zähler zum angezeigten Abrufdatum. Veröffentlichung und Abruf werden in UTC ausgewiesen. Die öffentliche API liefert keine rückwirkenden Tageszahlen. Unter **Inhalte** führt ein Klick auf das Video zu den gespeicherten YouTube-Metadaten. [YouTube-Videostatistiken](https://developers.google.com/youtube/v3/docs/videos#statistics)

**Wenn ältere Uploads fehlen:** Starte nach dem Update einmal **Jetzt abrufen**. Das gilt für öffentliche und verbundene YouTube-Kanäle. Der Tracker liest alle von YouTube gelieferten Upload-Seiten, unabhängig vom ausgewählten Berichtsdatenbereich. YouTube erlaubt dabei bis zu 50 Video-IDs pro Abruf. Bei längeren Läufen siehst du die bearbeiteten Seiten und gespeicherten Videos. Bricht der Abruf ab, nutze **Jetzt abrufen** beziehungsweise **Abruf fortsetzen**. Bereits gespeicherte Seiten bleiben nach einem Neustart verfügbar. Bei einem abgelaufenen YouTube-Seitentoken beginnt der nächste Lauf an der ersten Seite. [YouTube-Paginierung](https://developers.google.com/youtube/v3/guides/implementation/pagination)

Öffentliche Kanalstände bilden eine eigene Ansicht neben den Zeitraumwerten verbundener Konten. Der Tracker hält Profil- und Videodaten, Momentaufnahmen und daraus erstellte Archiv-PDFs höchstens 30 Tage ab dem jeweiligen Abruf vor. Beim Entfernen eines Kanals oder wenn er auf YouTube nicht mehr verfügbar ist, löscht der Tracker die zugehörigen öffentlichen Daten und Archiv-PDFs. Ausgeblendete Abonnentenzahlen werden aus den gespeicherten Ständen entfernt. Monitoring-PDFs bleiben im lokalen Download- und Archivbereich. Geplante E-Mails enthalten die regulären Analytics- und Importdaten. Backups behalten die Kanalauswahl und lassen die öffentlichen Daten und Monitoring-PDFs aus. Aktualisiere oder lösche heruntergeladene Kopien innerhalb der Frist. [YouTube API Developer Policies](https://developers.google.com/youtube/terms/developer-policies#e-handling-youtube-data-and-content)

### Lange Zeiträume abrufen

- **YouTube** ruft Tagesberichte ab dem bestätigten Erstellungstag des Kanals in Abschnitten von bis zu 366 Tagen ab. Für Tagesberichte gilt die YouTube-Berichtszeitzone `America/Los_Angeles`. Aktuelle Kanal- und Upload-Zähler bilden Momentaufnahmen zum Abrufzeitpunkt. [YouTube-Kanalprofil](https://developers.google.com/youtube/v3/docs/channels#snippet.publishedAt) · [YouTube-Analytics-Abfrage](https://developers.google.com/youtube/analytics/reference/reports/query)
- **Instagram** fragt die Reichweitenhistorie in bis zu 30 Tage langen Abschnitten im verfügbaren Fenster der letzten 90 abgeschlossenen Tage ab. Bei **Facebook und TikTok** erfasst die bestehende Integration aktuelle Momentaufnahmen. Weitere historische Daten kannst du importieren.
- Historische Tageswerte und bereits abgefragte ältere Tage ohne API-Wert werden wiederverwendet. Mit **Bereits erfasste Historie erneut abrufen** kannst du ältere Ergebnisse bewusst aktualisieren. Bei einem API-Limit bleiben erfolgreich abgeschlossene Abschnitte gespeichert. Das Protokoll zeigt das Limit. Ein weiterer Abruf ist nach der Wartezeit möglich.
- **Vor Accounterstellung** kennzeichnet ausgeschlossene Tage bei bestätigtem Erstellungsdatum. Bei den aktuellen Instagram-, Facebook- und TikTok-Integrationen bleibt das Datum unbekannt. **Mit Wert 0** steht für eine tatsächlich erfasste Null. **Ohne Tageswert** bedeutet, dass eine erfolgreiche YouTube-Abfrage keinen Wert für diesen Tag geliefert hat. **Fehlend** bezeichnet eine offene Abfrage. **Ausstehend** kennzeichnet neue Tage mit möglicher YouTube-Datenlatenz. **Eingeschränkt** bezeichnet fehlenden Zugriff. **Nicht verfügbar** gilt für Kennzahlen oder Abschnitte außerhalb der verfügbaren Historie.
- **Summe durch YouTube bestätigt** kann als Hinweis zur Abdeckung für Aufrufe, Likes, Kommentare, Shares, neue Abos und Wiedergabezeit erscheinen. Der Tracker prüft jede dieser Kennzahlen separat anhand einer YouTube-Analytics-Abfrage ohne Tagesgruppierung. Dafür braucht er das bestätigte Kanalerstellungsdatum, einen Zeitraum außerhalb des Verzögerungsfensters und einen datierten API-Wert am Ende oder danach. Die API-Summe muss exakt mit den gespeicherten API-Tageswerten übereinstimmen. Bei 2.102 gelieferten Tageswerten für 3.811 Tage kann die Summe bestätigt sein und die Abdeckung weiterhin 2.102/3.811 betragen. Diagramme und Tagesdurchschnitte verwenden die tatsächlich erfassten Tageswerte. [YouTube-Analytics-Abfrage](https://developers.google.com/youtube/analytics/reference/reports/query)
- Vorschau und neue PDFs verwenden dieselbe Abdeckung wie das Dashboard. Erstelle bereits archivierte Berichte erneut, um die aktualisierte Berechnung zu verwenden.

Die verfügbaren Kennzahlen hängen von Freigaben, Kontotyp und Scopes ab. Die Live-Adapter sind mit nachgebildeten Anbieterantworten geprüft. Eine Abnahme mit echten Plattformzugängen steht separat aus. [OAuth-Einrichtung](LOCAL_AUTH.md) · [Plattformen und API-Grenzen](PLATFORM_APIS.md)

### YouTube lokal verbinden

1. Starte den Tracker auf deinem Windows-PC und öffne ihn im Browser über `http://127.0.0.1:3000/`. Verwende dein bestehendes Kundenprofil oder lege unter **Kunden & Accounts** eins an.
2. Lege in der Google Cloud Console ein eigenes Projekt an. Aktiviere im Projekt **YouTube Data API v3** und **YouTube Analytics API**. [Google Cloud Console](https://console.cloud.google.com/) · [YouTube-API-Einrichtung](https://developers.google.com/youtube/v3/getting-started)
3. Richte im selben Projekt unter **Google Auth Platform** die App-Informationen und den Zielgruppentyp ein. Füge bei einer externen App im Testmodus das Google-Konto, mit dem du deinen YouTube-Kanal verwaltest, als **Testnutzer** hinzu. Erstelle unter **Clients** eine OAuth-Client-ID vom Typ **Desktop-App** und lade ihre JSON-Datei herunter. [Google-OAuth für Desktop-Apps](https://developers.google.com/identity/protocols/oauth2/native-app) · [Google-OAuth-Projekt einrichten](https://developers.google.com/identity/protocols/oauth2/production-readiness/overview)
4. Öffne im Tracker **Einstellungen → Plattform-Integrationen → YouTube → Konfigurieren**. Lade die Desktop-JSON im Dialog und speichere. Die angezeigte Callback-Standardadresse passt zur lokalen Tracker-Installation. Du kannst das Feld leer lassen. Der Login benötigt einen laufenden Tracker und einen Browser auf demselben PC.
5. Öffne **Verbindungen → Account verbinden**, wähle **YouTube** und dein Kundenprofil. Wenn du bereits einen YouTube-Account für Importe angelegt hast, verwende **Account verbinden** direkt in seiner Zeile. Wähle bei Google das richtige Konto, erteile den Lesezugriff und kehre in den Tracker zurück. Wenn mehrere Kanäle zur Auswahl stehen, wähle den gewünschten Namen.
6. Wähle im **Dashboard** deinen YouTube-Account und sieben abgeschlossene Tage mit etwas Abstand zur Gegenwart. Wechsle dann zu **Verbindungen → Jetzt abrufen**. Der Dialog schlägt das im Dashboard ausgewählte Datumsfenster vor. Wähle **Abruf starten** und prüfe anschließend die erfassten Werte im Dashboard. Bei einem Fehler findest du den Status unter **Verbindungen → Protokoll**. Monetarisierung und Zielgruppenstatistik kannst du nach dem ersten Basisabruf separat prüfen.

**Verbindung trennen** entfernt den gespeicherten Zugriff aus dem Tracker und behält die bisherigen Messwerte. Für einen anderen YouTube-Kanal lege einen weiteren Tracker-Account an. **Account entfernen** unter **Kunden & Accounts** löscht auch die zugehörigen Messwerte. Den Zugriff kannst du zusätzlich direkt im Google-Konto widerrufen. [Verknüpfungen im Google-Konto](https://myaccount.google.com/connections)

### YouTube mit echten Daten abnehmen

| Prüfung | So gehst du vor | Ergebnis festhalten |
|---|---|---|
| **Datenqualität** | Wähle denselben Kanal und dieselben sieben Tage in **Dashboard** und **YouTube Studio → Analytics → Erweiterter Modus**. Vergleiche **Aufrufe**, **Likes**, **Wiedergabezeit** und **neu gewonnene Abos**. Rechne Stunden in Studio bei Bedarf in Minuten um. Vergleiche Tageswerte oder Summen derselben Tage im selben Umfang. | Zeitraum und je Kennzahl die beiden Werte oder die angezeigte Datenlücke. YouTube-Tagesberichte verwenden Pacific Time. Die Upload-Ansicht zeigt kumulierte Werte zum Abrufzeitpunkt. Neu gewonnene Abos sind Zugänge ohne Abzug verlorener Abos. [YouTube-Analytics-Dimensionen](https://developers.google.com/youtube/analytics/dimensions#day) |
| **Historie** | Wähle unter **Jetzt abrufen** einen älteren Zeitraum, bei Bedarf über mehrere Jahre. YouTube entscheidet, welche Tage und Kennzahlen für den Kanal verfügbar sind. Prüfe bei einem Kanal mit mehr als 50 Videos auch einen älteren Upload auf einer späteren Seite. | Ältester verfügbarer Tag, ältere Uploads und eventuelle Lücken. Historische Tageswerte und neu erfasste kumulierte Video- oder Abonnentenzähler haben eigene Datumsbezüge. |
| **Synchronisierung** | Öffne **Automatisierungen → Zeitplan** und wähle **Datensynchronisation**, **Kunde**, dein Profil, ein Intervall von einem Tag sowie die nächste passende volle Stunde in `Europe/Berlin`. Lass Tracker und PC bis nach dem Termin laufen. Lade die Seite anschließend neu. | Ein erfolgreicher Eintrag in der **Laufhistorie** und ein neuer **Letzter Abruf** beim YouTube-Account. Reguläre YouTube-Läufe holen zusätzlich die drei Tage vor ihrem Abruffenster erneut, damit verspätete Daten nachrücken können. |
| **Token-Erneuerung** | Beende den Tracker mit **Strg+C** und starte ihn nach mindestens einer Stunde seit dem letzten Login oder der letzten Token-Erneuerung erneut. Löse dann einen weiteren Abruf aus oder lass ihn durch den nächsten Zeitplan laufen. | Unter **Verbindungen → Protokoll** bestätigt der Eintrag `OAuth access renewed` eine erfolgreiche Erneuerung zusammen mit dem Abruf. Bei externen Google-Apps im Testmodus können Refresh-Tokens nach sieben Tagen ablaufen. Eine erneute Einwilligung ist dann erforderlich. [Google-Regeln zur Token-Laufzeit](https://developers.google.com/identity/protocols/oauth2#expiration) |

Für die gemeinsame Auswertung genügen der Zeitraum, einzelne Vergleichswerte und der angezeigte Protokolltext. OAuth-JSON, Tokens und Zugangsdaten bleiben auf deinem PC.

## Automatisierungen, KPI-Ziele und E-Mail

- Speichere für einen geplanten Bericht zuerst unter **Berichte** eine Vorlage. Öffne dann **Automatisierungen → Zeitplan**, wähle **Berichte**, die Vorlage, das Intervall in Tagen, die lokale Stunde und die Zeitzone. Lege fest, ob die Regel für alle Kunden, eine Gruppe oder einen einzelnen Kunden gilt. Kundenspezifische Regeln haben Vorrang vor Gruppen- und globalen Regeln.
- Aktiviere bei Bedarf **An die hinterlegte Kunden-E-Mail senden**. Eine Gruppenregel erzeugt pro Kunde ein eigenes PDF und verwendet jeweils dessen Adresse. Feste Empfänger erhalten die Berichte für den gewählten Geltungsbereich zusätzlich. Ohne Empfänger landen die PDFs im Archiv. Die Zeitplanliste zeigt den nächsten Lauf und die Versandart.
- Verpasste Berichtsläufe kannst du nur archivieren, alle oder nur den jüngsten versenden, manuell freigeben oder überspringen. Das Standardverhalten archiviert nachholbare PDFs und versendet den jüngsten versandfähigen Bericht, sobald Empfänger und SMTP eingerichtet sind. Freigabepflichtige Berichte findest du im Berichtsarchiv.
- Für geplante **Datensynchronisation** oder **Backups** legst du einen eigenen Zeitplan an.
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
