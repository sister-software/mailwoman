<p align="center">
  <a href="./README.md"><img src="docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="docs/static/img/badges/lang-de-active.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="docs/static/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="docs/static/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="docs/static/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="docs/static/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/static/img/mailwoman-seal-magenta.svg">
    <img src="docs/static/img/mailwoman-seal-navy.svg" alt="" width="96" height="96">
  </picture>
</p>

<h1 align="center">Mailwoman</h1>

<p align="center"><strong>Adressen parsen, geokodieren und abgleichen – vollständig offline.</strong></p>

<p align="center">
  <a href="https://www.npmjs.com/package/mailwoman"><img alt="npm-Version" src="https://img.shields.io/npm/v/mailwoman?color=ff00b0&label=npm"></a>
  <a href="https://github.com/sister-software/mailwoman/actions/workflows/test.yml"><img alt="Tests" src="https://img.shields.io/github/actions/workflow/status/sister-software/mailwoman/test.yml?branch=main&label=tests"></a>
  <a href="https://www.bestpractices.dev/projects/13577"><img alt="OpenSSF Best Practices" src="https://www.bestpractices.dev/projects/13577/badge"></a>
  <img alt="Lizenz" src="https://img.shields.io/npm/l/mailwoman?color=663399">
  <img alt="Node-Version" src="https://img.shields.io/node/v/mailwoman?color=339933">
</p>

<p align="center">
  <a href="https://mailwoman.post/demo"><strong>Live-Demo</strong></a> ·
  <a href="https://mailwoman.post/developers">Entwickler</a> ·
  <a href="https://mailwoman.post/start">Erste Schritte</a> ·
  <a href="https://mailwoman.post/pricing">Preise</a>
</p>

<p align="center">
  <img src="docs/static/img/readme-terminal.svg" alt="Terminalsitzung: npx mailwoman parse zerlegt eine Freitext-Adresse in strukturierte JSON-Komponenten" width="760">
</p>

Mailwoman ist eine Offline-Plattform für Adressintelligenz: mehrsprachiges Parsing, Geokodierung
und Datensatzabgleich. Sie verwandelt unstrukturierte internationale Adressen in strukturierte
Felder (Hausnummer, Wohneinheit, Straße, Ort, Region, Postleitzahl, Land), löst Koordinaten
bis auf Haus- und Gebäudeeingangsebene auf, sofern nationale oder private Register vorliegen,
und gleicht doppelte Adressdatensätze direkt in Ihrer eigenen Infrastruktur ab – ohne
Gebühren pro Abfrage und ohne Drittanbieter-APIs.

Ein einziges npm-Paket bündelt das ~22 MiB große quantisierte Globalmodell für mehr als 215
Regionen in lateinischer und CJK-Schrift. Es läuft lokal in Node.js, in isolierten
Containern und im Browser (über einen ~122 KiB großen Rust-WebAssembly-SIMD-Kernel, der das
~22 MiB große Modell lädt) – mit weltweiter Geokodierung über lokale SQLite-Datenebenen in
< 1 GB RAM, ganz ohne 128-GB-Suchcluster oder mehrere Gigabyte große libpostal-Installationen.

```sh
npx mailwoman parse "1600 Amphitheatre Parkway, Mountain View, CA 94043"
```

## Für Ihr Team gemacht

- **Logistik- und Betriebsleitung:** Reduzieren Sie Zustellfehler, noch bevor die Tourenplanung
  beginnt. Extrahieren Sie Firmennamen, Wohnungsnummern und Fahrerhinweise aus unsauberen
  Versandzeilen, kennzeichnen Sie Postfächer und ungenaue Rückfallwerte vor dem Versand, binden
  Sie private Depot-Tabellen lokal ein und geokodieren Sie tägliche Manifeste ohne Gebühren pro
  Stopp.
- **Geschäftsführung und Sicherheitsverantwortliche:** Ersetzen Sie unvorhersehbare
  Abfrage-Rechnungen, 30-Tage-Löschklauseln für Koordinaten und externe Auftragsverarbeiter
  durch eine pauschale Unternehmenslizenz. Behalten Sie angereicherte Koordinaten dauerhaft in
  Ihren eigenen Data Warehouses – ohne ausgehenden Kundendatenverkehr.
- **Öffentliche Dienstleister und Behörden:** Prüfen Sie kommunale und nationale Adressregister
  offline, veröffentlichen Sie inkrementelle Änderungs-Feeds, stellen Sie standardisierte
  OGC-API-Endpunkte in abgeschotteten Netzen bereit und dokumentieren Sie Datensatzlizenzen
  automatisch, ohne Bürgerdaten in externe Clouds zu übertragen.
- **Entwicklerteams im Umgang mit Adressdaten:** Betreiben Sie einen einheitlichen, schlanken
  Stack (~22 MiB Modell und lokale SQLite-Datenebenen mit < 1 GB RAM) in Node.js, Cloudflare
  Workers oder im Browser, deduplizieren Sie Datensätze lokal oder leiten Sie bestehende
  Nominatim-, Photon- und libpostal-Clients auf lokale Drop-in-HTTP-Server um.

## Installation

```sh npm2yarn
npm install mailwoman
```

Damit installieren Sie die CLI, die neuronale Laufzeitumgebung und das ~22 MiB große
Globalmodell für lateinische und CJK-Schriften. Für die Koordinatenauflösung ergänzen Sie
`@mailwoman/resolver-wof-sqlite` und laden lokale Geodatenebenen mit `mailwoman data pull`.

> [!IMPORTANT]
> Erfordert Node.js `^24.24 || >=26.15.1`.

## CLI

```sh
# Adresse in Komponenten zerlegen
mailwoman parse "350 5th Ave, New York, NY 10118"

# Weitere Ausgabeformate
mailwoman parse "350 5th Ave, New York, NY 10118" --format tuple   # oder: xml, outline

# Komponenten in einen Who's-On-First-Ort + Koordinate auflösen (erfordert eine Gazetteer-DB)
mailwoman parse "350 5th Ave, New York, NY 10118" --resolve --resolve-db ./wof.sqlite

# Geokodieren (Verwaltungs-/Postleitzahl-Koordinate)
mailwoman geocode "1600 Amphitheatre Pkwy, Mountain View, CA 94043"
```

## Bibliothek

```ts
import { createParser, decodeAsJSON } from "mailwoman"

await using parser = await createParser()

const { tree } = await parser.parse("1600 Amphitheatre Parkway, Mountain View, CA 94043")
console.log(decodeAsJSON(tree))
// { region: "CA", locality: "Mountain View", street: "Amphitheatre",
//   house_number: "1600", street_suffix: "Parkway", postcode: "94043" }
```

Das [`mailwoman`-Paket-README](./packages/mailwoman/README.de.md) beschreibt die Nutzung als
Bibliothek und über die CLI. [Erste Adresse parsen](https://mailwoman.post/start) zeigt einen
ausgeführten Parser-Aufruf, und die [Bibliotheksreferenz](https://mailwoman.post/reference/library)
listet die veröffentlichten Schnittstellen auf.

## Drop-in-Server

Wenn Sie bereits einen Geokodierungs-Stack betreiben, sprechen drei HTTP-Server die
Protokollformate, die Ihre Clients heute verwenden. Sie benötigen weder PostgreSQL noch
Elasticsearch oder einen `osm2pgsql`-Import:

| Paket                                          | Spricht                                                     | Starten                          |
| ---------------------------------------------- | ----------------------------------------------------------- | -------------------------------- |
| [`@mailwoman/nominatim`](./packages/nominatim) | Nominatim – `/search`, `/reverse`, `/status`                | `npx @mailwoman/nominatim serve` |
| [`@mailwoman/photon`](./packages/photon)       | Photon-Autovervollständigung – `/api`, `/reverse` (GeoJSON) | `npx @mailwoman/photon serve`    |
| [`@mailwoman/libpostal`](./packages/libpostal) | libpostal – `/parse`, `/expand` (kein Gazetteer nötig)      | `npx @mailwoman/libpostal serve` |

Richten Sie geopy mit `Nominatim(domain="localhost:8080")` auf den ersten Server, und
Vorwärts- sowie Rückwärts-Geokodierung funktionieren nahtlos weiter. Die API liefert einen
`annotations`-Block im OpenCage-Stil mit IANA-Zeitzone, UN/LOCODE, EU-NUTS-Codes,
Koordinatenformaten, Sonnenzeiten und Währung. [`@mailwoman/annotations`](./packages/annotations)
erstellt diesen Block. Ein gehosteter Photon-kompatibler Endpunkt steht zum Testen bereit:

```sh
curl "https://photon.mailwoman.post/api?q=berlin&limit=3"
```

OpenAPI-3.1-Spezifikationen für alle drei Server sind in jedem Paket sowie unter
[mailwoman.post/openapi](https://mailwoman.post/openapi/photon.json) verfügbar.

## Vergleich

Diese Tabelle vergleicht, was jedes System zum Betrieb benötigt. Sie vergleicht keine
Genauigkeit. Mailwoman begann als Fork von Pelias Parser und liefert protokollkompatible
Drop-in-Server für die anderen drei Systeme.

|                                     | Mailwoman                                                  | libpostal             | Nominatim                  | Photon                         |
| ----------------------------------- | ---------------------------------------------------------- | --------------------- | -------------------------- | ------------------------------ |
| Speicherbedarf                      | ~22 MiB Modell + SQLite-Gazetteer                          | Mehrere GB Datenpaket | PostgreSQL + Planet-Import | Elasticsearch/OpenSearch-Index |
| Läuft im Browser                    | Ja (WASM)                                                  | Nein                  | Nein                       | Nein                           |
| Parsen → gelabelte Komponenten      | Ja, mit Knoten-Scores (optionale isotonische Kalibrierung) | Ja                    | —                          | —                              |
| Vorwärts- + Rückwärts-Geokodierung  | Ja (Who's On First Gazetteer)                              | Nein (nur Parsen)     | Ja                         | Ja                             |
| Autovervollständigung / Type-Ahead  | Ja (Photon-kompatible API)                                 | Nein                  | Nein                       | Ja                             |
| Annotationen (Zeitzone, Währung, …) | Ja, Block im OpenCage-Stil                                 | Nein                  | Nein                       | Nein                           |

## Funktionsweise

Die Aufgabe teilt sich in zwei Bereiche:

- **Das Modell lernt die Adressgrammatik.** Ein deterministischer Byte-Stem-Transformer mit
  22,6 Mio. Parametern (~22 MiB int8) führt BIO-Token-Klassifikation über ein 49-Label-Postschema
  aus und kennzeichnet Straßen, Wohneinheiten, Orte und Postleitzahlen ohne generative
  Halluzinationen.
- **Der Gazetteer liefert Ortswissen.** Eine herkunftsdokumentierte Who's-On-First-SQLite-Datenbank
  löst geparste Komponenten in reale Orte und Koordinaten auf.

Gazetteer-Wissen fließt bei der Inferenz als _weiche Eingabemerkmale_ (Anker) in das Modell
ein. Die Merkmale informieren die Entscheidung des Modells und überschreiben sie niemals.
Wenn Sie RAG aus der LLM-Welt kennen: Dies ist RAG für Token-Klassifikation. Jede geparste
Komponente speichert einen rohen Label-Score des neuronalen Decoders, und eine optionale
isotonische Kalibrierungstabelle (`createCalibrator`) bildet Rohwerte auf beobachtete
Label-Häufigkeiten einer passenden Modellversion ab. Der Standard-Parser in Node.js wendet
keine Kalibrierungstabelle an (siehe [Was ein Konfidenzwert aussagt](https://mailwoman.post/explanation/confidence-and-limits)).

Die ausführliche Darstellung finden Sie unter [Was Mailwoman ist](https://mailwoman.post/product).

## Länderabdeckung

Das vereinheitlichte globale Byte-Stem-Modell verarbeitet lateinische und CJK-Schriften in
einem gemeinsamen 49-Label-Kopf. Support-Ziele sind in
[`packages/codex/lib/support/targets.json`](./packages/codex/lib/support/targets.json)
festgelegt, wobei jedes aufgeführte Land und jede Schrift durch bestandene Testfälle und
Release-Prüfungen abgesichert ist:

| Abdeckungstiefe        | Länder (Eingabeschriften)                                                                | Nachweis                                                                                                        |
| ---------------------- | ---------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| **Adresspunkt**        | US (`en-Latn`), FR (`fr-Latn`), NO (`nb-Latn`)                                           | Vollständige Pipeline-Testfälle, nationale Adresspunktregister und Held-out-Release-Anforderungen (`v25`/`v26`) |
| **Straße**             | CA (`en-Latn`), IN (`en-Latn`), BR (`pt-Latn`), MX (`es-Latn`), ZA (`en-Latn`)           | Testfälle auf Straßenebene und Held-out-Länderanforderungen                                                     |
| **Ort**                | GB, NZ, DE, ES, IT, AT, AU, BE, CH, NL, PL, PT, SE, UY (Latein), sowie US (`ja-Jpan`)    | Testfälle auf Ortsebene, länderspezifische Koordinatenpanels und Held-out-Release-Anforderungen                 |
| **Postleitzahl / CJK** | JP (`ja-Jpan`) sowie vereinheitlichtes Byte-Stem-Parsing und Koordinatenboards für KR/TW | JP-Testfälle auf Postleitzahlenebene und 20.000-Zeilen-Koordinatenboards für JP, KR und TW                      |

Die [Browser-Demo](https://mailwoman.post/demo) nutzt dasselbe globale Modell. Messungen pro
Land finden sich in der [Umfangserklärung](./docs/articles/reference/support.mdx) und in den
[Evaluationsberichten](./docs/records/evals/).

## Points of Interest und räumliche Abfragen für Agenten

Nicht jede Anfrage ist eine Adresse. „Chinesische Restaurants in London“ ist eine
Gebietssuche, und „welche europäischen Länder haben die meisten chinesischen Restaurants
pro Kopf?“ ist eine vergleichende räumliche Aggregation. Mailwoman löst einzelne
Orts- und Einrichtungssuchen gegen `poi.db` (eine versiegelte Overture-Places-Datenebene) auf
und beantwortet Stadt-, Regions- und Länderrankings gegen `poi-rollups.db` (erstellt neben
`poi.db` mit `mailwoman gazetteer build poi rollups`). Kategorien ohne permissiv lizenzierte
Quelle, etwa Hydranten oder Briefkästen, enthalten sich bewusst statt ein leeres Ergebnis
zurückzugeben, das wie eine Antwort wirkt.

[`@mailwoman/mcp`](./packages/mcp) stellt sieben schreibgeschützte Standard-Tools über stdio
für Codex CLI, Claude Code und andere MCP-Clients bereit: `mailwoman_parse`,
`mailwoman_geocode`, `mailwoman_places_in_bbox`, `mailwoman_poi_search`,
`mailwoman_poi_aggregate`, `mailwoman_overpass_export` und `mailwoman_layer_manifest`.
`mailwoman_poi_aggregate` liefert beobachtete Untergrenzen auf Basis von `source_present`,
kanonische Who's-On-First-Bevölkerungsnenner, den Anteil in der Vergleichskategorie
(`chinese_restaurant / restaurant`), explizite Metadaten zu transkontinentaler Zugehörigkeit
sowie strukturierte abduktive Hypothesen (`fact`, `deduction`, `estimate`, `hypothesis`),
wann immer ungleichmäßige Abdeckung oder Taxonomie-Granularität Rankings verzerren könnten.

```sh
# Einzelne Orte/Einrichtungen in oder nahe einem Ort suchen
mailwoman poi "gas station near Springfield, IL" --db poi.db

# Verwaltungseinheiten auflisten, die eine WGS-84-Bounding-Box schneiden
mailwoman places --bbox=-0.2,51.45,0.05,51.55 --depth locality --format text

# Versiegelte Sidecar-Datenbank poi-rollups.db für Städte- und Länderrankings erstellen
mailwoman gazetteer build poi rollups
```

Siehe die [MCP-Einrichtungsanleitung](https://mailwoman.post/guides/use-mcp), die
[Anleitung zu POI-Rankings und Aggregationen](https://mailwoman.post/guides/aggregate-pois)
sowie die [Anleitung zu Bounding-Box-Ortsabfragen](https://mailwoman.post/guides/find-places-in-bbox).

## Datensatzabgleich, Anreicherung und Ökosystem-Pakete

`mailwoman` ist der Haupteinstiegspunkt in das `@mailwoman/*`-Toolkit für Adressintelligenz.
Weitere Pakete decken Datensatzabgleich, Formatierung, geografische Anreicherung und
Agenten-Tooling ab:

| Paket                                                          | Funktion                                                                                           |
| -------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| [`@mailwoman/match`](./packages/match)                         | Geocode-first-Datensatzabgleich: Blocken → Bewerten → Clustern (Fellegi-Sunter)                    |
| [`@mailwoman/entity-resolution`](./packages/entity-resolution) | Unsaubere Adressdatensätze zu geokodierten Entitäten auflösen, GeoJSON exportieren                 |
| [`@mailwoman/address-id`](./packages/address-id)               | Stabiler Adress-Primärschlüssel (`<state>.<H3-cell>.<hash>`) für Joins und Deduplizierung          |
| [`@mailwoman/annotations`](./packages/annotations)             | Der Annotations-Composer im OpenCage-Stil hinter den Drop-in-Servern                               |
| [`@mailwoman/timezone-lookup`](./packages/timezone-lookup)     | Koordinate → IANA-Zeitzone (Point-in-Polygon, `node:sqlite`)                                       |
| [`@mailwoman/un-locode-lookup`](./packages/un-locode-lookup)   | Ort → UN/LOCODE-Handelsstandortcodes                                                               |
| [`@mailwoman/nuts-lookup`](./packages/nuts-lookup)             | EU-Koordinate → statistische NUTS-Regionen                                                         |
| [`@mailwoman/codex`](./packages/codex)                         | Postadressen-Formatierer (Komponenten → länderspezifische Zeichenkette) + zugehörige Referenzdaten |
| [`@mailwoman/mcp`](./packages/mcp)                             | MCP-Server, der Parse/Geocode/POI-Suche/OverpassQL-Export über stdio für Agenten bereitstellt      |
| [`@mailwoman/poi-taxonomy`](./packages/poi-taxonomy)           | Kategorienlexikon hinter der POI-Abfrageerkennung: Overture-Taxonomie-Snapshot + Synonymtabelle    |

## Lizenz

Mailwoman steht unter einer Doppellizenz:

- **[AGPL-3.0-only](https://www.gnu.org/licenses/AGPL-3.0.html)** für Open-Source-Nutzung.
  Sie dürfen die Software nutzen, ändern und weitergeben, müssen jedoch Ihre Änderungen und
  bei Netzwerkdiensten auch Ihren Quellcode offenlegen.
- **Eine kommerzielle Lizenz** für proprietäre/kommerzielle Nutzung ohne die
  Quellcode-Offenlegungspflicht der AGPL. Kontakt: `hello@sister.software`.

Versionshinweise finden sich auf der [GitHub-Releases-Seite](https://github.com/sister-software/mailwoman/releases).
Ein offizieller EU-Quellcode-Mirror wird auf [openCode](https://gitlab.opencode.de/sister-software/mailwoman)
gehostet, und vortrainierte Modellgewichte werden auf [Hugging Face](https://huggingface.co/sister-software)
veröffentlicht. Mailwoman ist außerdem im [Interoperable Europe OSS Catalogue](https://interoperable-europe.ec.europa.eu/eu-oss-catalogue/solutions/mailwoman)
gelistet und im [OpenStreetMap Wiki](https://wiki.openstreetmap.org/wiki/Mailwoman) dokumentiert.

Die [Datenschutzerklärung](https://mailwoman.post/privacy) legt dar, was wir erfassen und
was nicht. Förderer und Sponsoren können unsere maschinenlesbare
[funding.json](https://mailwoman.post/funding.json) einsehen.
Siehe [Community-Richtlinien](https://mailwoman.post/community-guidelines),
[Richtlinien zur Datenextraktion](https://mailwoman.post/data-extraction-guidelines),
[Urheberrechts-Takedown](https://mailwoman.post/copyright-takedown) und
[Daten-Takedown](https://mailwoman.post/data-takedown) für Governance- und
Entfernungsverfahren. Melden Sie Sicherheitslücken vertraulich gemäß
[`SECURITY.md`](./SECURITY.md).

Teile von Mailwoman, die von [Pelias Parser](https://github.com/pelias/parser) abgeleitet
sind, bleiben unter der MIT-Lizenz, und Mailwoman bündelt Daten Dritter zu deren jeweiligen
Bedingungen. Die vollständige Übersicht der Namensnennungen steht in
[`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md).

---

## Entwicklung an Mailwoman

> [!NOTE]
> **Dieser Abschnitt gilt für die Arbeit _an_ Mailwoman in diesem Repository.** Wenn Sie
> Mailwoman lediglich _verwenden_ möchten, reichen die oben veröffentlichten Pakete völlig
> aus. Sie müssen weder das Repository klonen noch etwas bauen oder weiterlesen.

Mailwoman ist ein Yarn-4-Monorepo: ein Hauptpaket (`mailwoman`) plus die unter
`@mailwoman/*` gebündelten Workspaces, aus denen es sich zusammensetzt. Beginnen Sie mit
[`CONTRIBUTING.md`](./CONTRIBUTING.md) als Orientierungskarte (Workspaces, weiterführende Dokumente,
Release-Pipeline) und [`docs/articles/`](./docs/articles/) für die
Entwurfsdokumentation.

```sh
git clone https://github.com/sister-software/mailwoman.git
cd mailwoman
yarn install
yarn compile        # tsc -b über alle Workspaces
yarn test           # vitest (läuft direkt aus dem Quellcode, ohne Vorkompilierung)
```

### Die frühere Regel-Engine

Mailwoman begann als TypeScript-Fork von [Pelias Parser](https://github.com/pelias/parser),
einer regelbasierten Engine: einem Tokenizer, einer Sammlung von Wörterbuch- und
Musterklassifikatoren sowie einem `ExclusiveCartesianSolver`, der konsistente Lösungen
aufzählte. Als der neuronale Sequenz-Labeler zum primären Parse-Pfad heranreifte, wurde die
Regel-Engine abgelöst und in v7.0.0 aus dem Repository entfernt (`@mailwoman/classifiers`
sowie die Implementierung unter `@mailwoman/core/{solver,classification}`). Die letzte
eigenständige Version ist das eingefrorene `@mailwoman/classifiers@6.x`. Nutzer des
veröffentlichten Pakets verwenden ausschließlich die neuronale Pipeline.

### Beiträge

Erstellen Sie einen Fork und öffnen Sie einen Pull Request gegen `main` auf einem
Feature-Branch. Bitte fügen Sie Unit-Tests bei. Das Runbook für Modellarbeit (welche
Evaluationen eine Änderung bestehen muss und wie ein Trainingsdaten-Subset hinzugefügt
wird) finden Sie unter
[`docs/engineering/CONTRIBUTING_MODEL_WORK.mdx`](./docs/engineering/CONTRIBUTING_MODEL_WORK.mdx).

## Danksagungen

Dieses Projekt baut auf der Arbeit der Pelias-Community, OpenStreetMap, Who's On First,
OpenAddresses und des gesamten Open-Geo-Ökosystems auf. Siehe
[`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md).
