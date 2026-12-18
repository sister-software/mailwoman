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

# @mailwoman/annotations

Enrichissez n'importe quelle coordonnée géocodée avec les fuseaux horaires, UN/LOCODE, régions NUTS, formats de coordonnées (DMS, MGRS, geohash, Maidenhead, Web Mercator), devise, indicatifs téléphoniques et horaires solaires — puis sérialisez en une seule fois vers du camelCase natif, du JSON compatible OpenCage ou du JSON-LD `Place` schema.org.

## Installation

```sh
npm install @mailwoman/annotations
```

## Démarrage rapide

```ts
import { composeAnnotators, toOpenCage, toSchemaOrg, type Annotator } from "@mailwoman/annotations"

const flagAnnotator: Annotator = ({ countryCode }) => (countryCode === "US" ? { flag: "🇺🇸" } : {})

const annotate = composeAnnotators([flagAnnotator])
const set = await annotate({ lat: 38.8977, lon: -77.0365, countryCode: "US" })

toOpenCage(set) // { flag: "🇺🇸" }
toSchemaOrg({
	lat: 38.8977,
	lon: -77.0365,
	streetAddress: "1600 Pennsylvania Ave NW",
	locality: "Washington",
	region: "DC",
	postalCode: "20500",
	countryCode: "US",
})
```

## Fonctionnement

Chaque fournisseur d'enrichissement implémente la signature `Annotator` `(input: AnnotatorInput) => Partial<AnnotationSet>` et ne renvoie que les champs dont il a la charge. `composeAnnotators()` exécute tous les annotateurs en parallèle, fusionne leurs résultats dans `emptyAnnotationSet()` et isole les erreurs afin qu'un fournisseur qui lève une exception ne casse jamais la réponse.

Des annotateurs prêts à l'emploi sont distribués sous forme de paquets autonomes :

- [`@mailwoman/timezone-lookup`](https://www.npmjs.com/package/@mailwoman/timezone-lookup) — fuseau horaire IANA et décalage UTC
- [`@mailwoman/nuts-lookup`](https://www.npmjs.com/package/@mailwoman/nuts-lookup) — codes de régions statistiques NUTS de l'UE
- [`@mailwoman/un-locode-lookup`](https://www.npmjs.com/package/@mailwoman/un-locode-lookup) — codes de commerce et de transport UN/LOCODE
- [`@mailwoman/spatial`](https://www.npmjs.com/package/@mailwoman/spatial) et [`@mailwoman/codex`](https://www.npmjs.com/package/@mailwoman/codex) — projections de coordonnées et métadonnées de référence par pays

## Licence

Double licence sous `AGPL-3.0-only OR LicenseRef-Commercial`. La licence commerciale lève les obligations de partage du code source de l'AGPL — voir [mailwoman.post/license](https://mailwoman.post/license).
