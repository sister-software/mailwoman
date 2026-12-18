<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-1d40bc?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# @mailwoman/core

La dorsale runtime del parser di indirizzi [Mailwoman](https://mailwoman.post). Fornisce il coordinatore di pipeline a stadi, il decodificatore da BIO ad albero, i serializzatori, le primitive di tokenizzazione e la risoluzione dei percorsi delle radici dati.

La maggior parte delle applicazioni installa direttamente il pacchetto principale [`mailwoman`](https://www.npmjs.com/package/mailwoman). Usa `@mailwoman/core` quando componi pipeline di parsing personalizzate o sviluppi strumenti intorno a valori `AddressTree` decodificati.

## Installazione

```sh
npm install @mailwoman/core
```

## Avvio rapido

Decodifica token BIO etichettati in un `AddressTree` strutturato e serializzalo in JSON:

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

Componi i tuoi stadi runtime con `runPipeline`:

```ts
import { runPipeline } from "@mailwoman/core/pipeline"
import { normalize } from "@mailwoman/normalize"

const result = await runPipeline("1600 Amphitheatre Pkwy, Mountain View, CA 94043", {
	normalize,
})

console.log(result.normalized.normalized, result.timing)
```

## Esportazioni di sottopercorso

| Sottopercorso                  | Scopo                                                                                                    |
| ------------------------------ | -------------------------------------------------------------------------------------------------------- |
| `@mailwoman/core/pipeline`     | `runPipeline`, runner di stadio, `RequestContext`, tracciamento dei guasti e tipi della pipeline         |
| `@mailwoman/core/decoder`      | `buildAddressTree`, `decodeAsJSON`, `decodeAsTuples`, `decodeAsXML`, `createCalibrator` e `validateTree` |
| `@mailwoman/core/tokenization` | `Span`, `Graph`, `TextFragment` e helper per la normalizzazione degli span                               |
| `@mailwoman/core/resolver`     | `ResolverBackend`, `ResolveOpts`, `ResolvedPlace` e codec per gli ID dei luoghi                          |
| `@mailwoman/core/data-root`    | Costruttori di percorsi sensibili all'ambiente per radici dati, cache e temporanee                       |
| `@mailwoman/core/layers`       | Schemi dei manifest dei layer spaziali e helper di provenienza                                           |
| `@mailwoman/core/types`        | `Classification`, `ClassificationsMatchMap` e tipi di mappatura condivisi                                |

## Radici dati

`@mailwoman/core/data-root` separa i dati in quattro radici in modo che build, cache e snapshot rimangano isolati:

| Tipo               | Variabile d'ambiente   | Ruolo                                                         |
| ------------------ | ---------------------- | ------------------------------------------------------------- |
| Temporanea         | `MAILWOMAN_TEMP_ROOT`  | File temporanei di staging delle build                        |
| Sorgente corrente  | `MAILWOMAN_CACHE_ROOT` | Sorgenti upstream riscaricabili e cache di download           |
| Sorgente snapshot  | `MAILWOMAN_DATA_ROOT`  | Snapshot upstream datati e in sola lettura sotto `snapshots/` |
| Artefatto generato | `MAILWOMAN_DATA_ROOT`  | Artefatti riproducibili di gazetteer, indirizzi e corpus      |

## Correlati

- [`mailwoman`](https://www.npmjs.com/package/mailwoman) — la CLI completa e l'API di parsing ad alto livello
- [`@mailwoman/normalize`](https://www.npmjs.com/package/@mailwoman/normalize) — normalizzazione deterministica dell'input
- [`@mailwoman/neural`](https://www.npmjs.com/package/@mailwoman/neural) — runtime del classificatore neurale per Node, browser e Workers
- [Documentazione Mailwoman](https://mailwoman.post)

## Licenza

Doppia licenza `AGPL-3.0-only OR LicenseRef-Commercial`. La licenza commerciale elimina gli obblighi AGPL di condivisione del codice sorgente — consulta [mailwoman.post/license](https://mailwoman.post/license).
