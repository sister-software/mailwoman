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
