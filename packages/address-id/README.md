# @mailwoman/address-id

Turn any normalized, geocoded address into a stable, content-addressed primary key you can `GROUP BY` or `JOIN ON` directly. Two records for the same place produce the same key without a central registry, sequence generator, or fuzzy pass.

## Install

```sh
npm install @mailwoman/address-id
```

## Quick start

```ts
import { createPostalAddressConcordance, createPostalAddressID, parsePostalAddressID } from "@mailwoman/address-id"

const id = createPostalAddressID({
	address: "10 Rue de Rivoli, 75001 Paris",
	coordinate: { latitude: 48.8566, longitude: 2.3522 },
	country: "FR",
})
// "fr.891fb466257ffff.…"

const concordance = createPostalAddressConcordance({
	address: "100 Congress Ave, Austin, TX 78701",
	coordinate: { latitude: 30.2672, longitude: -97.7431 },
	country: "US",
	region: "TX",
	externalID: "nad-uuid-1234",
	externalSource: "usgov-nad",
})

parsePostalAddressID(concordance.id)
// { country: "us", region: "tx", state: "tx", cell: "89489e34677ffff", hash: "…" }
```

## Key format

Keys take the form `<cc>[-<region>].<H3-cell>.<hash>` (or `<state>.<H3-cell>.<hash>` when `country` is omitted):

- **Scope prefix** — ISO 3166-1 alpha-2 country code with optional subdivision (`fr`, `us-tx`, `jp-13`), ordered for range scans.
- **H3 cell** — resolution-9 hexagon (~174 m edge) that absorbs small coordinate jitter across geocoders.
- **Content hash** — 64-bit SHA-256 prefix over the address canonicalized by [`@mailwoman/normalize`](https://www.npmjs.com/package/@mailwoman/normalize), so casing and punctuation differences hash identically.

Pair `createPostalAddressID` with [`@mailwoman/match`](https://www.npmjs.com/package/@mailwoman/match) when you also need fuzzy matching across misspelled or partial records.

## License

Dual-licensed under `AGPL-3.0-only OR LicenseRef-Commercial`. Commercial licensing waives AGPL source-sharing obligations — see [mailwoman.post/license](https://mailwoman.post/license).
