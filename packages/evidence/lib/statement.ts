// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file Epistemic statement classifications shared across dossiers and abductive diagnostics.
 */

import * as z from "zod"

/**
 * The five kinds of statement an epistemic explanation makes, as wire values.
 *
 * A fact restates an admitted record.
 * A deduction follows from facts by a stated rule.
 *
 * An estimate is an empirical quantity with a documented basis.
 * A hypothesis is an explanation the records support without establishing it.
 * A decision is an operator's recorded disposition.
 */
export const StatementKind = {
	Fact: "fact",
	Deduction: "deduction",
	Estimate: "estimate",
	Hypothesis: "hypothesis",
	Decision: "decision",
} as const

/**
 * {@link StatementKind} as a schema.
 */
export const StatementKindSchema = z
	.enum(StatementKind)
	.meta({ id: "StatementKind", description: "The epistemic role of a statement in an explanation or diagnostic." })

export type StatementKind = z.infer<typeof StatementKindSchema>
