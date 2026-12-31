// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import cluster, { type Worker } from "node:cluster"

import { Spinner, StatusMessage } from "@inkjs/ui"
import type { APICapability, APIProfile } from "@mailwoman/api"
import { allKeyed } from "@mailwoman/core/async/promises"
import { isPresent } from "@mailwoman/core/values/objects"
import { createLogger } from "@mailwoman/logger"
import { createInkLogger, createInkLogSink, type InkLogRecord } from "@mailwoman/logger/ink"
// Default import rather than `* as process`.
// The ESM namespace object for `node:process` only reflects the process object's own
// properties (`pid`, `exit`, `env`, …); EventEmitter methods (`on`, `once`, `emit`)
// live on its prototype chain and are silently absent from `import *`. sigint/sigterm
// below need `.once`, so this must be the real singleton.
import { Box, Text, useApp } from "ink"
import { useEffect, useState } from "react"

import type { CommandComponent, CommandSpec } from "#cli-kit"
import { primaryActionAfterWorkerExit, WORKER_RESPAWN_LIMIT, WORKER_RESPAWN_WINDOW_MS } from "#cli/kit/cluster/exit"
import { clusterReload, relayClusterReloads } from "#cli/kit/cluster/reload"
import { defaultServeWorkers } from "#cli/kit/cluster/workers"
import { formatLicenseNotice, resolveEngineStamp } from "#cli/kit/engine-stamp"
import { positiveInteger } from "#cli/native/spec"

/**
 * Native command-line interface consumed by the filesystem command router.
 */
export const spec = {
	name: "serve",
	description: "Run the Mailwoman HTTP and OGC API server",
	options: {
		port: { type: "number", default: 9895, description: "Port to listen on" },
		host: { type: "string", default: "0.0.0.0", description: "Network interface to bind" },
		cpus: {
			type: "number",
			validate: positiveInteger,
			validationMessage: "--cpus must be a positive integer.",
			description: "Worker processes (default: auto-sized up to 8 from CPU and memory)",
		},
		"base-url": {
			type: "string",
			hint: "url",
			description: "Public base URL for OGC link hrefs behind a reverse proxy",
		},
		"poi-db": {
			type: "string",
			hint: "path",
			description: "POI SQLite database for venue matching and the OGC venues collection",
		},
		"tiles-dir": {
			type: "string",
			hint: "path",
			description: "Directory of local .pmtiles archives served over OGC API - Tiles",
		},
		"serve-items": {
			type: "boolean",
			default: false,
			description: "Serve bulk OGC API Features /collections/{collectionId}/items routes",
		},
		cors: {
			type: "boolean",
			default: true,
			description: "Send permissive CORS headers",
		},
		enable: {
			type: "string",
			hint: "csv",
			description:
				"Comma-separated capabilities to enable (parse,format,geocode,reverse,poi,tiles,ogc,processes,ogc:items)",
		},
		profile: {
			type: "string",
			hint: "name",
			description: "Preset capability profile (parse-only, geocoder, tiles-only, full)",
		},
		"reload-token": {
			type: "string",
			hint: "token",
			description: "Require this secret on POST /reload (falls back to MAILWOMAN_RELOAD_TOKEN; disabled when unset)",
		},
	},
	examples: [
		"mailwoman serve",
		"mailwoman serve --profile parse-only",
		"mailwoman serve --enable parse,format,geocode,reverse --host 127.0.0.1 --port 9895 --cpus 2",
		"mailwoman serve --poi-db /data/db/poi.db --serve-items",
	],
} as const satisfies CommandSpec

interface WorkerReadyMessage {
	type: "ready"
	address: string
	port: number
	routes: string[]
	bannerLines: string[]
	warnings: string[]
}

interface WorkerBootErrorMessage {
	type: "boot-error"
	message: string
	warnings: string[]
}

type WorkerIPCMessage = WorkerReadyMessage | WorkerBootErrorMessage

function isWorkerIPCMessage(value: unknown): value is WorkerIPCMessage {
	if (typeof value !== "object" || value == null || !("type" in value)) return false

	return value.type === "ready" || value.type === "boot-error"
}

type WorkerPhase = "starting" | "online" | "listening" | "exited" | "error"

interface PrimaryState {
	workerPhases: Record<number, { pid: number | undefined; phase: WorkerPhase }>
	ready: WorkerReadyMessage | null
	bootFailure: { message: string; warnings: readonly string[] } | null
	licenseLines: readonly string[] | null
	events: readonly InkLogRecord[]
}

// note(retrofit): long-running — exempt from useCommandTask because `serve` never exits on its own.
// ClusterManager owns cluster lifecycle and cleanup.
// ChildThread boots the @mailwoman/api Hono app over a node listener.
// SIGINT and SIGTERM dispose the server after it drains.

const ClusterManager: CommandComponent<typeof spec> = ({ options: { cpus, host, port } }) => {
	const workerCount = cpus ?? defaultServeWorkers()
	const interactive = process.stdout.isTTY === true
	const { exit } = useApp()

	const [state, setState] = useState<PrimaryState>({
		workerPhases: {},
		ready: null,
		bootFailure: null,
		licenseLines: null,
		events: [],
	})

	useEffect(() => {
		const reloadController = relayClusterReloads()

		let anyListened = false
		let liveWorkerCount = workerCount
		let shuttingDown = false
		let printedHeadlessReady = false
		let bootErrorMessage: string | null = null
		let bootErrorWarnings: string[] = []
		const listened = new Set<number>()
		let respawns: number[] = []

		const inkSink = interactive ? createInkLogSink({ maxEntries: 10 }) : null

		const unsubscribeLogs = inkSink
			? inkSink.subscribe(() => setState((prev) => ({ ...prev, events: inkSink.snapshot() })))
			: null

		const lifecycleLogger = inkSink
			? createInkLogger(inkSink, { name: "serve", level: "info" })
			: createLogger({ name: "serve", level: "info" })

		const updateWorkerPhase = (worker: Worker, phase: WorkerPhase) => {
			if (!interactive) return

			setState((prev) => ({
				...prev,
				workerPhases: {
					...prev.workerPhases,
					[worker.id]: { pid: worker.process.pid, phase },
				},
			}))
		}

		const attachWorker = (worker: Worker) => {
			updateWorkerPhase(worker, "starting")

			worker.on("online", () => updateWorkerPhase(worker, "online"))
			worker.on("listening", () => updateWorkerPhase(worker, "listening"))
			worker.on("error", () => updateWorkerPhase(worker, "error"))
			worker.on("exit", () => updateWorkerPhase(worker, "exited"))

			worker.on("message", (raw: unknown) => {
				if (!isWorkerIPCMessage(raw)) return

				if (raw.type === "boot-error") {
					bootErrorMessage ??= raw.message

					if (!bootErrorWarnings.length && raw.warnings.length) {
						bootErrorWarnings = raw.warnings
					}

					return
				}

				if (raw.type === "ready") {
					if (interactive) {
						setState((prev) => (prev.ready ? prev : { ...prev, ready: raw }))
					} else if (!printedHeadlessReady) {
						printedHeadlessReady = true

						const workerLabel = workerCount === 1 ? "1 worker" : `${workerCount} workers`

						console.error(`[mailwoman] HTTP + OGC API listening on http://${raw.address}:${raw.port} (${workerLabel})`)
						console.error(`[mailwoman] Endpoints: ${raw.routes.join(", ")}`)

						for (const warning of raw.warnings) {
							console.error(`[mailwoman] Warning: ${warning}`)
						}

						for (const line of raw.bannerLines) {
							console.error(line)
						}
					}
				}
			})
		}

		for (let i = 0; i < workerCount; i++) {
			attachWorker(cluster.fork())
		}

		cluster.on("listening", (worker) => {
			// One notice per server, from the primary, the first time a worker binds.
			// The launcher prints its own notice at exit.
			// A daemon needs the notice when a worker binds.
			if (!anyListened) {
				void resolveEngineStamp().then((stamp) => {
					const lines = formatLicenseNotice(stamp)

					if (!lines) return

					if (interactive) {
						setState((prev) => ({ ...prev, licenseLines: lines }))
					} else {
						for (const line of lines) {
							console.error(line)
						}
					}
				})
			}

			anyListened = true
			listened.add(worker.id)
		})

		cluster.on("exit", (worker, code, signal) => {
			liveWorkerCount--

			const now = Date.now()

			respawns = respawns.filter((at) => now - at < WORKER_RESPAWN_WINDOW_MS)

			const workerListened = listened.delete(worker.id)

			const action = primaryActionAfterWorkerExit({
				liveWorkers: liveWorkerCount,
				anyListened,
				shuttingDown,
				workerListened,
				recentRespawns: respawns.length,
			})

			if (workerListened && !shuttingDown) {
				const reason = signal ? `signal ${signal}` : `exit code ${code}`

				lifecycleLogger.warn(`Worker ${worker.process.pid} exited (${reason})`)
			}

			// A serving worker that isn't replaced has reached the bound, and the operator needs the reason.
			if (workerListened && !shuttingDown && !action?.respawn) {
				lifecycleLogger.error(
					`Worker ${worker.process.pid} was not replaced after ${WORKER_RESPAWN_LIMIT} replacements ` +
						`in ${WORKER_RESPAWN_WINDOW_MS / 1000}s`
				)
			}

			if (!action) return

			if (!action.respawn) {
				const failureMessage = !anyListened && bootErrorMessage ? bootErrorMessage : `serve: ${action.reason}`
				const failureWarnings = !anyListened ? bootErrorWarnings : []

				if (interactive) {
					setState((prev) => ({
						...prev,
						bootFailure: { message: failureMessage, warnings: failureWarnings },
					}))

					process.exitCode = action.code
					// Flush the final Ink frame before unmounting so no spinner frame follows the error.
					setImmediate(() => exit())

					return
				}

				for (const warning of failureWarnings) {
					console.error(`Warning: ${warning}`)
				}

				console.error(failureMessage)

				process.exit(action.code)
			}

			const replacement = cluster.fork()

			respawns.push(now)

			liveWorkerCount++

			attachWorker(replacement)
			lifecycleLogger.info(`Forked replacement worker ${replacement.process.pid}`)
		})

		// Graceful shutdown: a term/INT delivered to the primary pid (docker stop, systemctl stop)
		// never reaches worker JS handlers — Node's cluster teardown bypasses them.
		// Forward the signal explicitly so each worker's serveNode drain runs, then exit
		// once they're gone (bounded, so a hung worker must not wedge the shutdown).
		const forward = (signal: NodeJS.Signals) => {
			shuttingDown = true

			const alive = Object.values(cluster.workers ?? {}).filter(isPresent)

			if (!alive.length) {
				process.exit(0)
			}

			let remaining = alive.length

			for (const worker of alive) {
				// oxlint-disable-next-line no-loop-func -- the binding is per-iteration (for-of/for-await) and the batch is awaited before the next
				worker.once("exit", () => {
					remaining--

					if (remaining === 0) {
						process.exit(0)
					}
				})

				worker.process.kill(signal)
			}

			setTimeout(() => {
				// A wedged worker must not survive the primary holding the port.
				for (const worker of alive) {
					if (!worker.isDead()) {
						worker.process.kill("SIGKILL")
					}
				}

				process.exit(0)
			}, 10_000).unref()
		}

		process.once("SIGINT", () => forward("SIGINT"))
		process.once("SIGTERM", () => forward("SIGTERM"))

		const handleSIGHUP = () => {
			if (shuttingDown) return

			lifecycleLogger.info("Received SIGHUP; reloading data across workers")

			void reloadController.broadcastReload().then((errors) => {
				if (errors.length) {
					lifecycleLogger.error(`SIGHUP reload reported errors: ${errors.join("; ")}`)
				} else {
					lifecycleLogger.info("SIGHUP reload completed")
				}
			})
		}

		process.on("SIGHUP", handleSIGHUP)

		return () => {
			process.off("SIGHUP", handleSIGHUP)
			unsubscribeLogs?.()
		}
	}, [exit, interactive, workerCount])

	if (!interactive) return null

	if (state.bootFailure) {
		return (
			<Box flexDirection="column">
				{state.bootFailure.warnings.map((warning, index) => (
					<Text key={`boot-warn-${index}`} color="yellow">
						Warning: {warning}
					</Text>
				))}
				<Text>{state.bootFailure.message}</Text>
			</Box>
		)
	}

	const entries = Object.values(state.workerPhases)
	const listeningCount = entries.filter((entry) => entry.phase === "listening").length
	const liveCount = entries.filter((entry) => entry.phase !== "exited" && entry.phase !== "error").length
	const targetLabel = `${host}:${port}`

	return (
		<Box flexDirection="column" paddingY={0}>
			{state.ready ? (
				<StatusMessage variant="success">
					<Text bold>
						Mailwoman API listening on http://{state.ready.address}:{state.ready.port}
					</Text>
				</StatusMessage>
			) : (
				<Spinner
					label={`Starting Mailwoman API on http://${targetLabel} (${listeningCount}/${workerCount} workers ready)…`}
				/>
			)}

			<Box flexDirection="column" marginLeft={2}>
				<Text color="gray">
					Workers: {listeningCount}/{workerCount} listening (manager PID {process.pid}, {liveCount} live)
				</Text>
				{state.ready ? <Text color="gray">Endpoints: {state.ready.routes.join("  ")}</Text> : null}
				{state.ready?.warnings.map((warning, index) => (
					<Text key={`warn-${index}`} color="yellow">
						Warning: {warning}
					</Text>
				))}
				{state.ready?.bannerLines.map((line, index) => (
					<Text key={`banner-${index}`} color="gray">
						{line.trimStart()}
					</Text>
				))}
			</Box>

			{state.events.length ? (
				<Box flexDirection="column" marginTop={1} marginLeft={2}>
					{state.events.map((event) => (
						<Text
							key={`event-${event.id}`}
							color={
								event.level === "error" || event.level === "fatal" ? "red" : event.level === "warn" ? "yellow" : "gray"
							}
						>
							{event.msg}
						</Text>
					))}
				</Box>
			) : null}

			{state.licenseLines ? (
				<Box flexDirection="column" marginTop={1}>
					{state.licenseLines.map((line, index) => (
						<Text key={`license-${index}`} color="gray">
							{line}
						</Text>
					))}
				</Box>
			) : null}
		</Box>
	)
}

const ChildThread: CommandComponent<typeof spec> = ({
	options: { port, host, baseUrl, poiDB, tilesDir, serveItems, cors, enable, profile, reloadToken },
}) => {
	useEffect(() => {
		let handle: AsyncDisposable | null = null
		let disposed = false

		void (async () => {
			const {
				api: { createMailwomanAPI, MAILWOMAN_API_DOC_INFO, parseAPIProfile, parseCapabilityList },
				apiKit: { serveNode },
				env: { $private, $public },
				apiEngine: { createCapabilityEngine },
			} = await allKeyed({
				api: import("@mailwoman/api"),
				apiKit: import("@mailwoman/api-kit"),
				env: import("#env"),
				apiEngine: import("#engine/api"),
			})

			let capabilities: ReadonlySet<APICapability> | null = null
			let parsedProfile: APIProfile | null = null

			try {
				if (enable != null) {
					capabilities = parseCapabilityList(enable)
				}

				if (profile != null) {
					parsedProfile = parseAPIProfile(profile)
				}
			} catch (error) {
				const message = error instanceof Error ? error.message : String(error)

				if (cluster.worker) {
					cluster.worker.send({ type: "boot-error", message, warnings: [] } satisfies WorkerBootErrorMessage)
				} else {
					console.error(message)
				}

				process.exit(1)
			}

			let serveEngine: Awaited<ReturnType<typeof createCapabilityEngine>>

			try {
				serveEngine = await createCapabilityEngine({
					serveItems,
					...(poiDB ? { poiDB } : {}),
					...(tilesDir ? { tilesDir } : {}),
					...(capabilities ? { capabilities } : {}),
					...(parsedProfile ? { profile: parsedProfile } : {}),
				})
			} catch (error) {
				const message = error instanceof Error ? error.message : String(error)

				if (cluster.worker) {
					cluster.worker.send({ type: "boot-error", message, warnings: [] } satisfies WorkerBootErrorMessage)
				} else {
					console.error(message)
				}

				process.exit(1)
			}

			const { preflight } = serveEngine

			// A reload in any worker reloads every worker, and SIGHUP on the primary broadcasts to every worker.
			const reloadHandler = serveEngine.engine.reload
				? clusterReload(serveEngine.engine.reload)
				: clusterReload(async () => ({ reloaded: true, versions: null }))

			const configuredReloadToken = (reloadToken ?? $private.MAILWOMAN_RELOAD_TOKEN)?.trim() || null

			const engine =
				configuredReloadToken != null && serveEngine.engine.reload
					? { ...serveEngine.engine, reload: reloadHandler }
					: { ...serveEngine.engine, reload: undefined }

			if (!preflight.ok) {
				if (cluster.worker) {
					cluster.worker.send({
						type: "boot-error",
						message: preflight.message,
						warnings: [...serveEngine.warnings],
					} satisfies WorkerBootErrorMessage)
				} else {
					for (const warning of serveEngine.warnings) {
						console.error(`Warning: ${warning}`)
					}

					console.error(preflight.message)
				}

				process.exit(1)
			}

			// 2 MiB body cap (accommodates a full /batch up to MAILWOMAN_BATCH_MAX addresses)
			// is createMailwomanAPI's own default — inherited from the express
			// server's `express.json({ limit: "2mb" })`.
			const engineStamp = await resolveEngineStamp()

			const redactLogs = $public.MAILWOMAN_LOG_REDACT === "1" || $public.MAILWOMAN_LOG_REDACT === "true"

			const app = createMailwomanAPI(engine, {
				batchMax: Math.max(1, $public.MAILWOMAN_BATCH_MAX),
				cors,
				engine: engineStamp.stamp,
				docInfo: MAILWOMAN_API_DOC_INFO,
				dataPolicy: $public.MAILWOMAN_DATA_POLICY ?? null,
				enableReload: configuredReloadToken != null,
				reloadToken: configuredReloadToken,
				...(serveEngine.capabilities ? { capabilities: serveEngine.capabilities } : {}),
				...(redactLogs ? { osmProtection: { enumeration: { redact: true } } } : {}),
				...(serveEngine.tiles
					? {
							tiles: {
								provider: serveEngine.tiles,
								...(baseUrl ? { baseURL: baseUrl } : {}),
							},
						}
					: {}),
				...(serveEngine.ogc
					? {
							ogc: {
								engine: serveEngine.ogc.engine,
								...(baseUrl ? { baseURL: baseUrl } : {}),
								serveItems: serveEngine.ogc.serveItems,
							},
						}
					: {}),
			})

			const capOn = (cap: APICapability) => serveEngine.capabilities === null || serveEngine.capabilities.has(cap)

			const routes = [
				...(capOn("geocode") && serveEngine.engine.geocode ? ["/geocode", "/standardize", "/batch"] : []),
				...(capOn("parse") && serveEngine.engine.parse ? ["/parse"] : []),
				...(capOn("format") ? ["/format"] : []),
				...(capOn("reverse") && serveEngine.engine.reverse ? ["/reverse"] : []),
				...(capOn("tiles") && serveEngine.tiles ? ["/tiles", "/tileMatrixSets"] : []),
				...(capOn("ogc") && serveEngine.ogc ? ["/search", "/collections", "/dggs"] : []),
				"/health",
				"/ready",
			]

			const server = await serveNode({
				fetch: app.fetch,
				port,
				hostname: host,
				// The primary prints the bound address once (differing from `--port` when `--port` is 0).
				onListen: (info) => {
					const message: WorkerReadyMessage = {
						type: "ready",
						address: info.address,
						port: info.port,
						routes,
						bannerLines: serveEngine.ogc ? [...serveEngine.ogc.bannerLines] : [],
						warnings: [...serveEngine.warnings],
					}

					if (cluster.worker) {
						cluster.worker.send(message)
					} else {
						console.error(`[mailwoman] HTTP + OGC API listening on http://${info.address}:${info.port}`)
					}
				},
			})

			// The listener drains its connections before the engine closes the sessions they read.
			const closeAll = async () => {
				await server[Symbol.asyncDispose]()
				await serveEngine[Symbol.asyncDispose]()
			}

			if (disposed) {
				await closeAll()

				return
			}

			handle = { [Symbol.asyncDispose]: closeAll }

			// Duplicate signal deliveries (group signal + primary forward) must be no-ops — the drain runs once.
			let draining = false

			const shutdown = () => {
				if (draining) return
				draining = true

				void closeAll().finally(() => process.exit(0))
			}

			const handleStandaloneSIGHUP = () => {
				if (draining || cluster.worker) return

				void serveEngine.engine.reload?.()
			}

			process.on("SIGINT", shutdown)
			process.on("SIGTERM", shutdown)
			process.on("SIGHUP", handleStandaloneSIGHUP)
		})()

		return () => {
			disposed = true
			void handle?.[Symbol.asyncDispose]()
		}
	}, [baseUrl, cors, enable, host, poiDB, port, profile, reloadToken, serveItems, tilesDir])

	return null
}

const ParseCommand = cluster.isPrimary ? ClusterManager : ChildThread

export default ParseCommand
