# @mailwoman/address-id

This package produces stable, parseable primary keys for addresses. It is the
deterministic, exact-match complement to the fuzzy matcher.

`@mailwoman/match` decides whether two messy records are _probably_ the same
entity. `@mailwoman/address-id` produces a content-addressed key that you can
`GROUP BY` or `JOIN ON` without running the matcher. The key covers the common
case where two records share the same canonical address.

```ts
import { createPostalAddressConcordance, createPostalAddressID } from "@mailwoman/address-id"

const id = createPostalAddressID({
	address: "10 Rue de Rivoli, 75001 Paris",
	coordinate: { latitude: 48.8566, longitude: 2.3522 },
	country: "FR",
})
// → "fr.891fb466257ffff.…"

const concordance = createPostalAddressConcordance({
	address: "100 Congress Ave, Austin, TX 78701",
	coordinate: { latitude: 30.2672, longitude: -97.7431 },
	country: "US",
	region: "TX",
	externalID: "nad-uuid-1234",
	externalSource: "usgov-nad",
})
// → { id: "us-tx.89489e34677ffff.…", country: "us", region: "tx", externalID: "nad-uuid-1234", externalSource: "usgov-nad", … }
```

## Key structure

```
<cc>[-<region>].<H3-cell>.<content-hash>
```

When `country` is omitted, `createPostalAddressID` preserves the legacy `<state>.<H3-cell>.<content-hash>` form.

| Segment          | Purpose                                                                                                                                                                                                               |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Scope prefix** | ISO 3166-1 alpha-2 country code with optional alphanumeric subdivision (`fr`, `us-tx`, `jp-13`, `in-dl`, `br-sp`), or a legacy 2-letter US state prefix (`tx`, `ca`, `xx`) when `country` is omitted.                 |
| **H3 cell**      | Jitter-stable locality token from the resolved coordinate (`@sister.software/h3` `latLngToCell` at resolution 9). The cell is coarse so that two geocodes of the same place a few meters apart land in the same cell. |
| **Content hash** | Hash of the address canonicalized by `@mailwoman/normalize`, so `123 Main St` and `123 MAIN ST` hash identically. The hash is the identity. The cell and prefix localize and partition it.                            |

## API

```ts
// Create a stable address primary key
createPostalAddressID(input: CreatePostalAddressIDInput): PostalAddressID

// Create a key paired with parsed scope fields and a nullable external persistent ID
createPostalAddressConcordance(input: CreatePostalAddressIDInput): PostalAddressConcordance

// Parse a key back into its components
parsePostalAddressID(id: string): ParsedPostalAddressID | null
// → { country: "us", region: "tx", state: "tx", cell: "89489e34677ffff", hash: "914a2515aefa50ed" }
```

## Design

- **Self-contained.** The package depends on `@sister.software/h3` rather than
  `@mailwoman/spatial`, which was not published when `address-id` shipped. The
  dependency footprint stays small.
- **Content-addressed rather than assigned.** The key derives from the data
  itself, so the package needs neither a central registry nor sequence numbers.
- **Jitter-stable.** The H3 cell at resolution 9 (~0.03 km²) absorbs the
  small coordinate differences that come from geocoding the same address
  on different passes.

## Use cases

- **Deduplication.** `GROUP BY address_id` collapses records at the same
  canonical address without running the fuzzy matcher.
- **Cross-dataset joins.** The key is a deterministic exact-match join key for
  linking records across data sources.
- **Key order.** The keys sort by state prefix to support efficient range scans.

## Related

- [`@mailwoman/match`](../match): the fuzzy matcher. It complements this package.
- [`@mailwoman/normalize`](../normalize): the canonicalization used by the content hash.
- [`@mailwoman/codex`](../codex): ZIP → state prefix resolution.
- [`@mailwoman/formatter`](../formatter): `canonicalKey`, which is also deterministic and is used for blocking.

## License

[AGPL-3.0-only](https://www.gnu.org/licenses/AGPL-3.0.html)
