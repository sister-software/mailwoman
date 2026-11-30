// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * `mwops check`'s library half: run a registered check, waiting for the host first
 * when the check is heavy, and run the direct-push preflight set.
 */

import { acquireHost, describeHolder, type HostAcquisition, HostLoad, type HostServices } from "#check-kit/host"
import { type CheckCommand, findCheckCommand } from "#check-kit/registry"
import { type CheckRun, runCheck, type RunCheckOptions } from "#check-kit/runner"
import { computeLocalCIScope, type LocalCIScopeResult } from "#repo-health/actions-output"

/**
 * The exit status `mwops check` returns when the host lock wait expired and the check never started.
 *
 * It is `EX_TEMPFAIL` from `sysexits.h`, which no wrapped script returns.
 */
export const HOST_BUSY_EXIT = 75

/**
 * A registered check's result: its run, or why it never started, with what it waited for.
 */
export interface CheckResult {
	check: string
	ran: boolean
	/**
	 * The host wait of a heavy check, or `null` for a check that takes no lock.
	 */
	host: Omit<HostAcquisition, "lock"> | null
	run: CheckRun | null
	/**
	 * The status `mwops check` exits with: the check's own, or {@link HOST_BUSY_EXIT}.
	 */
	exitCode: number
	summary: string
}

/**
 * Options for {@link runRegisteredCheck}.
 */
export interface RegisteredCheckOptions extends Omit<RunCheckOptions, "paths"> {
	maxWaitMs: number
	noWait: boolean
	/**
	 * Run without taking the host lock, because the caller already holds it.
	 */
	hostHeld?: boolean
	host?: HostServices
}

/**
 * One line that states the exit status and what the parser read.
 */
function summarizeRun(run: CheckRun): string {
	const status = run.exitCode === null ? `killed by ${run.signal}` : `exit ${run.exitCode}`
	const { parsed } = run

	if (!parsed.parsed) return `${run.check}: ${status}; output unparsed: ${parsed.reason}`

	const parts = [`${parsed.errors} error(s)`, `${parsed.warnings} warning(s)`]

	if (parsed.totals) {
		const { files, tests } = parsed.totals

		parts.unshift(
			`files ${files.passed} passed, ${files.failed} failed, ${files.skipped} skipped of ${files.total}`,
			`tests ${tests.passed} passed, ${tests.failed} failed, ${tests.skipped} skipped of ${tests.total}`
		)
	}

	if (parsed.failingChecks.length) {
		parts.push(`failing: ${parsed.failingChecks.join(", ")}`)
	}

	return `${run.check}: ${status}; ${parts.join("; ")}`
}

function exitCodeOf(run: CheckRun): number {
	if (typeof run.exitCode === "number") return run.exitCode

	// A signal ended the command, so it can't have passed.
	return 1
}

/**
 * Run a check, waiting for the host lock when it is heavy.
 */
export async function runRegisteredCheck(
	check: CheckCommand,
	paths: readonly string[],
	options: RegisteredCheckOptions
): Promise<CheckResult> {
	if (check.hostLoad === HostLoad.Light || options.hostHeld) {
		const run = await runCheck(check, { ...options, paths })

		return { check: check.name, ran: true, host: null, run, exitCode: exitCodeOf(run), summary: summarizeRun(run) }
	}

	const acquired = await acquireHost(
		{ check: check.name, checkout: options.checkout, paths },
		options.maxWaitMs,
		options.noWait,
		options.host
	)

	const { lock, ...host } = acquired

	if (!lock) {
		const holder = host.lockWait.holder ? describeHolder(host.lockWait.holder) : "an owner whose record is unreadable"

		const bound = options.noWait
			? "--no-wait was given"
			: `the ${Math.round(options.maxWaitMs / 60_000)}-minute bound expired`

		return {
			check: check.name,
			ran: false,
			host,
			run: null,
			exitCode: HOST_BUSY_EXIT,
			summary: `${check.name}: not run; ${bound} while ${holder} held the host lock`,
		}
	}

	await using _lock = lock

	const run = await runCheck(check, { ...options, paths })

	return { check: check.name, ran: true, host, run, exitCode: exitCodeOf(run), summary: summarizeRun(run) }
}

/**
 * Human lines for a result: the summary, the failing tests or checks, then the log path.
 */
export function renderCheckResult(result: CheckResult): string[] {
	const lines = [result.summary]

	for (const message of result.host?.lockWait.staleReleased ?? []) {
		lines.push(`  ${message}`)
	}

	const run = result.run

	if (!run) return lines

	for (const test of run.parsed.failingTests) {
		lines.push(`  FAIL ${test.file}${test.name ? ` > ${test.name}` : ""}`)

		if (test.firstErrorLine) {
			lines.push(`       ${test.firstErrorLine}`)
		}
	}

	if (!run.parsed.failingTests.length) {
		for (const line of run.parsed.errorLines) {
			lines.push(`  ${line}`)
		}
	}

	lines.push(`log: ${run.logPath}`)

	return lines
}

/**
 * Human lines for a preflight result: scope, per-check exit statuses, failure details, and omissions.
 */
export function renderPreflightResult(result: PreflightResult): string[] {
	if (!result.results.length) {
		return ["preflight: not run; the host lock wait expired"]
	}

	const lines: string[] = []

	if (result.scope) {
		const mode = result.scope.full
			? "full"
			: `scoped (${result.scope.changedCount} changed, ${result.scope.fastFiles} fast, ${result.scope.slowFiles} slow)`

		lines.push(`scope: ${mode} against ${result.scope.base ?? "no base ref"}`)
	}

	for (const line of result.lines) {
		lines.push(`${line.commandLine}: exit ${line.exitCode}`)
	}

	for (const entry of result.results) {
		for (const detail of renderCheckResult(entry).slice(1)) {
			lines.push(`  ${detail}`)
		}
	}

	for (const note of result.omitted) {
		lines.push(`not run: ${note}`)
	}

	return lines
}

/**
 * One preflight command's line: the command and its exit status, as a push commit message states it.
 */
interface PreflightLine {
	check: string
	commandLine: string
	exitCode: number
	summary: string
	logPath: string | null
}

/**
 * Scope summary attached to a {@link PreflightResult}.
 */
interface PreflightScope {
	base: string | null
	full: boolean
	changedCount: number
	fastFiles: number
	slowFiles: number
}

/**
 * The preflight set's result.
 */
export interface PreflightResult {
	passed: boolean
	host: Omit<HostAcquisition, "lock"> | null
	scope: PreflightScope | null
	results: CheckResult[]
	lines: PreflightLine[]
	/**
	 * What the set leaves out, stated so a reader doesn't take the set for the whole instruction.
	 */
	omitted: string[]
}

/**
 * Options for {@link runPreflight}.
 */
export interface PreflightOptions extends Omit<RegisteredCheckOptions, "hostHeld" | "argsOverride"> {
	/**
	 * Run the unscoped fast suite even when the local diff is narrow.
	 */
	full?: boolean
	/**
	 * Base git ref for local diff scoping (defaults to `@{upstream}` or `origin/main`).
	 */
	baseRef?: string
	/**
	 * Override local scope computation for tests.
	 */
	computeScope?: (checkout: string, options: { baseRef?: string }) => Promise<LocalCIScopeResult>
	/**
	 * Override single-check execution for tests.
	 */
	executeCheck?: typeof runRegisteredCheck
}

const CURRENT_TREE_HEALTH_TEST = "lib/repo-health/checks/checks-on-current-tree.test.ts"

function formatPreflightCommand(check: CheckCommand, paths: readonly string[]): string {
	const base = `yarn ${check.args.join(" ")}`

	return paths.length ? `${base} (${paths.length} scoped file${paths.length === 1 ? "" : "s"})` : base
}

/**
 * Run the direct-push preflight set under one host lock.
 *
 * Scopes `fast-suite` and `slow-suite` to the local diff by default, runs the
 * light Vale prose checks concurrently, and skips duplicate `health-tree` runs
 * when `fast-suite` already covered `lib/repo-health`.
 */
export async function runPreflight(options: PreflightOptions): Promise<PreflightResult> {
	const acquired = await acquireHost(
		{ check: "preflight", checkout: options.checkout },
		options.maxWaitMs,
		options.noWait,
		options.host
	)

	const { lock, ...host } = acquired

	if (!lock) return { passed: false, host, scope: null, results: [], lines: [], omitted: [] }

	await using _lock = lock

	const execute = options.executeCheck ?? runRegisteredCheck
	const computeScope = options.computeScope ?? computeLocalCIScope
	const omitted: string[] = []
	let scopeSummary: PreflightScope | null = null
	let fastPaths: readonly string[] | null = []
	let slowPaths: readonly string[] | null = null
	let needsHealthTree = false

	if (options.full) {
		omitted.push("The full integration suite (run `mwops check slow-suite` or rely on CI for full-scope diffs).")
	} else {
		const local = await computeScope(options.checkout, { baseRef: options.baseRef })

		scopeSummary = {
			base: local.base,
			full: local.scope.full,
			changedCount: local.changed.length,
			fastFiles: local.scope.fastFiles.length,
			slowFiles: local.scope.slowFiles.length,
		}

		if (local.scope.full) {
			fastPaths = []
			slowPaths = null
			needsHealthTree = false
			omitted.push("The full integration suite (run `mwops check slow-suite` or rely on CI for full-scope diffs).")
		} else {
			fastPaths = local.scope.fastFiles.length ? local.scope.fastFiles : null
			slowPaths = local.scope.slowFiles.length ? local.scope.slowFiles : null
			needsHealthTree = !local.scope.fastFiles.includes(CURRENT_TREE_HEALTH_TEST)
		}
	}

	const results: CheckResult[] = []
	const lines: PreflightLine[] = []

	const record = (check: CheckCommand, paths: readonly string[], result: CheckResult): void => {
		results.push(result)

		lines.push({
			check: check.name,
			commandLine: formatPreflightCommand(check, paths),
			exitCode: result.exitCode,
			summary: result.summary,
			logPath: result.run?.logPath ?? null,
		})
	}

	const runOne = async (name: string, paths: readonly string[]): Promise<void> => {
		const check = findCheckCommand(name)!
		const result = await execute(check, paths, { ...options, hostHeld: true })

		record(check, paths, result)
	}

	if (fastPaths != null) {
		await runOne("fast-suite", fastPaths)
	}

	if (slowPaths != null) {
		await runOne("slow-suite", slowPaths)
	}

	const proseChecks = [findCheckCommand("prose-code")!, findCheckCommand("prose-vocab")!]

	const proseResults = await Promise.all(proseChecks.map((check) => execute(check, [], { ...options, hostHeld: true })))

	for (let index = 0; index < proseChecks.length; index += 1) {
		record(proseChecks[index]!, [], proseResults[index]!)
	}

	await runOne("health", [])

	if (needsHealthTree) {
		await runOne("health-tree", [])
	}

	return {
		passed: results.every((result) => result.exitCode === 0),
		host,
		scope: scopeSummary,
		results,
		lines,
		omitted,
	}
}
