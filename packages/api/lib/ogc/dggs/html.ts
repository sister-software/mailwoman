// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file HTML5 encodings for the OGC API - DGGS Part 1 routes.
 */

import { escapeHTML } from "@mailwoman/core/strings/escape"
import { stringifyJSON } from "@mailwoman/core/values/json"

import type { OGCDGGRSDefinition, OGCDGGRSListResponse, OGCDGGSZoneFeature } from "#ogc/dggs/schema"
import type { OGCLink } from "#ogc/schema"

const STYLE = `:root { color-scheme: light dark }
body { font: 16px/1.6 system-ui, -apple-system, sans-serif; max-width: 52rem; margin: 3rem auto; padding: 0 1.25rem }
h1 { font-size: 1.3rem; margin: 0 0 .5rem }
h2 { font-size: 1.1rem; margin: 1.5rem 0 .5rem }
code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace }
ul { padding-left: 1.2rem }
li { margin: .3rem 0 }
a { color: light-dark(#2563eb, #93c5fd) }
table { border-collapse: collapse; width: 100%; margin: .75rem 0 }
th, td { border: 1px solid light-dark(#cbd5e1, #334155); padding: .35rem .5rem; text-align: left }
.meta { opacity: .75; font-size: .9rem }`

function htmlPage(title: string, body: string): string {
	return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>${escapeHTML(title)}</title>
<style>
${STYLE}
</style>
</head>
<body>
${body}
</body>
</html>
`
}

function renderLinkList(links: readonly OGCLink[]): string {
	const items = links.map((link) => {
		const label = escapeHTML(link.title ?? link.href)
		const meta = [link.rel, link.type].filter((part): part is string => typeof part === "string").map(escapeHTML)

		return `<li><a href="${escapeHTML(link.href)}" rel="${escapeHTML(link.rel)}">${label}</a> <span class="meta">${meta.join(" &middot; ")}</span></li>`
	})

	return `<ul>\n${items.join("\n")}\n</ul>`
}

/**
 * Renders the `GET /dggs` DGGRS list as HTML5.
 *
 * @public
 */
export function dggsListHTML(body: OGCDGGRSListResponse): string {
	const sections = body.dggrs.map(
		(entry) => `<h2>${escapeHTML(entry.title)} <code>${escapeHTML(entry.id)}</code></h2>
<p>${escapeHTML(entry.description)}</p>
<p class="meta">Specification ${escapeHTML(entry.spec_version)} &middot; ${entry.dimensions}D</p>
${renderLinkList(entry.links)}`
	)

	const notes = body.notes?.length
		? `<h2>Notes</h2>\n<ul>\n${body.notes.map((note) => `<li>${escapeHTML(note)}</li>`).join("\n")}\n</ul>`
		: ""

	return htmlPage(
		"Discrete Global Grid Reference Systems",
		`<h1>Discrete Global Grid Reference Systems</h1>
${renderLinkList(body.links)}
${sections.join("\n")}
${notes}`
	)
}

/**
 * Renders one `GET /dggs/{dggrsId}` definition as HTML5.
 *
 * @public
 */
export function dggrsDefinitionHTML(definition: OGCDGGRSDefinition): string {
	const rows = definition.resolutions.map(
		(res) => `<tr>
<td><code>${res.level}</code></td>
<td>${escapeHTML(res.label)}</td>
<td>${res.nominal_horizontal_m != null ? escapeHTML(String(res.nominal_horizontal_m)) : ""}</td>
<td>${res.vertical_height_m != null ? escapeHTML(String(res.vertical_height_m)) : ""}</td>
</tr>`
	)

	const notes = definition.notes?.length
		? `<h2>Notes</h2>\n<ul>\n${definition.notes.map((note) => `<li>${escapeHTML(note)}</li>`).join("\n")}\n</ul>`
		: ""

	return htmlPage(
		definition.title,
		`<h1>${escapeHTML(definition.title)} <code>${escapeHTML(definition.id)}</code></h1>
<p>${escapeHTML(definition.description)}</p>
<p class="meta">Specification ${escapeHTML(definition.spec_version)} &middot; ${definition.dimensions}D &middot; Hierarchy: ${escapeHTML(definition.hierarchySemantics)}</p>
<h2>Axis Bounds</h2>
<dl>
<dt><code>crs</code></dt><dd>${escapeHTML(definition.axisBounds.crs)}</dd>
<dt><code>horizontal_bbox</code></dt><dd><code>${escapeHTML(stringifyJSON(definition.axisBounds.horizontal_bbox))}</code></dd>
${definition.axisBounds.vertical_extent_m ? `<dt><code>vertical_extent_m</code></dt><dd><code>${escapeHTML(stringifyJSON(definition.axisBounds.vertical_extent_m))}</code></dd>` : ""}
${definition.axisBounds.vertical_datum ? `<dt><code>vertical_datum</code></dt><dd>${escapeHTML(definition.axisBounds.vertical_datum)}</dd>` : ""}
</dl>
<h2>Resolutions</h2>
<table>
<thead><tr><th>Level</th><th>Label</th><th>Nominal Horizontal (m)</th><th>Vertical Height (m)</th></tr></thead>
<tbody>
${rows.join("\n")}
</tbody>
</table>
${notes}
<h2>Links</h2>
${renderLinkList(definition.links)}`
	)
}

/**
 * Renders one `GET /dggs/{dggrsId}/zones/{zoneId}` zone feature as HTML5.
 *
 * @public
 */
export function dggsZoneHTML(zone: OGCDGGSZoneFeature): string {
	const props = zone.properties

	const rows: Array<[string, string]> = [
		["dggrs_id", props.dggrs_id],
		["zone_id", props.zone_id],
		["zoneID", props.zoneID],
		["system", props.system],
		["spec_version", props.spec_version],
		["resolution", String(props.resolution)],
		["level", String(props.level)],
		["crs", props.crs],
		["shapeType", props.shapeType],
		...(typeof props.areaMetersSquare === "number"
			? ([["areaMetersSquare", String(props.areaMetersSquare)]] as Array<[string, string]>)
			: []),
		["center", stringifyJSON(props.center)],
		["centroid", stringifyJSON(props.centroid)],
		["bbox", stringifyJSON(zone.bbox)],
		["horizontal_uncertainty_m", String(props.horizontal_uncertainty_m)],
		...(props.altitude_bounds_m
			? ([["altitude_bounds_m", stringifyJSON(props.altitude_bounds_m)]] as Array<[string, string]>)
			: []),
		["hierarchy_semantics", props.hierarchy_semantics],
		["parent_zone_id", props.parent_zone_id ?? "null"],
		["child_count", String(props.child_count)],
	]

	const summaries = props.layer_summaries?.length
		? `<h2>Spatial Layer Summaries</h2>
${props.layer_summaries
	.map(
		(entry) => `<h3><code>${escapeHTML(entry.layer)}</code></h3>
<p class="meta">${escapeHTML(stringifyJSON(entry.summary))}</p>
${entry.links.length ? renderLinkList(entry.links) : ""}`
	)
	.join("\n")}`
		: ""

	return htmlPage(
		`${props.dggrs_id} zone ${props.zone_id}`,
		`<h1>${escapeHTML(props.dggrs_id)} zone <code>${escapeHTML(props.zone_id)}</code></h1>
<dl>
${rows.map(([term, value]) => `<dt><code>${escapeHTML(term)}</code></dt><dd>${escapeHTML(value)}</dd>`).join("\n")}
</dl>
${summaries}
<h2>Links</h2>
${renderLinkList(zone.links)}`
	)
}
