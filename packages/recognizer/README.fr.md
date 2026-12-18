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
