// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   `ComponentTable` — the tag / value / confidence table of decoded components.
 *   Presentational.
 */

import type { ParsedComponent } from "@mailwoman/core/pipeline/client-result"
import type { ReactNode } from "react"

import { ConfidenceCell } from "./ConfidenceCell.tsx"

export interface ComponentTableProps {
	nodes: ParsedComponent[]
	/**
	 * Accessible name for the table.
	 *
	 * @defaultValue `"Parsed components"`
	 */
	ariaLabel?: string
}

export function ComponentTable({ nodes, ariaLabel = "Parsed components" }: ComponentTableProps): ReactNode {
	return (
		<table className="mw-components" aria-label={ariaLabel}>
			<thead>
				<tr>
					<th>Tag</th>
					<th>Value</th>
					<th>Confidence</th>
				</tr>
			</thead>
			<tbody>
				{nodes.map((node, i) => (
					<tr key={i}>
						<td>{node.tag}</td>
						<td>{String(node.value ?? "")}</td>
						<td>
							<ConfidenceCell confidence={node.confidence} />
						</td>
					</tr>
				))}
			</tbody>
		</table>
	)
}
