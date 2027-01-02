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

# @mailwoman/record

Erstellen Sie saubere reine TypeScript-Datensätze für geokodierungsbasiertes Matching und Deduplizierung. Normalisieren Sie Postadressen, parsen Sie Personennamen mit Titeln, Suffixen und Namenszusätzen und entfernen Sie Rechtsformbezeichnungen aus Organisationsnamen unter Berücksichtigung von Rechtsraum und Fachbereich.

## Installation

```sh
npm install @mailwoman/record
```

## Schnellstart

```ts
import { canonicalizeOrganizationName, parsePersonName, toPostalAddress } from "@mailwoman/record"

const address = toPostalAddress(
	{ house_number: "1600", road: "Amphitheatre Parkway", city: "Mountain View", state: "CA", postcode: "94043" },
	{ country: "US" }
)
// { blockingKey: "hn=1600|st=amphitheatre parkway|loc=mountain view|reg=ca|pc=94043", formatted: "…", geocode: null, … }

parsePersonName("Dr. Elena de la Vega, MD")
// { prefix: "Dr.", given: "Elena", middle: null, family: "Vega", familyParticle: "de la", suffix: "MD", nickname: null }

canonicalizeOrganizationName("Acme Health LLC dba Acme Clinic")
// { raw: "…", canonical: "acme health", designations: ["llc"], dba: "acme clinic" }
```

## Normalisierer

- **Adressdatensätze** (`@mailwoman/record/address`) — `toPostalAddress()` kombiniert geparste Komponenten mit einem deterministischen Match-Schlüssel und einer formatierten Zeichenkette aus [`@mailwoman/codex`](https://www.npmjs.com/package/@mailwoman/codex), und `withGeocode()` hängt aufgelöste Koordinaten sowie Hierarchie-Metadaten an.
- **Personennamen** (`@mailwoman/record/name`) — `parsePersonName()` zerlegt Präfixe, Vor- und Mittelnamen, Namenspartikeln (`van`, `de la`, `von`), Familiennamen, Generations- und Berufssuffixe sowie Spitznamen, einschließlich der Umkehrung `Last, First`.
- **Organisationsnamen** (`@mailwoman/record/organization`) — `canonicalizeOrganizationName()` extrahiert DBA-Zusätze und entfernt Rechtsformen (`LLC`, `GmbH`, `SAS`), mit optionalen `{ jurisdiction, domain }`-Paketen (wie `{ domain: "healthcare" }`, um medizinische Abkürzungen beizubehalten).

Kombinieren Sie diese Normalisierer mit [`@mailwoman/match`](https://www.npmjs.com/package/@mailwoman/match) oder [`@mailwoman/entity-resolution`](https://www.npmjs.com/package/@mailwoman/entity-resolution) für durchgängige Datensatzverknüpfung.

## Lizenz

Doppellizenziert unter `AGPL-3.0-only OR LicenseRef-Commercial`. Eine kommerzielle Lizenz hebt die AGPL-Pflicht zur Offenlegung des Quellcodes auf — siehe [mailwoman.post/license](https://mailwoman.post/license).
