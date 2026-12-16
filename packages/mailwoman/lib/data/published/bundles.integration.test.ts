// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { stringifyJSON } from "@mailwoman/core/values/json"
import { assertAdmissibleLicenseExpression } from "@mailwoman/license/obligations"
import { describe, expect, it } from "vitest"

import {
	artifactURL,
	type ArtifactTermsObservation,
	BUNDLES,
	describeArtifactTerms,
	describeBundleRights,
	filterArtifacts,
	needsDownload,
	PUBLIC_BUCKET_BASE_URL,
	resolveBundleArtifacts,
	summarizeBundleRights,
	type BundleArtifact,
	type DataBundle,
} from "#data"

describe("BUNDLES registry", () => {
	it("every artifact declares a positive approxBytes and a non-empty remote/local path", () => {
		for (const bundle of Object.values(BUNDLES)) {
			expect(bundle.artifacts.length).toBeGreaterThan(0)

			for (const artifact of bundle.artifacts) {
				expect(artifact.remotePath.length).toBeGreaterThan(0)
				expect(artifact.localPath.length).toBeGreaterThan(0)
				expect(artifact.approxBytes).toBeGreaterThan(0)
			}
		}
	})

	it("the us bundle carries one interpolation entry per state, keyed by family+slug", () => {
		const us = BUNDLES.us!
		const ca = us.artifacts.filter((a) => a.stateSlug === "ca")

		expect(ca).toHaveLength(1)
		expect(ca.map((a) => a.family)).toEqual(["interpolation"])
		expect(us.artifacts.every((a) => a.family === "interpolation")).toBe(true)
	})

	it("omits vi (US Virgin Islands) because no interpolation database is hosted for the territory", () => {
		const us = BUNDLES.us!
		const vi = us.artifacts.filter((a) => a.stateSlug === "vi")

		expect(vi).toHaveLength(0)
	})
})

describe("artifactURL", () => {
	it("prefixes the public bucket base URL", () => {
		const artifact: BundleArtifact = {
			remotePath: "gazetteer/2026-07-07a/candidate.db",
			localPath: "wof/candidate.db",
			md5Sidecar: false,
			approxBytes: 100,
		}

		expect(artifactURL(artifact)).toBe(`${PUBLIC_BUCKET_BASE_URL}gazetteer/2026-07-07a/candidate.db`)
	})

	it("substitutes a --host base for the same key, repairing a missing trailing slash", () => {
		const artifact: BundleArtifact = {
			remotePath: "gazetteer/2026-07-07a/candidate.db",
			localPath: "wof/candidate.db",
			md5Sidecar: false,
			approxBytes: 100,
		}

		expect(artifactURL(artifact, "https://mirror.example/mailwoman/")).toBe(
			"https://mirror.example/mailwoman/gazetteer/2026-07-07a/candidate.db"
		)

		expect(artifactURL(artifact, "https://mirror.example/mailwoman")).toBe(
			"https://mirror.example/mailwoman/gazetteer/2026-07-07a/candidate.db"
		)
	})
})

describe("every bundle states its terms before it is pulled", () => {
	it.each(Object.values(BUNDLES))("$name names publishers, terms and conditions", (bundle) => {
		expect(bundle.rights.publishers.length).toBeGreaterThan(0)
		expect(bundle.rights.terms.length).toBeGreaterThan(0)
		expect(bundle.rights.conditions.length).toBeGreaterThan(0)
	})

	it("prints what stays unresolved beside what is required", () => {
		const lines = describeBundleRights(BUNDLES["candidate"]!)

		expect(lines.some((line) => line.startsWith("published by"))).toBe(true)
		expect(lines.some((line) => line.startsWith("you must:"))).toBe(true)
		expect(lines.some((line) => line.startsWith("unresolved:"))).toBe(true)
	})

	it.each(Object.values(BUNDLES))(
		"$name summarizes to its expression, each condition's lead sentence and a count of open questions",
		(bundle) => {
			const summary = summarizeBundleRights(bundle)

			expect(summary.license.startsWith(bundle.rights.expression)).toBe(true)
			expect(summary.unresolvedCount).toBe(bundle.rights.unresolved.length)
			expect(summary.conditions).toHaveLength(bundle.rights.conditions.length)

			summary.conditions.forEach((sentence, index) => {
				expect(bundle.rights.conditions[index]!.startsWith(sentence)).toBe(true)
				expect(sentence).not.toMatch(/\.\s+[A-Z]/u)
			})
		}
	)

	it.each(Object.values(BUNDLES))("$name records an admissible expression a pull can decide on", (bundle) => {
		expect(() => assertAdmissibleLicenseExpression(bundle.rights.expression, bundle.name)).not.toThrow()
	})

	it("prints what the recorded expression implies, beside the prose", () => {
		// The candidate's expression includes ODbL-1.0.
		// `--policy no-share-alike` declines that license.
		const lines = describeBundleRights(BUNDLES["candidate"]!)
		const recorded = lines.find((line) => line.startsWith("recorded expression:"))

		expect(recorded).toContain(BUNDLES["candidate"]!.rights.expression)
		expect(recorded).toContain("ODbL-1.0")
		expect(recorded).toContain("share_alike")
	})

	it("prints what the artifact on disk records, and flags a disagreement with the registry", () => {
		const bundle = BUNDLES["candidate"]!

		const agreeing: ArtifactTermsObservation = {
			path: "/data/db/wof/candidate.db",
			state: "recorded",
			tier: "build-local",
			license: bundle.rights.expression,
		}

		expect(describeArtifactTerms(bundle, [agreeing])).toEqual([
			`on disk: /data/db/wof/candidate.db records tier build-local, license ${bundle.rights.expression} — obligations: attribution, share_alike; LicenseRef-Undeclared-Input resolve(s) to no recorded obligations`,
		])

		const differing = describeArtifactTerms(bundle, [{ ...agreeing, license: "CC-BY-4.0" }])

		expect(differing[1]).toContain("disagreement: the artifact records CC-BY-4.0 while this registry records")
	})

	it("groups artifacts that say the same thing, so a hundred files print one line", () => {
		const absent = (slug: string): ArtifactTermsObservation => ({ path: `/data/db/${slug}.db`, state: "absent" })
		const lines = describeArtifactTerms(BUNDLES["us"]!, [absent("ca"), absent("ny"), absent("tx")])

		expect(lines).toHaveLength(1)
		expect(lines[0]).toContain("not on disk: 3 artifacts, such as /data/db/ca.db")
	})
})

describe("resolveBundleArtifacts — maps versioned names", () => {
	const noRights = { publishers: [], expression: "NOASSERTION", terms: [], conditions: [], unresolved: [] }

	const bundle: DataBundle = {
		name: "us",
		description: "test",
		rights: noRights,
		artifacts: [
			{
				remotePath: "street/us/ca/situs.db",
				localPath: "address-points/address-points-us-ca.db",
				md5Sidecar: false,
				approxBytes: 3_471_339_520,
				family: "address-points",
				stateSlug: "ca",
			},
			{
				remotePath: "street/us/ca/interp.db",
				localPath: "interpolation/interpolation-us-ca.db",
				md5Sidecar: false,
				approxBytes: 779_272_192,
				family: "interpolation",
				stateSlug: "ca",
			},
		],
	}

	it("passes family artifacts through unchanged with no manifest", () => {
		const resolved = resolveBundleArtifacts(bundle, null)

		expect(resolved[0]!.localPath).toBe("address-points/address-points-us-ca.db")
		expect(resolved[1]!.localPath).toBe("interpolation/interpolation-us-ca.db")
	})

	it("Substitutes the manifest-pinned version into the localPath for a matching family", () => {
		const resolved = resolveBundleArtifacts(bundle, { "address-points": "2026-08-01" })

		expect(resolved[0]!.localPath).toBe("address-points/address-points-us-ca-2026-08-01.db")

		expect(resolved[1]!.localPath).toBe("interpolation/interpolation-us-ca.db")
	})

	it("passes non-family artifacts (candidate/poi/fr) through unchanged regardless of manifest", () => {
		const candidate: DataBundle = {
			name: "candidate",
			description: "test",
			rights: { publishers: [], expression: "NOASSERTION", terms: [], conditions: [], unresolved: [] },
			artifacts: [
				{
					remotePath: "gazetteer/2026-07-07a/candidate.db",
					localPath: "wof/candidate.db",
					md5Sidecar: false,
					approxBytes: 1,
				},
			],
		}

		const resolved = resolveBundleArtifacts(candidate, { candidate: "2099-01-01" })

		expect(resolved[0]!.localPath).toBe("wof/candidate.db")
	})

	it("does not mutate the input bundle's artifacts", () => {
		const before = stringifyJSON(bundle)

		resolveBundleArtifacts(bundle, { "address-points": "2026-08-01" })

		expect(stringifyJSON(bundle)).toBe(before)
	})
})

describe("filterArtifacts — the --only substring filter", () => {
	const artifacts: BundleArtifact[] = [
		{
			remotePath: "street/us/nh/situs.db",
			localPath: "address-points/address-points-us-nh.db",
			md5Sidecar: false,
			approxBytes: 20_480,
			family: "address-points",
			stateSlug: "nh",
		},
		{
			remotePath: "street/us/ca/situs.db",
			localPath: "address-points/address-points-us-ca.db",
			md5Sidecar: false,
			approxBytes: 3_471_339_520,
			family: "address-points",
			stateSlug: "ca",
		},
	]

	it("returns everything when only is null or empty", () => {
		expect(filterArtifacts(artifacts, null)).toHaveLength(2)
		expect(filterArtifacts(artifacts, "")).toHaveLength(2)
	})

	it("matches by state slug, case-insensitively", () => {
		const filtered = filterArtifacts(artifacts, "NH")

		expect(filtered).toHaveLength(1)
		expect(filtered[0]!.stateSlug).toBe("nh")
	})

	it("matches by a substring of the local or remote path", () => {
		expect(filterArtifacts(artifacts, "ca.db")).toHaveLength(1)
		expect(filterArtifacts(artifacts, "street/us")).toHaveLength(2)
	})

	it("returns nothing when nothing matches", () => {
		expect(filterArtifacts(artifacts, "tx")).toHaveLength(0)
	})
})

describe("needsDownload — the present/missing/stale decision", () => {
	it("Absent locally → yes", () => {
		expect(needsDownload({ exists: false }, { contentLength: 100 })).toBe(true)
	})

	it("Present, md5 matches → no", () => {
		expect(needsDownload({ exists: true, md5: "abc123" }, { md5: "abc123" })).toBe(false)
	})

	it("Present, md5 mismatch → yes", () => {
		expect(needsDownload({ exists: true, md5: "abc123" }, { md5: "def456" })).toBe(true)
	})

	it("md5 is checked before content-length when both are present", () => {
		expect(needsDownload({ exists: true, sizeBytes: 100, md5: "abc123" }, { contentLength: 100, md5: "def456" })).toBe(
			true
		)
	})

	it("No md5 on either side, content-length matches → no", () => {
		expect(needsDownload({ exists: true, sizeBytes: 100 }, { contentLength: 100 })).toBe(false)
	})

	it("No md5 on either side, content-length mismatch → yes", () => {
		expect(needsDownload({ exists: true, sizeBytes: 99 }, { contentLength: 100 })).toBe(true)
	})

	it("No verifiable signal at all → not forced (caller surfaces a warning instead)", () => {
		expect(needsDownload({ exists: true }, {})).toBe(false)
	})
})
