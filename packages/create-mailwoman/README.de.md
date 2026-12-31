<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-active.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

# create-mailwoman

Erstellen Sie mit einem einzigen Befehl aus einem leeren Verzeichnis ein lauffähiges Mailwoman-Projekt. Wählen Sie aus fünf produktionsreifen Vorlagen für Browser-WASM-Parsing, Docker-APIs, Drop-in-Geocoder-Proxys, CRM-Deduplizierung und private BYOD-Adresslayer.

## Schnellstart

Starten Sie den interaktiven Assistenten:

```sh
npm create mailwoman
```

Oder übergeben Sie Optionen, um ein Projekt ohne Rückfragen zu erzeugen:

```sh
npm create mailwoman my-app -- --template checkout-browser --yes
```

Erfordert Node.js 24+ (`^24.24 || >=26.15.1`).

## Vorlagen

| Vorlage              | Lieferumfang                                                                                                                                                  |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `checkout-browser`   | Einzeiliger Browser-Adressparser mit Vite + TypeScript auf Basis von [`@mailwoman/browser-runtime`](https://www.npmjs.com/package/@mailwoman/browser-runtime) |
| `api-docker`         | Docker-Compose-Stack für `ghcr.io/sister-software/mailwoman` mit schreibgeschützten Daten-Mounts und einem Smoke-Test-Skript                                  |
| `drop-in-proxy`      | Kompatibilitätsserver für Nominatim, Photon oder libpostal mit einem Skript zum Vergleich von Schattenverkehr (Shadow Traffic)                                |
| `warehouse-dedupe`   | Stapelweises Parsen von CSV- und JSONL-CRM-Adressen sowie Fellegi-Sunter-Deduplizierung mit `mailwoman` und `@mailwoman/match`                                |
| `byod-address-layer` | Privater SQLite-Adresslayer-Builder (`custom-address-points` und `os-addressbase`), OGC-API-Server und optionale `--with-os`-Delegierung an Ordnance Survey   |

Erzeugte Starter-Dateien sind standardmäßig als `UNLICENSED` markiert, damit das Grundgerüst Ihren Anwendungscode niemals unter AGPL stellt. Die zur Laufzeit verwendeten Mailwoman-Pakete behalten ihre eigene Doppellizenz.

## CLI-Optionen

| Option                         | Beschreibung                                                                           |
| ------------------------------ | -------------------------------------------------------------------------------------- |
| `-t, --template <name>`        | Name der Starter-Vorlage                                                               |
| `--adapter <name>`             | Proxy-Adapter für `drop-in-proxy` (`nominatim`, `photon`, `libpostal`, `all`)          |
| `--with-os`                    | Optionalen Hilfsbaustein für Ordnance Survey Data Hub in `byod-address-layer` einfügen |
| `--pm <manager>`               | Paketmanager für Installationen (`npm`, `yarn`, `pnpm`, `bun`)                         |
| `--mailwoman-version <semver>` | Bestimmte Mailwoman-Paketversion festlegen                                             |
| `-y, --yes`                    | Standardwerte ohne interaktive Rückfragen übernehmen                                   |
| `--install` / `--no-install`   | Installation der Abhängigkeiten ausführen oder überspringen                            |
| `--force`                      | In ein nicht leeres Zielverzeichnis schreiben                                          |
| `--list`                       | Verfügbare Vorlagen auflisten und beenden                                              |
| `-v, --version`                | Version ausgeben und beenden                                                           |
| `-h, --help`                   | Hilfe ausgeben und beenden                                                             |

## Nächste Schritte

Wechseln Sie nach dem Erstellen in das neue Projektverzeichnis und starten Sie den Einstiegsbefehl der jeweiligen Vorlage:

```sh
# checkout-browser
cd my-app && npm run dev

# api-docker
cd my-app && cp .env.example .env && node scripts/pull-data.mjs && docker compose up -d

# drop-in-proxy
cd my-app && npm run start:libpostal

# warehouse-dedupe
cd my-app && npm run dedupe

# byod-address-layer
cd my-app && npm run build:custom:dry
```

## Lizenz

Lizenziert unter `MIT` (siehe [`LICENSE`](./LICENSE)). Die durch erzeugte Starter installierten Mailwoman-Laufzeitpakete bleiben doppelt lizenziert unter `AGPL-3.0-only OR LicenseRef-Commercial` — siehe [mailwoman.post/license](https://mailwoman.post/license).
