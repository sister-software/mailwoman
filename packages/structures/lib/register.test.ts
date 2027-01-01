// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { LicenseReviewState, OperationPermission, PermissionBasis, UsePurpose } from "@mailwoman/license/decision"
import { describe, expect, it } from "vitest"

import {
	Basemap,
	BASEMAP_INPUTS,
	BATHYMETRY_INPUTS,
	CITY_MODEL_INPUTS,
	COMMERCIAL_INPUTS,
	creditsFor,
	FEATURE_COLLECTION_INPUTS,
	HILLSHADE_INPUTS,
} from "#basemaps"
import { basemapBOMComponent } from "#bom"
import {
	auditStructureRegister,
	distributionProblems,
	earthDeliveryProblems,
	publishProblems,
	STRUCTURE_SOURCE_REGISTER,
} from "#register"
import {
	AssetDistribution,
	EARTH_DELIVERY_OPERATIONS,
	PUBLISH_OPERATIONS,
	StructureDetail,
	type StructureSourceRegister,
} from "#types"

const SOURCE = {
	sourceID: "zz-example",
	jurisdiction: "zz",
	name: "Example city model",
	publisher: "Example publisher",
	datasetURL: "https://example.test/city-model",
	detail: [StructureDetail.LoD2],
	formats: ["CityGML"],
	license: "zz-example",
}

describe("STRUCTURE_SOURCE_REGISTER", () => {
	it("passes its own audit", () => {
		expect(auditStructureRegister()).toEqual([])
	})

	it("admits no source before a reviewer elects its terms", () => {
		for (const source of STRUCTURE_SOURCE_REGISTER.sources) {
			const decision = STRUCTURE_SOURCE_REGISTER.licenses.find((entry) => entry.licenseID === source.license)

			if (decision?.state === LicenseReviewState.Elected) continue
			expect(publishProblems(source), source.sourceID).not.toEqual([])
		}
	})
})

describe("publishProblems", () => {
	it("admits a source whose elected terms permit every publishing operation", () => {
		const register: StructureSourceRegister = {
			sources: [SOURCE],
			licenses: [
				{
					licenseID: "zz-example",
					state: LicenseReviewState.Elected,
					electedTerms: "Example Open Licence 1.0",
					retrievedCopy: "data/licenses/zz-example.txt",
					electedBecause: "the only grant the publisher offers",
					operations: Object.fromEntries(
						PUBLISH_OPERATIONS.map((operation) => [
							operation,
							{ permission: OperationPermission.Permitted, basis: PermissionBasis.PublisherGrant, because: "§2" },
						])
					),
				},
			],
		}

		expect(publishProblems(SOURCE, register)).toEqual([])
		expect(auditStructureRegister(register)).toEqual([])
	})

	it("names each operation the elected terms leave unreviewed", () => {
		const register: StructureSourceRegister = {
			sources: [SOURCE],
			licenses: [
				{
					licenseID: "zz-example",
					state: LicenseReviewState.Elected,
					electedTerms: "Example Open Licence 1.0",
					retrievedCopy: "data/licenses/zz-example.txt",
					electedBecause: "the only grant the publisher offers",
					operations: {
						fetch: { permission: OperationPermission.Permitted, basis: PermissionBasis.PublisherGrant, because: "§2" },
					},
				},
			],
		}

		expect(publishProblems(SOURCE, register)).toHaveLength(PUBLISH_OPERATIONS.length - 1)
	})
})

describe("earthDeliveryProblems and distributionProblems", () => {
	it("reports unreviewed commercial-use and sale purposes separately from operation grants", () => {
		const register: StructureSourceRegister = {
			sources: [SOURCE],
			licenses: [
				{
					licenseID: "zz-example",
					state: LicenseReviewState.Elected,
					electedTerms: "Example Service Runtime License",
					retrievedCopy: "data/licenses/zz-example.txt",
					electedBecause: "permits first-party service runtime without customer sales",
					operations: Object.fromEntries(
						EARTH_DELIVERY_OPERATIONS.map((operation) => [
							operation,
							{ permission: OperationPermission.Permitted, basis: PermissionBasis.PublisherGrant, because: "§2" },
						])
					),
					purposes: {
						[UsePurpose.CommercialUse]: {
							permission: OperationPermission.Permitted,
							basis: PermissionBasis.PublisherGrant,
							because: "§2 commercial service runtime",
						},
						[UsePurpose.Sale]: {
							permission: OperationPermission.Refused,
							because: "§3 prohibits selling or sublicensing meshes to customers",
						},
					},
				},
			],
		}

		expect(earthDeliveryProblems(SOURCE, register)).toEqual([])
		expect(distributionProblems(SOURCE, AssetDistribution.ServiceRuntime, register)).toEqual([])

		const customerProblems = distributionProblems(SOURCE, AssetDistribution.CustomerDeployment, register)
		expect(customerProblems.some((problem) => problem.includes("commercial-sublicense"))).toBe(true)
		expect(customerProblems.some((problem) => problem.includes("sale"))).toBe(true)

		// Missing purposes field fails earthDeliveryProblems even if all operations are permitted.
		const missingPurposesRegister: StructureSourceRegister = {
			sources: [SOURCE],
			licenses: [
				{
					...register.licenses[0]!,
					state: LicenseReviewState.Elected,
					electedTerms: "Example Open Licence 1.0",
					retrievedCopy: "data/licenses/zz-example.txt",
					electedBecause: "operations reviewed without purpose review",
					operations: Object.fromEntries(
						PUBLISH_OPERATIONS.map((operation) => [
							operation,
							{ permission: OperationPermission.Permitted, basis: PermissionBasis.PublisherGrant, because: "§2" },
						])
					),
					purposes: undefined,
				},
			],
		}

		expect(publishProblems(SOURCE, missingPurposesRegister)).toEqual([])

		expect(earthDeliveryProblems(SOURCE, missingPurposesRegister)).toEqual([
			"the elected terms read unreviewed for commercial-use: the elected terms do not state whether commercial-use is permitted",
		])
	})

	it("keeps br-rio-corcovado-reference unchecked and blocked for every delivery class", () => {
		const rio = STRUCTURE_SOURCE_REGISTER.sources.find((entry) => entry.sourceID === "br-rio-corcovado-reference")

		expect(rio).toBeDefined()
		expect(publishProblems(rio!)).not.toEqual([])
		expect(distributionProblems(rio!, AssetDistribution.ServiceRuntime)).not.toEqual([])
		expect(distributionProblems(rio!, AssetDistribution.CustomerDeployment)).not.toEqual([])
	})
})

describe("basemapBOMComponent", () => {
	it("lists every input with its elected license and credit", () => {
		const component = basemapBOMComponent({
			basemap: Basemap.MailwomanBuild,
			url: "https://public.mailwoman.post/protomaps/builds/japan-2026-10-22.pmtiles",
			version: "2026-10-22",
			license: "ODbL-1.0",
		})

		const licenses = Object.fromEntries(
			component.properties.filter((p) => p.name.endsWith(":license")).map((p) => [p.name, p.value])
		)

		expect(component.licenses).toEqual([{ expression: "ODbL-1.0" }])
		expect(Object.keys(licenses)).toHaveLength(BASEMAP_INPUTS[Basemap.MailwomanBuild].length)
		expect(licenses["mailwoman:input:international-osm:license"]).toBe("ODbL-1.0")
		expect(licenses["mailwoman:input:international-meta-wri-chm:license"]).toBe("CC-BY-4.0")
	})
})

describe("creditsFor", () => {
	it("returns a credit for every input of every basemap, bathymetry, hillshade, city model, and feature collection", () => {
		for (const inputs of [
			...Object.values(BASEMAP_INPUTS),
			...Object.values(FEATURE_COLLECTION_INPUTS),
			COMMERCIAL_INPUTS,
			HILLSHADE_INPUTS,
			BATHYMETRY_INPUTS,
			CITY_MODEL_INPUTS,
		]) {
			expect(creditsFor(inputs).map((credit) => credit.sourceID)).toEqual(inputs)
		}
	})

	it("refuses a source the register does not hold", () => {
		expect(() => creditsFor(["zz-missing"])).toThrow("zz-missing")
	})
})

describe("auditStructureRegister", () => {
	it("reports a region outside the source's jurisdiction and a dangling license", () => {
		const problems = auditStructureRegister({
			sources: [{ ...SOURCE, region: "DE-HH", license: "missing" }],
			licenses: [],
		})

		expect(problems).toContain('source "zz-example" has region "DE-HH" outside its jurisdiction')
		expect(problems).toContain('source "zz-example" points at license "missing", which is not declared')
	})
})
