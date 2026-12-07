# Social Media Tracker

Planungsstand vom 7. Dezember 2026. Der Windows-Einzelplatzbetrieb und YouTube als erste Live-Integration sind bestätigt. Die Implementierung bleibt bis zur gesonderten Freigabe offen.

Social Media Tracker soll die Kanäle mehrerer Kunden in einer lokal betreibbaren Webanwendung zusammenführen. Ein Kundenprofil (Über-Account) wie „Katanakri“ bündelt beispielsweise YouTube, Instagram, TikTok und Facebook. Das Dashboard zeigt verfügbare Kennzahlen und Entwicklungen. Berichte lassen sich pro Plattform oder über mehrere verbundene Accounts hinweg gestalten, archivieren und als PDF exportieren.

## Erster nutzbarer Stand

Ein lokal betriebener modularer Monolith mit TypeScript, Node.js 24 LTS, Fastify, React und SQLite. Der erste Stand umfasst Kunden und Kanäle, Dateiimporte und manuelle Korrekturen, Zeitvergleiche und einen PDF-Bericht. Parallel dazu wird die OAuth- und Datenverfügbarkeit mit einem autorisierten YouTube-Kanal geprüft. Der Importpfad macht den Betrieb auch bei ausstehenden Plattformfreigaben möglich. [Architektur und Datenmodell](ARCHITECTURE.md) · [Roadmap](ROADMAP.md)

- **Windows zuerst.** Der Browser öffnet die lokale Oberfläche. Ein Arbeitsbereich und eine Betreiberidentität bereiten spätere Mehrbenutzernutzung vor. Für OAuth, Datenabrufe und SMTP ist Internetzugang erforderlich.
- **Offizielle APIs und lokale Anmeldung.** Jede Integration prüft zuerst offiziell erlaubte lokale Authentifizierung und möglichst kostenfreie Zugänge. Ein externer Callback-Dienst setzt einen belegten technischen Bedarf und ausdrückliche Freigabe voraus. Für kostenpflichtige Dienste gilt ebenfalls die ausdrückliche Freigabe.
- **Datenabdeckung in Dashboard und PDF.** Jede Kennzahl zeigt Quelle, Zeitraum und Verfügbarkeit. Datenlücken und nicht verfügbare Kennzahlen sind sichtbar. Echte Nullwerte bleiben erhalten.
- **Konfigurierbare Nachholung.** Pro Regel ist Archivieren, Versand des jüngsten oder aller Berichte, manuelle Freigabe oder Überspringen möglich. Standardmäßig werden alle nachholbaren Berichte archiviert und der jüngste versandfähige Bericht wird verschickt.
- **Keine KI-Abhängigkeit.** Analysen, Berichte, Ziele und Benachrichtigungen basieren auf Regeln, gespeicherten Daten und Vorlagen.

## Planungsunterlagen

| Datei | Inhalt |
|---|---|
| [REQUIREMENTS.md](REQUIREMENTS.md) | Machbarkeit, Abhängigkeiten und Einschränkungen für alle 26 Anforderungen |
| [PLATFORM_APIS.md](PLATFORM_APIS.md) | Offizielle APIs, Authentifizierung, Quoten, Kosten und Prüfkriterien |
| [LOCAL_AUTH.md](LOCAL_AUTH.md) | Lokale Anmeldewege je API-Produkt, Nachweisstand und Abnahmeplan |
| [ARCHITECTURE.md](ARCHITECTURE.md) | Stack, Systemgrenzen, Datenmodell, Automatisierung, Sicherheit und Betrieb |
| [ROADMAP.md](ROADMAP.md) | Reihenfolge, Abnahmekriterien, Verbesserungspotenziale und offene Entscheidungen |
| [AGENTS.md](AGENTS.md) | Arbeitsregeln für spätere Änderungen |

Organische Kanalstatistiken bleiben der Einstieg. SMTP wird für den automatischen Versand benötigt. Plattformfreigaben, verfügbare Kennzahlen und Kosten sind vor der jeweiligen Integrationsfreigabe zu bestätigen. [Bestätigte Entscheidungen und offene Punkte](ROADMAP.md#bestätigte-entscheidungen) · [Quellenstand](PLATFORM_APIS.md#quellenstand)
