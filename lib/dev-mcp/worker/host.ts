// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * The shim's half of the worker protocol: fork, handshake, call correlation, restart and crash policy,
 * importing Node builtins only so the never-stale shim can load it apart from `worker.ts`.
 */

import { type ChildProcess, forkProcess, type ProcessProgress } from "@mailwoman/core/scripting/process"
import { once } from "@mailwoman/core/utils/events"
import { stringifyJSON } from "@mailwoman/core/values/json"
import type { PathBuilderLike } from "path-ts"

/**
 * A tool the worker advertises in its handshake: name, description and JSON-schema-shaped input.
 */
export interface WorkerToolMeta {
	name: string
	description: string
	inputSchema: Record<string, unknown>
}

interface ReadyMessage {
	type: "ready"
	pid: number
	bootFingerprint: string
	tools: WorkerToolMeta[]
}

interface ResultMessage {
	type: "result"
	id: number
	ok: boolean
	value?: unknown
	error?: string
}

interface ProgressMessage {
	type: "progress"
	id: number
	step: ProcessProgress
}

type WorkerMessage = ReadyMessage | ProgressMessage | ResultMessage

interface PendingCall {
	resolve: (value: unknown) => void
	reject: (error: Error) => void
	onProgress?: (step: ProcessProgress) => void
}

/**
 * Options for {@link WorkerHost}, chiefly where the worker entry module lives.
 */
export interface WorkerHostOptions {
	/**
	 * Absolute path to the worker entry module.
	 *
	 * A parameter rather than a constant so the crash/restart implementation is testable
	 * against a stub child that can be told to hang, crash, or answer garbage.
	 */
	workerPath: PathBuilderLike
	workerArgs: readonly PathBuilderLike[]
	/**
	 * Directory the forked worker runs in.
	 *
	 * Pass the repository root so `@mailwoman/core/env` finds `<repoRoot>/.env`
	 * (`MAILWOMAN_DATA_ROOT`) on boot and across every restart regardless of the MCP client's cwd.
	 */
	cwd?: PathBuilderLike
	/**
	 * Milliseconds to wait for the handshake before declaring a boot failure.
	 *
	 * The worker imports the whole mailwoman graph during boot.
	 * Boot takes seconds rather than milliseconds.
	 */
	handshakeTimeoutMs?: number
	/**
	 * Where the child's stdout/stderr are drained.
	 *
	 * On the shim, stdout contains the MCP channel.
	 *
	 * @defaultValue the host process's stderr.
	 */
	log?: NodeJS.WritableStream
}

const DEFAULT_HANDSHAKE_TIMEOUT_MS = 60_000

/**
 * Unexpected exits inside {@link CRASH_WINDOW_MS} before the host refuses to respawn on its own.
 */
const CRASH_LIMIT = 3
const CRASH_WINDOW_MS = 60_000

/**
 * How long a sigterm'd child gets to run its cleanup handler before sigkill.
 *
 * Generous because the worker's teardown closes SQLite handles and cancels spawned jobs.
 */
const TERM_GRACE_MS = 5000

/**
 * An ID for a job the restart killed, so the caller can relaunch it.
 *
 * The command is read from the worker before the kill, because afterwards the registry is gone
 * with the module graph and the loss is indistinguishable from a job id that never existed.
 */
export interface KilledJob {
	job_id: string
	label: string
	elapsed_s: number
	command: string
}

/**
 * What a restart reports: both boot fingerprints, whether the tool list changed
 * and which calls and jobs died with the old worker.
 */
export interface RestartReport {
	previous_pid: number | null
	previous_boot_fingerprint: string | null
	new_pid: number
	new_boot_fingerprint: string
	tools_changed: boolean
	aborted_calls: number
	/**
	 * Empty when the worker held no running job.
	 *
	 * A failure to ask is reported in {@link killed_jobs_note} rather than as an empty list,
	 * because "no job was running" and "I couldn't find out" are different facts.
	 */
	killed_jobs: KilledJob[]
	killed_jobs_note: string | null
}

/**
 * Fork and supervise the worker process, correlating calls and restarting it when the source changes.
 */
export class WorkerHost implements AsyncDisposable {
	readonly #options: Required<Pick<WorkerHostOptions, "workerPath" | "workerArgs" | "handshakeTimeoutMs">> & {
		cwd?: PathBuilderLike
		log: NodeJS.WritableStream
	}
	#child: ChildProcess | null = null
	#ready: ReadyMessage | null = null
	#nextID = 1
	readonly #pending = new Map<number, PendingCall>()
	#crashTimes: number[] = []
	#degraded: string | null = null
	#stderrTail = ""
	/**
	 * True while {@link restart} or disposal intentionally kills the child,
	 * so the exit handler can tell an ordered death from a crash.
	 */
	#expectingExit = false
	/**
	 * The start in progress, from the fork to the ready message.
	 *
	 * Every start shares it.
	 * If the worker exits before its ready message, the caller waiting for it receives the start failure.
	 *
	 * The exit handler starts a replacement only after a worker has become ready.
	 */
	#starting: Promise<void> | null = null

	constructor(options: WorkerHostOptions) {
		this.#options = {
			workerPath: options.workerPath,
			workerArgs: options.workerArgs,
			cwd: options.cwd,
			handshakeTimeoutMs: options.handshakeTimeoutMs ?? DEFAULT_HANDSHAKE_TIMEOUT_MS,
			log: options.log ?? process.stderr,
		}
	}

	get tools(): WorkerToolMeta[] {
		return this.#ready?.tools ?? []
	}

	get bootFingerprint(): string | null {
		return this.#ready?.bootFingerprint ?? null
	}

	get pid(): number | null {
		return this.#ready?.pid ?? null
	}

	get degradedReason(): string | null {
		return this.#degraded
	}

	/**
	 * Forks the worker and resolves once it reports ready.
	 * A call made while a start is in progress joins that start.
	 */
	start(): Promise<void> {
		this.#starting ??= this.#spawn().finally(() => {
			this.#starting = null
		})

		return this.#starting
	}

	async #spawn(): Promise<void> {
		const child = forkProcess(this.#options.workerPath, this.#options.workerArgs, {
			stdio: ["ignore", "pipe", "pipe", "ipc"],
			// A clean argv: inherited inspector/debug flags would collide on ports across respawns.
			execArgv: [],
			...(this.#options.cwd ? { cwd: this.#options.cwd } : {}),
		})

		child.stdout?.on("data", (chunk: Buffer) => this.#options.log.write(chunk))

		child.stderr?.on("data", (chunk: Buffer) => {
			this.#options.log.write(chunk)
			this.#stderrTail = (this.#stderrTail + chunk.toString()).slice(-4096)
		})

		child.on("message", (message: WorkerMessage) => this.#onMessage(message))
		child.on("exit", (code, signal) => this.#onExit(child, code, signal))

		this.#child = child

		const ready = new Promise<ReadyMessage>((resolve, reject) => {
			const timer = setTimeout(
				() => reject(new Error(`worker handshake timed out after ${this.#options.handshakeTimeoutMs}ms`)),
				this.#options.handshakeTimeoutMs
			)

			const onMessage = (message: WorkerMessage): void => {
				if (message.type === "ready") {
					clearTimeout(timer)
					child.off("message", onMessage)
					resolve(message)
				}
			}

			child.on("message", onMessage)

			child.once("exit", (code) => {
				clearTimeout(timer)
				reject(new Error(`worker exited during handshake (code ${code}). Last stderr:\n${this.#stderrTail}`))
			})
		})

		child.send({ type: "handshake" })
		this.#ready = await ready
	}

	/**
	 * Run a tool in the worker.
	 *
	 * With `onProgress`, the worker reports the call's progress steps to it.
	 */
	async call(
		name: string,
		args: Record<string, unknown>,
		onProgress?: (step: ProcessProgress) => void
	): Promise<unknown> {
		// A call made during a start waits for the ready message.
		// A start that fails leaves the checks below to report it.
		if (this.#starting) {
			await this.#starting.catch(() => {})
		}

		if (this.#degraded) {
			throw new Error(
				`The worker is DEGRADED (${this.#degraded}). Call mwdev_restart to respawn it deliberately; the host ` +
					"stopped auto-respawning after repeated crashes rather than burn engine boots in a loop."
			)
		}

		const child = this.#child

		if (!child || !child.connected || !this.#ready) {
			throw new Error("The worker is not running. Call mwdev_restart.")
		}

		const id = this.#nextID++

		return new Promise((resolve, reject) => {
			this.#pending.set(id, { resolve, reject, ...(onProgress ? { onProgress } : {}) })
			child.send({ type: "call", id, name, args, progress: Boolean(onProgress) })
		})
	}

	/**
	 * Kill the child and fork a fresh one, so the running server picks up edited
	 * source through a fresh ES module graph.
	 */
	async restart(): Promise<RestartReport> {
		const previousPID = this.pid
		const previousFingerprint = this.bootFingerprint
		// The full metas rather than the names, because a restart that adds a parameter
		// changes what a client may send and a name-only compare would suppress the
		// tools/list_changed it needs to drop its stale schema.
		const previousTools = stringifyJSON(this.tools)
		// Asked before the kill, while there's still a registry to ask, since
		// after the kill the id resolves to no job.
		const { jobs: killedJobs, note: killedJobsNote } = await this.#runningJobs()

		const aborted = this.#rejectPending(
			new Error("The worker was restarted; this call died with the old module graph. Re-run it.")
		)

		await this.#stopChild()
		this.#degraded = null
		this.#crashTimes = []
		this.#ready = null

		await this.start()

		return {
			previous_pid: previousPID,
			previous_boot_fingerprint: previousFingerprint,
			new_pid: this.pid!,
			new_boot_fingerprint: this.bootFingerprint!,
			tools_changed: stringifyJSON(this.tools) !== previousTools,
			aborted_calls: aborted,
			killed_jobs: killedJobs,
			killed_jobs_note: killedJobsNote,
		}
	}

	/**
	 * The jobs the worker is running right now, for the restart to name before it kills them.
	 *
	 * Every failure answers with a note rather than an empty list, because reporting a worker
	 * that cannot be asked as "no jobs were running" would make a relaunch look unnecessary.
	 */
	async #runningJobs(): Promise<{ jobs: KilledJob[]; note: string | null }> {
		if (!this.#child?.connected) return { jobs: [], note: "the worker was not running, so its jobs could not be read" }

		if (this.#degraded) {
			return { jobs: [], note: `the worker was degraded (${this.#degraded}), so its jobs could not be read` }
		}

		try {
			// Structural rather than imported: the host survives a worker holding a tree too broken
			// to boot, so it reads the worker's answer as data and never shares a module with it.
			const answer = (await this.call("mwdev_job", { action: "list" })) as {
				jobs?: Array<{ job_id: string; label: string; state: string; elapsed_s: number; command: string }>
			}

			return {
				jobs: (answer.jobs ?? [])
					.filter((job) => job.state === "running")
					.map((job) => ({
						job_id: job.job_id,
						label: job.label,
						elapsed_s: job.elapsed_s,
						command: job.command,
					})),
				note: null,
			}
		} catch (error) {
			return { jobs: [], note: `the job list could not be read: ${error instanceof Error ? error.message : error}` }
		}
	}

	/**
	 * End the worker at scope exit: reject every in-flight call, then stop the child.
	 */
	async [Symbol.asyncDispose](): Promise<void> {
		this.#rejectPending(new Error("The server is shutting down."))
		await this.#stopChild()
	}

	#onMessage(message: WorkerMessage): void {
		if (message.type === "ready") return

		const pending = this.#pending.get(message.id)

		if (!pending) return

		if (message.type === "progress") {
			pending.onProgress?.(message.step)

			return
		}

		this.#pending.delete(message.id)

		if (message.ok) {
			pending.resolve(message.value)
		} else {
			pending.reject(new Error(message.error ?? "worker returned an unlabeled failure"))
		}
	}

	#onExit(child: ChildProcess, code: number | null, signal: string | null): void {
		// A child the host no longer tracks has been replaced, so its exit leaves the current worker's state as it is.
		if (this.#expectingExit || child !== this.#child) return

		this.#rejectPending(
			new Error(`The worker died mid-call (code ${code}, signal ${signal}). Last stderr:\n${this.#stderrTail}`)
		)

		const now = Date.now()

		this.#crashTimes = [...this.#crashTimes.filter((t) => now - t < CRASH_WINDOW_MS), now]
		this.#ready = null
		this.#child = null

		// An exit before ready fails the start in progress, and that start's caller handles it.
		if (this.#starting) return

		if (this.#crashTimes.length >= CRASH_LIMIT) {
			this.#degraded = `${this.#crashTimes.length} unexpected exits within ${CRASH_WINDOW_MS / 1000}s; last stderr tail:\n${this.#stderrTail}`

			return
		}

		// One immediate respawn, because a lazily-booted worker is cheap to bring back
		// and a transient OOM kill during a heavy board run shouldn't take the whole surface down.
		void this.start().catch((error: unknown) => {
			this.#degraded = `respawn failed: ${error instanceof Error ? error.message : String(error)}`
		})
	}

	async #stopChild(): Promise<void> {
		const child = this.#child

		if (!child) return

		this.#expectingExit = true

		try {
			if (child.connected) {
				child.kill("SIGTERM")
			}

			const grace = setTimeout(() => child.kill("SIGKILL"), TERM_GRACE_MS)

			if (child.exitCode === null && !child.signalCode) {
				await once(child, "exit")
			}

			clearTimeout(grace)
		} finally {
			this.#expectingExit = false
			this.#child = null
		}
	}

	#rejectPending(error: Error): number {
		const count = this.#pending.size

		for (const { reject } of this.#pending.values()) {
			reject(error)
		}

		this.#pending.clear()

		return count
	}
}
