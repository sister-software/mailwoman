// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { shopPlan } from "@mailwoman/license/product/plans"
import { describe, expect, test } from "vitest"

import {
	CLOUDFRONT_PRO_MAX_REQUESTS,
	DEFAULT_DEPLOYMENT_INPUTS,
	estimateMonthlyTileRequests,
	evaluateDeploymentCosts,
	findBreakEvenRequests,
	priceCompetitorMonthly,
	SERVERLESS_TO_SSD_CROSSOVER_REQUESTS,
} from "./model.ts"

describe("Deployment Cost Calculator pricing and break-even engine", () => {
	test("reads Pro and Business license costs from @mailwoman/license/product/plans", () => {
		const expectedPro = shopPlan("pro-monthly-v1").unitAmount / 100
		const expectedBusiness = shopPlan("business-monthly-v1").unitAmount / 100
		const pro = evaluateDeploymentCosts({ ...DEFAULT_DEPLOYMENT_INPUTS, license: "pro" })
		const business = evaluateDeploymentCosts({ ...DEFAULT_DEPLOYMENT_INPUTS, license: "business" })
		const agpl = evaluateDeploymentCosts({ ...DEFAULT_DEPLOYMENT_INPUTS, license: "agpl" })

		expect(pro.proLicenseMonthly).toBe(expectedPro)
		expect(pro.businessLicenseMonthly).toBe(expectedBusiness)
		expect(pro.selectedLicenseMonthly).toBe(expectedPro)
		expect(pro.recommended.monthlyTotal - agpl.recommended.monthlyTotal).toBeCloseTo(expectedPro, 2)
		expect(business.selectedLicenseMonthly).toBe(expectedBusiness)
		expect(business.recommended.monthlyTotal - agpl.recommended.monthlyTotal).toBeCloseTo(expectedBusiness, 2)
	})

	test("prices AWS Core vs Stored, Mapbox Temporary vs Permanent, and surfaces Google 30-day storage ban", () => {
		expect(priceCompetitorMonthly("aws-location", 1_000_000, false)).toBe(500)
		expect(priceCompetitorMonthly("aws-location", 1_000_000, true)).toBe(4000)

		expect(priceCompetitorMonthly("mapbox", 1_000_000, false)).toBe(675)
		expect(priceCompetitorMonthly("mapbox", 1_000_000, true)).toBe(5000)

		expect(priceCompetitorMonthly("google-maps", 10_000, false)).toBe(0)
		expect(priceCompetitorMonthly("google-maps", 110_000, false)).toBe(500)

		expect(priceCompetitorMonthly("azure-maps", 5000, false)).toBe(0)

		const persisted = evaluateDeploymentCosts({ ...DEFAULT_DEPLOYMENT_INPUTS, persistResults: true })
		const google = persisted.competitors.find((c) => c.id === "google-maps")

		expect(google?.storageWarning).toContain("30-day")
		expect(persisted.guardrails.some((g) => g.includes("Google Maps Platform"))).toBe(true)
	})

	test("crosses over from serverless ObjectRangeVFS to local SSD above 5M requests/month on AWS VPC", () => {
		const lowVolume = evaluateDeploymentCosts({
			...DEFAULT_DEPLOYMENT_INPUTS,
			monthlyRequests: 500_000,
			trafficPattern: "spiky",
			primaryCloud: "aws",
			vpcLocalityRequired: true,
			multiCloudAllowed: false,
			tiles: { monthlyTB: 0, avgTileKB: 35, cacheHitRate: 0.9 },
		})

		expect(lowVolume.recommended.id).toBe("serverless-range-vfs")

		const highVolume = evaluateDeploymentCosts({
			...DEFAULT_DEPLOYMENT_INPUTS,
			monthlyRequests: 25_000_000,
			trafficPattern: "steady",
			primaryCloud: "aws",
			vpcLocalityRequired: true,
			multiCloudAllowed: false,
			tiles: { monthlyTB: 0, avgTileKB: 35, cacheHitRate: 0.9 },
		})

		expect(highVolume.recommended.id).toBe("local-ssd")

		expect(
			highVolume.architectures.find((a) => a.id === "serverless-range-vfs")?.notes.some((n) => n.includes("5M"))
		).toBe(true)

		expect(SERVERLESS_TO_SSD_CROSSOVER_REQUESTS).toBe(5_000_000)
	})

	test("flags CloudFront Pro 10M tile-request ceiling and recommends multi-cloud R2 hybrid", () => {
		const tiles = { monthlyTB: 1.5, avgTileKB: 35, cacheHitRate: 0.9 }
		const estReqs = estimateMonthlyTileRequests(tiles)

		expect(estReqs).toBeGreaterThan(CLOUDFRONT_PRO_MAX_REQUESTS)

		const result = evaluateDeploymentCosts({
			...DEFAULT_DEPLOYMENT_INPUTS,
			monthlyRequests: 2_000_000,
			primaryCloud: "aws",
			vpcLocalityRequired: true,
			multiCloudAllowed: true,
			tiles,
		})

		expect(result.guardrails.some((g) => g.includes("CloudFront Pro"))).toBe(true)
		expect(result.recommended.id).toBe("multi-cloud-hybrid")
	})

	test("flags +osm 33 GB ephemeral disk guardrail and Firebase $0.15/GB tile guardrail on GCP", () => {
		const result = evaluateDeploymentCosts({
			...DEFAULT_DEPLOYMENT_INPUTS,
			datasetTier: "geocoder+osm",
			primaryCloud: "gcp",
			tiles: { monthlyTB: 0.5, avgTileKB: 35, cacheHitRate: 0.9 },
		})

		expect(result.guardrails.some((g) => g.includes("33 GB"))).toBe(true)
		expect(result.guardrails.some((g) => g.includes("Firebase Hosting"))).toBe(true)
	})

	test("includes loaded TCO (ops hours + Multi-AZ HA) in exact break-even request volume", () => {
		const loaded = evaluateDeploymentCosts({
			...DEFAULT_DEPLOYMENT_INPUTS,
			primaryCloud: "aws",
			vpcLocalityRequired: true,
			multiCloudAllowed: false,
			availability: "multi_az_ha",
			license: "business",
			opsHoursPerMonth: 2,
			opsHourlyRate: 150,
		})

		const awsBreakEven = findBreakEvenRequests("aws-location", loaded.recommended.monthlyTotal, true)

		expect(awsBreakEven).not.toBeNull()
		expect(awsBreakEven!).toBeGreaterThan(150_000)
		expect(awsBreakEven!).toBeLessThan(300_000)
	})
})
