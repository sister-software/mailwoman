// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * The provisioner finds objects by catalog keys such as lookup keys, metadata marks or URLs.
 *
 * It doesn't use stored Stripe IDs.
 * Stripe fixes a Payment Link's agreement version, tax-ID collection and consent collection
 * at creation, so the provisioner replaces a link when any of those differ.
 *
 * Each active tier (`pro`, `business`) gets its own Stripe Product and its own Billing Portal configuration
 * so subscribers can switch monthly ↔ yearly inside their tier without cross-tier downgrades.
 *
 * A Price amount or webhook API version mismatch is reported as drift.
 * A signing secret returned by Stripe at creation appears only in the report.
 */

import { AGREEMENT_VERSION } from "@mailwoman/license/product/agreement"
import {
	ACTIVE_SHOP_PLAN_CODES,
	ACTIVE_SHOP_PLANS,
	ACTIVE_SHOP_TIERS,
	type ActiveShopPlan,
	type ActiveShopTier,
	activePlansForTier,
	LEGACY_SHOP_PLAN_CODES,
} from "@mailwoman/license/product/plans"
import type Stripe from "stripe"
import { z } from "zod"

import {
	AGREEMENT_METADATA_KEY,
	checkoutCollection,
	RECONCILED_LINK_FIELDS,
	SHOP_MARK,
	SHOP_METADATA_KEY,
	SHOP_PRODUCTS,
	shopURLs,
	WEBHOOK_PATH,
} from "#shop/catalog"
import { STRIPE_API_VERSION } from "#stripe/client"
import { ACCEPTED_EVENT_TYPES as WEBHOOK_EVENTS } from "#stripe/webhook"

/**
 * Options for {@link provisionShop}.
 */
export interface ProvisionInput {
	/**
	 * The docs site origin, from which the success, terms and return URLs derive.
	 */
	siteOrigin: string
	/**
	 * The deployed worker origin.
	 *
	 * The provisioner manages the webhook destination only when it is set.
	 */
	workerOrigin?: string
	/**
	 * Whether to write to Stripe.
	 * When `false`, the run only reports planned changes.
	 */
	apply: boolean
	log?: (line: string) => void
}

const ProvisionActionSchema = z.enum(["exists", "updated", "replaced", "created", "missing", "blocked"])

export type ProvisionAction = z.infer<typeof ProvisionActionSchema>

const ProvisionedObjectSchema = z.object({
	id: z.string().nullable(),
	action: ProvisionActionSchema,
	drift: z.array(z.string()).nullable(),
})

export type ProvisionedObject = z.infer<typeof ProvisionedObjectSchema>

/**
 * The provisioning report schema.
 * `mwops shop` validates its output against this schema.
 */
export const ProvisionReportSchema = z.object({
	terms: z.object({ url: z.string(), consent: z.boolean() }),
	products: z.record(z.enum(ACTIVE_SHOP_TIERS), ProvisionedObjectSchema),
	prices: z.record(z.enum(ACTIVE_SHOP_PLAN_CODES), ProvisionedObjectSchema),
	paymentLinks: z.record(
		z.enum(ACTIVE_SHOP_PLAN_CODES),
		ProvisionedObjectSchema.extend({ url: z.string().nullable(), consent: z.boolean(), promotionCodes: z.boolean() })
	),
	deactivatedLegacyLinks: z.array(z.string()),
	portals: z.record(z.enum(ACTIVE_SHOP_TIERS), ProvisionedObjectSchema.extend({ url: z.string().nullable() })),
	webhook: ProvisionedObjectSchema.extend({ url: z.string(), secret: z.string().nullable() }).nullable(),
})

export type ProvisionReport = z.infer<typeof ProvisionReportSchema>

function tierRecord<T>(build: (tier: ActiveShopTier) => T): Record<ActiveShopTier, T> {
	return Object.fromEntries(ACTIVE_SHOP_TIERS.map((tier) => [tier, build(tier)])) as Record<ActiveShopTier, T>
}

function planRecord<T>(build: (plan: ActiveShopPlan) => T): Record<ActiveShopPlan["code"], T> {
	return Object.fromEntries(ACTIVE_SHOP_PLANS.map((plan) => [plan.code, build(plan)])) as Record<
		ActiveShopPlan["code"],
		T
	>
}

async function collectAll<T>(list: AsyncIterable<T>): Promise<T[]> {
	const items: T[] = []

	for await (const item of list) {
		items.push(item)
	}

	return items
}

function withDrift<T extends ProvisionedObject>(object: T, drift: string[]): T {
	return drift.length ? { ...object, drift } : object
}

function differs(field: string, held: unknown, wanted: unknown): string[] {
	return held === wanted ? [] : [`${field} is ${String(held)}; the catalog says ${String(wanted)}`]
}

function sameList(held: readonly string[], wanted: readonly string[]): boolean {
	return held.length === wanted.length && wanted.every((item) => held.includes(item))
}

const PORTAL_CUSTOMER_UPDATES = ["email", "address", "name", "tax_id"] as const

function portalProductsMatch(
	configuration: Stripe.BillingPortal.Configuration,
	productID: string,
	priceIDs: readonly string[]
): boolean {
	const current = configuration.features?.subscription_update?.products

	if (!current || current.length !== 1) return false

	const only = current[0]

	if (!only || only.product !== productID) return false

	return sameList(only.prices, priceIDs)
}

/**
 * Reconciles the Stripe account with the shop catalog and returns a report.
 */
export async function provisionShop(stripe: Stripe, input: ProvisionInput): Promise<ProvisionReport> {
	const log = input.log ?? (() => {})
	const urls = shopURLs(input.siteOrigin)

	let consent = true

	const existingProducts = await collectAll(stripe.products.list({ active: true, limit: 100 }))
	const products = tierRecord<ProvisionedObject>(() => ({ id: null, action: "missing", drift: null }))
	const stripeProducts = tierRecord<Stripe.Product | null>(() => null)

	for (const tier of ACTIVE_SHOP_TIERS) {
		const spec = SHOP_PRODUCTS[tier]
		let product = existingProducts.find((candidate) => candidate.metadata[SHOP_METADATA_KEY] === spec.mark) ?? null

		let report: ProvisionedObject = product
			? { id: product.id, action: "exists", drift: null }
			: { id: null, action: "missing", drift: null }

		if (product) {
			const drift = differs(AGREEMENT_METADATA_KEY, product.metadata[AGREEMENT_METADATA_KEY], AGREEMENT_VERSION)

			if (drift.length && input.apply) {
				product = await stripe.products.update(product.id, {
					metadata: { [AGREEMENT_METADATA_KEY]: AGREEMENT_VERSION },
				})

				report = { id: product.id, action: "updated", drift: null }
			} else {
				report = withDrift(report, drift)
			}
		} else if (input.apply) {
			product = await stripe.products.create({
				name: spec.name,
				description: spec.description,
				url: urls.licenseURL,
				metadata: { [SHOP_METADATA_KEY]: spec.mark, [AGREEMENT_METADATA_KEY]: AGREEMENT_VERSION },
			})

			report = { id: product.id, action: "created", drift: null }
		}

		products[tier] = report
		stripeProducts[tier] = product
	}

	const prices: ProvisionReport["prices"] = planRecord(() => ({ id: null, action: "missing", drift: null }))

	for (const plan of ACTIVE_SHOP_PLANS) {
		const listed = await stripe.prices.list({ lookup_keys: [plan.code], active: true, limit: 1 })
		const price = listed.data[0]
		const tierProduct = stripeProducts[plan.tier]

		if (price) {
			prices[plan.code] = withDrift({ id: price.id, action: "exists", drift: null }, [
				...differs("unit_amount", price.unit_amount, plan.unitAmount),
				...differs("currency", price.currency, plan.currency),
				...differs("recurring.interval", price.recurring?.interval, plan.interval),
			])

			continue
		}

		if (!input.apply || !tierProduct) continue

		const created = await stripe.prices.create({
			product: tierProduct.id,
			currency: plan.currency,
			unit_amount: plan.unitAmount,
			recurring: { interval: plan.interval },
			lookup_key: plan.code,
			nickname: plan.code,
			metadata: { [SHOP_METADATA_KEY]: SHOP_MARK, tier: plan.tier },
		})

		prices[plan.code] = { id: created.id, action: "created", drift: null }
	}

	const links = await collectAll(stripe.paymentLinks.list({ active: true, limit: 100 }))

	const paymentLinks: ProvisionReport["paymentLinks"] = planRecord(() => ({
		id: null,
		url: null,
		action: "missing",
		drift: null,
		consent: false,
		promotionCodes: false,
	}))

	const createLink = async (plan: ActiveShopPlan, priceID: string): Promise<Stripe.PaymentLink> =>
		stripe.paymentLinks.create({
			line_items: [{ price: priceID, quantity: 1 }],
			after_completion: { type: "redirect", redirect: { url: urls.successURL } },
			...checkoutCollection(plan.code),
		})

	for (const plan of ACTIVE_SHOP_PLANS) {
		const existing = links.find((link) => link.metadata.plan_code === plan.code)
		const priceID = prices[plan.code].id

		if (existing) {
			const held = {
				id: existing.id,
				url: existing.url,
				drift: null,
				consent: existing.consent_collection?.terms_of_service === "required",
				promotionCodes: existing.allow_promotion_codes,
			}

			const replacement = [
				...differs(AGREEMENT_METADATA_KEY, existing.metadata[AGREEMENT_METADATA_KEY], AGREEMENT_VERSION),
				...differs("consent_collection.terms_of_service", existing.consent_collection?.terms_of_service, "required"),
				...differs("tax_id_collection.enabled", existing.tax_id_collection?.enabled, true),
			]

			const update = [
				...differs(
					"allow_promotion_codes",
					existing.allow_promotion_codes,
					RECONCILED_LINK_FIELDS.allow_promotion_codes
				),
				...differs(
					"payment_method_collection",
					existing.payment_method_collection,
					RECONCILED_LINK_FIELDS.payment_method_collection
				),
			]

			if (!input.apply || (!replacement.length && !update.length)) {
				consent &&= held.consent
				paymentLinks[plan.code] = withDrift({ ...held, action: "exists" }, [...replacement, ...update])

				continue
			}

			if (!replacement.length) {
				await stripe.paymentLinks.update(existing.id, RECONCILED_LINK_FIELDS)

				consent &&= held.consent
				paymentLinks[plan.code] = { ...held, action: "updated", promotionCodes: true }

				continue
			}

			if (!priceID) {
				consent &&= held.consent
				paymentLinks[plan.code] = withDrift({ ...held, action: "exists" }, [...replacement, ...update])

				continue
			}

			try {
				const created = await createLink(plan, priceID)

				await stripe.paymentLinks.update(existing.id, { active: false })
				log(`Payment Link ${plan.code}: ${existing.id} deactivated for ${created.id} (${replacement.join("; ")})`)

				paymentLinks[plan.code] = {
					id: created.id,
					url: created.url,
					action: "replaced",
					drift: null,
					consent: true,
					promotionCodes: true,
				}
			} catch (error) {
				consent = false
				log(`Payment Link ${plan.code} not replaced: ${error instanceof Error ? error.message : String(error)}`)

				paymentLinks[plan.code] = withDrift({ ...held, action: "blocked" }, [...replacement, ...update])
			}

			continue
		}

		if (!input.apply || !priceID) continue

		try {
			const created = await createLink(plan, priceID)

			paymentLinks[plan.code] = {
				id: created.id,
				url: created.url,
				action: "created",
				drift: null,
				consent: true,
				promotionCodes: true,
			}
		} catch (error) {
			consent = false

			paymentLinks[plan.code] = {
				id: null,
				url: null,
				action: "blocked",
				drift: null,
				consent: false,
				promotionCodes: false,
			}

			log(`Payment Link ${plan.code} not created: ${error instanceof Error ? error.message : String(error)}`)
		}
	}

	const deactivatedLegacyLinks: string[] = []
	const legacyCodes: readonly string[] = LEGACY_SHOP_PLAN_CODES

	for (const link of links) {
		const code = link.metadata.plan_code

		if (!code || !legacyCodes.includes(code)) continue

		if (input.apply) {
			await stripe.paymentLinks.update(link.id, { active: false })
			deactivatedLegacyLinks.push(link.id)
			log(`Legacy Payment Link ${code}: ${link.id} deactivated`)
		}
	}

	const existingPortals = await collectAll(stripe.billingPortal.configurations.list({ limit: 100 }))

	const portals: ProvisionReport["portals"] = tierRecord(() => ({
		id: null,
		action: "missing",
		drift: null,
		url: null,
	}))

	const portalReport = (configuration: Stripe.BillingPortal.Configuration, action: ProvisionAction) => ({
		id: configuration.id,
		action,
		drift: null,
		url: configuration.login_page.url || null,
	})

	for (const tier of ACTIVE_SHOP_TIERS) {
		const spec = SHOP_PRODUCTS[tier]
		const tierProduct = stripeProducts[tier]
		const tierPlans = activePlansForTier(tier)
		const tierPriceIDs = tierPlans.map((plan) => prices[plan.code].id).filter((id): id is string => id !== null)

		const existingPortal = existingPortals.find(
			(configuration) => configuration.business_profile.headline === spec.name
		)

		if (existingPortal) {
			const heldUpdates = existingPortal.features?.customer_update?.allowed_updates ?? []

			const drift = [
				...differs(
					"business_profile.terms_of_service_url",
					existingPortal.business_profile.terms_of_service_url,
					urls.termsURL
				),
				...differs("default_return_url", existingPortal.default_return_url, urls.licenseURL),
				...differs("login_page.enabled", existingPortal.login_page.enabled, true),
				...(sameList(heldUpdates, PORTAL_CUSTOMER_UPDATES)
					? []
					: [
							`features.customer_update.allowed_updates is ${heldUpdates.join(", ")}; the catalog says ${PORTAL_CUSTOMER_UPDATES.join(", ")}`,
						]),
				...(tierProduct &&
				tierPriceIDs.length === tierPlans.length &&
				!portalProductsMatch(existingPortal, tierProduct.id, tierPriceIDs)
					? [`features.subscription_update.products does not match tier ${tier} (${tierProduct.id})`]
					: []),
			]

			if (drift.length && input.apply) {
				const updated = await stripe.billingPortal.configurations.update(existingPortal.id, {
					business_profile: { terms_of_service_url: urls.termsURL },
					default_return_url: urls.licenseURL,
					login_page: { enabled: true },
					features: {
						customer_update: { enabled: true, allowed_updates: [...PORTAL_CUSTOMER_UPDATES] },
						...(tierProduct && tierPriceIDs.length === tierPlans.length
							? {
									subscription_update: {
										enabled: true,
										default_allowed_updates: ["price"],
										products: [{ product: tierProduct.id, prices: tierPriceIDs }],
									},
								}
							: {}),
					},
				})

				portals[tier] = portalReport(updated, "updated")
			} else {
				portals[tier] = withDrift(portalReport(existingPortal, "exists"), drift)
			}
		} else if (input.apply && tierProduct && tierPriceIDs.length === tierPlans.length) {
			const created = await stripe.billingPortal.configurations.create({
				business_profile: {
					headline: spec.name,
					terms_of_service_url: urls.termsURL,
					privacy_policy_url: urls.licenseURL,
				},
				default_return_url: urls.licenseURL,
				login_page: { enabled: true },
				features: {
					customer_update: { enabled: true, allowed_updates: [...PORTAL_CUSTOMER_UPDATES] },
					invoice_history: { enabled: true },
					payment_method_update: { enabled: true },
					subscription_cancel: { enabled: true, mode: "at_period_end" },
					subscription_update: {
						enabled: true,
						default_allowed_updates: ["price"],
						products: [{ product: tierProduct.id, prices: tierPriceIDs }],
					},
				},
			})

			portals[tier] = portalReport(created, "created")
		}
	}

	let webhook: ProvisionReport["webhook"] = null

	if (input.workerOrigin) {
		const url = `${input.workerOrigin.replace(/\/$/u, "")}${WEBHOOK_PATH}`
		const existingEndpoints = await collectAll(stripe.webhookEndpoints.list({ limit: 100 }))
		const existing = existingEndpoints.find((endpoint) => endpoint.url === url) ?? null

		if (existing) {
			const events = sameList(existing.enabled_events, WEBHOOK_EVENTS)
				? []
				: [`enabled_events are ${existing.enabled_events.join(", ")}; the catalog says ${WEBHOOK_EVENTS.join(", ")}`]

			const version = differs("api_version", existing.api_version, STRIPE_API_VERSION)

			if (events.length && input.apply) {
				await stripe.webhookEndpoints.update(existing.id, { enabled_events: [...WEBHOOK_EVENTS] })
				webhook = withDrift({ id: existing.id, url, action: "updated", drift: null, secret: null }, version)
			} else {
				webhook = withDrift({ id: existing.id, url, action: "exists", drift: null, secret: null }, [
					...events,
					...version,
				])
			}
		} else if (input.apply) {
			const created = await stripe.webhookEndpoints.create({
				url,
				enabled_events: [...WEBHOOK_EVENTS],
				api_version: STRIPE_API_VERSION,
				description: "Mailwoman commercial license",
				metadata: { [SHOP_METADATA_KEY]: SHOP_MARK },
			})

			webhook = { id: created.id, url, action: "created", drift: null, secret: created.secret || null }
		} else {
			webhook = { id: null, url, action: "missing", drift: null, secret: null }
		}
	}

	return {
		terms: { url: urls.termsURL, consent },
		products,
		prices,
		paymentLinks,
		deactivatedLegacyLinks,
		portals,
		webhook,
	}
}
