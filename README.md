# Social Media Tracker

Planungsstand vom 7. Dezember 2026. Die Implementierung beginnt nach Freigabe der Planung.

Social Media Tracker soll die Kanäle mehrerer Kunden in einer lokal betreibbaren Webanwendung zusammenführen. Ein Kundenprofil (Über-Account) wie „Katanakri“ bündelt beispielsweise YouTube, Instagram, TikTok und Facebook. Das Dashboard zeigt verfügbare Kennzahlen und Entwicklungen. Berichte lassen sich pro Plattform oder über mehrere verbundene Accounts hinweg gestalten, archivieren und als PDF exportieren.

## Empfehlung für den ersten nutzbaren Stand

Ein lokal betriebener modularer Monolith mit TypeScript, Node.js 24 LTS, Fastify, React und SQLite. Der erste Stand umfasst Kunden und Kanäle, Dateiimporte und manuelle Korrekturen, Zeitvergleiche und einen PDF-Bericht. Parallel dazu wird die OAuth- und Datenverfügbarkeit mit einem autorisierten YouTube-Kanal geprüft. Der Importpfad macht den Betrieb auch bei ausstehenden Plattformfreigaben möglich. [Architektur und Datenmodell](ARCHITECTURE.md) · [Roadmap](ROADMAP.md)

- **Windows zuerst.** Anwendung und Daten bleiben beim Betreiber. Der Browser öffnet eine lokale Oberfläche. Für OAuth, Datenabrufe und SMTP ist Internetzugang erforderlich. Der spätere Betrieb auf einem Server oder einem kompatiblen NAS verwendet dieselbe Anwendung und ein übertragbares Datenverzeichnis.
- **Datenherkunft bleibt sichtbar.** Jede Kennzahl zeigt Quelle, Zeitraum und Verfügbarkeit. Bei einem Kundenbericht bleiben Unterschiede in Plattformdefinitionen, Währungen und Datenabdeckung erkennbar.
- **Automatisierung folgt dem Betriebszustand.** Im Schlafmodus oder bei ausgeschaltetem PC pausieren Abruf und Versand. Nach dem Start arbeitet die Anwendung zulässige Zeitfenster nach und protokolliert verbleibende Lücken.
- **Keine KI-Abhängigkeit.** Analysen, Berichte, Ziele und Benachrichtigungen basieren auf Regeln, gespeicherten Daten und Vorlagen.

## Planungsunterlagen

| Datei | Inhalt |
|---|---|
| [REQUIREMENTS.md](REQUIREMENTS.md) | Machbarkeit, Abhängigkeiten und Einschränkungen für alle 26 Anforderungen |
| [PLATFORM_APIS.md](PLATFORM_APIS.md) | Offizielle APIs, Authentifizierung, Quoten, Kosten und Prüfkriterien |
| [ARCHITECTURE.md](ARCHITECTURE.md) | Stack, Systemgrenzen, Datenmodell, Automatisierung, Sicherheit und Betrieb |
| [ROADMAP.md](ROADMAP.md) | Reihenfolge, Abnahmekriterien, Verbesserungspotenziale und offene Entscheidungen |
| [AGENTS.md](AGENTS.md) | Arbeitsregeln für spätere Änderungen |

Die aktuelle Planung nimmt einen Betreiber pro Installation, organische Kanalstatistiken als Einstieg und SMTP erst für automatisch versandte Reports an. Plattformfreigaben, tatsächlich verfügbare Kennzahlen und aktuelle Preise sind vor der jeweiligen Integrationsfreigabe zu bestätigen. [Entscheidungen zur Freigabe](ROADMAP.md#entscheidungen-zur-freigabe) · [Quellenstand](PLATFORM_APIS.md#quellenstand)
