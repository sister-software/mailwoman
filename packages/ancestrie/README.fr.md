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

# @mailwoman/ancestrie

Scellez un trie d'autocomplétion de jetons classé ainsi que toute sa hiérarchie parent-enfant dans un unique fichier binaire compact. Un seul parcours de préfixe renvoie les complétions classées, les alias, les charges utiles et toute la lignée d'inclusion dans Node ou dans le navigateur, sans aucune dépendance d'exécution et sans serveur.

## Installation

```sh
npm install @mailwoman/ancestrie
```

## Démarrage rapide

Construisez et scellez un artefact binaire n'importe où — le constructeur ne comporte aucun import Node :

```ts
import { Ancestrie, AncestrieBuilder, autocomplete } from "@mailwoman/ancestrie"

const normalizeToken = (t: string) => t.toLowerCase()
const builder = new AncestrieBuilder({ normalizeToken })

builder.add({ tokens: ["united", "states"], id: 100, parentIDs: [], rank: 0.99 })
builder.add({ tokens: ["new", "york"], id: 10, parentIDs: [100], rank: 0.95 })
builder.add({ tokens: ["new", "york"], id: 11, parentIDs: [10], rank: 0.9, payload: { kind: "city" } })
builder.add({ tokens: ["nyc"], id: 11, parentIDs: [10], rank: 0.9, payload: { kind: "city" } })

const bytes = builder.seal({ metadata: { builtAt: new Date().toISOString() } })
const trie = Ancestrie.from(bytes)

const { suggestions } = autocomplete(trie, ["new", "yor"], { dedupe: true, normalizeToken })
// suggestions[0]: { id: 11, rank: 0.9, chain: [10, 100], payload: { kind: "city" }, … }
```

## Requêtes hiérarchiques

Lors du scellement, `AncestrieBuilder` attribue des étiquettes d'intervalle préfixe et postfixe sur le parent principal de chaque entrée (`parentIDs[0]`), tout en conservant intacte la liste complète `parentIDs`. Les vérifications d'inclusion s'exécutent en O(1) et les parcours de descendants lisent une plage contiguë :

```ts
trie.walk(["new", "york"]) // { stateID, accepted: true, depth: 2 }
trie.ancestorsOf(11) // [10, 100] (nearest parent first)
trie.contains(100, 11) // true
trie.descendantsOf(10) // [11]
```

## Points forts

- **Prêt pour le navigateur et l'edge** — chargez directement depuis `fetch(...).then((r) => r.arrayBuffer())` via `DataView`.
- **Indépendant du domaine** — fournissez vos propres jetons, identifiants, charges utiles JSON et votre fonction `normalizeToken`.
- **Constructions déterministes** — `seal()` produit des binaires `ANCT` identiques octet pour octet quel que soit l'ordre d'insertion.
- **Expansion équilibrée** — `autocomplete()` traite les jetons complets et un dernier jeton partiel en une seule passe, en plafonnant l'expansion par branche afin que les sous-arbres denses n'évincent jamais les frères mieux classés.

## Licence

Double licence sous `AGPL-3.0-only OR LicenseRef-Commercial`. La licence commerciale lève les obligations de partage du code source de l'AGPL — voir [mailwoman.post/license](https://mailwoman.post/license).
