// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * A misconfigured environment answers 503 for every request rather than letting
 * one route work while another mints.
 */

import type { ExportedHandler } from "@cloudflare/workers-types"
import { stringifyJSON } from "@mailwoman/core/values/json"
import { ConsoleLogger } from "@mailwoman/logger"

import { type AppDependencies, createLicenseWorkerApp } from "#app"
import { cloudflareEmailProvider } from "#email/cloudflare"
import { resendProvider } from "#email/resend"
import { type LicenseWorkerBindings, type LicenseWorkerEnv, readEnv } from "#env"
import { openLedger } from "#ledger/client"
import { reconcileLedger } from "#reconcile"
import type { SigningStatusReport } from "#routes/health"
import { type SigningSelfTest, signingSelfTest } from "#signing"
import { stripeClient } from "#stripe/client"

const MISCONFIGURED = stringifyJSON({ error: "worker misconfigured" })

/**
 * How far back each reconciliation pass lists paid invoices by creation time:
 * a week against a six-hour cron, so one failed pass costs no coverage.
 */
const RECONCILE_WINDOW_SECONDS = 7 * 24 * 3600

interface IsolateState {
	deps: AppDependencies
	selfTest: Promise<SigningSelfTest>
}

let isolate: IsolateState | null = null

function isolateState(env: LicenseWorkerEnv): IsolateState {
	if (isolate) return isolate

	let signing: SigningStatusReport = "unchecked"

	const selfTest = signingSelfTest(env).then((result) => {
		signing = result.status

		if (result.status === "ok") {
			ConsoleLogger.prefix("license-worker").info(`signing self-test: ok, trusted by the ${result.trust}`)
		} else {
			ConsoleLogger.prefix("license-worker").error(`signing self-test: ${result.reason}`)
		}

		return result
	})

	isolate = {
		selfTest,
		deps: {
			signingStatus: () => signing,
			ledger: openLedger(env.LICENSE_LEDGER),
			email: env.EMAIL_SENDER ? cloudflareEmailProvider(env, env.EMAIL_SENDER) : resendProvider(env),
		},
	}

	return isolate
}

function misconfigured(): Response {
	return new Response(MISCONFIGURED, {
		status: 503,
		headers: { "content-type": "application/json", "cache-control": "no-store" },
	})
}

const handler: ExportedHandler<LicenseWorkerBindings> = {
	async fetch(request, bindings) {
		let env: LicenseWorkerEnv

		try {
			env = readEnv(bindings)
		} catch {
			return misconfigured()
		}

		const state = isolateState(env)

		// The first request in an isolate waits for the self-test so `/v1` never answers from an unchecked key.
		await state.selfTest

		return createLicenseWorkerApp(env, state.deps).fetch(request)
	},

	async scheduled(_controller, bindings, ctx) {
		const env = readEnv(bindings)
		const state = isolateState(env)
		const selfTest = await state.selfTest

		// A worker that would refuse to mint over http refuses to mint on a schedule too.
		if (selfTest.status !== "ok") {
			ConsoleLogger.prefix("license-worker").error(stringifyJSON({ reconcile: "skipped", reason: selfTest.reason }))

			return
		}

		ctx.waitUntil(
			reconcileLedger(
				env,
				{ stripe: stripeClient(env), ledger: state.deps.ledger, email: state.deps.email },
				{ sinceSeconds: RECONCILE_WINDOW_SECONDS }
			).then((report) => ConsoleLogger.prefix("license-worker").info(stringifyJSON({ reconcile: report })))
		)
	},
}

export default handler
