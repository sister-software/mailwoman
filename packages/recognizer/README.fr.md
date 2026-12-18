<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-1d40bc?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# @mailwoman/recognizer

Un moteur de grammaires déclaratif en WebAssembly qui reconnaît des formats géographiques structurés dans du texte libre. Détectez des coordonnées, codes de grille, identifiants de lieux, numéros d'axes routiers, champs structurels et intentions de requête grâce à des automates compilés et des charges utiles typées et validées.

N'importez que les familles de grammaires dont votre application a besoin afin de conserver un bundle léger. La reconnaissance fonctionne de manière synchrone dès le premier appel sans configuration et se résout automatiquement vers des imports `.wasm` statiques sur Cloudflare Workers (`workerd`).

## Installation

```sh
npm install @mailwoman/recognizer
```

## Démarrage rapide

```ts
import { createRecognizer } from "@mailwoman/recognizer"
import { coordinates } from "@mailwoman/recognizer/coordinates"
import { spatial } from "@mailwoman/recognizer/spatial"

const recognizer = createRecognizer([coordinates, spatial])
const { recognitions } = recognizer.recognize("37.7749, -122.4194")

for (const match of recognitions) {
	if (match.validation.status === "validated") {
		console.log(match.kind, match.validation.payload)
	}
}
```

## Familles de grammaires

Chaque famille est exposée via son propre sous-chemin d'export avec des automates compilés et des déclarations de charge utile TypeScript :

| Sous-chemin                         | Reconnaît                                                                                                                                 |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `@mailwoman/recognizer/coordinates` | Paires décimales, paires DMS, paires étiquetées, URI `geo:` et segments de coordonnées cartographiques                                    |
| `@mailwoman/recognizer/spatial`     | Open Location Codes (Plus Codes), DIGIPIN, Japan Ouranos Spatial ID v1.2 et objets GeoJSON                                                |
| `@mailwoman/recognizer/identifiers` | Index de cellules H3, geohashes préfixés, Who's On First IDs, Census GEOIDs et références GNIS                                            |
| `@mailwoman/recognizer/route`       | Désignateurs d'autoroutes et d'itinéraires par pays couvrant neuf systèmes d'adressage                                                    |
| `@mailwoman/recognizer/structure`   | Classes de caractères, composition des écritures, classes de jetons, segments et abréviations régionales                                  |
| `@mailwoman/recognizer/intent`      | Conjonctions spatiales (`coffee near me`), qualificateurs de lieux, sorties d'axe et intentions de faisabilité (TypeScript pur sans WASM) |

## Initialisation et traçage

- **Comportement sans configuration :** L'import de `@mailwoman/recognizer` n'exécute aucun travail WebAssembly. Le premier appel à `recognize()` instancie le moteur embarqué de manière synchrone.
- **Préchargement explicite (`init`) :** Appelez `await init()` pour précharger le binaire de façon asynchrone ou fournir un `WebAssembly.Module` personnalisé dans les environnements restreignant la compilation synchrone.
- **Diagnostics et vérifications de préfixe :** Passez `{ trace: true }` à `recognize()` pour inspecter les étapes de l'automate et les rejets de validation, ou appelez `prefixStatus()` pour tester des correspondances partielles.

## Paquets associés

- [`@mailwoman/postcode`](https://www.npmjs.com/package/@mailwoman/postcode) — famille de grammaires internationales des codes postaux et `computeQueryShape`
- [`@mailwoman/spatial`](https://www.npmjs.com/package/@mailwoman/spatial) — calculs de coordonnées et décodeurs de grilles basés sur ces reconnaissances
- [Documentation Mailwoman](https://mailwoman.post)

## Licence

Double licence `AGPL-3.0-only OR LicenseRef-Commercial`. La licence commerciale lève les obligations de partage de code source de l'AGPL — voir [mailwoman.post/license](https://mailwoman.post/license).
