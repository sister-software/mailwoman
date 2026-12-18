# @mailwoman/evidence

Keep what a data source observed distinct from what a model inferred. This lightweight package provides TypeScript types, Zod schemas, and constructors for observations, relations, priors, coverage-checked exclusions, and derivation projections.

## Install

```sh
npm install @mailwoman/evidence
```

## Quick start

```ts
import { Assertion, EvidenceSchema, observation, prior, relation } from "@mailwoman/evidence"

const observed = observation("example-register", null, { locality: "Paris" })
const membership = relation({
	source: "example-register",
	vintage: "2026-01-01",
	relationship: "locality belongs to region",
	assertion: Assertion.Authoritative,
})
const preference = prior("example-model", "locality", 0.8)

EvidenceSchema.parse(observed)
console.log(membership.score) // null
console.log(preference.kind) // "prior"
```

## Evidence model

| Kind          | What it represents                                                                                  |
| ------------- | --------------------------------------------------------------------------------------------------- |
| `observation` | A value retrieved from an identified source, with a vintage date or `null` when undated.            |
| `relation`    | An authoritative or inferred link between entities. Authoritative relations reject numeric scores.  |
| `prior`       | A probability weight that guides ranking without proving or excluding a candidate.                  |
| `exclusion`   | Negative evidence constructed through `requireExclusionBasis()` only when coverage permits refusal. |

The root entry also exports `EpistemicStatus`, `Assertion`, `AssertedProposition`, `StatementKind`, `foldIdentity()`, `projectDerivation()`, and `buildRegionClaim()`.

## License

Dual-licensed under `AGPL-3.0-only OR LicenseRef-Commercial`. Commercial licensing waives AGPL source-sharing obligations — see [mailwoman.post/license](https://mailwoman.post/license).
