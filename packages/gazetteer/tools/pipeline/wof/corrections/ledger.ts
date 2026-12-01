// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file The ledger of checked gazetteer corrections: one JSON object per line, each naming a
 *   Who's On First record, the change to make to it and the source that states the change.
 *
 *   Several writers produce the ledger, so a line is validated before anything reads it. A line
 *   that fails is refused with the field that failed, and is never repaired.
 *
 *   A line is read in two steps. {@link parseLedgerLine} reads the fields every entry has, and
 *   leaves `value` as written. {@link parseCorrectionValue} reads the `value` an op requires.
 *   An entry that was never ready to apply, such as a `not_data` finding with no `value`, is
 *   therefore reported by its status and never as a malformed line.
 */

import { tryParsingJSON } from "@mailwoman/core/values/json"
import { z } from "zod"

/**
 * The change a ledger entry asks for.
 */
export const CorrectionOp = {
	AddName: "add_name",
	RetypeName: "retype_name",
	RemoveName: "remove_name",
	SetPopulation: "set_population",
	SetPoint: "set_point",
	SetParent: "set_parent",
	SetCountry: "set_country",
	SetPlacetype: "set_placetype",
	AddConcordance: "add_concordance",
	ReplaceConcordance: "replace_concordance",
	MergeDuplicate: "merge_duplicate",
	AddPlace: "add_place",
	AddPOI: "add_poi",
} as const

export type CorrectionOp = (typeof CorrectionOp)[keyof typeof CorrectionOp]

/**
 * The kind of publication an entry's source is.
 */
export const CorrectionSourceKind = {
	GeoNames: "geonames",
	GazetteerRow: "gazetteer_row",
	WikidataConcordance: "wikidata_concordance",
	NeedsSource: "needs_source",
} as const

export type CorrectionSourceKind = (typeof CorrectionSourceKind)[keyof typeof CorrectionSourceKind]

/**
 * Whether an entry's author found a source for it.
 */
export const CorrectionStatus = {
	Ready: "ready",
	NeedsSource: "needs_source",
	NotData: "not_data",
} as const

export type CorrectionStatus = (typeof CorrectionStatus)[keyof typeof CorrectionStatus]

/**
 * What the second reader of an entry decided.
 */
export const CorrectionCheck = {
	Confirmed: "confirmed",
	Rejected: "rejected",
} as const

export type CorrectionCheck = (typeof CorrectionCheck)[keyof typeof CorrectionCheck]

/**
 * One ledger line: the fields every entry has, with `value` as the line wrote it.
 *
 * An entry that isn't a correction to the data states no op.
 */
export const correctionEntrySchema = z.object({
	wof_id: z.number().int().positive().nullable(),
	country: z.string().regex(/^[A-Za-z]{2}$/u, "expected an ISO 3166-1 alpha-2 code"),
	record_name: z.string().nullable(),
	placetype: z.string().nullable(),
	queries: z.array(z.string()),
	region_slug: z.string(),
	op: z.enum(CorrectionOp).nullable(),
	value: z.unknown(),
	source: z.object({
		kind: z.enum(CorrectionSourceKind),
		id: z.union([z.string(), z.number()]).nullish(),
		quote: z.string().nullish(),
	}),
	status: z.enum(CorrectionStatus),
	// An entry that isn't ready is never checked, so its line states no check.
	checked: z.enum(CorrectionCheck).nullish(),
	check_note: z.string().nullish(),
})

export type CorrectionEntry = z.infer<typeof correctionEntrySchema>

const text = z.string().trim().min(1)
const nameValue = z.object({ name: text, language: text, kind: text })

/**
 * The `value` each applied op requires.
 * An op with no schema here is one the tool doesn't apply.
 */
export const correctionValueSchemas = {
	[CorrectionOp.AddName]: nameValue,
	[CorrectionOp.RemoveName]: nameValue,
	[CorrectionOp.RetypeName]: z.object({ name: text, language: text, from_kind: text, to_kind: text }),
	[CorrectionOp.SetPopulation]: z.object({ population: z.number().int().positive() }),
	[CorrectionOp.SetPoint]: z.object({
		latitude: z.number().min(-90).max(90),
		longitude: z.number().min(-180).max(180),
	}),
	[CorrectionOp.SetParent]: z.object({
		parent_wof_id: z.number().int().positive(),
		parent_name: z.string().nullish(),
		allow_drop_locality: z.boolean().optional(),
	}),
	[CorrectionOp.AddConcordance]: z.object({
		other_source: text,
		other_id: z.union([text, z.number().int().positive()]),
	}),
	[CorrectionOp.ReplaceConcordance]: z.object({
		other_source: text,
		expected_other_id: z.union([text, z.number().int()]),
		other_id: z.union([text, z.number().int().positive()]),
	}),
} as const

/**
 * An op the tool applies.
 */
export type SupportedCorrectionOp = keyof typeof correctionValueSchemas

/**
 * A ledger entry of one applied op, with the `value` that op requires.
 */
export type CorrectionEntryOf<Op extends SupportedCorrectionOp> = Omit<CorrectionEntry, "op" | "value"> & {
	op: Op
	value: z.infer<(typeof correctionValueSchemas)[Op]>
}

/**
 * A ledger entry of any applied op.
 */
export type SupportedCorrectionEntry = { [Op in SupportedCorrectionOp]: CorrectionEntryOf<Op> }[SupportedCorrectionOp]

/**
 * Whether the tool applies an op.
 */
export function isSupportedCorrectionOp(op: CorrectionOp | null): op is SupportedCorrectionOp {
	return typeof op === "string" && op in correctionValueSchemas
}

/**
 * A validation failure as one sentence that lists each failed field, as `value.population: …`.
 */
function issuesOf(error: z.ZodError, prefix = ""): string {
	return error.issues
		.map((issue) => {
			const segments = prefix ? [prefix, ...issue.path] : issue.path

			return `${segments.map((segment) => String(segment)).join(".") || "entry"}: ${issue.message}`
		})
		.join("; ")
}

/**
 * Reads the `value` an entry's op requires.
 *
 * @returns The entry with its typed value, or the fields of `value` that failed.
 */
export function parseCorrectionValue(
	entry: CorrectionEntry & { op: SupportedCorrectionOp }
): { entry: SupportedCorrectionEntry } | { entry: null; reason: string } {
	const parsed = correctionValueSchemas[entry.op].safeParse(entry.value)

	if (!parsed.success) return { entry: null, reason: issuesOf(parsed.error, "value") }

	return { entry: { ...entry, value: parsed.data } as SupportedCorrectionEntry }
}

/**
 * A ledger line read as an entry, or the reason it isn't one.
 *
 * `op`, `wofID` and `country` are what the line states when it is an object that states them,
 * so a refused line is still counted under its op and its country.
 */
export type ParsedLedgerLine =
	| { entry: CorrectionEntry }
	| { entry: null; reason: string; op: string | null; wofID: number | null; country: string | null }

/**
 * Reads one ledger line.
 *
 * The reason lists every failed field, as `status: Invalid option`.
 */
export function parseLedgerLine(line: string): ParsedLedgerLine {
	const raw = tryParsingJSON<unknown>(line)

	if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
		return { entry: null, reason: "the line isn't a JSON object", op: null, wofID: null, country: null }
	}

	const parsed = correctionEntrySchema.safeParse(raw)

	if (parsed.success) return { entry: parsed.data }

	const fields = raw as Record<string, unknown>

	return {
		entry: null,
		reason: issuesOf(parsed.error),
		op: typeof fields["op"] === "string" ? fields["op"] : null,
		wofID: typeof fields["wof_id"] === "number" ? fields["wof_id"] : null,
		country: typeof fields["country"] === "string" ? fields["country"] : null,
	}
}
