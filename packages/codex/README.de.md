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

# @mailwoman/codex

Ein länderspezifischer Postadress-Formatierer, Layout-Validator, kanonischer Schlüsselgenerator und eine Post-Referenzbibliothek. Das Paket deckt 197 Länder ohne Netzwerkaufrufe oder Datenbanken ab und läuft in Node, Browsern und Edge-Workern.

## Installation

```sh
npm install @mailwoman/codex
```

## Schnellstart

```ts
import { formatAddress, formatAddressRow } from "@mailwoman/codex/address/format"

formatAddress(
	{ house_number: "1600", street: "Pennsylvania Ave NW", locality: "Washington", region: "DC", postcode: "20500" },
	"US"
)
// "1600 Pennsylvania Ave NW\nWashington, DC 20500"

formatAddress({ street: "Willy-Brandt-Straße", house_number: "1", locality: "Berlin", postcode: "10557" }, "DE", {
	singleLine: true,
})
// "Willy-Brandt-Straße 1, 10557 Berlin"

formatAddressRow({ locality: "Paris", region: "Île-de-France", postcode: "75008" }, "FR", { singleLine: true })
// { raw: "75008 Paris", components: { postcode: "75008", locality: "Paris" }, unplaced: ["region"], script: "latin" }
```

## Formatieren, validieren und abgleichen

- **`formatAddress(components, country, options?)`** (`@mailwoman/codex/address/format`) gibt standardmäßig Umschlagzeilen aus oder verbindet Zeilen gemäß der einzeiligen Konvention des jeweiligen Landes, wenn `singleLine: true` gesetzt ist. Fehlende Komponenten hinterlassen niemals überflüssige Trennzeichen, und ein unbekanntes Land gibt `""` zurück.
- **`formatAddressRow(components, country, options?)`** (`@mailwoman/codex/address/format`) gibt die formatierte Zeichenkette zusammen mit den platzierten Komponenten, allen vom jeweiligen Länderlayout ausgelassenen `unplaced`-Tags und der gewählten Schriftreihenfolge zurück.
- **`validateRequiredComponents(components, country, options?)`** (`@mailwoman/codex/address/validate`) prüft, ob eine Komponentenzuordnung alle Pflichtfelder des registrierten Postlayouts eines Landes erfüllt.
- **`canonicalKey(components, options?)`** (`@mailwoman/codex/address/key`) erzeugt einen deterministischen, kleingeschriebenen und von Diakritika bereinigten Abgleichschlüssel für die Datensatzverknüpfung.
- **`renderAddress(layout, components)`** (`@mailwoman/codex/address/render`) gibt getaggte `AddressPiece[]`-Spans für Highlighter oder benutzerdefinierte UI-Renderer zurück.

```ts
import { canonicalKey } from "@mailwoman/codex/address/key"
import { validateRequiredComponents } from "@mailwoman/codex/address/validate"

validateRequiredComponents(
	{ house_number: "1600", street: "Pennsylvania Ave NW", locality: "Washington", region: "DC", postcode: "20500" },
	"US"
)
// { status: "valid", country: "US", missing: [], ... }

canonicalKey({
	house_number: "123",
	street: "Main",
	street_suffix: "St",
	locality: "Portland",
	region: "OR",
	postcode: "97201",
})
// "123|main|st|portland|or|97201"
```

## Länderspezifische Referenztabellen

Der Root-Export stellt normative Posttabellen und typisierte Markenwerte für große Adresssysteme bereit (`us`, `fr`, `gb`, `de`, `ca`, `au`, `jp`, `nz`):

```ts
import { fr, us } from "@mailwoman/codex"

us.matchTrailingSuffix("Amphitheatre Pkwy")
// { canonical: "PARKWAY", matched: "Pkwy" }

fr.departementOfCodePostal("75008")
// "75"
```

| Namespace | Inhalt                                                                                                                    |
| --------- | ------------------------------------------------------------------------------------------------------------------------- |
| `us`      | USPS Pub 28 Straßensuffixe, Richtungsangaben, Einheitsbezeichnungen, Militäradressen, ZIP-Typen, Bundesstaatencodes       |
| `fr`      | La-Poste-Hilfsfunktionen für Postleitzahlen (`code postal`), CEDEX-Regeln, Département- und Région-Tabellen, Straßentypen |
| `gb`      | Royal-Mail-Hilfsfunktionen für Postleitzahlen, Landesteile, Konventionen für Poststädte                                   |
| `de`      | Deutsche-Post-Hilfsfunktionen für Postleitzahlen, Bundesland-Codes, Straßensuffixe                                        |
| `ca`      | Canada-Post-Hilfsfunktionen für Postleitzahlen, Provinz-Codes, städtische und ländliche FSA-Prüfungen                     |
| `au`      | Australia-Post-Hilfsfunktionen für Postleitzahlen und Bundesstaatsabkürzungen                                             |
| `jp`      | Japanische Präfekturtabellen und Adress-Hilfsfunktionen                                                                   |
| `nz`      | Neuseeländische Postleitzahlen- und Regions-Hilfsfunktionen                                                               |

Die Grundstrukturen der Adresszeilen stammen aus Googles [libaddressinput](https://github.com/google/libaddressinput) (Apache-2.0) und UPU-S42-Vorlagen.

## Verwandte Pakete

- [`mailwoman`](https://www.npmjs.com/package/mailwoman) — Freitextadressen in strukturierte Komponenten zerlegen
- [`@mailwoman/postcode`](https://www.npmjs.com/package/@mailwoman/postcode) — Syntaxprüfung von Postleitzahlen, Span-Erkennung und Granularitätsstufen
- [`@mailwoman/resolver`](https://www.npmjs.com/package/@mailwoman/resolver) — geparste Bäume gegen ein Ortsverzeichnis auflösen
- [Mailwoman-Dokumentation](https://mailwoman.post)

## Lizenz

Doppellizenziert unter `AGPL-3.0-only OR LicenseRef-Commercial`. Eine kommerzielle Lizenz entbindet von den AGPL-Verpflichtungen zur Quellcode-Weitergabe — siehe [mailwoman.post/license](https://mailwoman.post/license).
