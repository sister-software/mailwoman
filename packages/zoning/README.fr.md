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

# @mailwoman/zoning

Interrogez les plans de zonage adoptés par les collectivités locales irlandaises à n'importe quelles coordonnées. Ce paquet fournit un lecteur SQLite indexé par H3 et un pipeline de construction locale pour `zoning-ireland.db`, renvoyant le code de zone réglementaire littéral de chaque autorité, la table de correspondance nationale Generalised Zoning Type, les métadonnées du plan et sa période de validité.

## Installation

```sh
npm install @mailwoman/zoning
```

Nécessite Node.js `^24.22.3 || >=26.13.1`.

## Démarrage rapide

```ts
import { ZoningLookup } from "@mailwoman/zoning"

using lookup = new ZoningLookup({
	databasePath: "/path/to/zoning-ireland.db",
})

const reading = lookup.lookup(53.3498, -6.2603)

if (reading.kind === "designated") {
	for (const zone of reading.designations) {
		console.log(zone.jurisdiction.name, zone.localCode, zone.crosswalk?.code, zone.plan.validTo)
	}
}
```

## Fonctionnalités

- **Lectures fondées uniquement sur la présence (`designated` contre `unknown`) :** Renvoie `designated` lorsqu'un ou plusieurs polygones de plans adoptés contiennent le point, ou `unknown` dans le cas contraire. L'absence de polygone n'affirme jamais qu'un terrain n'est pas zoné. Seul un polygone explicitement non zoné définit `unzoned: true`.
- **Codes locaux littéraux et correspondances par polygone :** Préserve le `localCode` réglementaire de chaque collectivité locale aux côtés du code générique national `IE-GZT` (`crosswalk`), car un même code local peut correspondre à plusieurs types génériques selon les polygones.
- **Métadonnées complètes des plans et chevauchements :** Renvoie chaque polygone en recouvrement lorsqu'un Local Area Plan recouvre un Development Plan, ainsi que `plan.level` (`DP`, `LAP`, `SDZ`), `validFrom`, `validTo` et `currentPlan`.
- **Couverture sur l'ensemble de l'Irlande :** Représente 30 des 31 collectivités locales de la République d'Irlande issues de l'export national MyPlan.ie (Donegal County Council n'est pas inclus dans l'export publié).

## Construire la base de données

Construisez et vérifiez `zoning-ireland.db` localement à l'aide de la CLI [`mailwoman`](https://www.npmjs.com/package/mailwoman) :

```sh
# Build the national layer from the published MyPlan.ie export
mailwoman gazetteer build zoning

# Verify against the Department's live feature service
mailwoman gazetteer build zoning --verify
```

## Licence et attribution des données

Ce paquet npm ne distribue que du code. Les bases de données `zoning-ireland.db` construites sont **réservées à une construction locale** (`tier: build-local`, `license: NOASSERTION`) et ne sont pas redistribuées car les mentions publiées sur MyPlan.ie et `data.gov.ie` font référence à des droits d'auteur de tiers (`© Tailte Éireann. All rights reserved. License No. 2023/OSi_NMA_073`).

Le Department of Housing, Local Government and Heritage précise que les données Generalised Zoning Types ne constituent pas des définitions juridiques du zonage réglementaire des collectivités locales. Vérifiez toujours les limites de zonage contraignantes directement auprès de la collectivité locale concernée.

## Licence

Double licence sous `AGPL-3.0-only OR LicenseRef-Commercial`. La licence commerciale lève les obligations de partage du code source de l'AGPL — voir [mailwoman.post/license](https://mailwoman.post/license).
