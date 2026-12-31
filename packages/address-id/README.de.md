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

# @mailwoman/address-id

Verwandelt jede normalisierte, geokodierte Adresse in einen stabilen, inhaltsadressierten Primärschlüssel, über den Sie direkt mit `GROUP BY` gruppieren oder mit `JOIN ON` verknüpfen können. Zwei Datensätze für denselben Ort erzeugen denselben Schlüssel — ohne zentrales Register, Sequenzgenerator oder fehlertoleranten (Fuzzy-)Abgleich.

## Installation

```sh
npm install @mailwoman/address-id
```

## Schnellstart

```ts
import { createPostalAddressConcordance, createPostalAddressID, parsePostalAddressID } from "@mailwoman/address-id"

const id = createPostalAddressID({
	address: "10 Rue de Rivoli, 75001 Paris",
	coordinate: { latitude: 48.8566, longitude: 2.3522 },
	country: "FR",
})
// "fr.891fb466257ffff.…"

const concordance = createPostalAddressConcordance({
	address: "100 Congress Ave, Austin, TX 78701",
	coordinate: { latitude: 30.2672, longitude: -97.7431 },
	country: "US",
	region: "TX",
	externalID: "nad-uuid-1234",
	externalSource: "usgov-nad",
})

parsePostalAddressID(concordance.id)
// { country: "us", region: "tx", state: "tx", cell: "89489e34677ffff", hash: "…" }
```

## Schlüsselformat

Schlüssel haben die Form `<cc>[-<region>].<H3-cell>.<hash>` (oder `<state>.<H3-cell>.<hash>`, wenn `country` weggelassen wird):

- **Bereichspräfix** — ISO-3166-1-Alpha-2-Ländercode mit optionaler Verwaltungseinheit (`fr`, `us-tx`, `jp-13`), für Bereichsabfragen (Range Scans) sortiert.
- **H3-Zelle** — Sechseck der Auflösung 9 (~174 m Kantenlänge), das kleine Koordinatenabweichungen zwischen verschiedenen Geokodierern ausgleicht.
- **Inhalts-Hash** — 64-Bit-SHA-256-Präfix über die durch [`@mailwoman/normalize`](https://www.npmjs.com/package/@mailwoman/normalize) kanonisierte Adresse, sodass Unterschiede in Groß-/Kleinschreibung und Zeichensetzung identisch gehasht werden.

Kombinieren Sie `createPostalAddressID` mit [`@mailwoman/match`](https://www.npmjs.com/package/@mailwoman/match), wenn Sie zusätzlich fehlertoleranten Abgleich über fehlerhaft geschriebene oder unvollständige Datensätze benötigen.

## Lizenz

Doppellizenziert unter `AGPL-3.0-only OR LicenseRef-Commercial`. Eine kommerzielle Lizenz befreit von den AGPL-Verpflichtungen zur Quellcode-Weitergabe — siehe [mailwoman.post/license](https://mailwoman.post/license).
