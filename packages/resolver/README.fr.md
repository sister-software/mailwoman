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

# @mailwoman/resolver

Résolvez les segments analysés d'un `AddressTree` vers de vrais lieux, des coordonnées et une hiérarchie administrative. `@mailwoman/resolver` gère le classement des candidats, les contrôles de cohérence géographique et l'ordre de spécificité tout en restant indépendant de toute base de données ou couche de transport spécifique.

## Installation

```sh
npm install @mailwoman/resolver
```

## Démarrage rapide

Associez `createWOFResolver` à n'importe quel `ResolverBackend`, tel que [`@mailwoman/resolver-wof-sqlite`](https://www.npmjs.com/package/@mailwoman/resolver-wof-sqlite) sous Node ou [`@mailwoman/resolver-wof-wasm`](https://www.npmjs.com/package/@mailwoman/resolver-wof-wasm) dans le navigateur :

```ts
import { createWOFResolver } from "@mailwoman/resolver"
import { WOFCandidateTableLookup } from "@mailwoman/resolver-wof-sqlite"

using backend = new WOFCandidateTableLookup({ databasePath: "/path/to/candidate.db" })
const resolver = createWOFResolver(backend)

const resolved = await resolver.resolveTree(tree)
```

`resolveTree` renvoie un nouvel `AddressTree` où les nœuds appariés incluent `lat`, `lon`, un `placeID` préfixé par la source (tel que `wof:85940195`) et les métadonnées du résolveur. Les segments non appariés restent inchangés.

## Conception indépendante du backend

`createWOFResolver` accepte tout objet implémentant `ResolverBackend` de `@mailwoman/core/resolver`. Utilisez `RemoteResolver` de `@mailwoman/resolver` pour déléguer la résolution de l'arbre via HTTP lorsqu'aucun référentiel local n'est disponible.

Deux invariants s'appliquent à tous les backends :

- **Les coordonnées manquantes restent absentes.** Les entrées sans localisation (`0, 0`) n'écrivent jamais `lat` ni `lon`, si bien que `node.lat != null` indique toujours une position réelle.
- **Les segments non résolus restent non résolus.** Le résolveur n'invente jamais de centroïde et ne supprime jamais un segment analysé dont la recherche échoue.

## Cohérence et classement

Une résolution indépendante par segment produit des incohérences géographiques entre homonymes. Le résolveur effectue des passes globales sur l'arbre afin de garantir des réponses cohérentes :

| Sous-chemin                                      | Rôle                                                                            |
| ------------------------------------------------ | ------------------------------------------------------------------------------- |
| `@mailwoman/resolver/resolve`                    | Parcours descendant de l'arbre via `createWOFResolver`                          |
| `@mailwoman/resolver/admin/winner`               | `adminLadderForNodes` et `resolvedSpecificity` pour sélectionner le lieu retenu |
| `@mailwoman/resolver/admin/containment`          | Partitionnement des candidats selon l'inclusion administrative                  |
| `@mailwoman/resolver/postcode/country-coherence` | Vérification de la concordance du format de code postal avec le pays déduit     |
| `@mailwoman/resolver/postcode/shape-coherence`   | Exclusion des segments de code postal improbables selon la syntaxe du pays      |
| `@mailwoman/resolver/span-rescore`               | Utilisation des voisins résolus comme indices pour les segments ambigus         |
| `@mailwoman/resolver/street/evidence`            | Classement des localités à l'aide des correspondances au niveau de la rue       |
| `@mailwoman/resolver/plausibility`               | Détection des coordonnées résolues en dehors du pays attendu                    |
| `@mailwoman/resolver/remote-resolver`            | Client HTTP `RemoteResolver`                                                    |

La spécificité des codes postaux s'adapte au système postal de chaque pays : les codes postaux unitaires (comme les codes postaux britanniques, le PC6 néerlandais et les LDU urbains canadiens) ainsi que les codes postaux allemands fins prennent l'avantage sur les localités, tandis que les codes postaux de zone plus larges se classent en dessous.

## Paquets associés

- [`@mailwoman/resolver-wof-sqlite`](https://www.npmjs.com/package/@mailwoman/resolver-wof-sqlite) — backend SQLite Who's On First pour Node.js
- [`@mailwoman/resolver-wof-wasm`](https://www.npmjs.com/package/@mailwoman/resolver-wof-wasm) — backend navigateur Who's On First via WebAssembly et plages HTTP
- [`@mailwoman/core`](https://www.npmjs.com/package/@mailwoman/core) — types `AddressTree` et `ResolverBackend`
- [Documentation Mailwoman](https://mailwoman.post)

## Licence

Sous double licence `AGPL-3.0-only OR LicenseRef-Commercial`. La licence commerciale lève les obligations de partage de code source de l'AGPL — voir [mailwoman.post/license](https://mailwoman.post/license).
