# Arbeitsanweisungen

## Projektphase

Der aktuelle Stand ist ein Planungsentwurf. Quellcode, Migrationen, Abhängigkeiten, Build-Konfiguration und Implementierungsproben benötigen die Freigabe des Nutzers. Verwende den vorhandenen Checkout für die Aufgabe. Die Cloud-Aufgabe läuft in einer isolierten Umgebung. Erstelle einen separaten Git-Worktree nur bei ausdrücklicher Anforderung.

## Fachliche Leitplanken

- Lies vor Änderungen [README.md](README.md), [ARCHITECTURE.md](ARCHITECTURE.md) und die zur Aufgabe passende Phase in [ROADMAP.md](ROADMAP.md). Prüfe Plattformabhängigkeiten in [PLATFORM_APIS.md](PLATFORM_APIS.md).
- Halte den Betrieb auf Windows und den modularen Monolithen als Ausgangspunkt ein. Ein zusätzlicher Dienst braucht einen konkreten Betriebsgrund. Dokumentiere Entscheidungen, die vom freigegebenen Entwurf abweichen.
- Verwende ausschließlich offizielle Plattform-APIs und autorisierte Datenquellen. Prüfe für jede Integration die konkrete API-Version, Berechtigungen, Definitionen, Limits und Aufbewahrung. Führe reale OAuth- und API-Tests nur mit autorisierten Testkonten aus.
- Halte 0, fehlend, ausstehend und nicht verfügbar auseinander. Erhalte Herkunft, Zeitraum und Einheit. Fasse Werte nur nach einer expliziten Aggregationsregel zusammen. Dashboard, PDF und Datenexport verwenden dieselben fachlichen Berechnungen.
- Halte Berechtigungsdaten im Backend und verwende im Repository ausschließlich Platzhalter oder synthetische Fixtures. Bereinige Logs von Token, SMTP-Daten und unnötigen personenbezogenen Daten.
- Bewahre Idempotenz für Abrufe, Imports und Jobs. Änderungen an Löschung, Backup, Restore und Versand erfordern Prüfungen der Auswirkungen auf bereits gespeicherte Daten.

## Qualität und Nachweise

- Prüfe Änderungen über ihren regulären Einstiegspunkt. Decke insbesondere fehlende Daten, Quellenkonflikte, Zeitfenster, Quoten, Retry, Wiederanlauf und die bei der Änderung betroffene Datenmigration ab.
- Nach Freigabe des Stacks gehören reproduzierbare Installation, Typprüfung, Build und automatisierte Tests in die CI. Kritische lokale Funktionen wie Start, PDF, Backup und Wiederherstellung werden zusätzlich auf Windows abgenommen. Aktualisiere die Dokumentation mit den tatsächlich vorhandenen Befehlen, sobald sie implementiert sind.
- Markiere geplante, mit Fixtures getestete und mit echten Zugängen verifizierte Funktionen nachvollziehbar. Dokumentiere offene Plattform- oder Betriebsabhängigkeiten bei jeder Freigabe.
