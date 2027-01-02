// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: Apache-2.0

/**
 * Positional modifiers that precede a venue-interior structural designator
 * (for example, `North Terminal` or `Upper Concourse`).
 *
 * Shared by the neural span proposer and the corpus sub-venue lexicon so both
 * stay pinned to the exact same bounded vocabulary.
 */
export const VENUE_STRUCTURE_MODIFIERS: readonly string[] = [
	"central",
	"east",
	"front",
	"inner",
	"lower",
	"main",
	"north",
	"outer",
	"rear",
	"south",
	"upper",
	"west",
]
