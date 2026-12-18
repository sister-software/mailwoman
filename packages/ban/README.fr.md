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

# @mailwoman/ban

Ajoutez une précision de géocodage à l'adresse sur toute la France grâce au registre officiel de la Base Adresse Nationale (BAN). Ce paquet fournit le lecteur d'extraits SQLite pour le géocodeur de Mailwoman ainsi qu'un SDK d'ingestion en flux qui construit des bases de données nationales à partir des exports CSV ouverts du gouvernement.

## Installation

```sh
npm install @mailwoman/ban
```

Nécessite Node.js `^24.22.3 || >=26.13.1`.

## Démarrage rapide

```ts
import { BANRegionDatabaseProvider } from "@mailwoman/ban"
import { PathBuilder } from "path-ts"

const dataRoot = new PathBuilder("/path/to/mailwoman-data")
using provider = await BANRegionDatabaseProvider.create(dataRoot)

const { addressPoints } = provider.for("FR")
```

Appelez `BANRegionDatabaseProvider.create(dataRoot)` une fois au démarrage afin que le fournisseur inspecte les extraits sur disque de manière asynchrone et réponde de manière synchrone à `provider.for(country)` lors du géocodage.

## Couverture et capacités

- **Couverture nationale française :** Couvre la France métropolitaine (`FR`) et ses cinq départements d'outre-mer (`GP`, `MQ`, `GF`, `RE`, `YT`) à partir d'environ 26 millions d'enregistrements officiels de la BAN.
- **Niveaux adresse et voie :** Ouvre `address-points-fr.db` pour les recherches exactes au numéro de voie et, en option, `street-centroids-fr.db` pour les requêtes portant uniquement sur la voie.
- **Clés de voie adaptées à la locale :** Exporte `banExtractCountryFor`, `streetLocaleForBANCountry` et `supportedBANCountries` afin de maintenir la cohérence de la normalisation entre la construction et l'interrogation.
- **SDK d'ingestion CSV :** `@mailwoman/ban/sdk/*` traite en flux, ligne par ligne, les exports `adresses-<dept>.csv` et `.csv.gz` séparés par des points-virgules sans outil de base de données externe, en préservant les noms de `lieu-dit` et en scellant la base de données produite en lecture seule.

## Récupérer les fichiers sources BAN

Téléchargez les derniers exports CSV par département avec la CLI [`mailwoman`](https://www.npmjs.com/package/mailwoman) :

```sh
mailwoman corpus fetch ban
```

Les bases de données construites résident aux côtés du répertoire géographique de Mailwoman dans `$MAILWOMAN_DATA_ROOT/db/ban/` et sont prioritaires sur les extraits communautaires OpenStreetMap lors de la résolution.

## Attribution des données

Ce paquet npm ne distribue que du code et ne contient aucune donnée BAN. Les données BAN sont publiées par le gouvernement français (`adresse.data.gouv.fr`) sous la **Licence Ouverte / Open Licence 2.0 (Etalab)**, qui autorise la réutilisation commerciale et non commerciale sans obligation de partage à l'identique. Affichez cette mention lorsque vous présentez des résultats résolus à partir d'une base BAN :

> © les contributeurs de la Base Adresse Nationale (adresse.data.gouv.fr)

## Licence

Double licence `AGPL-3.0-only OR LicenseRef-Commercial`. La licence commerciale lève les obligations de partage du code source liées à l'AGPL — voir [mailwoman.post/license](https://mailwoman.post/license).
