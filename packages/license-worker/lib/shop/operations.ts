// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The shop's operations for `mwops shop <operation>`: the same interface as the
 *   release registry (an id, a declared effect, zod input and output, `run`),
 *   so the operator CLI is a view over this list the way it is over the other two.
 *
 *   `status` reads; `provision` writes to Stripe and, with `--apply`, to `shop/ids.json`,
 *   the one file that records what Stripe answered.
 *   The mode picks the key: `test` reads `MAILWOMAN_STRIPE_SECRET_KEY` and refuses anything but an
 *   `sk_test_` key; `live` reads `MAILWOMAN_STRIPE_LIVE_SECRET_KEY` and refuses anything but `sk_live_`.
 */

import { executeD1WithWrangler } from "@mailwoman/core/cloudflare"
import { readLocalJSONFile } from "@mailwoman/core/fs/readers"
import { writeLocalJSONFile } from "@mailwoman/core/fs/writers"
import { resolvePackagePath } from "@mailwoman/core/module/resolvers"
import { type Operation, type OperationContext, OperationEffect, operationDefiner } from "@mailwoman/core/scripting"
import { applyStep, type StateCarrier } from "@mailwoman/core/state-machine"
import { isIdentical } from "@mailwoman/core/values/identical"
import { ACTIVE_SHOP_PLANS, ACTIVE_SHOP_TIERS, SHOP_PLAN_CODES } from "@mailwoman/license/product/plans"
import Stripe from "stripe"
import { z } from "zod"

import { declarationMachine } from "#ledger/machines"
import { LicenseState } from "#ledger/schema"
import { declarationStateStatement } from "#shop/declaration-state"
import { $private } from "#shop/env"
import { type ShopIDsByMode, type ShopMode, withShopIDs } from "#shop/ids"
import { type ProvisionReport, ProvisionReportSchema, provisionShop } from "#shop/provision"
import { advanceRehearsal, startRehearsal } from "#shop/rehearse"
import { STRIPE_API_VERSION } from "#stripe/client"

const ShopModeSchema = z.enum(["test", "live"])

const DEFAULT_SITE_ORIGIN = "https://mailwoman.post"

const defineShopOperation = operationDefiner<OperationEffect, OperationContext>()

function stripeFor(mode: ShopMode): Stripe {
	const key = mode === "live" ? $private.MAILWOMAN_STRIPE_LIVE_SECRET_KEY : $private.MAILWOMAN_STRIPE_SECRET_KEY
	const expectedPrefix = mode === "live" ? "sk_live_" : "sk_test_"
	const variable = mode === "live" ? "MAILWOMAN_STRIPE_LIVE_SECRET_KEY" : "MAILWOMAN_STRIPE_SECRET_KEY"

	if (!key) throw new Error(`${variable} is not set`)

	if (!key.startsWith(expectedPrefix)) {
		throw new Error(`${variable} is not a ${expectedPrefix} key; the ${mode} mode refuses any other`)
	}

	return new Stripe(key, { apiVersion: STRIPE_API_VERSION, httpClient: Stripe.createFetchHttpClient() })
}

const ProvisionInputSchema = z.object({
	mode: ShopModeSchema,
	apply: z.boolean().optional(),
	"site-origin": z.string().optional(),
	"worker-origin": z.string().optional(),
})

/**
 * Write the ids Stripe returned into `ids.json`, the one file that names them.
 *
 * The webhook secret is never written.
 * It goes to `wrangler secret put`.
 */
async function recordShopIDs(mode: ShopMode, report: ProvisionReport): Promise<string | null> {
	const idsPath = resolvePackagePath("@mailwoman/license-worker", "lib", "shop", "ids.json")
	const current = await readLocalJSONFile<ShopIDsByMode>(idsPath)

	const next = withShopIDs(current, mode, {
		prices: Object.fromEntries(ACTIVE_SHOP_PLANS.flatMap((plan) => entryOf(plan.code, report.prices[plan.code].id))),
		paymentLinks: Object.fromEntries(
			ACTIVE_SHOP_PLANS.flatMap((plan) => entryOf(plan.code, report.paymentLinks[plan.code].url))
		),
		portalURLs: Object.fromEntries(ACTIVE_SHOP_TIERS.flatMap((tier) => entryOf(tier, report.portals[tier].url))),
	})

	if (isIdentical(next, current)) return null

	await writeLocalJSONFile(next, idsPath)

	return idsPath
}

function entryOf(code: string, value: string | null | undefined): [string, string][] {
	return value ? [[code, value]] : []
}

const provisionOperation = defineShopOperation({
	id: "shop.provision",
	description:
		"Reconcile the Stripe account against the shop catalog: the Product, the two Prices, the two Payment Links, the portal configuration and, given --worker-origin, the webhook destination. Reports what exists and what is missing; --apply creates the missing objects and writes their ids into lib/shop/ids.json.",
	effect: OperationEffect.ExternalWrite,
	options: {
		mode: { type: "string" },
		apply: { type: "boolean" },
		"site-origin": { type: "string" },
		"worker-origin": { type: "string" },
	},
	inputSchema: ProvisionInputSchema,
	outputSchema: ProvisionReportSchema.extend({
		written: z.string().nullable(),
	}),
	async run(input, context) {
		const apply = input.apply === true && !context.dryRun

		const report = await provisionShop(stripeFor(input.mode), {
			siteOrigin: input["site-origin"] ?? DEFAULT_SITE_ORIGIN,
			...(input["worker-origin"] ? { workerOrigin: input["worker-origin"] } : {}),
			apply,
			log: context.log,
		})

		if (!report.terms.consent) {
			context.log(
				`a Payment Link was not created: Stripe refused consent collection. Set ${report.terms.url} as the terms of service under the account's public details in the dashboard, then re-run.`
			)
		}

		if (report.webhook?.secret) {
			context.log(
				"the webhook signing secret is in this report once; store it with: wrangler secret put STRIPE_WEBHOOK_SECRET"
			)
		}

		const written = apply ? await recordShopIDs(input.mode, report) : null

		return { ...report, written }
	},
})

const statusOperation = defineShopOperation({
	id: "shop.status",
	description: "Read what the Stripe account holds against the shop catalog, writing nothing.",
	effect: OperationEffect.Read,
	options: { mode: { type: "string" }, "site-origin": { type: "string" }, "worker-origin": { type: "string" } },
	inputSchema: z.object({
		mode: ShopModeSchema,
		"site-origin": z.string().optional(),
		"worker-origin": z.string().optional(),
	}),
	outputSchema: ProvisionReportSchema,
	async run(input, context) {
		return provisionShop(stripeFor(input.mode), {
			siteOrigin: input["site-origin"] ?? DEFAULT_SITE_ORIGIN,
			...(input["worker-origin"] ? { workerOrigin: input["worker-origin"] } : {}),
			apply: false,
			log: context.log,
		})
	},
})

const TokenDatesSchema = z.object({ issued: z.string(), expires: z.string() })

/**
 * Past one monthly period, with room for the renewal window Stripe opens before the period end.
 */
const DEFAULT_ADVANCE_DAYS = 32

const rehearseOperation = defineShopOperation({
	id: "shop.rehearse",
	description:
		"Start a rehearsal purchase in Stripe's test mode: a customer on a test clock and a Checkout Session shaped as the Payment Link is. Prints the URL to pay with the test card; then run shop.rehearse-renewal with the session id.",
	effect: OperationEffect.ExternalWrite,
	options: {
		plan: { type: "string" },
		licensee: { type: "string" },
		email: { type: "string" },
		"site-origin": { type: "string" },
	},
	inputSchema: z.object({
		plan: z.enum(SHOP_PLAN_CODES).optional(),
		licensee: z.string().optional(),
		email: z.string().optional(),
		"site-origin": z.string().optional(),
	}),
	outputSchema: z.object({ clock: z.string(), customer: z.string(), session: z.string(), url: z.string() }),
	async run(input, context) {
		if (context.dryRun) throw new Error("a rehearsal creates test-mode objects; there is no dry run of it")

		return startRehearsal(stripeFor("test"), {
			siteOrigin: input["site-origin"] ?? DEFAULT_SITE_ORIGIN,
			plan: input.plan ?? "pro-monthly-v1",
			licensee: input.licensee ?? "Rehearsal Licensee Ltd",
			email: input.email ?? "rehearsal@example.com",
		})
	},
})

const rehearseRenewalOperation = defineShopOperation({
	id: "shop.rehearse-renewal",
	description:
		"Second half of a rehearsal: wait for the worker to issue the first token, advance the test clock past the period end, and wait for the renewal's token. Reports both tokens' dates and whether the renewed expiry is the new period end plus the grace.",
	effect: OperationEffect.ExternalWrite,
	options: { session: { type: "string" }, "worker-origin": { type: "string" }, days: { type: "string" } },
	inputSchema: z.object({
		session: z.string(),
		"worker-origin": z.string(),
		// A command line passes the number as text.
		days: z.coerce.number().int().positive().optional(),
	}),
	outputSchema: z.object({
		subscription: z.string(),
		clock: z.string(),
		first: TokenDatesSchema,
		renewed: TokenDatesSchema,
		periodEnd: z.string(),
		expected: z.string(),
		agrees: z.boolean(),
	}),
	async run(input, context) {
		if (context.dryRun) throw new Error("advancing a test clock is the rehearsal; there is no dry run of it")

		return advanceRehearsal(stripeFor("test"), {
			session: input.session,
			workerOrigin: input["worker-origin"],
			days: input.days ?? DEFAULT_ADVANCE_DAYS,
			log: context.log,
		})
	},
})

const LicenseStateSchema = z.enum(Object.values(LicenseState) as [LicenseState, ...LicenseState[]])

const declarationStateOperation = defineShopOperation({
	id: "shop.declaration-state",
	description:
		"Move a declared license from one state to another on the remote ledger, applied only while the row still holds --from. Prints the statement; --apply runs it through wrangler d1 execute and reports whether the row moved.",
	effect: OperationEffect.ExternalWrite,
	options: { lid: { type: "string" }, from: { type: "string" }, to: { type: "string" }, apply: { type: "boolean" } },
	inputSchema: z.object({
		lid: z.string(),
		from: LicenseStateSchema,
		to: LicenseStateSchema,
		apply: z.boolean().optional(),
	}),
	outputSchema: z.object({
		statement: z.string(),
		outcome: z.enum(["updated", "unchanged", "conflict"]).nullable(),
	}),
	async run(input, context) {
		const at = new Date().toISOString()
		const event = { kind: "operator-set", to: input.to } as const
		const step = declarationMachine.transition(input.from, event)
		const statement = declarationStateStatement(input.lid, input.from, step.next, at)

		if (input.apply !== true || context.dryRun) {
			context.log("dry run; pass --apply to run the statement against the remote ledger")

			return { statement, outcome: null }
		}

		const remoteLedger: StateCarrier<LicenseState, object> = {
			async compareAndSet(from, to) {
				const { changes } = await executeD1WithWrangler({
					database: "LICENSE_LEDGER",
					config: resolvePackagePath("@mailwoman/license-worker", "wrangler.toml").toString(),
					command: declarationStateStatement(input.lid, from, to, at),
				})

				return changes > 0
			},
		}

		const outcome = await applyStep(declarationMachine, remoteLedger, input.from, event)

		// A conflict means the row no longer holds --from, or no declaration has the id.
		return { statement, outcome: outcome.status === "applied" ? "updated" : outcome.status }
	},
})

/**
 * The registry `mwops shop` is a view over, in the order the usage lists them.
 */
export const shopOperations: ReadonlyArray<Operation<OperationEffect, OperationContext>> = [
	statusOperation,
	provisionOperation,
	rehearseOperation,
	rehearseRenewalOperation,
	declarationStateOperation,
] as ReadonlyArray<Operation<OperationEffect, OperationContext>>
