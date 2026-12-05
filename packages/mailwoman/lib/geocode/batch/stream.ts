// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * This module geocodes records and inputs across worker threads using `spliterator.parallelMapWorkers`.
 *
 * Each worker builds the routed geocode sessions of one {@link GeocodeBatchConfig} at startup
 * (`#geocode/batch/config`), the sessions a caller on the calling thread builds from the same config.
 * Workers return items in completion order.
 *
 * {@linkcode geocodeStream} geocodes the normalized records of `@mailwoman/entity-resolution`'s
 * `normalizeCSV`, and {@linkcode geocodeInputs} geocodes address strings, each with its own route.
 *
 * Threads provide the available concurrency because `onnxruntime-node`'s `session.run()`
 * blocks the JS thread and `node:sqlite` reads are synchronous.
 */

import type { GeocodeResult } from "@mailwoman/core/geocode"
import { type MaskProfileOptions, type MaskProfileSnapshot, mergeMaskProfileSnapshots } from "@mailwoman/core/pipeline"
import { availableParallelism } from "@mailwoman/core/utils/system"
import type { ColumnMapping, SourceRecord } from "@mailwoman/entity-resolution"
import { parallelMapWorkers, WorkerPool } from "spliterator"

import type { GeocodeBatchConfig } from "#geocode/batch/config"
import type { GeocodeRoute } from "#geocode/session/routes"

/**
 * Options for collecting a merged runtime mask profile snapshot across batch worker threads.
 */
export interface GeocodeBatchProfileOptions extends MaskProfileOptions {
	/**
	 * Receives the merged snapshot once all workers have finished processing the stream.
	 */
	onSnapshot: (snapshot: MaskProfileSnapshot) => void
}

/**
 * The worker pool a bulk geocode runs on.
 */
export interface GeocodeBatchPoolOptions {
	/**
	 * Worker pool size.
	 * Each worker loads the model and opens the databases.
	 *
	 * @defaultValue {@linkcode DEFAULT_GEOCODE_WORKERS}, or the host's parallelism when that's smaller
	 */
	concurrency?: number
	/**
	 * Items per dispatched batch.
	 *
	 * @defaultValue `16`
	 */
	batchSize?: number
	/**
	 * Override the worker module.
	 *
	 * Tests inject a fake.
	 *
	 * @defaultValue the real geocode worker.
	 */
	worker?: string | URL
	/**
	 * Opt-in runtime mask profile collector.
	 *
	 * Each worker keeps one bounded collector in memory and posts its snapshot over
	 * an in-process `BroadcastChannel` when the stream completes.
	 * The caller receives the merged snapshot through `onSnapshot`.
	 */
	profile?: GeocodeBatchProfileOptions
}

/**
 * The worker count a bulk geocode runs with by default.
 *
 * On a 16-core host, 2,000 held-out rows geocoded at 13, 26, 44, 55 and 51 rows per
 * second with 1, 2, 4, 8 and 12 workers: 12 workers ran slower than 8.
 */
export const DEFAULT_GEOCODE_WORKERS = 8

export interface GeocodeStreamOptions extends GeocodeBatchPoolOptions {
	/**
	 * The same {@link ColumnMapping} used to normalize.
	 * The worker recomputes the address from it.
	 */
	mapping: ColumnMapping
	/**
	 * The sessions each worker builds.
	 *
	 * A record ingest resolves under a default country and leaves the coarse placer off,
	 * so an unstated `defaultCountry` is `"US"` and an unstated `placeCountry` is off.
	 */
	geocode: GeocodeBatchConfig
}

/**
 * One address string a bulk geocode answers, with the route its session is chosen by.
 */
export interface GeocodeBatchInput extends Pick<GeocodeRoute, "country" | "defaultCountry"> {
	/**
	 * The caller's identity for the input, returned beside its result.
	 */
	id: string
	input: string
	/**
	 * The country the typo-fuzzy tier scopes its matches to.
	 */
	fuzzyCountryScope?: string
}

/**
 * The geocode of one {@link GeocodeBatchInput}.
 */
export interface GeocodeBatchOutput {
	id: string
	result: GeocodeResult
	/**
	 * Whether the input's routed locale failed to load, so it was parsed under the base locale.
	 */
	baseOnly: boolean
}

/**
 * Serializable profile handoff configuration forwarded to each worker thread.
 */
export interface GeocodeWorkerProfileConfig {
	channel: string
	options: MaskProfileOptions
}

/**
 * In-process `BroadcastChannel` messages exchanged between the coordinator and workers
 * to collect one mask-profile snapshot per worker before pool disposal.
 */
export type MaskProfileChannelMessage =
	| { type: "ready"; workerID: number }
	| { type: "ack"; workerID: number }
	| { type: "flush" }
	| { type: "snapshot"; workerID: number; snapshot: MaskProfileSnapshot }

/**
 * What the coordinator sends every worker.
 */
export type GeocodeWorkerData =
	| {
			kind: "records"
			mapping: ColumnMapping
			country: string | null
			geocode: GeocodeBatchConfig
			profile?: GeocodeWorkerProfileConfig
	  }
	| {
			kind: "inputs"
			geocode: GeocodeBatchConfig
			profile?: GeocodeWorkerProfileConfig
	  }

/**
 * The worker entry, resolved through the package's `#` imports: the source module
 * under Node's type stripping and the compiled one elsewhere.
 */
const GEOCODE_WORKER_URL = new URL(import.meta.resolve("#geocode/batch/worker"))

const PROFILE_FLUSH_TIMEOUT_MS = 10_000

function poolOptions(opts: GeocodeBatchPoolOptions, workerData: GeocodeWorkerData) {
	return {
		worker: opts.worker ?? GEOCODE_WORKER_URL,
		concurrency: opts.concurrency ?? Math.min(DEFAULT_GEOCODE_WORKERS, availableParallelism()),
		batchSize: opts.batchSize ?? 16,
		workerData,
	}
}

/**
 * Runs a worker pool with per-worker runtime mask profiling.
 *
 * This generator owns the `WorkerPool` so every worker stays alive
 * after `parallelMapWorkers` finishes its last batch.
 * Each active worker then posts its snapshot over `BroadcastChannel`
 * before pool disposal terminates the threads.
 */
async function* runProfiledWorkers<T, R>(
	source: AsyncIterable<T> | Iterable<T>,
	opts: GeocodeBatchPoolOptions,
	workerData: GeocodeWorkerData,
	profileOpts: GeocodeBatchProfileOptions
): AsyncIterableIterator<R> {
	const channelName = `mailwoman:mask-profile:${crypto.randomUUID()}`
	const channel = new BroadcastChannel(channelName)
	const readyWorkers = new Set<number>()
	const snapshots = new Map<number, MaskProfileSnapshot>()
	let onAllSnapshots: (() => void) | null = null

	channel.onmessage = (event) => {
		const message = (event as { data: MaskProfileChannelMessage }).data

		if (message.type === "ready") {
			readyWorkers.add(message.workerID)
			channel.postMessage({ type: "ack", workerID: message.workerID } satisfies MaskProfileChannelMessage)
		} else if (message.type === "snapshot") {
			snapshots.set(message.workerID, message.snapshot)

			if (snapshots.size >= readyWorkers.size) {
				onAllSnapshots?.()
			}
		}
	}

	const concurrency = opts.concurrency ?? Math.min(DEFAULT_GEOCODE_WORKERS, availableParallelism())
	const { onSnapshot, ...collectorOptions } = profileOpts

	const profiledWorkerData: GeocodeWorkerData = {
		...workerData,
		profile: { channel: channelName, options: collectorOptions },
	}

	await using pool = new WorkerPool({ size: concurrency, workerData: profiledWorkerData })
	let completed = false

	try {
		yield* parallelMapWorkers<T, R>(source, {
			worker: opts.worker ?? GEOCODE_WORKER_URL,
			concurrency,
			batchSize: opts.batchSize ?? 16,
			pool,
		})

		completed = true
	} finally {
		try {
			if (completed && readyWorkers.size) {
				await new Promise<void>((resolve) => {
					if (snapshots.size >= readyWorkers.size) {
						resolve()

						return
					}

					const timer = setTimeout(resolve, PROFILE_FLUSH_TIMEOUT_MS)

					onAllSnapshots = () => {
						clearTimeout(timer)
						resolve()
					}

					channel.postMessage({ type: "flush" } satisfies MaskProfileChannelMessage)
				})
			}

			if (completed) {
				const ordered = Array.from(snapshots.entries())
					.toSorted(([left], [right]) => left - right)
					.map(([, snapshot]) => snapshot)

				onSnapshot(mergeMaskProfileSnapshots(ordered, collectorOptions))
			}
		} finally {
			channel.close()
		}
	}
}

/**
 * Geocode `records` across a worker pool, yielding enriched {@link SourceRecord}s
 * (with `address` populated) in completion order.
 */
export function geocodeStream(
	records: AsyncIterable<SourceRecord> | Iterable<SourceRecord>,
	opts: GeocodeStreamOptions
): AsyncIterableIterator<SourceRecord> {
	const session = opts.geocode.session ?? {}

	const workerData: GeocodeWorkerData = {
		kind: "records",
		mapping: opts.mapping,
		country: session.defaultCountry ?? null,
		geocode: {
			...opts.geocode,
			session: {
				// country-branch: a batch run that states no country resolves every row as a US address.
				// The commit that added the fallback recorded no reason, and the region
				// of the locale would replace it.
				defaultCountry: "US",
				placeCountry: false,
				...session,
			},
		},
	}

	if (opts.profile) {
		return runProfiledWorkers<SourceRecord, SourceRecord>(records, opts, workerData, opts.profile)
	}

	return parallelMapWorkers<SourceRecord, SourceRecord>(records, poolOptions(opts, workerData))
}

/**
 * Geocode `inputs` across a worker pool, yielding each input's result in completion order.
 */
export function geocodeInputs(
	inputs: AsyncIterable<GeocodeBatchInput> | Iterable<GeocodeBatchInput>,
	config: GeocodeBatchConfig,
	opts: GeocodeBatchPoolOptions = {}
): AsyncIterableIterator<GeocodeBatchOutput> {
	const workerData: GeocodeWorkerData = { kind: "inputs", geocode: config }

	if (opts.profile) {
		return runProfiledWorkers<GeocodeBatchInput, GeocodeBatchOutput>(inputs, opts, workerData, opts.profile)
	}

	return parallelMapWorkers<GeocodeBatchInput, GeocodeBatchOutput>(inputs, poolOptions(opts, workerData))
}
