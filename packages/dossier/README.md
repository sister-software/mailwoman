# @mailwoman/dossier

Assemble auditable, point-in-time building dossiers from property records, spatial layer readings, and provider availability filings. Every conclusion cites the source records behind it, and every gap surfaces as an explicit unresolved question paired with the record needed to resolve it.

## Install

```sh
npm install @mailwoman/dossier
```

Requires Node.js `^24.22.3 || >=26.13.1`.

## Quick start

```ts
import { buildDossier, renderReport, reportLines, validateRecords, type DossierRecords } from "@mailwoman/dossier"

const records: DossierRecords = {
	sources: [
		{
			id: "permit-2025",
			publisher: "City Buildings Department",
			title: "Building permit",
			url: null,
			observedAt: "2025-05-10",
			availableAt: "2025-05-12",
			retrievedAt: "2026-01-15",
		},
	],
	entities: [
		{
			id: "building:harbor-house",
			kind: "building",
			label: "Harbor House",
			externalIDs: [],
		},
	],
	aliases: [],
	containment: [],
	claims: [],
	counts: [],
	events: [],
	relations: [],
	windows: [],
	availability: [],
	readings: [],
	filings: [],
}

const issues = validateRecords(records)
const dossier = buildDossier(records, { asOf: "2025-06-30" })
const lines = reportLines(dossier)
const markdown = renderReport(dossier)
```

## Capabilities

- **Strict `asOf` admission:** Admits records strictly by source `availableAt` date so a historical dossier never leaks information published after the cutoff.
- **Upfront validation (`validateRecords`):** Catches dangling entity, source, or claim references, duplicate IDs, malformed ISO dates, and out-of-range coordinates before building a dossier, while surfacing missing availability dates or unstated sources as warnings.
- **Sourced claims and derivations:** Tracks observed, derived, and inferred claims across eight independent axes and admits derived claims only when every prerequisite claim is admitted.
- **Placement and layer readings:** Attaches spatial layer readings by explicit building subject or admitted extent membership (`census-block:<GEOID>`, H3 cell, or postcode), listing unmatched readings under `unplaced`.
- **Serviceability exception analysis (`explainCheck`):** Distinguishes surveyed absences from `source_present` unknowns and builds structured hypotheses (`identity`, `access`, `capacity`, `installation`, `route`) with supporting, conflicting, and missing evidence.
- **Cited reports (`reportLines`, `renderReport`):** Emits typed line records (`conclusion`, `absence`, `question`, `guidance`, `derivation`, `source`) alongside matching Markdown where every conclusion cites its admitted sources.

## License

Dual-licensed under `AGPL-3.0-only OR LicenseRef-Commercial`. Commercial licensing waives AGPL source-sharing obligations — see [mailwoman.post/license](https://mailwoman.post/license).
