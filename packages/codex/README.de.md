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
