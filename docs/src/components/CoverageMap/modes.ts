// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

export type CoverageMode = "support" | "ceiling" | "familiarity"

export interface CoverageModeDefinition {
	id: CoverageMode
	label: string
	description: string
}

/**
 * Interactive modes shown on the homepage coverage map.
 *
 * Kept in a dependency-free module so `CoverageSection` stays outside the lazy MapLibre chunk.
 */
export const COVERAGE_MODES: readonly CoverageModeDefinition[] = [
	{
		id: "support",
		label: "Support targets",
		description: "Deepest lookup depth verified by automated gauntlet tests per country.",
	},
	{
		id: "ceiling",
		label: "Geocoding ceiling",
		description: "Best retrieval tier available from permissive datasets. Zoom in for regional and H3 cell detail.",
	},
	{
		id: "familiarity",
		label: "Parser familiarity",
		description: "Training exposure and address-shape familiarity across 250 mapped jurisdictions.",
	},
] as const
