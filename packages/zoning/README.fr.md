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
