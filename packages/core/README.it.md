<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-active.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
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
