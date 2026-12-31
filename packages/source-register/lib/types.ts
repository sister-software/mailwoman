// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   This module defines the address-source register's types.
 *   The register has a jurisdiction table and a source table.
 */

import type { AssertedProposition } from "@mailwoman/evidence/status"
import type { LicenseDecision } from "@mailwoman/license/decision"
import type { SourceOperation } from "@mailwoman/license/operations"
import type { SourceReservation } from "@mailwoman/license/reservation"

/**
 * The role that an address plays for the entity that the source describes.
 * The values are wire values.
 *
 * Roles have different grammars.
 * For example, some mailing addresses use post-office boxes, so mixing roles in
 * a corpus shifts what the premise parser learns.
 */
export const AddressRole = {
	/**
	 * The location of the addressable object, as in a national address register.
	 */
	Premise: "premise",
	/**
	 * The seat that an entity files with a registrar, such as a siège social.
	 */
	RegisteredOffice: "registered-office",
	/**
	 * The address a third party records for a transacting party on its own transaction record,
	 * such as the supplier on a government contract notice.
	 *
	 * The party supplied the address to the recording body rather than to a registrar.
	 * No registrar filed it as a seat, and no address register confirmed it as a premise.
	 * A sole trader's entry can hold a home address.
	 */
	Counterparty: "counterparty",
	/**
	 * The place where post is delivered.
	 * This can be a post-office box.
	 */
	Mailing: "mailing",
	/**
	 * The place where a licensed person or organization practices.
	 */
	Practice: "practice",
	/**
	 * A site that an entity operates, such as a clinic, a school or a plant.
	 */
	Facility: "facility",
	/**
	 * The address of a property's owner, recorded against the property.
	 */
	Owner: "owner",
	/**
	 * The place where a service is delivered or an obligation is discharged.
	 */
	Service: "service",
	/**
	 * The address for service of legal process.
	 */
	LegalNotice: "legal-notice",
	/**
	 * A role that this vocabulary doesn't cover.
	 *
	 * Add a new constant when a second uncovered role appears.
	 */
	Other: "other",
} as const

/**
 * One of the {@link AddressRole} values.
 */
export type AddressRole = (typeof AddressRole)[keyof typeof AddressRole]

/**
 * The research state of a jurisdiction's premise-address backbone.
 *
 * The letters match the global address corpus specification and are separate
 * from locale tiers and layer tiers.
 */
export const BackboneState = {
	/**
	 * A verified open nationwide, or effectively nationwide, official premise-address
	 * source, subject to its own terms.
	 */
	Verified: "A",
	/**
	 * A strong open official source that's federated, partial, establishment-only
	 * or territory-specific, or whose national completeness hasn't been measured.
	 */
	VerifiedPartial: "A~",
	/**
	 * An official address system exists.
	 *
	 * Bulk access, openness, coverage or redistribution rights are incomplete.
	 */
	Restricted: "B",
	/**
	 * The research pass found no permissive nationwide premise corpus.
	 * One may still exist.
	 */
	Unverified: "C",
	/**
	 * A jurisdiction where routing and hand-verified grammar outweigh an ordinary street hierarchy.
	 */
	Exceptional: "D",
} as const

/**
 * One of the {@link BackboneState} values.
 */
export type BackboneState = (typeof BackboneState)[keyof typeof BackboneState]

/**
 * What the research pass did for a jurisdiction.
 */
export const JurisdictionResearchState = {
	/**
	 * Research resolved at least one national source, so the jurisdiction must have source rows.
	 */
	Seeded: "seeded",
	/**
	 * No ordinary national registry exists, as in an uninhabited territory or a treaty area.
	 *
	 * The row records the reason.
	 */
	Exception: "exception",
	/**
	 * Research has neither resolved a source nor ruled one out.
	 *
	 * The row records the reason.
	 */
	Unexamined: "unexamined",
} as const

/**
 * One of the {@link JurisdictionResearchState} values.
 */
export type JurisdictionResearchState = (typeof JurisdictionResearchState)[keyof typeof JurisdictionResearchState]

/**
 * How far this repository's review of one source has progressed.
 */
export const SourceStatus = {
	/**
	 * Research confirmed that the register exists and is the national authority.
	 *
	 * Its address fields, bulk access and terms have no review record.
	 */
	VerifiedAuthority: "verified-authority",
	/**
	 * A row retained from the earlier memo without a recheck.
	 * These rows lack a publisher and a URL.
	 */
	RetainedOriginal: "retained-original",
	/**
	 * Research confirmed that a bulk corpus is reachable.
	 *
	 * This state by itself doesn't make a source eligible for ingest.
	 */
	VerifiedCorpus: "verified-corpus",
	/**
	 * A bulk corpus is reachable but the examined copy is no longer updated.
	 *
	 * The row points to the national portal instead.
	 * This state differs from `VerifiedCorpus` so a filter for reachable corpora excludes it.
	 */
	VerifiedCorpusStale: "verified-corpus-stale",
} as const

/**
 * One of the {@link SourceStatus} values.
 */
export type SourceStatus = (typeof SourceStatus)[keyof typeof SourceStatus]

/**
 * The closed list of sectors that source rows may use.
 *
 * The audit rejects a row with any other sector.
 */
export const REGISTER_SECTORS = [
	"business-legal",
	"business-register",
	"charity-nonprofit",
	"education",
	"environment-industry",
	"finance",
	"food-pharma",
	/**
	 * Text generated by a language model that a corpus source stores in rows.
	 */
	"generated-text",
	/**
	 * A gazetteer, map or address collection that compiles data from multiple publishers under its
	 * own terms, such as OpenStreetMap, Overture Maps, Who's On First, GeoNames or OpenAddresses.
	 */
	"geodata-aggregate",
	"health",
	"mixed-regulatory",
	/**
	 * A postal operator's or postal union's publication, such as a postcode file or an addressing standard.
	 */
	"postal",
	"procurement-grants",
	"professional-licensing",
	"property-building",
	"public-administration",
	"telecom",
	"transport",
] as const

/**
 * One of the {@link REGISTER_SECTORS}.
 */
export type RegisterSector = (typeof REGISTER_SECTORS)[number]

/**
 * Whether a source provides coordinates; `Unresolved` differs from `Absent`.
 */
export const SourceGeometry = {
	Present: "present",
	/**
	 * A reviewer checked and found no coordinates.
	 */
	Absent: "absent",
	/**
	 * A reviewer checked and found coordinates on some records.
	 */
	Partial: "partial",
	/**
	 * The source has no coordinate review record.
	 */
	Unresolved: "unresolved",
} as const

/**
 * One of the {@link SourceGeometry} values.
 */
export type SourceGeometry = (typeof SourceGeometry)[keyof typeof SourceGeometry]

/**
 * The research pass that added a row to the table.
 *
 * A `retained-original` row has no other provenance.
 */
export const ResearchPass = {
	WebResearch: "2026-09-18-web-research",
	OriginalMemo: "original-memo",
	/**
	 * The rights review that read each candidate publisher's own terms.
	 *
	 * The pass rewrites a row when reading the publisher settles something the earlier pass
	 * recorded wrongly, such as a row naming two publishers or a URL that now answers 404.
	 */
	RightsReview: "2026-09-30-rights-review",
	/**
	 * The decoder-exposure survey recorded the authoritative address source of each
	 * jurisdiction the exposure arc admits through OpenStreetMap.
	 * It located each authority and didn't read its terms.
	 */
	DecoderExposureSurvey: "2026-10-03-decoder-exposure",
	/**
	 * The mapping of each corpus source to the publications its rows are built from.
	 *
	 * It added a row for each publication a corpus source reads that no earlier pass recorded.
	 * It read no terms, so each new row's decision remains `unchecked`.
	 */
	CorpusInputMapping: "2026-10-17-corpus-input-mapping",
} as const

/**
 * One of the {@link ResearchPass} values.
 */
export type ResearchPass = (typeof ResearchPass)[keyof typeof ResearchPass]

/**
 * One jurisdiction row.
 *
 * The table holds a row for every jurisdiction whether or not research has found a source.
 */
export interface JurisdictionRecord {
	/**
	 * The ISO 3166-1 alpha-2 code, or the operational code `XK`.
	 */
	iso2: string
	name: string
	backboneState: BackboneState
	researchState: JurisdictionResearchState
	/**
	 * The research pass's note on the best known route to an address backbone.
	 */
	bestPath: string
	/**
	 * The research pass's free-text list of propositions it expected sources to support.
	 *
	 * The text is kept verbatim because it doesn't map onto the `AssertedProposition` vocabulary.
	 */
	assertionPlan: string
	note: string
	/**
	 * The reason a jurisdiction has no sources.
	 *
	 * The audit requires it on every row that's not `seeded`.
	 */
	stateReason?: string
}

/**
 * What a review found about personal data in one publication, a question separate from licensing.
 *
 * `Present` blocks ingest.
 * A source without a review is also blocked.
 */
export const PersonalDataReading = {
	/**
	 * A review found no record about an identified or identifiable natural person.
	 */
	Absent: "absent",
	/**
	 * A review found such records.
	 * Analysis remains incomplete.
	 */
	Present: "present",
	/**
	 * A review found such records. {@link PersonalDataReview.record} points to the completed analysis.
	 */
	Assessed: "assessed",
} as const

/**
 * One of the {@link PersonalDataReading} values.
 */
export type PersonalDataReading = (typeof PersonalDataReading)[keyof typeof PersonalDataReading]

/**
 * One publication's personal-data review.
 */
export interface PersonalDataReview {
	reading: PersonalDataReading
	because: string
	/**
	 * The audit requires the completed analysis location when the reading is `assessed`.
	 */
	record?: string
}

/**
 * One address source in one sector of one jurisdiction.
 */
export interface AddressSourceRecord {
	/**
	 * The id `<lowercase iso2>-<sector>-<n>`, which stays stable across rebuilds.
	 */
	sourceID: string
	iso2: string
	sector: RegisterSector
	name: string
	status: SourceStatus
	/**
	 * The `@mailwoman/evidence` propositions that this source asserts.
	 */
	asserts: readonly AssertedProposition[]
	/**
	 * The research pass's reason for treating the publisher as authoritative.
	 */
	authorityBasis: string
	/**
	 * Free text on how the data is reached, such as a bulk CSV, an API or a portal search.
	 *
	 * Research may have recorded no route even when the data is reachable.
	 */
	access?: string
	geometry: SourceGeometry
	/**
	 * The `licenseID` of a decision in the register's `licenses` table.
	 */
	license: string
	researchPass: ResearchPass
	publisher?: string
	sourceURL?: string
	note?: string
	/**
	 * The role of each source address column, keyed by that column's path in the published record.
	 *
	 * A source is ineligible for ingest until at least one column has a role.
	 * One role per source cannot describe a publication that has two roles on one record:
	 * AusTender's OCDS release gives a supplier address and a procuring-entity address on
	 * every contracting process, and Taiwan's GCIS register gives a registered company address
	 * and a tax-office business address in separate columns.
	 *
	 * A source whose every address has one role records one entry keyed by the field that holds it.
	 */
	addressRoles?: Readonly<Record<string, AddressRole>>
	/**
	 * The upstream sources that this source copies from, where known.
	 *
	 * Two databases that copy one upstream record count as one observation.
	 */
	upstreamLineage?: readonly string[]
	/**
	 * A measured coverage statement.
	 */
	coverage?: string
	/**
	 * The personal-data review of this publication.
	 *
	 * A source without a review is ineligible for ingest.
	 */
	personalDataReview?: PersonalDataReview
	/**
	 * The id of the corpus adapter that emits this source's rows.
	 *
	 * A corpus row has its adapter's id in `source` and its jurisdiction in `country`, and the register
	 * scopes a source to one publisher in one jurisdiction, so that pair addresses one record here.
	 * One adapter can serve several records: the `ban` reader emits eleven jurisdictions
	 * from one schema, and each is its own source under its own license decision.
	 *
	 * A source that declares no adapter produces no rows, so a build sees zero rows
	 * under it and has none to admit or refuse.
	 * An adapter id is what lets `readSourceEligibility` answer for a row at all.
	 */
	adapterID?: string
	/**
	 * The source's evaluation reservation, recorded by choice in `source-resolutions.json`.
	 *
	 * A reservation not yet lifted keeps every row of the source out of every training corpus,
	 * through the decision tree's `reservation` node.
	 * A lifted one stays as the record.
	 */
	reservation?: SourceReservation
}

/**
 * Source fields that no row resolves yet.
 *
 * The audit checks both directions.
 * A listed field must be absent from every row.
 * An unlisted field must appear on at least one row.
 */
export const UNRESOLVED_FIELDS = ["addressRoles", "upstreamLineage", "coverage", "personalDataReview"] as const

/**
 * One of the {@link UNRESOLVED_FIELDS}.
 */
export type UnresolvedField = (typeof UNRESOLVED_FIELDS)[number]

/**
 * The origin of the register's research data.
 */
export interface RegisterProvenance {
	source: string
	sourceVersion?: string
	/**
	 * An ISO 8601 calendar date in the form `YYYY-MM-DD`.
	 */
	authoredAt?: string
	notes?: string
}

/**
 * The committed address-source register.
 */
export interface AddressSourceRegister {
	registerID: string
	version: string
	/**
	 * The build writes the SHA-256 digest of every other field.
	 *
	 * The research inputs are not committed, so this is the only way to detect
	 * a hand edit to the generated file.
	 */
	contentDigest: string
	provenance: RegisterProvenance
	unresolved: readonly UnresolvedField[]
	licenses: readonly LicenseDecision<SourceOperation>[]
	jurisdictions: readonly JurisdictionRecord[]
	sources: readonly AddressSourceRecord[]
}
