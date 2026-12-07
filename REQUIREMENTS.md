# Machbarkeit der Anforderungen

Die Phasen verweisen auf die [Roadmap](ROADMAP.md). „Bedingt“ bedeutet, dass der konkrete Umfang vom Plattformzugriff oder von der Betriebsumgebung abhängt. Der Dateiimport und die manuelle Erfassung stehen bei entsprechender Datenquelle als Alternative zur Verfügung.

| Nr. | Anforderung | Machbarkeit und Abhängigkeiten | Phase |
|---:|---|---|---|
| 1 | Kundenprofile mit mehreren Plattform-Accounts | Umsetzbar. Kunden organisieren fachlich die Kanäle. Externe IDs identifizieren Kanäle auch bei Namensänderungen. Ein Kanal gehört zunächst zu einem Kunden. OAuth-Verbindungen werden separat verwaltet. | 1–2 |
| 2 | Views, Likes, Shares, Kommentare und Erlöse | Bedingt. Pro Plattform, Berechtigung und Inhaltstyp prüfen. Erlöse können Schätzungen sein und benötigen Währung, Quelle und gegebenenfalls zusätzliche Scopes. | 1–3 |
| 3 | Linien-, Balken- und Kreisdiagramme | Umsetzbar. Linien für Zeitreihen, Balken für Rangfolgen und Vergleiche, Kreis oder Ring für Anteile einer sinnvoll summierbaren Größe. | 1 |
| 4 | Berichte je Plattform und zusammengefasst | Umsetzbar. Ein Berichtsmodell mit konfigurierbarem Kunden-, Plattform- und Accountfilter. Summen nur für fachlich kompatible Werte. | 1 |
| 5 | Wachstum seit 1 und 2 Tagen bis zu Monat und Jahr | Bedingt durch Historie und Quellenlatenz. Kurze Zeitfenster vergleichen abgeschlossene Tage gleicher Länge. Monat und Jahr bekommen explizite Kalendervergleiche. Fehlende Vorjahresdaten bleiben als Lücke sichtbar. | 1–2 |
| 6 | Deutsch und Englisch | Umsetzbar. Übersetzungen für Oberfläche, PDF und Fehlermeldungen, inklusive lokaler Datums-, Prozent- und Zahlenformate. | 1 |
| 7 | Übersicht und leichte Bedienung | Umsetzbar. Die Hauptabläufe Kunden anlegen, Daten importieren und Bericht erstellen werden mit typischen Nutzern auf Verständlichkeit geprüft. | 1 |
| 8 | PDF mit frei gewählten Daten | Umsetzbar. Kennzahlen, Diagramme, Inhalte und Zeitfenster sind auswählbar. Vorschau und PDF verwenden dieselbe Vorlage. | 1 |
| 9 | Automatische PDF-Erstellung und E-Mail-Versand | Bedingt durch laufende Anwendung, SMTP-Zugang und Zustellbarkeit. Vorlagen versionieren, PDF archivieren und Versandversuche separat protokollieren. | 4 |
| 10 | Manuelle und automatische Datenabrufe | Bedingt durch Freigaben, Token, Datenfenster und Quoten. Dieselbe Abruflogik dient Schaltfläche und Zeitplan. Bei ausgeschaltetem Rechner folgt eine Nachholprüfung. | 2, 4 |
| 11 | Globale, gruppenweise und individuelle Einstellungen | Umsetzbar. Zeitpläne und Richtlinien einschließlich Nachholmodus erben von global über Gruppe bis Kunde. Die Oberfläche zeigt den wirksamen Wert und seine Herkunft. | 4 |
| 12 | Kundenlogo | Umsetzbar. Lokaler, größenbegrenzter Upload von PNG/JPEG/WebP mit serverseitiger Inhaltsprüfung. Dasselbe Logo kann in PDF-Vorlagen verwendet werden. | 1, 4 |
| 13 | Zentrales und konfigurierbares Dashboard | Umsetzbar. Kundenübersicht und Filter für Plattformen und Kanäle. Persistente Auswahl und Reihenfolge der Kennzahlen und Diagramme mit expliziter Datenabdeckung. | 1 |
| 14 | Analyse und Ranking einzelner Inhalte | Bedingt. Stabile Inhalts-IDs und typabhängige Metriken. Ranking über gewählte Kennzahl und Zeitraum mit sichtbarer Abdeckung. Shorts oder Reels nur bei belastbarer Typzuordnung als solche ausweisen. | 2–3 |
| 15 | Freie Zeiträume und absolute/prozentuale Vergleiche | Umsetzbar bei vorhandenen, vergleichbaren Daten. Periodenlänge, Zeitzone, Vergleichsbasis und Einheit sichtbar machen. Bei Basis 0 entfällt der Prozentwert. | 1 |
| 16 | KPI-Ziele und Benachrichtigungen | Umsetzbar. Feste Zielschwellen, regelbasierte Veränderungen mit Mindestbasis und Meldungen zu fehlgeschlagenen Jobs. Fehlende Daten lösen keine Performance-Alarme aus. | 4 |
| 17 | Engagement, Reichweite, Impressionen, Wiedergabedaten, Demografie und Erlöse | Bedingt. API-Capabilities pro Account und Inhaltstyp. Engagement nach explizitem Nenner, Demografie nur aggregiert, Erlöse nach Währung getrennt. | 2–3 |
| 18 | CSV/Excel und manuelle Ergänzungen | Umsetzbar. CSV und XLSX als kontrollierte Datenformate mit Spaltenzuordnung, Vorschau, Fehlern je Zeile, Quellenkennzeichnung und neutralisierten Formeln beim Export. | 1 |
| 19 | API-Verwaltung und korrekte fehlende Daten | Umsetzbar mit Anbietergrenzen. Status, letzter erfolgreicher und nächster geplanter Abruf, Fehler und Quotenhinweise. Ein exakter Restwert wird nur bei belastbaren Anbieterinformationen angezeigt. | 2–4 |
| 20 | Historie, Backup und Wiederherstellung | Umsetzbar im Rahmen der Anbieterregeln zu Aufbewahrung, Aktualisierung und Löschung. Konsistente manuelle Backups und getestete Wiederherstellung zuerst, Zeitpläne danach. | 1, 4 |
| 21 | Berichtsarchiv, Vorschau und Gestaltung | Umsetzbar. Archivierte PDFs mit Datenstand, sichtbarer Datenabdeckung, Filtern und Vorlagenversion. Logo, Farben, Diagramme und vorgegebene Layoutvarianten konfigurierbar. | 1, 4 |
| 22 | Minimalistische, responsive Bedienoberfläche | Umsetzbar. Eigenständiges, von Apple inspiriertes Design mit Light/Dark, zugänglicher Navigation, Suche, Filter und Sortierung. | 1 |
| 23 | Lokaler Betrieb auf Windows und spätere Migration | Umsetzbar. Ein Anwendungsprozess, SQLite und ein portables Datenverzeichnis. Arbeitsbereich und Akteur trennen fachliche Daten von der späteren Benutzeranmeldung. NAS-Ziel braucht kompatible Laufzeit und einen lokalen Datenträger für SQLite. | 0–1, 5 |
| 24 | Ohne KI, offizielle APIs und sichere Zugangsdaten | Umsetzbar für Kernfunktionen. Offizielle, möglichst kostenfreie Zugänge und lokale Authentifizierung zuerst prüfen. Externer Callback bei belegtem Bedarf und nur nach Freigabe. Kostenpflichtige Dienste erfordern Zustimmung. | 0, 2–3 |
| 25 | Nachholen verpasster Automatisierungen | Bedingt. Ein persistenter Jobplan erkennt verpasste Zeitfenster. Fünf Modi bestimmen Archivierung, Versand und Freigabe. Der Standard archiviert alle nachholbaren Berichte und verschickt den jüngsten. Historische Abrufe bleiben durch Anbieterfenster begrenzt. | 4 |
| 26 | Wartbare Architektur, Dokumentation und Tests | Umsetzbar. Modulgrenzen, typische Lastprofile, Migrationen, automatisierte Tests mit API-Fixtures und reale Windows-Abnahme pro Meilenstein. Diese Planung ist die Vorprüfung. | 0–5 |

## Gemeinsame Grenzen

- **Betriebszeit.** Tagesgenauer Versand und tägliche Snapshots setzen einen laufenden Rechner voraus. Automatisches Nachholen kann Zustellung oder Erfassung verschieben. Ein späterer Dauerbetrieb auf einem Server verbessert die Verfügbarkeit.
- **Metrikdefinitionen.** Plattformen zählen Aufrufe, Interaktionen und Reichweite unterschiedlich. Ein zusammengefasster Bericht kann Werte nebeneinander darstellen. Summen und Veränderungen werden nur für kompatible Datensätze berechnet.
- **Historie.** Ein früherer Kalendertag ist nur befüllbar, wenn die Quelle diesen Tag unterstützt oder bereits ein eigener Messwert vorliegt. Plattform- und Datenschutzvorgaben bestimmen zusätzlich die Aufbewahrung.
- **Plattformnachweise.** Machbarkeitsaussagen für Konnektoren sind an konkrete Konten, API-Produkte, Scopes und Versionsstände gebunden. Die [API-Übersicht](PLATFORM_APIS.md) nennt die zu prüfenden Nachweise.
