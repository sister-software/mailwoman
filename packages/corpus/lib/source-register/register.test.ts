// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { readLocalJSONFile } from "@mailwoman/core/fs/readers"
import { temporaryDirectory } from "@mailwoman/core/fs/temporary"
import { writeLocalJSONFile } from "@mailwoman/core/fs/writers"
import { resolveModulePath } from "@mailwoman/core/module/resolvers"
import { actionOperations, LicenseAction } from "@mailwoman/license/actions"
import {
	electedTermsLabel,
	LicenseReviewState,
	OperationPermission,
	PermissionBasis,
	permissionFor,
	type ElectedLicense,
	type LicenseDecision,
	UsePurpose,
} from "@mailwoman/license/decision"
import { SourceOperation } from "@mailwoman/license/operations"
import { beforeAll, describe, expect, it } from "vitest"

import {
	applyLicenseDecisions,
	auditAddressSourceRegister,
	BackboneState,
	ingestEligibilityProblems,
	JurisdictionResearchState,
	PersonalDataReading,
	readAddressSourceRegister,
	registerContentDigest,
	ResearchPass,
	SourceGeometry,
	SourceStatus,
	UNRESOLVED_FIELDS,
	type AddressSourceRecord,
	type AddressSourceRegister,
} from "#source-register"
import { AddressRole } from "#types"

/**
 * A model release offered under both branches of Mailwoman's license, as the published models are.
 */
const MODEL_RELEASE = { action: LicenseAction.ReleaseModel, offering: "AGPL-3.0-only OR LicenseRef-Commercial" }

describe("the committed address-source register", () => {
	let register: AddressSourceRegister

	beforeAll(async () => {
		register = await readAddressSourceRegister()
	})

	it("carries each jurisdiction once, whether or not research found a source", () => {
		expect(new Set(register.jurisdictions.map((row) => row.iso2)).size).toBe(register.jurisdictions.length)
		expect(register.jurisdictions.some((row) => row.iso2 === "XK")).toBe(true)
	})

	it("states why a jurisdiction has no sources rather than leaving an empty list to speak for it", () => {
		const withSources = new Set(register.sources.map((row) => row.iso2))
		const without = register.jurisdictions.filter((row) => !withSources.has(row.iso2))

		for (const row of without) {
			expect(row.researchState).not.toBe(JurisdictionResearchState.Seeded)
			expect(row.stateReason).toBeTruthy()
		}
	})

	it("carries the researched sources and none of the repeated discovery lookups", () => {
		// The count moves whenever a pass splits a row or a jurisdiction gains a source,
		// so what's held here is that every row is a researched source with a distinct id
		// and a status from the vocabulary, rather than a total.
		expect(register.sources.length).toBeGreaterThan(0)
		expect(new Set(register.sources.map((row) => row.sourceID)).size).toBe(register.sources.length)

		for (const row of register.sources) {
			expect(Object.values(SourceStatus), row.sourceID).toContain(row.status)
		}

		const byStatus = (status: SourceStatus): number => register.sources.filter((row) => row.status === status).length
		const counted = Object.values(SourceStatus).reduce((total, status) => total + byStatus(status), 0)

		expect(counted).toBe(register.sources.length)
	})

	it("declares a field unresolved only while no source carries it", () => {
		// AusTender resolves all four, so the array is empty.
		// The audit checks both directions.
		// A listed field and a populated row therefore cannot coexist.
		for (const field of register.unresolved) {
			expect(UNRESOLVED_FIELDS).toContain(field)
			expect(register.sources.filter((row) => row[field] !== undefined)).toHaveLength(0)
		}

		for (const field of UNRESOLVED_FIELDS) {
			if (register.unresolved.includes(field)) continue

			expect(register.sources.filter((row) => row[field] !== undefined).length).toBeGreaterThan(0)
		}
	})

	it("admits a source for ingest only when its five conditions all read positively", () => {
		// Eligibility admits a publication into a training build.
		// An eligible row is checked here against the register's own fields.
		// Each of the five readings has to be present and affirmative.
		// An absent field therefore cannot produce eligibility by default.
		const eligible = register.sources.filter((source) => !ingestEligibilityProblems(source, register).length)

		for (const source of eligible) {
			const decision = register.licenses.find((entry) => entry.licenseID === source.license)!

			expect(decision.state, source.sourceID).toBe(LicenseReviewState.Elected)

			for (const operation of actionOperations(LicenseAction.Ingest)) {
				expect(permissionFor(decision, operation).permission, `${source.sourceID} ${operation}`).toBe(
					OperationPermission.Permitted
				)
			}

			expect([
				SourceStatus.VerifiedAuthority,
				SourceStatus.RetainedOriginal,
				SourceStatus.VerifiedCorpusStale,
			]).not.toContain(source.status)

			expect(Object.keys(source.addressRoles ?? {}).length, source.sourceID).toBeGreaterThan(0)
			expect(source.coverage, source.sourceID).toBeTruthy()
			expect(source.personalDataReview?.reading, source.sourceID).toBeDefined()
			expect(source.personalDataReview?.reading, source.sourceID).not.toBe(PersonalDataReading.Present)
			expect(source.personalDataReview?.because, source.sourceID).toBeTruthy()
		}
	})

	it("states a reason on every refused decision, and refuses the sources pointing at one", () => {
		// A refusal records that the terms were read and no grant was found.
		// That's a different fact from `unchecked`.
		// The reason is what a later request to the publisher starts from, so the audit
		// requires it and this holds that the committed refusals have one.
		const refused = register.licenses.filter((decision) => decision.state === LicenseReviewState.Refused)

		expect(refused.length).toBeGreaterThan(0)

		for (const decision of refused) {
			expect(decision.state === LicenseReviewState.Refused && decision.refusedBecause, decision.licenseID).toBeTruthy()

			const pointing = register.sources.filter((source) => source.license === decision.licenseID)

			expect(pointing.length, decision.licenseID).toBeGreaterThan(0)

			for (const source of pointing) {
				expect(ingestEligibilityProblems(source, register).join("\n"), source.sourceID).toMatch(/is refused/u)
			}
		}
	})

	it("separates South Korea's text-only 주소DB from refused Juso coordinate products", () => {
		const textDB = register.sources.find((source) => source.sourceID === "kr-property-building-1")
		const coordDB = register.sources.find((source) => source.sourceID === "kr-property-building-2")

		expect(textDB).toBeDefined()
		expect(textDB!.geometry).toBe(SourceGeometry.Absent)

		const textDecision = register.licenses.find((decision) => decision.licenseID === textDB!.license)

		expect(textDecision).toBeDefined()
		expect(textDecision!.state).toBe(LicenseReviewState.Elected)

		if (textDecision!.state === LicenseReviewState.Elected) {
			expect(textDecision!.retrievedCopy).toBe("internal/records/evidence/rights/kr-juso-text-2026-12-11/")
			expect(textDecision!.electedBecause).toContain("15050417")
			expect(textDecision!.electedBecause).toContain("15050414")
			expect(textDecision!.electedBecause).toContain("korea-feb2017.zip")
			expect(textDecision!.electedBecause).toContain("DataResidency")
		}

		expect(coordDB).toBeDefined()
		expect(coordDB!.geometry).toBe(SourceGeometry.Present)

		const coordDecision = register.licenses.find((decision) => decision.licenseID === coordDB!.license)

		expect(coordDecision).toBeDefined()
		expect(coordDecision!.state).toBe(LicenseReviewState.Refused)

		if (coordDecision!.state === LicenseReviewState.Refused) {
			expect(coordDecision!.refusedBecause).toContain("도로명주소법 제25조 제10항")
			expect(coordDecision!.refusedBecause).toContain("시행령 제46조")
			expect(coordDecision!.refusedBecause).toContain("LicenseRef-KR-Juso-Coordinates-Domestic-Only")
		}

		expect(ingestEligibilityProblems(coordDB!, register).join("\n")).toMatch(/is refused/u)
	})

	it("refuses UPU POST*CODE® Universal DataBase and Thoroughfare Types and Abbreviations compilation", () => {
		const postcodeDB = register.sources.find(
			(source) => source.license === "unchecked-access-licensed-ch-universal-postal-union"
		)

		const thoroughfares = register.sources.find(
			(source) => source.license === "unchecked-access-restricted-ch-universal-postal-union"
		)

		expect(postcodeDB).toBeDefined()
		expect(thoroughfares).toBeDefined()

		const postcodeDecision = register.licenses.find((decision) => decision.licenseID === postcodeDB!.license)
		const thoroughfaresDecision = register.licenses.find((decision) => decision.licenseID === thoroughfares!.license)

		expect(postcodeDecision?.state).toBe(LicenseReviewState.Refused)
		expect(thoroughfaresDecision?.state).toBe(LicenseReviewState.Refused)

		if (postcodeDecision?.state === LicenseReviewState.Refused) {
			expect(postcodeDecision.refusedBecause).toContain("LicenseRef-UPU-POSTCODE-Proprietary")
			expect(postcodeDecision.refusedBecause).toContain("confidentiality")
			expect(postcodeDecision.refusedBecause).toContain("deletion_on_termination")
			expect(postcodeDecision.refusedBecause).toContain("third_party_software_restriction")

			expect(postcodeDecision.refusedBecause).toContain(
				"internal/records/research/2026-12-11-upu-postcode-data-and-license-review.md"
			)
		}

		if (thoroughfaresDecision?.state === LicenseReviewState.Refused) {
			expect(thoroughfaresDecision.refusedBecause).toContain("Thoroughfare Types and Abbreviations")

			expect(thoroughfaresDecision.refusedBecause).toContain(
				"internal/records/research/2026-12-11-upu-postcode-data-and-license-review.md"
			)
		}

		expect(ingestEligibilityProblems(postcodeDB!, register).join("\n")).toMatch(/is refused/u)
		expect(ingestEligibilityProblems(thoroughfares!, register).join("\n")).toMatch(/is refused/u)
	})

	it("gives each SIRENE territory its own decision carrying one shared reading of INSEE's terms", async () => {
		// One publisher holds SIRENE across mainland France and its overseas territories,
		// and a decision is scoped to one publisher in one jurisdiction.
		// So one reading produces nine decisions, and the property that matters is that
		// each license id has its own rather than one covering all nine.
		const territories = ["bl", "gf", "gp", "mf", "mq", "pm", "re", "wf", "yt"]

		const decisions = territories.map((code) =>
			register.licenses.find((entry) => entry.licenseID === `unchecked-national-terms-${code}-insee`)!
		)

		for (const [index, decision] of decisions.entries()) {
			expect(decision, territories[index]).toBeDefined()
			expect(decision.state, territories[index]).toBe(LicenseReviewState.Elected)
			expect(electedTermsLabel(decision), territories[index]).toBe("etalab-2.0")
		}

		// Each decision is reached through its own source, so no election spans two jurisdictions.
		for (const code of territories) {
			const pointing = register.sources.filter((source) => source.license === `unchecked-national-terms-${code}-insee`)

			expect(
				pointing.map((source) => source.iso2),
				code
			).toEqual([code.toUpperCase()])
		}
	})

	it("carries exactly the decisions `license-decisions.json` records, and leaves the rest unchecked", async () => {
		// The count is read from the input rather than pinned, so recording one more
		// election is ordinary work rather than a test edit.
		// What the assertion holds is that the build applied every recorded decision and invented none.
		const recorded = await readLocalJSONFile<{
			decisions?: Record<string, { state?: string; sameAs?: string }>
			sharedReadings?: Record<string, { state: string }>
		}>(resolveModulePath("@mailwoman/corpus/data/license-decisions.json"))

		const entries = Object.entries(recorded.decisions ?? {})
		const reviewed = register.licenses.filter((decision) => decision.state !== LicenseReviewState.Unchecked)

		expect(reviewed.map((decision) => decision.licenseID).toSorted()).toEqual(entries.map(([id]) => id).toSorted())

		for (const [licenseID, decision] of entries) {
			// A decision carrying `sameAs` takes its state from the shared reading,
			// so the expectation resolves the reference the way the build does.
			const expected = decision.sameAs ? recorded.sharedReadings?.[decision.sameAs]?.state : decision.state

			expect(expected, licenseID).toBeDefined()
			expect(register.licenses.find((entry) => entry.licenseID === licenseID)?.state, licenseID).toBe(expected)
		}
	})

	it("gives every source its own license decision, so one reading cannot grant many", () => {
		// Each source points at a decision of its own, so an election is a statement about one publication.
		const bySource = new Map<string, string[]>()

		for (const source of register.sources) {
			bySource.set(source.license, [...(bySource.get(source.license) ?? []), source.sourceID])
		}

		expect(bySource.size).toBe(register.sources.length)
		expect([...bySource.values()].filter((sources) => sources.length > 1)).toEqual([])
	})

	it("passes its own audit", () => {
		expect(auditAddressSourceRegister(register)).toEqual([])
	})

	it("still hashes to the digest its build wrote", () => {
		expect(register.contentDigest).toBe(registerContentDigest(register))
	})

	it("refuses a copy whose publisher name was edited after the build", async () => {
		// One character is enough to move the digest.
		await using scratch = await temporaryDirectory("mw-register-edited-")
		const edited = { ...register, sources: register.sources.map((source) => ({ ...source })) }
		const path = scratch.path("address-source-register.json")

		edited.sources[0] = { ...edited.sources[0]!, publisher: `${edited.sources[0]!.publisher} ` }

		await writeLocalJSONFile(edited, path)

		await expect(readAddressSourceRegister(path)).rejects.toThrow(/Something edited the file/u)
	})
})

describe("auditAddressSourceRegister", () => {
	const base: AddressSourceRegister = {
		registerID: "test",
		version: "0.0.0",
		// A literal without a generating source has no meaningful digest.
		// The structural audit doesn't read the field.
		contentDigest: "",
		provenance: { source: "test" },
		unresolved: ["addressRoles", "upstreamLineage", "coverage", "personalDataReview"],
		licenses: [
			{
				licenseID: "unchecked-test",
				state: LicenseReviewState.Unchecked,
				publisherStatement: "CHECK TERMS",
				note: "nobody opened them",
			},
		],
		jurisdictions: [
			{
				iso2: "ZZ",
				name: "Testland",
				backboneState: "C",
				researchState: JurisdictionResearchState.Seeded,
				bestPath: "G0",
				assertionPlan: "IDENTITY + OBSERVATION",
				note: "a fixture",
			},
		],
		sources: [
			{
				sourceID: "zz-health-1",
				iso2: "ZZ",
				sector: "health",
				name: "Testland facility register",
				status: SourceStatus.VerifiedAuthority,
				asserts: ["identity", "observation"],
				authorityBasis: "national health ministry",
				geometry: "unresolved",
				license: "unchecked-test",
				researchPass: "2026-09-18-web-research",
			},
		],
	}

	it("accepts a well-formed register", () => {
		expect(auditAddressSourceRegister(base)).toEqual([])
	})

	it("refuses a seeded jurisdiction with no sources", () => {
		const problems = auditAddressSourceRegister({ ...base, sources: [] })

		expect(problems).toContain('jurisdiction "ZZ" is seeded and has no sources')
	})

	it("refuses a jurisdiction that has no sources and does not say why", () => {
		const problems = auditAddressSourceRegister({
			...base,
			jurisdictions: [{ ...base.jurisdictions[0]!, researchState: JurisdictionResearchState.Unexamined }],
			sources: [],
		})

		expect(problems).toContain('jurisdiction "ZZ" has no sources and does not say why')
	})

	it("refuses a source naming a jurisdiction the register does not carry", () => {
		const problems = auditAddressSourceRegister({
			...base,
			sources: [{ ...base.sources[0]!, iso2: "QQ" }],
		})

		expect(problems).toContain(
			'source "zz-health-1" names jurisdiction "QQ", which the jurisdiction table does not carry'
		)
	})

	it("refuses a source pointing at a license decision nothing declares", () => {
		const problems = auditAddressSourceRegister({
			...base,
			sources: [{ ...base.sources[0]!, license: "no-such-decision" }],
		})

		expect(problems).toContain('source "zz-health-1" points at an undeclared license decision')
	})

	it("refuses an elected license with no retrieved copy", () => {
		const problems = auditAddressSourceRegister({
			...base,
			licenses: [
				{
					licenseID: "unchecked-test",
					state: LicenseReviewState.Elected,
					electedTerms: "Licence Ouverte 2.0",
					retrievedCopy: "",
					electedBecause: "attribution only",
				},
			],
		})

		expect(problems).toContain('license "unchecked-test" is elected and names no retrieved copy')
	})

	it("refuses a field declared unresolved that a source resolves", () => {
		const problems = auditAddressSourceRegister({
			...base,
			sources: [{ ...base.sources[0]!, coverage: "measured nationally" }],
		})

		expect(problems.some((problem) => problem.startsWith('"coverage" is declared unresolved'))).toBe(true)
	})

	it("refuses an empty `addressRoles`, which reads as resolved and states no role", () => {
		const problems = auditAddressSourceRegister({
			...base,
			sources: [{ ...base.sources[0]!, addressRoles: {} }],
		})

		expect(problems.some((problem) => problem.includes("carries an empty `addressRoles`"))).toBe(true)
	})

	it("refuses a column whose role is outside the `AddressRole` vocabulary", () => {
		const problems = auditAddressSourceRegister({
			...base,
			// A role a reviewer invented reaches the register unless the audit reads the vocabulary.
			sources: [{ ...base.sources[0]!, addressRoles: { "party.address": "head-office" as AddressRole } }],
		})

		expect(problems).toContain(
			'source "zz-health-1" gives column "party.address" the role "head-office", which is not an `AddressRole`'
		)
	})
})

describe("electedTermsLabel", () => {
	it("answers nothing for an unchecked decision, so an unread source cannot pass a license filter", () => {
		expect(
			electedTermsLabel({
				licenseID: "unchecked-access-free",
				state: LicenseReviewState.Unchecked,
				publisherStatement: "Free",
				note: "an access label",
			})
		).toBeNull()
	})

	it("prefers the SPDX identifier over the publisher's wording", () => {
		expect(
			electedTermsLabel({
				licenseID: "ban-licence-ouverte",
				state: LicenseReviewState.Elected,
				electedTerms: "Licence Ouverte 2.0",
				spdx: "etalab-2.0",
				retrievedCopy: "data/licenses/ban-licence-ouverte-2.0.txt",
				electedBecause: "attribution only; the ODbL option's share-alike defeats a proprietary-weights build",
			})
		).toBe("etalab-2.0")
	})
})

describe("applyLicenseDecisions", () => {
	const generated: readonly LicenseDecision[] = [
		{
			licenseID: "unchecked-national-terms",
			state: LicenseReviewState.Unchecked,
			publisherStatement: "CHECK NATIONAL / DATASET TERMS",
			note: "the research pass did not open them",
		},
		{
			licenseID: "unchecked-access-free",
			state: LicenseReviewState.Unchecked,
			publisherStatement: "Free",
			note: "an access label",
		},
	]

	const elected: LicenseDecision = {
		licenseID: "unchecked-national-terms",
		state: LicenseReviewState.Elected,
		electedTerms: "Licence Ouverte 2.0",
		spdx: "etalab-2.0",
		retrievedCopy: "data/licenses/ban-licence-ouverte-2.0.txt",
		electedBecause: "attribution only, and the dual grant's other half carries share-alike",
	}

	it("replaces a generated decision and leaves every other one alone", () => {
		const applied = applyLicenseDecisions(generated, new Map([[elected.licenseID, elected]]))

		expect(applied).toHaveLength(generated.length)
		expect(applied[0]).toEqual(elected)
		expect(applied[1]).toEqual(generated[1])
	})

	it("carries a refusal through as readily as an election", () => {
		const refused: LicenseDecision = {
			licenseID: "unchecked-access-free",
			state: LicenseReviewState.Refused,
			refusedBecause: "the terms forbid redistribution of a derived dataset",
		}

		const applied = applyLicenseDecisions(generated, new Map([[refused.licenseID, refused]]))

		expect(applied[1]).toEqual(refused)
	})

	it("returns the generated decisions unchanged when nothing is recorded", () => {
		expect(applyLicenseDecisions(generated, new Map())).toEqual(generated)
	})

	it("refuses a decision naming a license the register does not carry", () => {
		// A silent application would leave the register asserting a grant no source points at,
		// the shape a typo or a removed source takes.
		expect(() =>
			applyLicenseDecisions(generated, new Map([["no-such-licence", { ...elected, licenseID: "no-such-licence" }]]))
		).toThrow(/does not carry/u)
	})

	/**
	 * The smallest register the audit accepts, so these cases read the audit's
	 * verdict on the applied decision by itself.
	 */
	function registerWith(licenses: readonly LicenseDecision[]): AddressSourceRegister {
		return {
			registerID: "test",
			version: "0.0.0",
			contentDigest: "",
			provenance: { source: "test" },
			unresolved: ["addressRoles", "upstreamLineage", "coverage", "personalDataReview"],
			licenses,
			jurisdictions: [
				{
					iso2: "ZZ",
					name: "Testland",
					backboneState: "C",
					researchState: JurisdictionResearchState.Seeded,
					bestPath: "G0",
					assertionPlan: "IDENTITY + OBSERVATION",
					note: "a fixture",
				},
			],
			sources: [
				{
					sourceID: "zz-health-1",
					iso2: "ZZ",
					sector: "health",
					name: "Testland facility register",
					status: SourceStatus.VerifiedAuthority,
					asserts: ["identity", "observation"],
					authorityBasis: "national health ministry",
					geometry: "unresolved",
					license: "unchecked-national-terms",
					researchPass: "2026-09-18-web-research",
				},
			],
		}
	}

	it("keeps the applied register passing its own audit", () => {
		const applied = applyLicenseDecisions([generated[0] as LicenseDecision], new Map([[elected.licenseID, elected]]))

		expect(auditAddressSourceRegister(registerWith(applied))).toEqual([])
	})

	it("fails the audit when the recorded decision is incomplete, so the build refuses it", () => {
		// `buildSourceRegister` throws when the audit reports a problem, so an incomplete decision
		// never reaches the committed register and the merge performs no validation itself.
		const incomplete = {
			licenseID: "unchecked-national-terms",
			state: LicenseReviewState.Elected,
		} as LicenseDecision

		const applied = applyLicenseDecisions(
			[generated[0] as LicenseDecision],
			new Map([["unchecked-national-terms", incomplete]])
		)

		expect(auditAddressSourceRegister(registerWith(applied))).toEqual([
			'license "unchecked-national-terms" is elected and names no terms',
			'license "unchecked-national-terms" is elected and names no retrieved copy',
			'license "unchecked-national-terms" is elected and gives no reason',
		])
	})
})

describe("permission by operation", () => {
	const source: AddressSourceRecord = {
		sourceID: "zz-health-1",
		iso2: "ZZ",
		sector: "health",
		name: "Testland facility register",
		status: SourceStatus.VerifiedCorpus,
		asserts: ["identity", "observation"],
		authorityBasis: "national health ministry",
		geometry: SourceGeometry.Unresolved,
		license: "terms-under-review",
		researchPass: ResearchPass.WebResearch,
		addressRoles: { address: AddressRole.Premise },
		coverage: "measured national, 2026-09",
		personalDataReview: {
			reading: PersonalDataReading.Absent,
			because: "every row names a licensed facility rather than a person",
		},
	}

	function registerWith(decision: LicenseDecision): AddressSourceRegister {
		return {
			registerID: "test",
			version: "0.0.0",
			contentDigest: "",
			provenance: { source: "test" },
			unresolved: ["addressRoles", "upstreamLineage", "coverage"],
			licenses: [decision],
			jurisdictions: [
				{
					iso2: "ZZ",
					name: "Testland",
					backboneState: BackboneState.Unverified,
					researchState: JurisdictionResearchState.Seeded,
					bestPath: "G0",
					assertionPlan: "IDENTITY + OBSERVATION",
					note: "a fixture",
				},
			],
			sources: [source],
		}
	}

	const permits = (because: string) => ({
		permission: OperationPermission.Permitted,
		basis: PermissionBasis.PublisherGrant,
		because,
	})

	/**
	 * A grant permitting every act ingest performs and silent on publishing a model
	 * trained on it, the ordinary shape of a national open-data license.
	 */
	const ingestOnly: ElectedLicense = {
		licenseID: "terms-under-review",
		state: LicenseReviewState.Elected,
		electedTerms: "Testland Open Data Licence 1.0",
		retrievedCopy: "data/licenses/testland-1.0.txt",
		electedBecause: "the only grant the publisher offers",
		operations: {
			[SourceOperation.Fetch]: permits("§2 permits copying the published file"),
			[SourceOperation.Extract]: permits("§2 permits copying the published file"),
			[SourceOperation.Transform]: permits("§3 permits adaptation"),
			[SourceOperation.Train]: permits("§3 permits adaptation"),
		},
		purposes: { [UsePurpose.CommercialUse]: permits("§1 grants reuse for any purpose") },
	}

	it("admits a source for ingest when the terms permit every act ingest performs", () => {
		expect(ingestEligibilityProblems(source, registerWith(ingestOnly))).toEqual([])
	})

	it("refuses model release on that same grant, because the terms never mention it", () => {
		// A permissive dataset may be used without becoming publication-cleared.
		// The grant is unchanged and the act being asked about is different.
		const problems = ingestEligibilityProblems(source, registerWith(ingestOnly), MODEL_RELEASE)

		expect(problems).toHaveLength(2)
		expect(problems[0]).toContain("unreviewed for distribute-model")
		expect(problems[1]).toContain("unreviewed for sale")
	})

	it("reads an operation the elected terms omit as unreviewed rather than permitted", () => {
		const reading = permissionFor(ingestOnly, SourceOperation.DistributeModel)

		expect(reading.permission).toBe(OperationPermission.Unreviewed)
		expect(reading.because).toContain("do not state whether distribute-model is permitted")
	})

	it("reads every operation as unreviewed while the decision is unchecked", () => {
		const unchecked: LicenseDecision = {
			licenseID: "terms-under-review",
			state: LicenseReviewState.Unchecked,
			publisherStatement: "Free",
			note: "an access label",
		}

		for (const operation of Object.values(SourceOperation)) {
			expect(permissionFor(unchecked, operation).permission).toBe(OperationPermission.Unreviewed)
		}
	})

	it("blocks the refused act alone and quotes the reviewer's reason", () => {
		const refusesSale: ElectedLicense = {
			...ingestOnly,
			operations: {
				...ingestOnly.operations,
				[SourceOperation.DistributeModel]: permits("§5 permits redistribution of derived works"),
			},
			purposes: {
				...ingestOnly.purposes,
				[UsePurpose.Sale]: {
					permission: OperationPermission.Refused,
					because: "§6 forbids selling the data or a product built from it",
				},
			},
		}

		expect(ingestEligibilityProblems(source, registerWith(refusesSale))).toEqual([])

		expect(ingestEligibilityProblems(source, registerWith(refusesSale), MODEL_RELEASE)).toEqual([
			"the elected terms read refused for sale: §6 forbids selling the data or a product built from it",
		])
	})

	it("refuses every act under terms that bar commercial use", () => {
		const noncommercial: ElectedLicense = {
			...ingestOnly,
			purposes: {
				[UsePurpose.CommercialUse]: {
					permission: OperationPermission.Refused,
					because: "§6 restricts reuse to non-commercial purposes",
				},
			},
		}

		expect(ingestEligibilityProblems(source, registerWith(noncommercial))).toEqual([
			"the elected terms read refused for commercial-use: §6 restricts reuse to non-commercial purposes",
		])
	})

	/**
	 * Whether records are about identifiable people is governed by different law and reached through a
	 * different analysis, so an elected grant mustn't admit a source with no personal-data review.
	 */
	describe("personal data", () => {
		const { personalDataReview: _reviewed, ...unreviewed } = source

		it("refuses a source nobody reviewed, even on terms that permit every act ingest performs", () => {
			expect(ingestEligibilityProblems(unreviewed, registerWith(ingestOnly))).toEqual([
				"no personal-data review is recorded, and an unexamined publication is not one found clear",
			])
		})

		it("refuses a publication found to carry records about identifiable people, and quotes the finding", () => {
			const soleTraders: AddressSourceRecord = {
				...source,
				personalDataReview: {
					reading: PersonalDataReading.Present,
					because: "the register publishes entrepreneurs individuels, whose business address is a home address",
				},
			}

			expect(ingestEligibilityProblems(soleTraders, registerWith(ingestOnly))).toEqual([
				"the publication carries records about identifiable people and no analysis is complete: the register publishes entrepreneurs individuels, whose business address is a home address",
			])
		})

		it("admits a publication whose analysis is complete and recorded", () => {
			const assessed: AddressSourceRecord = {
				...source,
				personalDataReview: {
					reading: PersonalDataReading.Assessed,
					because: "sole-trader rows are excluded at extract and the remainder name legal entities",
					record: "docs/records/privacy/testland-health-2026-09.md",
				},
			}

			expect(ingestEligibilityProblems(assessed, registerWith(ingestOnly))).toEqual([])
		})

		it("refuses an assessment that names no record, so nobody can read the analysis", () => {
			const unrecorded: AddressSourceRecord = {
				...source,
				personalDataReview: {
					reading: PersonalDataReading.Assessed,
					because: "somebody looked",
				},
			}

			expect(ingestEligibilityProblems(unrecorded, registerWith(ingestOnly))).toEqual([
				"the personal-data review reads assessed and names no record, so the analysis cannot be read",
			])

			expect(auditAddressSourceRegister({ ...registerWith(ingestOnly), sources: [unrecorded] })).toContain(
				'source "zz-health-1" is assessed for personal data and names no record of the analysis'
			)
		})
	})

	/**
	 * The grant shapes counsel is reading, written as the per-operation record would hold them.
	 *
	 * The fixtures establish that the shape decides which acts it admits rather than
	 * a single permissive or restrictive label doing so.
	 */
	describe("real grant shapes", () => {
		const everyIngestAct = {
			[SourceOperation.Fetch]: permits("the grant permits copying the published file"),
			[SourceOperation.Extract]: permits("the grant permits copying the published file"),
			[SourceOperation.Transform]: permits("the grant permits adaptation"),
			[SourceOperation.Train]: permits("the grant permits adaptation"),
		}

		const commercialUse = { [UsePurpose.CommercialUse]: permits("the grant names no noncommercial restriction") }

		it("admits every act under an attribution-only grant that names commercial reuse", () => {
			// Licence Ouverte 2.0's shape: reuse for commercial or non-commercial purposes, worldwide,
			// with one condition and no reciprocal licensing requirement for a derivative work.
			const attributionOnly: ElectedLicense = {
				licenseID: "terms-under-review",
				state: LicenseReviewState.Elected,
				electedTerms: "Licence Ouverte / Open Licence 2.0",
				retrievedCopy: "data/licenses/licence-ouverte-2.0.md",
				electedBecause: "the grant the publisher's dataset page names",
				operations: {
					...everyIngestAct,
					[SourceOperation.DistributeRows]: permits("the grant permits diffuser, redistribuer et publier"),
					[SourceOperation.DistributeModel]: permits("the grant permits redistribution of an adapted work"),
				},
				purposes: {
					...commercialUse,
					[UsePurpose.Sale]: permits("the grant names exploiter à titre commercial"),
				},
			}

			expect(ingestEligibilityProblems(source, registerWith(attributionOnly))).toEqual([])
			expect(ingestEligibilityProblems(source, registerWith(attributionOnly), MODEL_RELEASE)).toEqual([])
		})

		it("admits a grant whose permission carries a condition, with the condition recorded beside it", () => {
			// A modification-notice grant permits the act and requires a statement that the work was changed.
			// The statement lives in `because` rather than becoming a refusal.
			const modificationNotice: ElectedLicense = {
				licenseID: "terms-under-review",
				state: LicenseReviewState.Elected,
				electedTerms: "Norwegian Licence for Open Government Data 2.0",
				retrievedCopy: "data/licenses/nlod-2.0.md",
				electedBecause: "the grant the publisher names on the dataset page",
				operations: {
					...everyIngestAct,
					[SourceOperation.DistributeModel]: permits(
						"the grant permits redistribution and requires a statement that the data was modified"
					),
				},
				purposes: commercialUse,
			}

			expect(ingestEligibilityProblems(source, registerWith(modificationNotice))).toEqual([])

			expect(permissionFor(modificationNotice, SourceOperation.DistributeModel).because).toContain(
				"requires a statement that the data was modified"
			)
		})

		it("refuses model redistribution under a share-alike grant while admitting ingest", () => {
			// The ODbL half of a dual-licensed dataset: ingest is permitted and publishing a model trained
			// on it is the act the reciprocal condition reaches, so the two answers differ under one grant.
			const shareAlike: ElectedLicense = {
				licenseID: "terms-under-review",
				state: LicenseReviewState.Elected,
				electedTerms: "ODbL 1.0",
				retrievedCopy: "data/licenses/odbl-1.0.md",
				electedBecause: "the reciprocal half of the publisher's dual grant",
				operations: {
					...everyIngestAct,
					[SourceOperation.DistributeModel]: {
						permission: OperationPermission.Refused,
						because: "§4.4 requires a derived database to be offered under these same terms",
					},
				},
				purposes: commercialUse,
			}

			expect(ingestEligibilityProblems(source, registerWith(shareAlike))).toEqual([])

			expect(ingestEligibilityProblems(source, registerWith(shareAlike), MODEL_RELEASE)).toEqual([
				"the elected terms read refused for distribute-model: §4.4 requires a derived database to be offered under these same terms",
				"the elected terms read unreviewed for sale: the elected terms do not state whether sale is permitted",
			])
		})

		it("records which half of a dual grant was elected, so the other half's conditions are not inherited", () => {
			// A dual-licensed publication offers a choice.
			// The decision's own fields record which half was elected and why
			// rather than a reader inferring it from the operations.
			const elected: ElectedLicense = {
				licenseID: "terms-under-review",
				state: LicenseReviewState.Elected,
				electedTerms: "Licence Ouverte / Open Licence 2.0",
				retrievedCopy: "data/licenses/licence-ouverte-2.0.md",
				electedBecause: "the attribution-only half of the publisher's Licence Ouverte or ODbL choice",
				operations: everyIngestAct,
			}

			expect(electedTermsLabel(elected)).toBe("Licence Ouverte / Open Licence 2.0")

			// The permissive half makes no statement about publishing a model.
			// No reviewer compared these terms with that act, so the record reads unreviewed
			// rather than inheriting either half's answer.
			expect(permissionFor(elected, SourceOperation.DistributeModel).permission).toBe(OperationPermission.Unreviewed)
		})
	})

	it("fails the audit when a permission names no basis", () => {
		const unsupported: ElectedLicense = {
			...ingestOnly,
			operations: {
				[SourceOperation.Train]: { permission: OperationPermission.Permitted, because: "it seems fine" },
			},
		}

		expect(auditAddressSourceRegister(registerWith(unsupported))).toContain(
			'license "terms-under-review" permits train and names no basis for the permission'
		)
	})
})
