// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { AGREEMENT_VERSION } from "@mailwoman/license/product/agreement"
import { ACTIVE_SHOP_PLANS, ACTIVE_SHOP_TIERS, activePlansForTier } from "@mailwoman/license/product/plans"
import { env } from "cloudflare:workers"
import { describe, expect, it } from "vitest"

import { readEnv } from "#env"
import { SHOP_PRODUCTS } from "#shop/catalog"
import { withShopIDs } from "#shop/ids"
import { provisionShop } from "#shop/provision"
import { STRIPE_API_VERSION, stripeClient } from "#stripe/client"
import { ACCEPTED_EVENT_TYPES as WEBHOOK_EVENTS } from "#stripe/webhook"
import { recordingStripeFetch, type StripeRoute } from "#test/support/stripe/mock"

const worker = readEnv(env)
const SITE = "https://mailwoman.post"
const WORKER = "https://license.mailwoman.post"

function emptyAccount(): Record<string, StripeRoute> {
	return {
		"GET /v1/products?": { object: "list", data: [] },
		"GET /v1/prices?": { object: "list", data: [] },
		"GET /v1/payment_links?": { object: "list", data: [] },
		"GET /v1/billing_portal/configurations?": { object: "list", data: [] },
		"GET /v1/webhook_endpoints?": { object: "list", data: [] },
	}
}

function shopProducts() {
	return ACTIVE_SHOP_TIERS.map((tier) => ({
		id: `prod_${tier}`,
		object: "product",
		metadata: { mailwoman_shop: SHOP_PRODUCTS[tier].mark, agreement_version: AGREEMENT_VERSION },
	}))
}

function provisionedAccount(options: { agreementVersion?: string } = {}): Record<string, StripeRoute> {
	return {
		...emptyAccount(),
		"GET /v1/products?": { object: "list", data: shopProducts() },
		"GET /v1/prices?": (form) => {
			const code = form.get("lookup_keys[]") ?? form.get("lookup_keys[0]")
			const plan = ACTIVE_SHOP_PLANS.find((candidate) => candidate.code === code)

			return {
				object: "list",
				data: plan
					? [
							{
								id: `price_${plan.code}`,
								object: "price",
								lookup_key: plan.code,
								unit_amount: plan.unitAmount,
								currency: plan.currency,
								recurring: { interval: plan.interval },
							},
						]
					: [],
			}
		},
		"GET /v1/payment_links?": {
			object: "list",
			data: ACTIVE_SHOP_PLANS.map((plan) => ({
				id: `plink_${plan.code}`,
				object: "payment_link",
				url: `https://buy.stripe.com/test_${plan.code}`,
				metadata: { plan_code: plan.code, agreement_version: options.agreementVersion ?? AGREEMENT_VERSION },
				consent_collection: { terms_of_service: "required" },
				tax_id_collection: { enabled: true },
				allow_promotion_codes: true,
				payment_method_collection: "if_required",
			})),
		},
		"GET /v1/billing_portal/configurations?": {
			object: "list",
			data: ACTIVE_SHOP_TIERS.map((tier) => ({
				id: `bpc_${tier}`,
				object: "billing_portal.configuration",
				business_profile: {
					headline: SHOP_PRODUCTS[tier].name,
					terms_of_service_url: `${SITE}/license/terms/${AGREEMENT_VERSION}`,
				},
				default_return_url: `${SITE}/license`,
				login_page: { enabled: true, url: `https://billing.stripe.com/p/login/test_${tier}` },
				features: {
					customer_update: { enabled: true, allowed_updates: ["email", "address", "name", "tax_id"] },
					subscription_update: {
						enabled: true,
						products: [
							{
								product: `prod_${tier}`,
								prices: activePlansForTier(tier).map((plan) => `price_${plan.code}`),
							},
						],
					},
				},
			})),
		},
		"GET /v1/webhook_endpoints?": {
			object: "list",
			data: [
				{
					id: "we_1",
					object: "webhook_endpoint",
					url: `${WORKER}/v1/webhooks/stripe`,
					enabled_events: [...WEBHOOK_EVENTS],
					api_version: STRIPE_API_VERSION,
				},
			],
		},
	}
}

function creatingAccount(): Record<string, StripeRoute> {
	return {
		...emptyAccount(),
		"POST /v1/products": (form) => {
			const mark = form.get("metadata[mailwoman_shop]") ?? "pro"
			const tier = mark.endsWith("-business") ? "business" : "pro"

			return { id: `prod_${tier}`, object: "product", name: form.get("name"), metadata: { mailwoman_shop: mark } }
		},
		"POST /v1/prices": (form) => ({
			id: `price_${form.get("lookup_key")}`,
			object: "price",
			lookup_key: form.get("lookup_key"),
			unit_amount: Number(form.get("unit_amount")),
		}),
		"POST /v1/payment_links": (form) => ({
			id: `plink_${form.get("metadata[plan_code]")}`,
			object: "payment_link",
			url: `https://buy.stripe.com/test_${form.get("metadata[plan_code]")}`,
			metadata: { plan_code: form.get("metadata[plan_code]") },
			consent_collection: { terms_of_service: form.get("consent_collection[terms_of_service]") ?? null },
			tax_id_collection: { enabled: form.get("tax_id_collection[enabled]") === "true" },
		}),
		"POST /v1/billing_portal/configurations": (form) => {
			const headline = form.get("business_profile[headline]") ?? ""
			const tier = headline.includes("Business") ? "business" : "pro"

			return {
				id: `bpc_${tier}`,
				object: "billing_portal.configuration",
				login_page: {
					enabled: form.get("login_page[enabled]") === "true",
					url: form.get("login_page[enabled]") === "true" ? `https://billing.stripe.com/p/login/test_${tier}` : null,
				},
			}
		},
		"POST /v1/webhook_endpoints": (form) => ({
			id: "we_1",
			object: "webhook_endpoint",
			url: form.get("url"),
			secret: "whsec_answered_once",
		}),
	}
}

describe("the shop provisioner", () => {
	it("reads an empty account as all missing and sends nothing but reads without apply", async () => {
		const stripe = recordingStripeFetch(emptyAccount())

		const report = await provisionShop(stripeClient(worker, stripe.fetch), {
			siteOrigin: SITE,
			workerOrigin: WORKER,
			apply: false,
		})

		expect(Object.values(report.products).map((product) => product.action)).toEqual(["missing", "missing"])

		expect(Object.values(report.prices).map((price) => price.action)).toEqual([
			"missing",
			"missing",
			"missing",
			"missing",
		])

		expect(Object.values(report.paymentLinks).map((link) => link.action)).toEqual([
			"missing",
			"missing",
			"missing",
			"missing",
		])

		expect(Object.values(report.portals).map((portal) => portal.action)).toEqual(["missing", "missing"])

		expect(report.webhook).toEqual({
			id: null,
			url: `${WORKER}/v1/webhooks/stripe`,
			action: "missing",
			drift: null,
			secret: null,
		})

		expect(report.terms.url).toBe(`${SITE}/license/terms/${AGREEMENT_VERSION}`)
		expect(stripe.calls.every((call) => call.method === "GET")).toBe(true)
	})

	it("creates separate tier products, prices, payment links, isolated portals, and answers the webhook secret once", async () => {
		const stripe = recordingStripeFetch(creatingAccount())

		const report = await provisionShop(stripeClient(worker, stripe.fetch), {
			siteOrigin: SITE,
			workerOrigin: WORKER,
			apply: true,
		})

		expect(report.products.pro).toEqual({ id: "prod_pro", action: "created", drift: null })
		expect(report.products.business).toEqual({ id: "prod_business", action: "created", drift: null })

		for (const plan of ACTIVE_SHOP_PLANS) {
			expect(report.prices[plan.code]).toEqual({ id: `price_${plan.code}`, action: "created", drift: null })
			expect(report.paymentLinks[plan.code]).toMatchObject({ action: "created", consent: true })
		}

		expect(report.portals.pro).toEqual({
			id: "bpc_pro",
			action: "created",
			drift: null,
			url: "https://billing.stripe.com/p/login/test_pro",
		})

		expect(report.portals.business).toEqual({
			id: "bpc_business",
			action: "created",
			drift: null,
			url: "https://billing.stripe.com/p/login/test_business",
		})

		expect(report.webhook).toEqual({
			id: "we_1",
			url: `${WORKER}/v1/webhooks/stripe`,
			action: "created",
			drift: null,
			secret: "whsec_answered_once",
		})

		expect(report.terms.consent).toBe(true)

		const priceCalls = stripe.calls.filter((call) => call.method === "POST" && call.path === "/v1/prices")

		expect(
			priceCalls.map((call) => [
				call.form.get("product"),
				call.form.get("lookup_key"),
				call.form.get("unit_amount"),
				call.form.get("recurring[interval]"),
			])
		).toEqual([
			["prod_pro", "pro-monthly-v1", "2500", "month"],
			["prod_pro", "pro-yearly-v1", "24000", "year"],
			["prod_business", "business-monthly-v1", "45000", "month"],
			["prod_business", "business-yearly-v1", "450000", "year"],
		])

		const link = stripe.calls.find((call) => call.method === "POST" && call.path === "/v1/payment_links")!

		expect(link.form.get("after_completion[redirect][url]")).toBe(
			`${SITE}/license/issued?session_id={CHECKOUT_SESSION_ID}`
		)

		expect(link.form.get("custom_fields[0][key]")).toBe("licensee_legal_name")
		expect(link.form.get("custom_fields[1][key]")).toBe("po_or_cost_center")
		expect(link.form.get("custom_fields[1][optional]")).toBe("true")
		expect(link.form.get("tax_id_collection[enabled]")).toBe("true")
		expect(link.form.get("metadata[agreement_version]")).toBe(AGREEMENT_VERSION)
		expect(link.form.get("consent_collection[terms_of_service]")).toBe("required")
		expect(link.form.get("allow_promotion_codes")).toBe("true")
		expect(link.form.get("payment_method_collection")).toBe("if_required")

		const portalCalls = stripe.calls.filter(
			(call) => call.method === "POST" && call.path === "/v1/billing_portal/configurations"
		)

		expect(portalCalls).toHaveLength(2)
		expect(portalCalls[0]!.form.get("features[subscription_update][products][0][product]")).toBe("prod_pro")
		expect(portalCalls[1]!.form.get("features[subscription_update][products][0][product]")).toBe("prod_business")
	})

	it("finds everything on a second run, updates drifted link fields, and deactivates legacy links", async () => {
		const stripe = recordingStripeFetch({
			...provisionedAccount(),
			"GET /v1/payment_links?": {
				object: "list",
				data: [
					...ACTIVE_SHOP_PLANS.map((plan) => ({
						id: `plink_${plan.code}`,
						object: "payment_link",
						url: `https://buy.stripe.com/test_${plan.code}`,
						metadata: { plan_code: plan.code, agreement_version: AGREEMENT_VERSION },
						consent_collection: { terms_of_service: "required" },
						tax_id_collection: { enabled: true },
						allow_promotion_codes: plan.code !== "pro-yearly-v1",
						payment_method_collection: plan.code === "pro-yearly-v1" ? "always" : "if_required",
					})),
					{
						id: "plink_legacy_monthly",
						object: "payment_link",
						url: "https://buy.stripe.com/test_legacy",
						metadata: { plan_code: "commercial-monthly-v1", agreement_version: "commercial-2027-01" },
					},
				],
			},
			"POST /v1/payment_links/plink_pro-yearly-v1": (form) => ({
				id: "plink_pro-yearly-v1",
				object: "payment_link",
				allow_promotion_codes: form.get("allow_promotion_codes") === "true",
			}),
			"POST /v1/payment_links/plink_legacy_monthly": () => ({
				id: "plink_legacy_monthly",
				object: "payment_link",
				active: false,
			}),
		})

		const report = await provisionShop(stripeClient(worker, stripe.fetch), {
			siteOrigin: SITE,
			workerOrigin: WORKER,
			apply: true,
		})

		expect(report.products.pro).toEqual({ id: "prod_pro", action: "exists", drift: null })

		expect(report.portals.pro).toEqual({
			id: "bpc_pro",
			action: "exists",
			drift: null,
			url: "https://billing.stripe.com/p/login/test_pro",
		})

		expect(report.paymentLinks["pro-monthly-v1"]).toMatchObject({ action: "exists", consent: true })
		expect(report.paymentLinks["pro-yearly-v1"]).toMatchObject({ action: "updated", consent: true })
		expect(report.deactivatedLegacyLinks).toEqual(["plink_legacy_monthly"])
	})

	it("leaves Payment Links uncreated when Stripe refuses consent collection, and says so in the report", async () => {
		const stripe = recordingStripeFetch({
			...creatingAccount(),
			"POST /v1/payment_links": () => ({
				error: { type: "invalid_request_error", message: "You must set a terms of service URL" },
			}),
		})

		const report = await provisionShop(stripeClient(worker, stripe.fetch), { siteOrigin: SITE, apply: true })

		expect(report.terms.consent).toBe(false)
		expect(Object.values(report.paymentLinks)).toHaveLength(4)
		expect(Object.values(report.paymentLinks).every((link) => link.action === "blocked" && !link.consent)).toBe(true)
		expect(report.products.pro.action).toBe("created")
	})

	it("replaces Payment Links on an older agreement under apply", async () => {
		const account = provisionedAccount({ agreementVersion: "commercial-2025-01" })
		const readOnly = recordingStripeFetch(account)

		const plan = await provisionShop(stripeClient(worker, readOnly.fetch), { siteOrigin: SITE, apply: false })

		expect(plan.paymentLinks["pro-monthly-v1"]).toMatchObject({
			id: "plink_pro-monthly-v1",
			action: "exists",
			drift: [expect.stringContaining("agreement_version is commercial-2025-01")],
		})

		expect(readOnly.calls.every((call) => call.method === "GET")).toBe(true)

		const applying = recordingStripeFetch({
			...account,
			"POST /v1/payment_links": (form) => ({
				id: `plink_new_${form.get("metadata[plan_code]")}`,
				object: "payment_link",
				url: `https://buy.stripe.com/test_new_${form.get("metadata[plan_code]")}`,
				metadata: { plan_code: form.get("metadata[plan_code]") },
				consent_collection: { terms_of_service: "required" },
			}),
			...Object.fromEntries(
				ACTIVE_SHOP_PLANS.map((item) => [
					`POST /v1/payment_links/plink_${item.code}`,
					(form: URLSearchParams) => ({
						id: `plink_${item.code}`,
						object: "payment_link",
						active: form.get("active") !== "false",
					}),
				])
			),
		})

		const report = await provisionShop(stripeClient(worker, applying.fetch), { siteOrigin: SITE, apply: true })

		expect(report.paymentLinks["pro-monthly-v1"]).toEqual({
			id: "plink_new_pro-monthly-v1",
			url: "https://buy.stripe.com/test_new_pro-monthly-v1",
			action: "replaced",
			drift: null,
			consent: true,
			promotionCodes: true,
		})
	})

	it("reconciles existing portal subscription_update products and login_page on apply", async () => {
		const account: Record<string, StripeRoute> = {
			...provisionedAccount(),
			"GET /v1/billing_portal/configurations?": {
				object: "list",
				data: [
					{
						id: "bpc_pro",
						object: "billing_portal.configuration",
						business_profile: {
							headline: SHOP_PRODUCTS.pro.name,
							terms_of_service_url: `${SITE}/license/terms/${AGREEMENT_VERSION}`,
						},
						default_return_url: `${SITE}/license`,
						login_page: { enabled: false, url: null },
						features: {
							customer_update: { enabled: true, allowed_updates: ["email", "address", "name"] },
							subscription_update: { enabled: true, products: [] },
						},
					},
				],
			},
			"POST /v1/billing_portal/configurations/bpc_pro": (form) => ({
				id: "bpc_pro",
				object: "billing_portal.configuration",
				login_page: {
					enabled: form.get("login_page[enabled]") === "true",
					url: "https://billing.stripe.com/p/login/pro_enabled",
				},
			}),
			"POST /v1/billing_portal/configurations": () => ({
				id: "bpc_business",
				object: "billing_portal.configuration",
				login_page: { enabled: true, url: "https://billing.stripe.com/p/login/business_new" },
			}),
		}

		const readOnly = recordingStripeFetch(account)
		const plan = await provisionShop(stripeClient(worker, readOnly.fetch), { siteOrigin: SITE, apply: false })

		expect(plan.portals.pro.drift).toEqual([
			"login_page.enabled is false; the catalog says true",
			"features.customer_update.allowed_updates is email, address, name; the catalog says email, address, name, tax_id",
			"features.subscription_update.products does not match tier pro (prod_pro)",
		])

		const applying = recordingStripeFetch(account)
		const report = await provisionShop(stripeClient(worker, applying.fetch), { siteOrigin: SITE, apply: true })

		expect(report.portals.pro).toEqual({
			id: "bpc_pro",
			action: "updated",
			drift: null,
			url: "https://billing.stripe.com/p/login/pro_enabled",
		})
	})

	it("finds Products on a later page of the list", async () => {
		const stripe = recordingStripeFetch({
			...provisionedAccount(),
			"GET /v1/products?": (form) =>
				form.get("starting_after") === "prod_other"
					? { object: "list", has_more: false, data: shopProducts() }
					: { object: "list", has_more: true, data: [{ id: "prod_other", object: "product", metadata: {} }] },
		})

		const report = await provisionShop(stripeClient(worker, stripe.fetch), { siteOrigin: SITE, apply: false })

		expect(report.products.pro).toEqual({ id: "prod_pro", action: "exists", drift: null })
		expect(report.products.business).toEqual({ id: "prod_business", action: "exists", drift: null })
		expect(stripe.calls.filter((call) => call.path === "/v1/products")).toHaveLength(2)
	})
})

describe("the ids record", () => {
	const current = {
		test: {
			prices: { "commercial-monthly-v1": "price_t1", "commercial-yearly-v1": "price_t2" },
			paymentLinks: { "commercial-monthly-v1": "https://t/1", "commercial-yearly-v1": "https://t/2" },
			portalURL: "https://t/portal",
		},
		live: {
			prices: { "commercial-monthly-v1": "price_l1", "commercial-yearly-v1": "price_l2" },
			paymentLinks: { "commercial-monthly-v1": "https://l/1", "commercial-yearly-v1": "https://l/2" },
			portalURL: "https://l/portal",
		},
	}

	it("replaces the ids a run answered for one mode and preserves absent ids and per-tier portals", () => {
		const next = withShopIDs(current, "live", {
			prices: { "pro-monthly-v1": "price_pro_m" },
			paymentLinks: { "pro-monthly-v1": "https://buy.stripe.com/pro_m" },
			portalURLs: { pro: "https://billing.stripe.com/p/login/pro" },
		})

		expect(next.live.prices["commercial-monthly-v1"]).toBe("price_l1")
		expect(next.live.prices["pro-monthly-v1"]).toBe("price_pro_m")
		expect(next.live.portalURLs?.pro).toBe("https://billing.stripe.com/p/login/pro")
		expect(next.live.portalURL).toBe("https://l/portal")
		expect(next.test).toEqual(current.test)
	})
})
