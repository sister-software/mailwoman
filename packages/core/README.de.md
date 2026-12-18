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

# @mailwoman/core

Das Laufzeit-Rückgrat für den Adressparser [Mailwoman](https://mailwoman.post). Es stellt den mehrstufigen Pipeline-Koordinator, den BIO-zu-Baum-Decoder, Serialisierer, Tokenisierungs-Primitive und die Auflösung von Datenwurzelpfaden bereit.

Die meisten Anwendungen installieren direkt das Hauptpaket [`mailwoman`](https://www.npmjs.com/package/mailwoman). Verwenden Sie `@mailwoman/core`, wenn Sie benutzerdefinierte Parsing-Pipelines zusammenstellen oder Werkzeuge rund um dekodierte `AddressTree`-Werte entwickeln.

## Installation

```sh
npm install @mailwoman/core
```

## Schnellstart

Dekodieren Sie annotierte BIO-Tokens in einen strukturierten `AddressTree` und serialisieren Sie ihn nach JSON:

```ts
import { buildAddressTree, decodeAsJSON } from "@mailwoman/core/decoder"

const tree = buildAddressTree("1600 Amphitheatre Pkwy, Mountain View, CA 94043", [
	{ piece: "1600", label: "B-house_number", start: 0, end: 4, confidence: 0.99 },
	{ piece: "Amphitheatre", label: "B-street", start: 5, end: 17, confidence: 0.98 },
	{ piece: "Pkwy", label: "I-street", start: 18, end: 22, confidence: 0.97 },
	{ piece: "Mountain", label: "B-locality", start: 24, end: 32, confidence: 0.99 },
	{ piece: "View", label: "I-locality", start: 33, end: 37, confidence: 0.99 },
	{ piece: "CA", label: "B-region", start: 39, end: 41, confidence: 0.99 },
	{ piece: "94043", label: "B-postcode", start: 42, end: 47, confidence: 0.99 },
])

console.log(decodeAsJSON(tree))
```

Stellen Sie mit `runPipeline` Ihre eigenen Laufzeitstufen zusammen:

```ts
import { runPipeline } from "@mailwoman/core/pipeline"
import { normalize } from "@mailwoman/normalize"

const result = await runPipeline("1600 Amphitheatre Pkwy, Mountain View, CA 94043", {
	normalize,
})

console.log(result.normalized.normalized, result.timing)
```

## Subpfad-Exporte

| Subpfad                        | Zweck                                                                                                      |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------- |
| `@mailwoman/core/pipeline`     | `runPipeline`, Stufen-Runner, `RequestContext`, Fehlerverfolgung und Pipeline-Typen                        |
| `@mailwoman/core/decoder`      | `buildAddressTree`, `decodeAsJSON`, `decodeAsTuples`, `decodeAsXML`, `createCalibrator` und `validateTree` |
| `@mailwoman/core/tokenization` | `Span`, `Graph`, `TextFragment` und Hilfsfunktionen zur Span-Normalisierung                                |
| `@mailwoman/core/resolver`     | `ResolverBackend`, `ResolveOpts`, `ResolvedPlace` und Orts-ID-Codecs                                       |
| `@mailwoman/core/data-root`    | Umgebungsabhängige Pfad-Builder für Daten-, Cache- und temporäre Wurzeln                                   |
| `@mailwoman/core/layers`       | Schemata für räumliche Ebenen-Manifeste und Herkunfts-Hilfsfunktionen                                      |
| `@mailwoman/core/types`        | `Classification`, `ClassificationsMatchMap` und gemeinsame Mapping-Typen                                   |

## Datenwurzeln

`@mailwoman/core/data-root` trennt Daten in vier Wurzeln, damit Builds, Caches und Snapshots isoliert bleiben:

| Art                | Umgebungsvariable      | Rolle                                                             |
| ------------------ | ---------------------- | ----------------------------------------------------------------- |
| Temporär           | `MAILWOMAN_TEMP_ROOT`  | Kurzlebige Build-Staging-Dateien                                  |
| Aktuelle Quelle    | `MAILWOMAN_CACHE_ROOT` | Neu abrufbare Upstream-Quellen und Download-Caches                |
| Snapshot-Quelle    | `MAILWOMAN_DATA_ROOT`  | Datierte, schreibgeschützte Upstream-Snapshots unter `snapshots/` |
| Erzeugtes Artefakt | `MAILWOMAN_DATA_ROOT`  | Reproduzierbare Gazetteer-, Adress- und Korpus-Artefakte          |

## Verwandt

- [`mailwoman`](https://www.npmjs.com/package/mailwoman) — vollständige CLI und High-Level-Parser-API
- [`@mailwoman/normalize`](https://www.npmjs.com/package/@mailwoman/normalize) — deterministische Eingabenormalisierung
- [`@mailwoman/neural`](https://www.npmjs.com/package/@mailwoman/neural) — neuronale Klassifizierer-Laufzeit für Node, Browser und Workers
- [Mailwoman-Dokumentation](https://mailwoman.post)

## Lizenz

Doppellizenziert unter `AGPL-3.0-only OR LicenseRef-Commercial`. Eine kommerzielle Lizenz befreit von den AGPL-Pflichten zur Quellcode-Weitergabe — siehe [mailwoman.post/license](https://mailwoman.post/license).
