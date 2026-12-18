# @mailwoman/annotations

Enrich any geocoded coordinate with timezones, UN/LOCODE, NUTS regions, coordinate formats (DMS, MGRS, geohash, Maidenhead, Web Mercator), currency, calling codes, and solar times — then serialize once to native camelCase, OpenCage-compatible JSON, or schema.org `Place` JSON-LD.

## Install

```sh
npm install @mailwoman/annotations
```

## Quick start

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

## How it works

Each enrichment provider implements the `Annotator` signature `(input: AnnotatorInput) => Partial<AnnotationSet>` and returns only the fields it owns. `composeAnnotators()` runs every annotator concurrently, merges their results onto `emptyAnnotationSet()`, and isolates failures so a throwing provider never breaks the response.

Ready-made annotators ship in standalone packages:

- [`@mailwoman/timezone-lookup`](https://www.npmjs.com/package/@mailwoman/timezone-lookup) — IANA timezone and UTC offset
- [`@mailwoman/nuts-lookup`](https://www.npmjs.com/package/@mailwoman/nuts-lookup) — EU NUTS statistical region codes
- [`@mailwoman/un-locode-lookup`](https://www.npmjs.com/package/@mailwoman/un-locode-lookup) — UN/LOCODE trade and transport codes
- [`@mailwoman/spatial`](https://www.npmjs.com/package/@mailwoman/spatial) and [`@mailwoman/codex`](https://www.npmjs.com/package/@mailwoman/codex) — coordinate projections and country reference metadata

## License

Dual-licensed under `AGPL-3.0-only OR LicenseRef-Commercial`. Commercial licensing waives AGPL source-sharing obligations — see [mailwoman.post/license](https://mailwoman.post/license).
