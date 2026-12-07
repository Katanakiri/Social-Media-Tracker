# Entwicklungsroadmap

Die folgenden Phasen bauen aufeinander auf. OAuth- und Kontoprüfungen können parallel zum lokalen MVP laufen, sobald passende Testzugänge vorliegen.

## Umsetzungsstand

Der erste lokale Stand enthält den Arbeitsablauf von Kundenprofilen und Import bis Dashboard, PDF-Archiv und Backup. Adapter für YouTube, Instagram, Facebook und TikTok sind vorhanden. Plattformfreigaben, echte OAuth-Konten und SMTP-Versand bleiben separat abzunehmen. Das in der Planung beschriebene volle Metrikspektrum je Plattform, erweiterte Rückfüllung und Mehrbenutzerbetrieb sind spätere Schritte.

Der Dateiimport unterstützt frei zuordenbare Spalten und sowohl Tageszeilen mit mehreren Kennzahlen als auch einzelne Messwertzeilen. Manuelle Berichte und Vorlagen können einen Vergleichszeitraum sowie einen eigenen Vergleichskunden, eine Vergleichsplattform oder einen Vergleichsaccount speichern. Das PDF zeigt die Abdeckung beider Zeiträume. Wiederkehrende Regeln verwenden ihre jeweilige Zeitzone und berücksichtigen die Zeitumstellung.

Kundenprofile lassen sich mit Bestätigung und Aufräumen ihrer verknüpften Daten löschen. Dashboard und PDF vergleichen Tagesdurchschnitte über mehrere Kalendermonate, gegen den Vormonat oder dieselben Daten im Vorjahr. Berichte enthalten eine visuelle Übersicht und eine Vergleichstabelle.

| Phase | Priorität und Umfang | Voraussetzung | Abnahme |
|---|---|---|---|
| **0 · Machbarkeitsproben** | Windows x64, SQLite, PDF-Rendering und den lokalen OAuth-Ablauf mit autorisiertem YouTube-Testkonto prüfen. Beispiel-Exporte und Zielmetriken sammeln. Lokale Optionen für Meta und TikTok je Produkt nachweisen. | Freigabe für Implementierungsproben, Zielrechner, Beispieldaten, berechtigte Testkonten für Live-Proben | Windows-Probe startet lokal, speichert Daten persistent und exportiert ein PDF. YouTube hat einen dokumentierten Nachweis für lokalen Login, Refresh, Datenzugriff und nutzbare Quoten oder einen konkreten Blocker. |
| **1 · Lokaler MVP** | Kunden, Logos, Accounts, Kennzahlen, CSV/XLSX und manuelle Werte. Dashboard mit konfigurierbaren Diagrammen, freien Zeitfenstern, DE/EN, Suche, Filter und Light/Dark. Plattform- und Kundenberichte mit Vorschau, Logo, PDF und Archiv. Datenabdeckung in Dashboard und PDF. Manuelles Backup und Restore. Ein Arbeitsbereich mit Betreiberidentität als Grundlage für spätere Mehrbenutzernutzung. | Windows-Laufzeitprobe, repräsentative Importdaten, bestätigte Kernmetriken | Ein Testkunde mit mindestens zwei Kanälen kann offline angelegt und befüllt werden. Echte Null, fehlende und nicht verfügbare Daten sind in Dashboard und PDF eindeutig erkennbar. Anwendungsoperationen sind dem Arbeitsbereich zugeordnet, Backup auf frischer Installation wiederhergestellt. |
| **2 · YouTube und Inhalte** | Erste OAuth-Verbindung, Kanäle und Inhalte, Zeitreihen und Snapshots, manuelle Synchronisation. Beitrags-/Videoanalyse, Rankings, Status, Logs und Quotenanzeigen. Monetäre Daten nur bei freigegebenem Scope und Konto. | Phase 1, erfolgreicher Produkt- und OAuth-Nachweis für YouTube | Daten und Zeitgrenzen sind mit der Quelle abgeglichen. Erneuter Abruf ist idempotent. Abgelaufener Token, fehlende Berechtigung und Ratenlimit haben verständliche Zustände. |
| **3 · Weitere Plattformen** | Instagram, Facebook und TikTok in fachlich vereinbarter Reihenfolge. Funktionsumfang pro Konto, getrennte Adapter und Metrikdefinitionen. Tiefer gehende Metriken und Erlöse nach Nachweis. | Phase 2, freigegebene API-Produkte, Testkonten, nachgewiesene lokale Anmeldeoption oder separat freigegebener externer Callback. Ausdrückliche Freigabe für kostenpflichtige Dienste. | Jede freigegebene Integration besteht die [Konnektorabnahme](PLATFORM_APIS.md#abnahme-pro-konnektor). Dashboard und PDF weisen abweichende Definitionen und Datenlücken sichtbar aus. |
| **4 · Automatisierungen** | Persistente Synchronisations-, PDF-, SMTP- und Backupläufe. Globale, Gruppen- und Kundenregeln mit Vorschau. Reportvarianten, Empfänger, KPI-Ziele, Grenzwertmeldungen und Laufhistorie. Fünf Nachholmodi für Reports und passende Optionen für andere Aufgaben. | Phase 2, stabiler Daten- und Reportpfad, Test-SMTP. Kann bei ausstehenden Plattformfreigaben vor Phase 3 fertig werden. | Nach Neustart werden die fünf Modi inklusive Standard anhand derselben verpassten Fälligkeiten nachgewiesen. Tests decken Schlaf, Zeitumstellung, nicht rekonstruierbare Snapshots, unklaren SMTP-Status, Deduplizierung, Vererbung und Restore ab. |
| **5 · Stabilisierung und Servermigration** | Lastprofil messen, Windows-Auslieferung und Update-Pfade absichern. Server/NAS-Anleitung, Sitzungen und TLS für Netzwerkbetrieb, Migration und erneute OAuth-Autorisierung. Bei Bedarf Mehrbenutzernutzung am bestehenden Arbeitsbereich ergänzen. | Funktionsumfang, Zielhardware und gegebenenfalls benötigte Benutzerrollen bekannt | Windows-Abnahme und Migration auf ein ausgewähltes zweites System mit übereinstimmenden Berichten und getestetem Restore. Bei Mehrbenutzernutzung zusätzlich Autorisierung für Abfragen, Assets, Reports und Jobs nachweisen. |

Versionen für Bibliotheken, API-Produkte und Chromium werden in den Phasen festgeschrieben. Ein unfreigegebener Konnektor blockiert die lokale Anwendung nicht. Ebenso erhält ein Format oder eine Metrik erst dann das Label „unterstützt“, wenn die relevante Abnahme bestanden wurde.

## Bestätigte Entscheidungen

1. Windows-Einzelplatz mit mehreren Kundenprofilen und YouTube als erster Live-Integration. Adapter und Arbeitsbereichsgrenzen bereiten zusätzliche Plattformen und spätere Benutzer vor.
2. Offizielle lokale Authentifizierung hat Vorrang. Ein externer Callback kommt nur bei nachgewiesenem Bedarf und ausdrücklicher Freigabe infrage.
3. Nachholverhalten ist konfigurierbar. Standardmäßig alle nachholbaren Berichte archivieren und je wirksamer Regel und Ziel ausschließlich den jüngsten versandfähigen Bericht verschicken.
4. Datenabdeckung und Status für fehlende oder nicht verfügbare Kennzahlen sind Teil von Dashboard und PDF.
5. Offizielle und möglichst kostenfreie API-Zugänge haben Vorrang. Kostenpflichtige Dienste erfordern ausdrückliche Zustimmung.

## Offene Angaben für die Abnahme

| Thema | Vorschlag bzw. offene Angabe | Auswirkung |
|---|---|---|
| **Testkonten und Datenbeispiele** | Einen autorisierten YouTube-Kanal und repräsentative Exporte bereitstellen. Für spätere Plattformen passende Kontotypen und Zugriffsrollen klären. | Bestimmt, welche Datenfelder und Plattformen tatsächlich abgenommen werden können. |
| **Windows- und Mengenziel** | Windows 11 x64 als Testbasis. Erwartete Kunden, Kanäle, Inhalte und Abruffrequenz anhand des realen Betriebs bestätigen. Konkrete Benutzerrollen erst zum Mehrbenutzerausbau festlegen. | Beeinflusst Performanceprofil, Quoten und Berechtigungstests. |
| **Kern-KPIs und Zeiträume** | Views, Likes, Kommentare, Shares und Follower zuerst. EUR als bevorzugte Anzeige, Fremdwährungen separat. Abgeschlossene Kalenderfenster mit expliziter Basis, Kundenzeitzone standardmäßig Europe/Berlin. | Prägt Datenmodell, Vergleichbarkeit, Berichtsvorlagen und Abnahmebeispiele. Erlösschätzungen und ausgezahlte Beträge brauchen eigene Kennzahlen. |
| **Automatisierung und E-Mail** | Tägliche Abrufe beginnen, wenn die Plattformlimits passen. Vor Phase 4 SMTP-Zugang und erlaubte Empfänger festlegen. | Beeinflusst Quoten und Zustellbarkeit. Feste Versandzeitpunkte setzen einen während dieser Zeit laufenden Rechner voraus. |
| **Aufbewahrung und Backup** | Aufbewahrung je Quelle und Kundenvertrag definieren, Backupziel separat konfigurieren, Wiederherstellung mit erneuter Autorisierung als Standard. | Legt fest, wie weit Vergleiche zurückreichen und wie Löschungen, Archive und Restore zusammenwirken. |
| **Reportdesign und Monetarisierung** | Ein einfaches Standardlayout und eine Kundenvariante. Organische Daten im MVP. Ads, Abrechnung und Währungsumrechnung nur bei konkretem Bedarf gesondert priorisieren. | Begrenzt Aufwand und verhindert irreführende Summen. Beispiel-PDFs und ein Logo helfen bei der Designfreigabe. |

## Verbesserungspotenziale nach dem MVP

- **Vorschau der Automatisierungen** mit wirksamer Kundenregel, nächstem Lauf, Datenfenster und Versandtest, bevor ein Zeitplan aktiviert wird.
- **Mehr Vorlagenvarianten und Zeitpläne**, sobald reale Berichte zeigen, welche Konfigurationen wiederkehren.
- **Gezielte Leistungsoptimierung** anhand von Importgröße und gemessenen Dashboard- und PDF-Laufzeiten. PostgreSQL oder separate Prozesse erst bei messbarem Bedarf.
