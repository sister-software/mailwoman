// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { type ReactNode, useMemo, useState } from "react"

import {
	type AvailabilityMode,
	type DatasetTier,
	DEFAULT_DEPLOYMENT_INPUTS,
	type DeploymentCalculatorInputs,
	evaluateDeploymentCosts,
	type LicenseMode,
	type PrimaryCloud,
	type TrafficPattern,
} from "./model.ts"

import styles from "./styles.module.css"

function formatUSD(amount: number): string {
	return new Intl.NumberFormat("en-US", {
		style: "currency",
		currency: "USD",
		maximumFractionDigits: 0,
	}).format(amount)
}

function formatCount(value: number | null): string {
	if (value === null) return "N/A"

	return `${value.toLocaleString("en-US")}/mo`
}

/**
 * Interactive cloud deployment topology and break-even cost calculator.
 */
export function DeploymentCalculator(): ReactNode {
	const [inputs, setInputs] = useState<DeploymentCalculatorInputs>(DEFAULT_DEPLOYMENT_INPUTS)
	const result = useMemo(() => evaluateDeploymentCosts(inputs), [inputs])

	return (
		<div className={styles.wrapper}>
			<div className={styles.controls}>
				<div className={styles.field}>
					<label htmlFor="dc-requests">Monthly requests (parse / geocode / reverse)</label>
					<input
						id="dc-requests"
						type="number"
						min={0}
						step={100_000}
						value={inputs.monthlyRequests}
						onChange={(e) => setInputs({ ...inputs, monthlyRequests: Math.max(0, Number(e.target.value) || 0) })}
					/>
				</div>

				<div className={styles.field}>
					<label htmlFor="dc-dataset">Dataset tier</label>
					<select
						id="dc-dataset"
						value={inputs.datasetTier}
						onChange={(e) => setInputs({ ...inputs, datasetTier: e.target.value as DatasetTier })}
					>
						<option value="parse-only">Parse-only (~50 MiB)</option>
						<option value="geocoder">Geocoder + Reverse (~6.3 GB)</option>
						<option value="geocoder+osm">Geocoder + OSM (~33 GB)</option>
					</select>
				</div>

				<div className={styles.field}>
					<label htmlFor="dc-cloud">Primary cloud</label>
					<select
						id="dc-cloud"
						value={inputs.primaryCloud}
						onChange={(e) => setInputs({ ...inputs, primaryCloud: e.target.value as PrimaryCloud })}
					>
						<option value="cloudflare">Cloudflare Workers + R2</option>
						<option value="aws">AWS (Lambda / Fargate / Graviton)</option>
						<option value="gcp">GCP (Cloud Run / GCE)</option>
						<option value="self-hosted-vm">Self-hosted Linux VM / NixOS</option>
					</select>
				</div>

				<div className={styles.field}>
					<label htmlFor="dc-traffic">Traffic pattern</label>
					<select
						id="dc-traffic"
						value={inputs.trafficPattern}
						onChange={(e) => setInputs({ ...inputs, trafficPattern: e.target.value as TrafficPattern })}
					>
						<option value="steady">Steady</option>
						<option value="spiky">Spiky / bursty</option>
					</select>
				</div>

				<div className={styles.field}>
					<label htmlFor="dc-tiles-tb">Public tile egress (TB/month)</label>
					<input
						id="dc-tiles-tb"
						type="number"
						min={0}
						step={0.5}
						value={inputs.tiles.monthlyTB}
						onChange={(e) =>
							setInputs({
								...inputs,
								tiles: { ...inputs.tiles, monthlyTB: Math.max(0, Number(e.target.value) || 0) },
							})
						}
					/>
				</div>

				<div className={styles.field}>
					<label htmlFor="dc-availability">Availability</label>
					<select
						id="dc-availability"
						value={inputs.availability}
						onChange={(e) => setInputs({ ...inputs, availability: e.target.value as AvailabilityMode })}
					>
						<option value="single_node">Single node / serverless</option>
						<option value="multi_az_ha">Multi-AZ HA (+LB + redundant nodes)</option>
					</select>
				</div>

				<div className={styles.field}>
					<label htmlFor="dc-license">License</label>
					<select
						id="dc-license"
						value={inputs.license}
						onChange={(e) => setInputs({ ...inputs, license: e.target.value as LicenseMode })}
					>
						<option value="pro">
							Pro ({formatUSD(result.proLicenseMonthly)}/mo — fewer than 50 FTE &amp; under $5M)
						</option>
						<option value="business">Business ({formatUSD(result.businessLicenseMonthly)}/mo — unlimited size)</option>
						<option value="agpl">AGPL-3.0-only ($0/mo)</option>
					</select>
				</div>

				<div className={styles.field}>
					<label htmlFor="dc-ops-hours">Ops hours/month (at ${inputs.opsHourlyRate}/hr)</label>
					<input
						id="dc-ops-hours"
						type="number"
						min={0}
						step={1}
						value={inputs.opsHoursPerMonth}
						onChange={(e) => setInputs({ ...inputs, opsHoursPerMonth: Math.max(0, Number(e.target.value) || 0) })}
					/>
				</div>

				<div className={styles.toggles}>
					<label className={styles.toggle}>
						<input
							type="checkbox"
							checked={inputs.persistResults}
							onChange={(e) => setInputs({ ...inputs, persistResults: e.target.checked })}
						/>
						Persist geocoded coordinates permanently
					</label>
					<label className={styles.toggle}>
						<input
							type="checkbox"
							checked={inputs.vpcLocalityRequired}
							onChange={(e) => setInputs({ ...inputs, vpcLocalityRequired: e.target.checked })}
						/>
						Require VPC-local execution
					</label>
					<label className={styles.toggle}>
						<input
							type="checkbox"
							checked={inputs.multiCloudAllowed}
							onChange={(e) => setInputs({ ...inputs, multiCloudAllowed: e.target.checked })}
						/>
						Allow multi-cloud R2 tiles hybrid
					</label>
				</div>
			</div>

			<div className={styles.summary}>
				<strong>Recommended topology:</strong> {result.recommended.label} —{" "}
				<strong>{formatUSD(result.recommended.monthlyTotal)}/month</strong>
				<p>{result.recommended.rationale}</p>
			</div>

			{result.guardrails.length ? (
				<div className={styles.guardrails}>
					<strong>Economics and policy guardrails</strong>
					<ul>
						{result.guardrails.map((item) => (
							<li key={item}>{item}</li>
						))}
					</ul>
				</div>
			) : null}

			<div className={styles.tableWrap}>
				<h3>Mailwoman deployment topologies</h3>
				<table className={styles.table}>
					<thead>
						<tr>
							<th>Topology</th>
							<th>Compute</th>
							<th>Storage</th>
							<th>Tile CDN</th>
							<th>HA / LB</th>
							<th>License + Ops</th>
							<th>Monthly total</th>
						</tr>
					</thead>
					<tbody>
						{result.architectures.map((arch) => (
							<tr key={arch.id} className={arch.id === result.recommended.id ? styles.recommendedRow : undefined}>
								<td>
									{arch.label}
									{!arch.eligible ? " (ineligible)" : ""}
								</td>
								<td>{formatUSD(arch.compute)}</td>
								<td>{formatUSD(arch.storage)}</td>
								<td>{formatUSD(arch.tileCDN)}</td>
								<td>{formatUSD(arch.haOverhead)}</td>
								<td>{formatUSD(arch.license + arch.ops)}</td>
								<td>{formatUSD(arch.total)}</td>
							</tr>
						))}
					</tbody>
				</table>
			</div>

			<div className={styles.tableWrap}>
				<h3>Hosted geocoding API comparison and break-even volume</h3>
				<table className={styles.table}>
					<thead>
						<tr>
							<th>Provider</th>
							<th>SKU / storage tier</th>
							<th>Monthly bill</th>
							<th>Break-even volume</th>
						</tr>
					</thead>
					<tbody>
						{result.competitors.map((comp) => (
							<tr key={comp.id}>
								<td>{comp.provider}</td>
								<td>
									{comp.sku}
									{comp.storageWarning ? ` — ${comp.storageWarning}` : ""}
								</td>
								<td>{formatUSD(comp.monthlyCost)}</td>
								<td>{formatCount(comp.breakEvenMonthlyRequests)}</td>
							</tr>
						))}
					</tbody>
				</table>
			</div>
		</div>
	)
}
