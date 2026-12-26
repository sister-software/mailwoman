// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Pure deployment cost, architecture crossover, and break-even pricing engine.
 *
 * Reads Mailwoman's commercial license rate directly from `@mailwoman/license/product/plans`
 * so the calculator never drifts from Stripe's published plan price.
 */

import { shopPlan } from "@mailwoman/license/product/plans"

export type TrafficPattern = "spiky" | "steady"

export type DatasetTier = "parse-only" | "geocoder" | "geocoder+osm"

export type PrimaryCloud = "cloudflare" | "aws" | "gcp" | "self-hosted-vm"

export type AvailabilityMode = "single_node" | "multi_az_ha"

export type LicenseMode = "agpl" | "pro" | "business"

export type ArchitectureID = "cloudflare" | "serverless-range-vfs" | "local-ssd" | "multi-cloud-hybrid"

export interface TileWorkload {
	monthlyTB: number
	avgTileKB: number
	cacheHitRate: number
}

export interface DeploymentCalculatorInputs {
	monthlyRequests: number
	trafficPattern: TrafficPattern
	peakQps: number
	datasetTier: DatasetTier
	tiles: TileWorkload
	persistResults: boolean
	primaryCloud: PrimaryCloud
	vpcLocalityRequired: boolean
	multiCloudAllowed: boolean
	availability: AvailabilityMode
	license: LicenseMode
	opsHoursPerMonth: number
	opsHourlyRate: number
}

export interface ArchitectureCostBreakdown {
	id: ArchitectureID
	label: string
	compute: number
	storage: number
	egress: number
	tileCDN: number
	haOverhead: number
	license: number
	ops: number
	total: number
	eligible: boolean
	notes: string[]
}

export interface CompetitorComparison {
	id: "aws-location" | "google-maps" | "azure-maps" | "mapbox"
	provider: string
	sku: string
	monthlyCost: number
	breakEvenMonthlyRequests: number | null
	storageWarning: string | null
}

export interface DeploymentCalculatorResult {
	proLicenseMonthly: number
	businessLicenseMonthly: number
	selectedLicenseMonthly: number
	estimatedMonthlyTileRequests: number
	architectures: readonly ArchitectureCostBreakdown[]
	recommended: {
		id: ArchitectureID
		label: string
		monthlyTotal: number
		rationale: string
	}
	guardrails: readonly string[]
	competitors: readonly CompetitorComparison[]
}

const PRO_MONTHLY_USD = shopPlan("pro-monthly-v1").unitAmount / 100
const BUSINESS_MONTHLY_USD = shopPlan("business-monthly-v1").unitAmount / 100

/**
 * Lower bound of single-node monthly compute (Cloudflare Workers Paid base).
 *
 * Shared with `/pricing` so the TCO table and Deployment Cost Calculator stay aligned.
 */
export const SINGLE_NODE_COMPUTE_LOW_USD = 5

/**
 * Upper bound of single-node monthly compute (single-node SSD container or VM).
 *
 * Shared with `/pricing` so the TCO table and Deployment Cost Calculator stay aligned.
 */
export const SINGLE_NODE_COMPUTE_HIGH_USD = 30

/**
 * Threshold above which local SSD `node:sqlite` beats serverless `ObjectRangeVFS` on AWS/GCP.
 */
export const SERVERLESS_TO_SSD_CROSSOVER_REQUESTS = 5_000_000

/**
 * CloudFront Pro ($15/month) request cap before stepping up to CloudFront Business ($200/month).
 */
export const CLOUDFRONT_PRO_MAX_REQUESTS = 10_000_000

const CLOUDFRONT_PRO_MONTHLY_USD = 15
const CLOUDFRONT_BUSINESS_MONTHLY_USD = 200
const FIREBASE_HOSTING_EGRESS_PER_GB = 0.15
const CLOUD_CDN_EGRESS_PER_GB = 0.08
const BYTES_PER_TB_IN_KB = 1_000_000_000

const DATASET_STORAGE_GB: Readonly<Record<DatasetTier, number>> = {
	"parse-only": 0.1,
	geocoder: 6.3,
	"geocoder+osm": 33,
}

const RANGE_READS_PER_REQUEST: Readonly<Record<DatasetTier, number>> = {
	"parse-only": 0,
	geocoder: 4,
	"geocoder+osm": 6,
}

/**
 * Default baseline inputs matching a mid-size production geocoding workload.
 */
export const DEFAULT_DEPLOYMENT_INPUTS: DeploymentCalculatorInputs = {
	monthlyRequests: 1_000_000,
	trafficPattern: "steady",
	peakQps: 25,
	datasetTier: "geocoder",
	tiles: { monthlyTB: 0, avgTileKB: 35, cacheHitRate: 0.9 },
	persistResults: true,
	primaryCloud: "aws",
	vpcLocalityRequired: false,
	multiCloudAllowed: true,
	availability: "single_node",
	license: "pro",
	opsHoursPerMonth: 0,
	opsHourlyRate: 120,
}

function roundUSD(amount: number): number {
	return Math.round(amount * 100) / 100
}

/**
 * Estimates total monthly HTTP tile requests from `monthlyTB` and `avgTileKB`.
 */
export function estimateMonthlyTileRequests(tiles: TileWorkload): number {
	if (tiles.monthlyTB <= 0 || tiles.avgTileKB <= 0) return 0

	return Math.round((tiles.monthlyTB * BYTES_PER_TB_IN_KB) / tiles.avgTileKB)
}

function priceBanded(
	requests: number,
	freePerMonth: number,
	bands: ReadonlyArray<{ upTo: number; perThousand: number }>
): number {
	const billable = Math.max(0, requests - freePerMonth)

	if (billable === 0) return 0

	let remaining = billable
	let previousCap = 0
	let cost = 0

	for (const band of bands) {
		const width = band.upTo === Infinity ? remaining : Math.max(0, band.upTo - previousCap)
		const slice = Math.min(remaining, width)

		cost += (slice / 1000) * band.perThousand
		remaining -= slice
		previousCap = band.upTo

		if (remaining <= 0) break
	}

	return roundUSD(cost)
}

/**
 * Computes the monthly bill for each compared hosted geocoding competitor.
 */
export function priceCompetitorMonthly(
	competitor: CompetitorComparison["id"],
	monthlyRequests: number,
	persistResults: boolean
): number {
	switch (competitor) {
		case "aws-location":
			// Amazon Location v2: Core SingleUse $0.50/1K vs Stored $4.00/1K.
			return roundUSD((monthlyRequests / 1000) * (persistResults ? 4 : 0.5))

		case "google-maps":
			// Google Maps Platform Geocoding API banded list pricing (10K free/mo).
			return priceBanded(monthlyRequests, 10_000, [
				{ upTo: 100_000, perThousand: 5 },
				{ upTo: 500_000, perThousand: 4 },
				{ upTo: 1_000_000, perThousand: 3 },
				{ upTo: 5_000_000, perThousand: 1.5 },
				{ upTo: Infinity, perThousand: 1 },
			])

		case "azure-maps":
			// Azure Maps Gen2 Search banded list pricing (5K free/mo).
			return priceBanded(monthlyRequests, 5000, [
				{ upTo: 500_000, perThousand: 4.5 },
				{ upTo: 5_000_000, perThousand: 2 },
				{ upTo: Infinity, perThousand: 0.5 },
			])

		case "mapbox":
			// Mapbox Geocoding v6: Temporary $0.75/1K (100K free) vs Permanent $5.00/1K (0 free).
			return persistResults
				? roundUSD((monthlyRequests / 1000) * 5)
				: priceBanded(monthlyRequests, 100_000, [{ upTo: Infinity, perThousand: 0.75 }])
	}
}

/**
 * Finds the smallest monthly request volume where a competitor bill reaches or exceeds `targetMonthlyCost`.
 */
export function findBreakEvenRequests(
	competitor: CompetitorComparison["id"],
	targetMonthlyCost: number,
	persistResults: boolean
): number | null {
	if (targetMonthlyCost <= 0) return 0

	let lo = 0
	let hi = 1_000_000_000

	if (priceCompetitorMonthly(competitor, hi, persistResults) < targetMonthlyCost) {
		return null
	}

	while (lo < hi) {
		const mid = Math.floor((lo + hi) / 2)

		if (priceCompetitorMonthly(competitor, mid, persistResults) >= targetMonthlyCost) {
			hi = mid
		} else {
			lo = mid + 1
		}
	}

	return lo
}

/**
 * Evaluates all four Mailwoman deployment topologies, guardrails, and competitor break-evens.
 */
export function evaluateDeploymentCosts(inputs: DeploymentCalculatorInputs): DeploymentCalculatorResult {
	const reqs = Math.max(0, Math.round(inputs.monthlyRequests))
	const storageGB = DATASET_STORAGE_GB[inputs.datasetTier]
	const readsPerReq = RANGE_READS_PER_REQUEST[inputs.datasetTier]
	const tileRequests = estimateMonthlyTileRequests(inputs.tiles)
	const originTileRequests = Math.round(tileRequests * (1 - Math.min(1, Math.max(0, inputs.tiles.cacheHitRate))))
	const tileGB = Math.max(0, inputs.tiles.monthlyTB) * 1000

	const licenseCost =
		inputs.license === "business" ? BUSINESS_MONTHLY_USD : inputs.license === "pro" ? PRO_MONTHLY_USD : 0

	const opsCost = roundUSD(Math.max(0, inputs.opsHoursPerMonth) * Math.max(0, inputs.opsHourlyRate))
	const haMultiplier = inputs.availability === "multi_az_ha" ? 2 : 1
	const haLoadBalancerUSD = inputs.availability === "multi_az_ha" ? 28 : 0

	// 1. Cloudflare Workers Paid + R2 ($0/GB egress)
	const cfBase = 5
	const cfWorkerCompute = Math.max(0, reqs + tileRequests - 10_000_000) * (0.3 / 1_000_000)
	const cfR2Storage = Math.max(0, storageGB + (tileGB > 0 ? 50 : 0) - 10) * 0.015
	const cfR2ClassB = Math.max(0, reqs * readsPerReq + originTileRequests - 10_000_000) * (0.36 / 1_000_000)

	const cloudflare: ArchitectureCostBreakdown = {
		id: "cloudflare",
		label: "Cloudflare Workers + R2",
		compute: roundUSD(cfBase + cfWorkerCompute),
		storage: roundUSD(cfR2Storage + cfR2ClassB),
		egress: 0,
		tileCDN: 0,
		haOverhead: 0,
		license: licenseCost,
		ops: opsCost,
		total: roundUSD(cfBase + cfWorkerCompute + cfR2Storage + cfR2ClassB + licenseCost + opsCost),
		eligible: !inputs.vpcLocalityRequired,
		notes: inputs.vpcLocalityRequired
			? ["Excluded because VPC-local execution is required."]
			: ["Global edge HA included with $0/GB R2 egress."],
	}

	// 2. Serverless Range-VFS (AWS Lambda / GCP Cloud Run + ObjectRangeVFS)
	const isGCP = inputs.primaryCloud === "gcp"
	// Lambda + HTTP API Gateway
	const serverlessCompute = isGCP ? (reqs / 1_000_000) * 1.45 : (reqs / 1_000_000) * 2.15 + (reqs / 1_000_000) * 1
	const objectStorage = storageGB * 0.023 + ((reqs * readsPerReq) / 1_000_000) * 0.4

	const serverlessTileCDN =
		tileRequests === 0
			? 0
			: isGCP
				? tileGB * CLOUD_CDN_EGRESS_PER_GB
				: tileRequests <= CLOUDFRONT_PRO_MAX_REQUESTS
					? CLOUDFRONT_PRO_MONTHLY_USD
					: CLOUDFRONT_BUSINESS_MONTHLY_USD + Math.max(0, tileGB - 1000) * 0.085

	const serverlessNotes: string[] = []

	if (reqs >= SERVERLESS_TO_SSD_CROSSOVER_REQUESTS) {
		serverlessNotes.push("Above 5M requests/month, local SSD node:sqlite lowers both monthly cost and p50 latency.")
	}

	if (inputs.datasetTier === "geocoder+osm") {
		serverlessNotes.push(
			"The 33 GB +osm dataset exceeds serverless ephemeral disk caps; ObjectRangeVFS reads from S3/GCS."
		)
	}

	const serverlessRangeVFS: ArchitectureCostBreakdown = {
		id: "serverless-range-vfs",
		label: isGCP ? "GCP Cloud Run + GCS ObjectRangeVFS" : "AWS Lambda + S3 ObjectRangeVFS",
		compute: roundUSD(serverlessCompute),
		storage: roundUSD(objectStorage),
		egress: 0,
		tileCDN: roundUSD(serverlessTileCDN),
		haOverhead: 0,
		license: licenseCost,
		ops: opsCost,
		total: roundUSD(serverlessCompute + objectStorage + serverlessTileCDN + licenseCost + opsCost),
		eligible: true,
		notes: serverlessNotes,
	}

	// 3. Local-SSD Compute (ECS Fargate / GCE / Graviton VM + node:sqlite)
	const nodesNeeded = Math.max(haMultiplier, Math.ceil(inputs.peakQps / 80))
	const perNodeCompute = inputs.primaryCloud === "self-hosted-vm" ? 18 : inputs.primaryCloud === "gcp" ? 28 : 32
	const ssdCompute = perNodeCompute * nodesNeeded
	const ssdDisk = Math.max(20, Math.ceil(storageGB * 1.5)) * 0.08 * nodesNeeded + storageGB * 0.023
	const ssdTileCDN = serverlessTileCDN

	const localSSD: ArchitectureCostBreakdown = {
		id: "local-ssd",
		label:
			inputs.primaryCloud === "self-hosted-vm"
				? "Self-Hosted VM + Local NVMe SSD"
				: isGCP
					? "GCE / Cloud Run + Local SSD"
					: "AWS Fargate / Graviton + Local SSD",
		compute: roundUSD(ssdCompute),
		storage: roundUSD(ssdDisk),
		egress: 0,
		tileCDN: roundUSD(ssdTileCDN),
		haOverhead: haLoadBalancerUSD,
		license: licenseCost,
		ops: opsCost,
		total: roundUSD(ssdCompute + ssdDisk + ssdTileCDN + haLoadBalancerUSD + licenseCost + opsCost),
		eligible: true,
		notes: ["Local node:sqlite achieves < 10 ms p50 latency with zero per-lookup storage requests."],
	}

	// 4. Multi-Cloud Hybrid (VPC Local-SSD or Serverless compute + Cloudflare R2 $0/GB public tiles)
	const baseComputeArch =
		reqs < SERVERLESS_TO_SSD_CROSSOVER_REQUESTS && inputs.trafficPattern === "spiky" ? serverlessRangeVFS : localSSD

	const r2TileCost =
		tileRequests > 0
			? roundUSD(5 + Math.max(0, 50 - 10) * 0.015 + Math.max(0, originTileRequests - 10_000_000) * (0.36 / 1_000_000))
			: 0

	const multiCloudHybrid: ArchitectureCostBreakdown = {
		id: "multi-cloud-hybrid",
		label: "Multi-Cloud Hybrid (VPC Compute + Cloudflare R2 Tiles)",
		compute: baseComputeArch.compute,
		storage: baseComputeArch.storage,
		egress: 0,
		tileCDN: r2TileCost,
		haOverhead: baseComputeArch.haOverhead,
		license: licenseCost,
		ops: opsCost,
		total: roundUSD(
			baseComputeArch.compute +
				baseComputeArch.storage +
				r2TileCost +
				baseComputeArch.haOverhead +
				licenseCost +
				opsCost
		),
		eligible: inputs.multiCloudAllowed && tileRequests > 0,
		notes: inputs.multiCloudAllowed
			? ["Keeps geocoding inside your primary VPC while offloading public PMTiles egress to R2 at $0/GB."]
			: ["Excluded because multi-cloud topologies are disabled."],
	}

	const architectures = [cloudflare, serverlessRangeVFS, localSSD, multiCloudHybrid] as const
	const eligible = architectures.filter((arch) => arch.eligible)
	let winner = eligible[0]!

	for (const candidate of eligible) {
		if (candidate.total < winner.total) {
			winner = candidate
		}
	}

	const guardrails: string[] = []

	if (inputs.persistResults) {
		guardrails.push(
			"Google Maps Platform prohibits storing geocoded coordinates past 30 days; Amazon Location Stored ($4/1K) and Mapbox Permanent ($5/1K) apply when persisting results."
		)
	}

	if (tileRequests > CLOUDFRONT_PRO_MAX_REQUESTS && inputs.primaryCloud === "aws") {
		guardrails.push(
			`Estimated ${(tileRequests / 1_000_000).toFixed(1)}M monthly tile requests exceed CloudFront Pro's 10M request ceiling ($15/mo → $200/mo Business). Consider Cloudflare R2 hybrid ($0/GB egress).`
		)
	}

	if (tileGB > 0 && inputs.primaryCloud === "gcp") {
		const firebaseCost = roundUSD(tileGB * FIREBASE_HOSTING_EGRESS_PER_GB)

		guardrails.push(
			`Serving ${tileGB.toLocaleString("en-US")} GB/month of public tiles through Firebase Hosting ($0.15/GB) would add $${firebaseCost.toLocaleString("en-US")}/mo; use Cloud CDN or Cloudflare R2 hybrid instead.`
		)
	}

	if (inputs.datasetTier === "geocoder+osm") {
		guardrails.push(
			"The +osm dataset (~33 GB) exceeds AWS Lambda (10 GB) and Cloud Run (10 GiB) ephemeral disk limits; use ObjectRangeVFS (< 5M/mo) or Fargate/GCE/VM with >= 40 GB SSD (>= 5M/mo)."
		)
	}

	const competitorDefs: ReadonlyArray<{
		id: CompetitorComparison["id"]
		provider: string
		sku: string
		storageWarning: string | null
	}> = [
		{
			id: "aws-location",
			provider: "AWS Amazon Location v2",
			sku: inputs.persistResults ? "Stored ($4.00/1K)" : "Core SingleUse ($0.50/1K)",
			storageWarning: null,
		},
		{
			id: "google-maps",
			provider: "Google Maps Platform",
			sku: "Geocoding Essentials ($5.00→$1.00/1K)",
			storageWarning: inputs.persistResults ? "30-day cache cap; permanent storage prohibited by ToS." : null,
		},
		{
			id: "azure-maps",
			provider: "Azure Maps Gen2",
			sku: "Search ($4.50→$0.50/1K)",
			storageWarning: null,
		},
		{
			id: "mapbox",
			provider: "Mapbox Geocoding v6",
			sku: inputs.persistResults ? "Permanent ($5.00/1K)" : "Temporary ($0.75/1K)",
			storageWarning: null,
		},
	]

	const competitors: CompetitorComparison[] = competitorDefs.map((def) => ({
		...def,
		monthlyCost: priceCompetitorMonthly(def.id, reqs, inputs.persistResults),
		breakEvenMonthlyRequests: findBreakEvenRequests(def.id, winner.total, inputs.persistResults),
	}))

	const rationale =
		winner.id === "cloudflare"
			? "Cloudflare Workers + R2 delivers global HA with $0/GB egress and lowest total cost."
			: winner.id === "multi-cloud-hybrid"
				? "Multi-cloud hybrid keeps geocoding in-VPC while eliminating hyperscaler tile CDN egress."
				: winner.id === "serverless-range-vfs"
					? "Serverless ObjectRangeVFS avoids idle compute below the 5M/month crossover."
					: "Local SSD node:sqlite minimizes steady-state cost and keeps p50 latency under 10 ms."

	return {
		proLicenseMonthly: PRO_MONTHLY_USD,
		businessLicenseMonthly: BUSINESS_MONTHLY_USD,
		selectedLicenseMonthly: licenseCost,
		estimatedMonthlyTileRequests: tileRequests,
		architectures,
		recommended: {
			id: winner.id,
			label: winner.label,
			monthlyTotal: winner.total,
			rationale,
		},
		guardrails,
		competitors,
	}
}
