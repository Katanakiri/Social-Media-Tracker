# Arbeitsanweisungen

## Projektphase

Der Nutzer hat den Bau der ersten lokalen Webanwendung freigegeben. Die bestätigten Produktentscheidungen stehen in [ROADMAP.md](ROADMAP.md#bestätigte-entscheidungen). Verwende den vorhandenen Checkout für die Aufgabe. Die Cloud-Aufgabe läuft in einer isolierten Umgebung. Erstelle einen separaten Git-Worktree nur bei ausdrücklicher Anforderung.

## Fachliche Leitplanken

- Lies vor Änderungen [README.md](README.md), [ARCHITECTURE.md](ARCHITECTURE.md) und die zur Aufgabe passende Phase in [ROADMAP.md](ROADMAP.md). Prüfe Plattformabhängigkeiten in [PLATFORM_APIS.md](PLATFORM_APIS.md).
- Halte den Betrieb auf Windows und den modularen Monolithen als Ausgangspunkt ein. Trenne Kundenprofile von Benutzeridentitäten. Führe einen Arbeitsbereich und eine Akteursgrenze für jeden geschützten Anwendungsfall einschließlich Jobs und Dateizugriff. Dokumentiere Entscheidungen, die vom freigegebenen Entwurf abweichen.
- Verwende ausschließlich offizielle Plattform-APIs und autorisierte Datenquellen. Prüfe die lokalen Authentifizierungsoptionen sowie API-Version, Berechtigungen, Definitionen, Limits und Aufbewahrung pro Produkt. Führe Live-Tests nur mit autorisierten Testkonten aus. Ein externer Callback-Dienst braucht einen belegten technischen Bedarf und ausdrückliche Nutzerfreigabe. Kostenpflichtige Zugänge und Dienste brauchen ebenfalls ausdrückliche Freigabe. [Lokale API-Authentifizierung](LOCAL_AUTH.md)
- Halte 0, fehlend, ausstehend und nicht verfügbar auseinander. Erhalte Herkunft, Zeitraum und Einheit. Fasse Werte nur nach einer expliziten Aggregationsregel zusammen. Dashboard, PDF und Datenexport verwenden dieselben fachlichen Berechnungen. Dashboard und PDF weisen die Datenabdeckung sichtbar aus.
- Halte Berechtigungsdaten im Backend und verwende im Repository ausschließlich Platzhalter oder synthetische Fixtures. Bereinige Logs von Token, SMTP-Daten und unnötigen personenbezogenen Daten.
- Bewahre Idempotenz für Abrufe, Imports und Jobs. Nachholverhalten ist konfigurierbar. Standardmäßig werden alle nachholbaren PDFs archiviert und je wirksamer Regel und Ziel ausschließlich das jüngste versandfähige PDF automatisch versendet. Änderungen an Löschung, Backup, Restore und Versand erfordern Prüfungen der Auswirkungen auf bereits gespeicherte Daten.

## Funktionsumfang und Grenzen

Diese Regeln gelten für alle bestehenden und künftigen Funktionen, Plattformen und Integrationen.

- Hole vor neuen künstlichen Funktions-, Mengen-, Zeit-, Speicher- oder Abrufgrenzen die Zustimmung des Nutzers ein. Erläutere den Bedarf, die Vor- und Nachteile und die Alternativen.
- Stimme wesentliche Architekturentscheidungen und Änderungen am vorgesehenen Funktionsumfang vorab mit dem Nutzer ab. Erhalte bestehende Funktionen und besprich Reduzierungen oder Entfernungen ausdrücklich.
- Verarbeite grundsätzlich alle verfügbaren und zulässigen Daten. Kommuniziere und dokumentiere technisch oder rechtlich zwingende Grenzen externer APIs.
- Löse Performanceprobleme mit Paginierung, Caching, optimierten Datenbankabfragen und ressourcenschonender Verarbeitung.
- Hole vor kostenpflichtigen Diensten, APIs oder Abonnements die ausdrückliche Zustimmung des Nutzers ein.
- Bevorzuge nachvollziehbare, wartbare und skalierbare Lösungen mit möglichst wenig Komplexität. Erhalte das konsistente und benutzerfreundliche Design.

## Qualität und Nachweise

- Prüfe Änderungen über ihren regulären Einstiegspunkt. Decke insbesondere fehlende Daten, Quellenkonflikte, Zeitfenster, Quoten, Retry, Wiederanlauf und die bei der Änderung betroffene Datenmigration ab.
- Nach Freigabe des Stacks gehören reproduzierbare Installation, Typprüfung, Build und automatisierte Tests in die CI. Kritische lokale Funktionen wie Start, PDF, Backup und Wiederherstellung werden zusätzlich auf Windows abgenommen. Aktualisiere die Dokumentation mit den tatsächlich vorhandenen Befehlen, sobald sie implementiert sind.
- Markiere geplante, mit Fixtures getestete und mit echten Zugängen verifizierte Funktionen nachvollziehbar. Dokumentiere offene Plattform- oder Betriebsabhängigkeiten bei jeder Freigabe.
