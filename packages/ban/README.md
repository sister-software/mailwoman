<p align="center">
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/ban/README.md"><img src="https://img.shields.io/badge/lang-English-1d40bc?style=flat-square" alt="English"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/ban/README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/ban/README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/ban/README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/ban/README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/ban/README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/ban/README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/ban/README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/ban/README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/ban/README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/ban/README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# @mailwoman/ban

Add rooftop address-point precision across France from the official Base Adresse Nationale (BAN) register. This package provides the SQLite extract reader for Mailwoman's geocoder and a streaming ingestion SDK that builds national databases from open government CSV dumps.

## Install

```sh
npm install @mailwoman/ban
```

Requires Node.js `^24.22.3 || >=26.13.1`.

## Quick start

```ts
import { BANRegionDatabaseProvider } from "@mailwoman/ban"
import { PathBuilder } from "path-ts"

const dataRoot = new PathBuilder("/path/to/mailwoman-data")
using provider = await BANRegionDatabaseProvider.create(dataRoot)

const { addressPoints } = provider.for("FR")
```

Call `BANRegionDatabaseProvider.create(dataRoot)` once at startup so the provider probes on-disk extracts asynchronously and answers `provider.for(country)` synchronously during geocoding.

## Coverage and capabilities

- **National French coverage:** Covers metropolitan France (`FR`) and its five overseas departments (`GP`, `MQ`, `GF`, `RE`, `YT`) from ~26 million official BAN records.
- **Rooftop and street tiers:** Opens `address-points-fr.db` for exact house-number lookups and optional `street-centroids-fr.db` for street-only queries.
- **Locale-matched street keys:** Exports `banExtractCountryFor`, `streetLocaleForBANCountry`, and `supportedBANCountries` so build and query normalization stay aligned.
- **CSV ingestion SDK:** `@mailwoman/ban/sdk/*` streams semicolon-delimited `adresses-<dept>.csv` and `.csv.gz` dumps line by line without external database tooling, preserving `lieu-dit` names and sealing the output database read-only.

## Acquire BAN source files

Fetch the latest per-department CSV dumps with the [`mailwoman`](https://www.npmjs.com/package/mailwoman) CLI:

```sh
mailwoman corpus fetch ban
```

Built databases sit alongside Mailwoman's gazetteer under `$MAILWOMAN_DATA_ROOT/db/ban/` and rank ahead of community OpenStreetMap extracts during resolution.

## Data attribution

This npm package ships code only and contains no BAN data bytes. BAN data is published by the French government (`adresse.data.gouv.fr`) under the **Licence Ouverte / Open Licence 2.0 (Etalab)**, which permits commercial and non-commercial reuse without share-alike obligations. Display this credit when presenting results resolved from a BAN database:

> © les contributeurs de la Base Adresse Nationale (adresse.data.gouv.fr)

## License

Dual-licensed under `AGPL-3.0-only OR LicenseRef-Commercial`. Commercial licensing waives AGPL source-sharing obligations — see [mailwoman.post/license](https://mailwoman.post/license).
