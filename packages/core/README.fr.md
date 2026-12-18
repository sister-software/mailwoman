<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-active.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

# @mailwoman/core

L'épine dorsale d'exécution de l'analyseur d'adresses [Mailwoman](https://mailwoman.post). Il fournit le coordinateur de pipeline par étapes, le décodeur BIO vers arbre, les sérialiseurs, les primitives de tokenisation et la résolution des chemins de racines de données.

La plupart des applications installent directement le paquet principal [`mailwoman`](https://www.npmjs.com/package/mailwoman). Utilisez `@mailwoman/core` lorsque vous assemblez des pipelines d'analyse personnalisés ou créez des outils autour de valeurs `AddressTree` décodées.

## Installation

```sh
npm install @mailwoman/core
```

## Démarrage rapide

Décodez des jetons BIO étiquetés en un `AddressTree` structuré et sérialisez-le en JSON :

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

Composez vos propres étapes d'exécution avec `runPipeline` :

```ts
import { runPipeline } from "@mailwoman/core/pipeline"
import { normalize } from "@mailwoman/normalize"

const result = await runPipeline("1600 Amphitheatre Pkwy, Mountain View, CA 94043", {
	normalize,
})

console.log(result.normalized.normalized, result.timing)
```

## Exports de sous-chemins

| Sous-chemin                    | Rôle                                                                                                      |
| ------------------------------ | --------------------------------------------------------------------------------------------------------- |
| `@mailwoman/core/pipeline`     | `runPipeline`, exécuteurs d'étapes, `RequestContext`, suivi des pannes et types de pipeline               |
| `@mailwoman/core/decoder`      | `buildAddressTree`, `decodeAsJSON`, `decodeAsTuples`, `decodeAsXML`, `createCalibrator` et `validateTree` |
| `@mailwoman/core/tokenization` | `Span`, `Graph`, `TextFragment` et utilitaires de normalisation de segments                               |
| `@mailwoman/core/resolver`     | `ResolverBackend`, `ResolveOpts`, `ResolvedPlace` et codecs d'identifiants de lieux                       |
| `@mailwoman/core/data-root`    | Constructeurs de chemins sensibles à l'environnement pour les racines de données, de cache et temporaires |
| `@mailwoman/core/layers`       | Schémas de manifestes de couches spatiales et utilitaires de provenance                                   |
| `@mailwoman/core/types`        | `Classification`, `ClassificationsMatchMap` et types de correspondance partagés                           |

## Racines de données

`@mailwoman/core/data-root` sépare les données en quatre racines afin d'isoler les builds, les caches et les instantanés :

| Type                | Variable d'environnement | Rôle                                                           |
| ------------------- | ------------------------ | -------------------------------------------------------------- |
| Temporaire          | `MAILWOMAN_TEMP_ROOT`    | Fichiers éphémères de préparation de build                     |
| Source courante     | `MAILWOMAN_CACHE_ROOT`   | Sources amont retéléchargeables et caches de téléchargement    |
| Source d'instantané | `MAILWOMAN_DATA_ROOT`    | Instantanés amont datés et en lecture seule sous `snapshots/`  |
| Artefact compilé    | `MAILWOMAN_DATA_ROOT`    | Artefacts reproductibles de gazetteer, d'adresses et de corpus |

## Voir aussi

- [`mailwoman`](https://www.npmjs.com/package/mailwoman) — la CLI complète et l'API d'analyse de haut niveau
- [`@mailwoman/normalize`](https://www.npmjs.com/package/@mailwoman/normalize) — normalisation déterministe des entrées
- [`@mailwoman/neural`](https://www.npmjs.com/package/@mailwoman/neural) — moteur d'exécution du classifieur neuronal pour Node, navigateurs et Workers
- [Documentation Mailwoman](https://mailwoman.post)

## Licence

Double licence sous `AGPL-3.0-only OR LicenseRef-Commercial`. La licence commerciale lève les obligations AGPL de partage du code source — voir [mailwoman.post/license](https://mailwoman.post/license).
