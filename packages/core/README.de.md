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
