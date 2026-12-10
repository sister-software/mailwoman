// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Self-contained HTML5 formatter for ISO 19160-3 address-register quality audit reports.
 */

import { escapeHTML } from "@mailwoman/core/strings/escape"

import type { AddressRegisterAuditReport } from "#register/audit"

function formatPercent(count: number, total: number): string {
	if (total <= 0) return "0.0%"

	return `${((count / total) * 100).toFixed(1)}%`
}

function renderKVRow(label: string, value: string): string {
	return `<tr><th>${escapeHTML(label)}</th><td>${escapeHTML(value)}</td></tr>`
}

/**
 * Formats an {@linkcode AddressRegisterAuditReport} as a self-contained HTML5 document.
 *
 * The rendered markup embeds inline CSS and omits external assets for offline viewing.
 *
 * @public
 */
export function formatRegisterAuditHTML(report: AddressRegisterAuditReport): string {
	const { summary, completeness, coordinates, duplicates, junk, ancestry, provenance } = report
	const total = completeness.totalRecords
	const verdictText = summary.pass ? "PASS" : "FAIL"
	const verdictClass = summary.pass ? "badge-pass" : "badge-fail"

	const issuesRows = summary.issues.length
		? summary.issues
				.map(
					(issue) =>
						`<tr><td><code>${escapeHTML(issue.code)}</code></td><td><span class="sev-${escapeHTML(issue.severity)}">${escapeHTML(issue.severity)}</span></td><td>${issue.count}</td><td>${escapeHTML(issue.message)}</td></tr>`
				)
				.join("\n")
		: `<tr><td colspan="4">Zero quality issues recorded.</td></tr>`

	const placementRows = Object.entries(completeness.placementBreakdown)
		.map(
			([placement, count]) =>
				`<tr><td><code>${escapeHTML(placement)}</code></td><td>${count}</td><td>${formatPercent(count, total)}</td></tr>`
		)
		.join("\n")

	const statusSection = completeness.statusColumnPresent
		? `<h3>Lifecycle status breakdown</h3>
<table><thead><tr><th>Status</th><th>Count</th><th>Share</th></tr></thead><tbody>
${Object.entries(completeness.lifecycleStatusBreakdown)
	.map(
		([status, count]) =>
			`<tr><td><code>${escapeHTML(status)}</code></td><td>${count}</td><td>${formatPercent(count, total)}</td></tr>`
	)
	.join("\n")}
</tbody></table>`
		: `<p class="muted">Lifecycle <code>status</code> column is absent from this <code>detail.db</code>.</p>`

	const provenanceRows = [
		renderKVRow("detail.db", provenance.detailDBPath),
		renderKVRow("lookup.db", provenance.lookupDBPath ?? "none"),
		renderKVRow("Layer name", provenance.manifest?.name ?? "unrecorded"),
		renderKVRow("Tier", provenance.manifest?.tier ?? "unrecorded"),
		renderKVRow("License", provenance.manifest?.license ?? "unrecorded"),
		renderKVRow("Source", provenance.manifest?.source ?? "unrecorded"),
		renderKVRow("Source snapshot date", provenance.manifest?.sourceSnapshotDate ?? "unrecorded"),
		renderKVRow("Obligation findings", String(provenance.obligationFindings.length)),
	].join("\n")

	const obligationRows = provenance.obligationFindings.length
		? `<h3>Obligation findings</h3>
<table><thead><tr><th>Refusal</th><th>Identifier</th><th>Reason</th></tr></thead><tbody>
${provenance.obligationFindings
	.map(
		(finding) =>
			`<tr><td><code>${escapeHTML(finding.refusal)}</code></td><td><code>${escapeHTML(finding.identifier)}</code></td><td>${escapeHTML(finding.reason)}</td></tr>`
	)
	.join("\n")}
</tbody></table>`
		: ""

	const ancestrySection = ancestry
		? `<section><h2>Point-in-polygon ancestry</h2>
<table><tbody>
${renderKVRow("Polygons DB", ancestry.polygonsDBPath)}
${renderKVRow("Checked rows", String(ancestry.checked))}
${renderKVRow("Contained", String(ancestry.contained))}
${renderKVRow("Outside polygon", String(ancestry.outside))}
${renderKVRow("Missing polygon", String(ancestry.missingPolygon))}
</tbody></table></section>`
		: ""

	return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>ISO 19160-3 Register Quality Audit</title>
<style>
body { font-family: system-ui, -apple-system, sans-serif; line-height: 1.5; max-width: 960px; margin: 2rem auto; padding: 0 1.25rem; color: #1a1f24; }
h1, h2, h3 { margin-top: 1.75rem; }
table { width: 100%; border-collapse: collapse; margin: 0.75rem 0 1.25rem; font-size: 0.92rem; }
th, td { border: 1px solid #d0d7de; padding: 0.45rem 0.65rem; text-align: left; }
th { background: #f6f8fa; }
code { background: #f0f3f6; padding: 0.1rem 0.3rem; border-radius: 3px; font-size: 0.88em; }
.badge-pass { display: inline-block; padding: 0.2rem 0.6rem; border-radius: 4px; background: #dafbe1; color: #116329; font-weight: 600; }
.badge-fail { display: inline-block; padding: 0.2rem 0.6rem; border-radius: 4px; background: #ffebe9; color: #cf222e; font-weight: 600; }
.sev-error { color: #cf222e; font-weight: 600; }
.sev-warning { color: #9a6700; font-weight: 600; }
.muted { color: #57606a; }
</style>
</head>
<body>
<header>
<h1>ISO 19160-3 Address Register Quality Report <span class="${verdictClass}">${verdictText}</span></h1>
<p class="muted">Audited at ${escapeHTML(summary.auditedAt)} &middot; Errors: ${summary.issueCounts.errors} &middot; Warnings: ${summary.issueCounts.warnings}</p>
</header>

<section>
<h2>Issues</h2>
<table><thead><tr><th>Code</th><th>Severity</th><th>Count</th><th>Message</th></tr></thead><tbody>
${issuesRows}
</tbody></table>
</section>

<section>
<h2>Provenance &amp; license obligations</h2>
<table><tbody>
${provenanceRows}
</tbody></table>
${obligationRows}
</section>

<section>
<h2>Completeness</h2>
<table><thead><tr><th>Metric</th><th>Count</th><th>Share</th></tr></thead><tbody>
<tr><td>Total records</td><td>${total}</td><td>100.0%</td></tr>
<tr><td>Missing postcode</td><td>${completeness.missingPostcode}</td><td>${formatPercent(completeness.missingPostcode, total)}</td></tr>
<tr><td>Missing street_raw</td><td>${completeness.missingStreetRaw}</td><td>${formatPercent(completeness.missingStreetRaw, total)}</td></tr>
<tr><td>Missing house number</td><td>${completeness.missingNumber}</td><td>${formatPercent(completeness.missingNumber, total)}</td></tr>
<tr><td>Missing placement</td><td>${completeness.missingPlacement}</td><td>${formatPercent(completeness.missingPlacement, total)}</td></tr>
<tr><td>Missing source_record_id</td><td>${completeness.missingSourceRecordID}</td><td>${formatPercent(completeness.missingSourceRecordID, total)}</td></tr>
<tr><td>Missing locality</td><td>${completeness.missingLocality}</td><td>${formatPercent(completeness.missingLocality, total)}</td></tr>
</tbody></table>
<h3>Placement breakdown</h3>
<table><thead><tr><th>Placement</th><th>Count</th><th>Share</th></tr></thead><tbody>
${placementRows}
</tbody></table>
${statusSection}
</section>

<section>
<h2>Coordinate validity</h2>
<table><thead><tr><th>Metric</th><th>Count</th><th>Share</th></tr></thead><tbody>
<tr><td>Valid WGS84 coordinates</td><td>${coordinates.valid}</td><td>${formatPercent(coordinates.valid, total)}</td></tr>
<tr><td>Out-of-range coordinates</td><td>${coordinates.outOfRange}</td><td>${formatPercent(coordinates.outOfRange, total)}</td></tr>
<tr><td>Non-finite / NULL coordinates</td><td>${coordinates.nonFinite}</td><td>${formatPercent(coordinates.nonFinite, total)}</td></tr>
<tr><td>Null-island (0, 0) coordinates</td><td>${coordinates.nullIsland}</td><td>${formatPercent(coordinates.nullIsland, total)}</td></tr>
</tbody></table>
</section>

<section>
<h2>Duplicates &amp; stacked coordinates</h2>
<table><tbody>
${renderKVRow("Stack threshold", String(duplicates.stackThreshold))}
${renderKVRow("Stacked coordinate clusters", String(duplicates.stackedPointsCount))}
${renderKVRow("Records in stacked clusters", String(duplicates.stackedRecordsTotal))}
${renderKVRow("Duplicate address pairs", String(duplicates.duplicatePairsCount))}
</tbody></table>
</section>

<section>
<h2>Junk &amp; concatenation diagnostics</h2>
<table><tbody>
${renderKVRow("Placeholder tokens (_1, _2, ...)", String(junk.placeholderTokens))}
${renderKVRow("Header leaks", String(junk.headerLeaks))}
${renderKVRow("Ancienne commune prefix", String(junk.ancienneCommunePrefix))}
${renderKVRow("Street/locality duplicates", String(junk.streetLocalityDuplicates))}
${renderKVRow("Concatenation artifacts", String(junk.concatenationArtifacts))}
</tbody></table>
</section>

${ancestrySection}
</body>
</html>
`
}
