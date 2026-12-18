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

# @mailwoman/filer

Résolvez et croisez les déclarants américains du haut débit et des télécommunications entre FCC Registration Numbers (FRNs), identifiants de déclarant Form 499, identifiants de fournisseur BDC et familles de holdings à n'importe quelle date.

## Installation

```sh
npm install @mailwoman/filer
```

Nécessite Node.js `^24.22.3 || >=26.13.1`.

## Démarrage rapide

```ts
import { familyRollup, filerLookup, toFRN, type FilerDatabase } from "@mailwoman/filer"
import { DatabaseClient } from "@mailwoman/sqlite/client"

using db = new DatabaseClient<FilerDatabase>("/path/to/filer.db", { readOnly: true })

const frn = toFRN("0001753557")

if (frn) {
	const result = await filerLookup(db, { frn, asOf: "2026-01-01" })
	console.log(result.identifiers, result.cluster, result.families)

	const families = await familyRollup(db, { nodeID: result.node.node_id, asOf: "2026-01-01" })
	console.log(families)
}
```

## Capacités

- **Recherche inter-identifiants (`filerLookup`) :** Interroge par correspondance exacte sur `frn`, `form499ID` ou `bdcProviderID`, et renvoie les identifiants liés d'une même entité, les attributs les plus récents, les clusters faisant autorité et le `primary_frn` dérivé.
- **Séparation entre données faisant autorité et liens inférés :** Maintient les relations officielles de même entité issues de FCC Form 499 et BDC strictement séparées des liens inférés par correspondance de nom ou depuis SEC Exhibit 21 (`inferred_links`), sans jamais les confondre.
- **Cadrage temporel `asOf` :** Évalue des intervalles de validité semi-ouverts (`valid_from` à `valid_to`) sur chaque arête et chaque appartenance afin que les recherches reconstruisent exactement le graphe de déclarants en vigueur à une date historique donnée.
- **Regroupements de familles d'entreprises (`familyRollup`) :** Inspecte les relations de holding, société mère, filiale et gestion indépendamment des clusters d'entités, tout en conservant chaque nom d'affichage source et le nombre de membres distincts.
- **Utilitaires FRN nominaux (`toFRN`, `isFRN`, `pickPrimaryFRN`) :** Valide et complète par des zéros les FCC Registration Numbers à 10 chiffres, et sélectionne un FRN principal à partir des déclarations Form 499 récentes.
- **SDK de construction de base de données (`@mailwoman/filer/sdk/*`) :** Ingère les enregistrements de déclarants FCC Form 499, les listes de fournisseurs BDC et les déclarations SEC Exhibit 21 dans une table de correspondance SQLite `filer.db` scellée avec suivi de provenance.

## Attribution des données

Les enregistrements source proviennent de déclarations publiques du gouvernement américain publiées par la Federal Communications Commission (Form 499 Filer Database et Broadband Data Collection Provider List) et la US Securities and Exchange Commission (EDGAR Exhibit 21).

## Licence

Double licence `AGPL-3.0-only OR LicenseRef-Commercial`. La licence commerciale lève les obligations de partage du code source liées à l'AGPL — voir [mailwoman.post/license](https://mailwoman.post/license).
