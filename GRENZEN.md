# Bestandsaufnahme der Projektgrenzen

Stand der Prüfung ist die vollständige YouTube-Upload-Paginierung. Die folgenden Grenzen außerhalb dieses Auftrags sind Entscheidungspunkte. Die Begründungen ergeben sich aus der Implementierung und dem jeweiligen Anwendungsfall. Wo kein verbindlicher Anbietergrund vorliegt, ist die Grenze als Anwendungsvorgabe aufgeführt.

## Anwendungsvorgaben zur Entscheidung

| Bereich | Aktuelle Grenze und Wirkung | Zweck und mögliche Alternative |
|---|---|---|
| YouTube-Kanalsuche und OAuth-Kontoauswahl | Namenssuche zeigt die erste Seite mit 10 Treffern. Die OAuth-Kanalauswahl fragt bis zu 50 Ergebnisse auf der ersten Seite ab. Handle und ID sind direkte Suchen. | Ein schneller Auswahldialog mit planbarem Abruf. Ergänze einen Knopf für weitere Ergebnisse und folge den Seitentokens. |
| Meta-Kontoauswahl | Facebook-Seiten und die darüber erreichbaren Instagram-Konten werden über höchstens fünf Seiten mit je bis zu 100 Einträgen gesucht. | Der Dialog begrenzt die Laufzeit. Folge allen Cursorn oder lade nach Bedarf, solange der Anbieter Ergebnisse anbietet. |
| Instagram- und Facebook-Inhalte | Pro Abruf wird eine Seite mit bis zu 50 Medien bzw. Beiträgen verarbeitet. | Kleine Abrufe begrenzen Zeit und Quotenverbrauch. Führe für beide Plattformen die vollständige Paginierung mit Fortsetzungsmarker ein. |
| TikTok-Inhalte | Der Adapter ruft höchstens drei Seiten mit je bis zu 20 Videos ab. | Planbarer Abrufaufwand. Folge dem offiziellen Cursor, speichere Seiten und aktualisiere bereits bekannte Videos in Batches. |
| Import | Der JSON-Dateiabruf nimmt bis zu 6.000.000 Base64-Zeichen an, Fastify insgesamt bis zu 7.000.000 Byte. CSV und XLSX erlauben 20.000 Datenzeilen und 128 Spalten. CSV begrenzt einzelne Datensätze auf 10.000 Einheiten des Parsers. XLSX liest das erste Blatt. Die Vorschau zeigt acht Beispiele und bis zu 100 Fehler. | Begrenzt Arbeitsspeicher und Aufwand zur Prüfung des Dateiimports. Ein gestreamter Upload mit abschnittsweiser Verarbeitung, Blattauswahl und paginierter Fehlerliste würde größere Dateien ermöglichen. |
| Datenexport | CSV/XLSX bricht oberhalb von 100.000 Messzeilen ab. Alternativ lässt sich derzeit je Account exportieren. | Der Server hält Exportdaten im Speicher. Ein gestreamter CSV- oder XLSX-Export kann die Obergrenze ablösen. |
| Archiv, Protokolle und Hinweise | Archivliste zeigt 100 Berichte. Abrufprotokoll zeigt 50 Einträge je Account. Laufhistorie und Hinweise liefern je 60 Einträge. Die Übersichtsansicht zeigt acht Hinweise. Das sind Anzeigegrenzen. | Schnelle Ansichten und kleine API-Antworten. Ergänze Datumssuche und Cursor-Paginierung für ältere Einträge. |
| Messpunkte je Inhalt | Die Detailansicht liefert die letzten 60 Tagesmesspunkte. | Hält die Tabelle kompakt. Ergänze einen Datumsfilter und nachladbare Seiten für die gespeicherten Messpunkte. |
| Zeitpläne und Empfänger | Wiederholung alle 1 bis 90 Tage zu einer vollen Stunde. Pro Prüfung werden bis zu 366 fällige Zeitpunkte abgearbeitet. Pro Regel sind bis zu 15 feste Empfänger hinterlegbar. | Begrenzt die Arbeit eines Scheduler-Laufs und die Größe eines Versandlaufs. Alternative sind ein fortsetzbarer Scheduler, flexiblere Zeitregeln und getrennte Empfängerlisten. |
| Eingabefelder und Bilder | Typische Namen und Titel haben 120 Zeichen, Gruppen 80 und die Inhaltssuche 150. Die Suche nach YouTube-Kanälen erlaubt 500 Zeichen. Bei Logos gelten Format- und Größenprüfungen in Browser und Server. | Schützt Layout und Speicherbedarf. UI-Zeilenumbruch, getrennte Validierung und Bildverkleinerung können einzelne Grenzen überflüssig machen. |
| Laufzeit einzelner HTTP-Anfragen | Anbieteranfragen haben 20 Sekunden Timeout. | Hält blockierte Netzwerkverbindungen vom Job fern. Weiterführbare Arbeitsschritte und ein anbieterbezogener Retry-Plan können langsame Antworten robuster abfangen. |

## Anbietergrenzen und reine Darstellungs- oder Verarbeitungsgrenzen

| Bereich | Aktuelles Verhalten | Einordnung |
|---|---|---|
| YouTube Uploads | Bis zu 50 Playlist-Einträge oder Video-IDs je Anfrage. Der Tracker folgt sämtlichen gelieferten Seitentokens. | Die 50 betreffen die Anfragegröße. Eine Gesamtobergrenze der Anwendung wurde entfernt. |
| Öffentliche YouTube-Historie | Öffentliche Kanalstände, Videometadaten, Zähler und betroffene Archiv-PDFs werden ab dem jeweiligen Abruf bis zu 30 Tage vorgehalten. Historische private Analytics liefert die öffentliche Data API nicht. | Anbieter- und Aufbewahrungsvorgaben. Der Tracker zeigt aktuelle Stände und vorhandene Messpunkte getrennt. |
| Instagram-Historie | Der Adapter plant für Reichweite ein Fenster von 90 Tagen mit bis zu 30 Tagen je Anfrage. Facebook und TikTok liefern im vorhandenen Adapter nur aktuelle Stände. | Produkt- und kennzahlbezogene Verfügbarkeit. Bei einer Erweiterung die konkret verfügbaren Felder, Berechtigungen und Zeiträume je Endpunkt nachweisen. |
| YouTube-Analytics und Anzeige | Tagesabfragen werden in Abschnitte von bis zu 366 Tagen zerlegt. Tagesdiagramme wechseln nach 62 Tagen auf Monatswerte. Sehr lange Zeiträume werden für Diagramme in höchstens ungefähr 120 Jahresabschnitte gebündelt. Die Inhaltslisten zeigen je 30 Zeilen pro Seite. | Die Abschnitte und Seiten reduzieren Last. Alle Abschnitte bleiben abrufbar, die zugrunde liegenden Daten werden bei der Darstellung nicht gelöscht oder an der Anzeigegrenze abgeschnitten. |
| Datenlatenz und Sicherheit | YouTube nutzt ein kurzes Fenster für verspätete Daten. OAuth-Auswahl und Rückrufzustand laufen nach zehn Minuten ab. Der Betrieb ist auf lokale Hosts ausgelegt. | Verhindert irreführende Angaben und begrenzt die Gültigkeit von Login-Vorgängen. Netzwerkbetrieb und Mehrbenutzerbetrieb erfordern eine gesondert abgestimmte Sicherheitsarchitektur. |

Quellen für die Umsetzung sind die [Adapter](src/server/connectors.ts), die [HTTP-Endpunkte](src/server/app.ts), die [Dateiverarbeitung](src/server/files.ts), die [Zeitpläne](src/server/automation.ts), die [Plattformdokumentation](PLATFORM_APIS.md) und die [YouTube-API-Richtlinien](https://developers.google.com/youtube/terms/developer-policies).
