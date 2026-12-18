# @mailwoman/un-locode-lookup

Resolve places and coordinates to UN/LOCODE trade and transport identifiers (`US NYC`, `NL RTM`) offline using `node:sqlite`. Match by diacritic-folded country and place name or by nearest coordinate, and plug straight into [`@mailwoman/annotations`](https://www.npmjs.com/package/@mailwoman/annotations).

## Install

```sh
npm install @mailwoman/un-locode-lookup
```

## Quick start

Build a SQLite database from the UNECE UN/LOCODE CSV code list, then query from the CLI or Node:

```sh
npx @mailwoman/un-locode-lookup build --csv code-list.csv --out un-locode.db
npx @mailwoman/un-locode-lookup --db un-locode.db --country NL --name "Rotterdam"
# {"unLocode":"NL RTM"}

npx @mailwoman/un-locode-lookup --db un-locode.db -- 40.7128 -74.0060
# {"unLocode":"US NYC"}
```

```ts
import { UNLocodeLookup, makeUNLocodeAnnotator } from "@mailwoman/un-locode-lookup"

using lookup = new UNLocodeLookup({ databasePath: "un-locode.db" })
lookup.byName("US", "New York") // "US NYC"
lookup.nearest(51.92, 4.48) // "NL RTM"

const annotator = makeUNLocodeAnnotator(lookup)
```

Name matching is case-insensitive and diacritic-folded. `makeUNLocodeAnnotator()` tries `byName()` first when country and place name are present, falling back to `nearest()` within `maxKm` (default 25 km).

## Data attribution and terms

The code list originates from the [UNECE UN/LOCODE](https://unece.org/trade/cefact/unlocode-code-list-country-and-territory) publication. This package ships no copy of the UN/LOCODE dataset. Review UNECE's publication terms before redistributing or using a built database commercially.

## License

Dual-licensed under `AGPL-3.0-only OR LicenseRef-Commercial`. Commercial licensing waives AGPL source-sharing obligations — see [mailwoman.post/license](https://mailwoman.post/license).
