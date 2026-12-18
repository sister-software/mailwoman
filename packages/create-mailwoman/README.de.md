<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-1d40bc?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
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

Erfordert Node.js 24+ (`^24.22.3 || >=26.13.1`).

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

Doppelt lizenziert unter `AGPL-3.0-only OR LicenseRef-Commercial`. Eine kommerzielle Lizenz hebt die AGPL-Pflicht zur Offenlegung des Quellcodes auf — siehe [mailwoman.post/license](https://mailwoman.post/license).
