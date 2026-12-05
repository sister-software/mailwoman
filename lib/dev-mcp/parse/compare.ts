// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   What's this string made OF — mailwoman's reading against libpostal's, on the same input.
 *
 *   `mwdev_compare` grades geocoders on a coordinate. libpostal produces no coordinate,
 *   so this gets its own surface rather than a column in a distance table.
 *   Pelias's parser with `@mailwoman/libpostal` implements its exact `/parse` interface.
 *   That's the only like-for-like parse comparison available.
 *
 *   Both sides are expressed in libpostal's label vocabulary using the drop-in's own converter,
 *   `treeToParseMatches` + `toLibpostalComponents`, and that map sends several tags
 *   to one label — `neighbourhood` and `dependent_locality` both become `suburb` —
 *   so label agreement isn't tag agreement and the mailwoman side retains its original tag.
 *
 *   Values are compared case-folded because libpostal lowercases its output
 *   and mailwoman preserves the input's case.
 *
 *   No winner is declared.
 *   A disagreement between two parsers shows where to look.
 *
 *   A libpostal score against mailwoman's tag vocabulary would apply the lossy
 *   map in the direction that loses.
 */

import { APIClient } from "@mailwoman/core/api"
import { sha256Hex } from "@mailwoman/core/crypto/hash"
import { cacheRootPathBuilder } from "@mailwoman/core/data-root"
import type { AddressTree } from "@mailwoman/core/decoder"
import { readLocalJSONFile } from "@mailwoman/core/fs/readers"
import { pathExists } from "@mailwoman/core/fs/readers/stat"
import { writeLocalJSONFile } from "@mailwoman/core/fs/writers"
import { stringifyJSON } from "@mailwoman/core/values/json"
import { COMPONENT_TO_LIBPOSTAL, toLibpostalComponents, treeToParseMatches } from "@mailwoman/libpostal"
import { foldCaseWhitespace } from "@mailwoman/normalize/fold"
import {
	assertScorableEndpoint,
	EXTERNAL_ARM_MIN_REQUEST_INTERVAL_MS,
} from "mailwoman/tools/eval-harness/gauntlet/snapshot/protocol"
import type { PathBuilderLike } from "path-ts"

const PARSE_TIMEOUT_MS = 15_000

/**
 * Shorter request pacing for a local loopback libpostal container so a 1,400-row board completes in seconds.
 */
const LOOPBACK_PARSE_MIN_REQUEST_INTERVAL_MS = 5

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"])

export interface LabelledSpan {
	label: string
	value: string
	/**
	 * Mailwoman's own `ComponentTag` before the mapping.
	 *
	 * The label by itself cannot identify which tag produced it, since several collapse onto one.
	 */
	tag: string | null
}

/**
 * `agree` and `value-differs` both mean both parsers produced the label.
 *
 * The `*-only` pair means one didn't, a different kind of disagreement that's never blended with the other.
 */
export const SpanVerdict = {
	Agree: "agree",
	ValueDiffers: "value-differs",
	MailwomanOnly: "mailwoman-only",
	LibpostalOnly: "libpostal-only",
} as const

export type SpanVerdict = (typeof SpanVerdict)[keyof typeof SpanVerdict]

export interface SpanDiff {
	label: string
	verdict: SpanVerdict
	mailwoman: string | null
	libpostal: string | null
	/**
	 * Non-null when several mailwoman tags map onto this one label, so a reader
	 * doesn't take the agreement at face value.
	 */
	collapsed_from: string[] | null
}

export interface ParseComparisonRow {
	id: string
	input: string
	locale?: string
	mailwoman: LabelledSpan[]
	libpostal: LabelledSpan[] | null
	/**
	 * A transport failure and a parser that found no components are different facts
	 * that otherwise reach a reader as the same empty list.
	 */
	libpostal_error: string | null
	diff: SpanDiff[]
	agrees: boolean
	expected?: LabelledSpan[] | null
	mailwoman_matches_truth?: boolean | null
	libpostal_matches_truth?: boolean | null
}

/**
 * The collapse, read off the shared map rather than restated.
 */
const TAGS_PER_LABEL: ReadonlyMap<string, string[]> = buildTagsPerLabel()

function buildTagsPerLabel(): ReadonlyMap<string, string[]> {
	const tally = new Map<string, string[]>()

	for (const [tag, label] of Object.entries(COMPONENT_TO_LIBPOSTAL)) {
		tally.set(label, [...(tally.get(label) ?? []), tag])
	}

	return tally
}

/**
 * Mailwoman's reading, in libpostal's vocabulary, with each span's originating tag retained.
 */
export function mailwomanSpans(tree: AddressTree): LabelledSpan[] {
	const matches = treeToParseMatches(tree)
	const mapped = toLibpostalComponents(matches)

	// Positional pairing: `toLibpostalComponents` is a `map`, so index i of its
	// output is index i of its input.
	// A tag lookup by value would mispair a row with the same value under two tags.
	return mapped.map((component, index) => ({
		label: component.label,
		value: component.value,
		tag: matches[index]?.classification ?? null,
	}))
}

/**
 * Paced and mapped the way every other http caller in this repo is.
 */
export function libpostalClient(endpoint: string): APIClient {
	const scorable = assertScorableEndpoint(endpoint)
	const hostname = new URL(scorable).hostname

	const minRequestIntervalMs = LOOPBACK_HOSTS.has(hostname)
		? LOOPBACK_PARSE_MIN_REQUEST_INTERVAL_MS
		: EXTERNAL_ARM_MIN_REQUEST_INTERVAL_MS

	return new APIClient({
		displayName: "libpostal-parse",
		minRequestIntervalMs,
		axios: {
			baseURL: scorable,
			timeout: PARSE_TIMEOUT_MS,
			headers: { "User-Agent": "mailwoman-dev-mcp" },
		},
	})
}

/**
 * Projects a fixture's expected component map (`Record<tag, value | values[]>`)
 * into libpostal's label vocabulary.
 */
export function projectExpectedSpans(expect: Readonly<Record<string, string | readonly string[]>>): LabelledSpan[] {
	const spans: LabelledSpan[] = []

	for (const [tag, raw] of Object.entries(expect)) {
		const label = (COMPONENT_TO_LIBPOSTAL as Record<string, string>)[tag] ?? tag
		const values = Array.isArray(raw) ? raw : [raw]

		for (const value of values) {
			if (typeof value === "string" && value.trim().length) {
				spans.push({ label, value, tag })
			}
		}
	}

	return spans
}

/**
 * Returns whether `actual` matches `expected` across every projected libpostal label
 * after case/whitespace folding.
 */
export function spansMatchExpected(actual: readonly LabelledSpan[], expected: readonly LabelledSpan[]): boolean {
	return diffSpans(actual, expected).every((entry) => entry.verdict === SpanVerdict.Agree)
}

interface LibpostalCacheFile {
	schema_version: 1
	version: string
	entries: Record<string, LabelledSpan[]>
}

/**
 * Returns the disk cache path for a caller-declared libpostal version.
 */
function libpostalCachePath(version: string, cacheRoot?: PathBuilderLike): PathBuilderLike {
	const key = sha256Hex(version.trim()).slice(0, 16)
	const root = cacheRoot ?? cacheRootPathBuilder("dev-mcp", "libpostal-parse")

	return typeof root === "function" ? root(`${key}.json`) : `${root.toString()}/${key}.json`
}

/**
 * Reads cached libpostal parse spans keyed by raw address string for `version`, or an empty map when absent.
 */
export async function readLibpostalCache(
	version: string,
	cacheRoot?: PathBuilderLike
): Promise<Map<string, LabelledSpan[]>> {
	const path = libpostalCachePath(version, cacheRoot)

	if (!(await pathExists(path))) return new Map()

	const parsed = await readLocalJSONFile<LibpostalCacheFile>(path)

	if (parsed?.schema_version !== 1 || typeof parsed.entries !== "object" || parsed.entries === null) {
		return new Map()
	}

	return new Map(Object.entries(parsed.entries))
}

/**
 * Persists cached libpostal parse spans keyed by raw address string for `version`.
 */
export async function writeLibpostalCache(
	version: string,
	entries: ReadonlyMap<string, LabelledSpan[]>,
	cacheRoot?: PathBuilderLike
): Promise<void> {
	const path = libpostalCachePath(version, cacheRoot)

	const payload: LibpostalCacheFile = {
		schema_version: 1,
		version,
		entries: Object.fromEntries(entries),
	}

	await writeLocalJSONFile(payload, path)
}

/**
 * The reference libpostal REST server takes the `address` parameter.
 *
 * `@mailwoman/libpostal` accepts `address` as an alias.
 * One spelling reaches both.
 */
export async function libpostalSpans(client: APIClient, input: string): Promise<LabelledSpan[]> {
	const response = await client.fetch<unknown>({ url: `/parse?address=${encodeURIComponent(input)}` })
	const body = response.data

	if (!Array.isArray(body)) {
		throw new TypeError(`/parse did not answer with an array; got ${stringifyJSON(body).slice(0, 120)}`)
	}

	return body
		.filter((entry): entry is { label: string; value: string } => isLabelledSpan(entry))
		.map((entry) => ({ label: entry.label, value: entry.value, tag: null }))
}

function isLabelledSpan(entry: unknown): boolean {
	return (
		typeof entry === "object" &&
		entry !== null &&
		typeof (entry as { label?: unknown }).label === "string" &&
		typeof (entry as { value?: unknown }).value === "string"
	)
}

/**
 * Spans sharing a label are joined in reading order before comparison, because libpostal
 * emits one span per label per occurrence while mailwoman's collapse can emit a different
 * number for the same reading — so comparing occurrence-by- occurrence would report a
 * disagreement caused by segmentation rather than by either parser's answer.
 */
export function diffSpans(mailwoman: readonly LabelledSpan[], libpostal: readonly LabelledSpan[]): SpanDiff[] {
	const labels = [...new Set([...mailwoman.map((s) => s.label), ...libpostal.map((s) => s.label)])].toSorted()

	return labels.map((label): SpanDiff => {
		const ours = join(mailwoman, label)
		const theirs = join(libpostal, label)
		const collapsedFrom = TAGS_PER_LABEL.get(label) ?? []

		const verdict: SpanVerdict = ours
			? !theirs
				? SpanVerdict.MailwomanOnly
				: foldCaseWhitespace(ours) === foldCaseWhitespace(theirs)
					? SpanVerdict.Agree
					: SpanVerdict.ValueDiffers
			: SpanVerdict.LibpostalOnly

		return {
			label,
			verdict,
			mailwoman: ours,
			libpostal: theirs,
			collapsed_from: collapsedFrom.length > 1 ? collapsedFrom : null,
		}
	})
}

function join(spans: readonly LabelledSpan[], label: string): string | null {
	const values = spans.filter((span) => span.label === label).map((span) => span.value)

	return values.length ? values.join(" ") : null
}
