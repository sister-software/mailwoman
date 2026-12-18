<p align="center">
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/soil/README.md"><img src="https://mailwoman.post/img/badges/lang-en-active.svg" alt="English"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/soil/README.de.md"><img src="https://mailwoman.post/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/soil/README.es.md"><img src="https://mailwoman.post/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/soil/README.fr.md"><img src="https://mailwoman.post/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/soil/README.it.md"><img src="https://mailwoman.post/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/soil/README.pt-BR.md"><img src="https://mailwoman.post/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/soil/README.ar.md"><img src="https://mailwoman.post/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/soil/README.zh-Hans.md"><img src="https://mailwoman.post/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/soil/README.zh-Hant.md"><img src="https://mailwoman.post/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/soil/README.ja.md"><img src="https://mailwoman.post/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/soil/README.ko.md"><img src="https://mailwoman.post/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

# @mailwoman/soil

Look up USDA NRCS SSURGO soil land-capability distributions at any US coordinate. This package provides an H3-indexed SQLite reader and the build pipeline for `soil.db`, preserving multi-component soil mixtures, survey dates, and explicit absence states.

## Install

```sh
npm install @mailwoman/soil
```

Requires Node.js `^24.22.3 || >=26.13.1`.

## Quick start

```ts
import { SoilCapabilityLookup } from "@mailwoman/soil"

using lookup = new SoilCapabilityLookup({
	databasePath: "/path/to/soil.db",
})

const reading = lookup.lookup(41.5868, -93.625)

if (reading.kind === "designated" && reading.distribution) {
	console.log(reading.distribution.topClass, reading.distribution.topClassShare, reading.distribution.classShares)
	console.log(reading.surveyArea?.areaSymbol, reading.surveyArea?.saverest, reading.surveyArea?.surveySourceDate)
}
```

## Capabilities

- **Area-weighted capability distributions:** Most SSURGO map units contain multiple soil components. Every resolution-9 H3 cell stores `classShares`, `topClass`, `topClassShare`, `otherShare`, and `mappedShare` so callers always see how much of a cell supports the leading class.
- **Five distinct reading states:** Separates land rated as precluding cultivation (class `"8"` in `classShares`) from `unratedShare`, `notRateableShare` (water and rock), `noDataShare` (`NOTCOM`/`NOTPUB`), and `unknown` outside surveyed coverage.
- **Dual-date survey provenance:** Records both NRCS's annual tabular refresh date (`saverest`) and the underlying field survey date (`surveySourceDate`), title, and mapping scales per survey area.
- **Verbatim conditional farmland vocabulary:** Preserves NRCS farmland strings whole alongside `FarmlandScope` (`farmlandScope`) to distinguish nationally defined prime farmland from state and local designations.
- **Explicit product limits:** Every reading includes NRCS's planning-only caveats in `reading.limits` because SSURGO data doesn't replace onsite soil testing.

## Build the database

Build and verify one survey area or an entire state against USDA Soil Data Access using the [`mailwoman`](https://www.npmjs.com/package/mailwoman) CLI:

```sh
# Build and verify one county survey area
mailwoman gazetteer build soil --area IA153 --verify

# Build and verify an entire state
mailwoman gazetteer build soil --region IA --verify
```

## Data attribution

Soil survey data is public information published by the U.S. Department of Agriculture, Natural Resources Conservation Service (USDA NRCS SSURGO). Every built database stores the agency's requested credit in `layer_manifest.attribution`:

> U.S. Department of Agriculture, Natural Resources Conservation Service.

## License

Dual-licensed under `AGPL-3.0-only OR LicenseRef-Commercial`. Commercial licensing waives AGPL source-sharing obligations — see [mailwoman.post/license](https://mailwoman.post/license).
