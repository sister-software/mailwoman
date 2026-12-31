// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Uniform `MAILWOMAN_DATA_POLICY` enforcement for every `gazetteer-worker` HTTP route and RPC method.
 *
 * Parses `env.MAILWOMAN_DATA_POLICY` through `@mailwoman/license/refusals` so `no-share-alike`
 * and `strict` prevent reading or returning OpenStreetMap (`OSM_PLACES_BUCKET`) artifacts,
 * and unrecognized policy tokens fail explicitly instead of silently admitting ODbL sources.
 */

import { WORK_BUDGET_WORKER_DEFAULT, type WorkBudget, WorkBudgetTracker } from "@mailwoman/core/resolver/work-budget"
import { type ObligationRefusal, parseDataPolicy, refusesShareAlike } from "@mailwoman/license/refusals"
import { isOSMFirstOrder, SOURCE_ORDER, type SourceOrder } from "mailwoman/geocode/options/source-order"

import type { GazetteerWorkerEnv } from "#services"

/**
 * Allocates a per-request {@link WorkBudgetTracker} with {@link WORK_BUDGET_WORKER_DEFAULT}
 * ceilings aligned with Cloudflare Workers subrequest and CPU limits.
 */
export function createWorkerWorkBudget(overrides?: Partial<WorkBudget>): WorkBudgetTracker {
	return new WorkBudgetTracker(overrides ? { ...WORK_BUDGET_WORKER_DEFAULT, ...overrides } : WORK_BUDGET_WORKER_DEFAULT)
}

/**
 * Parses `env.MAILWOMAN_DATA_POLICY` into the active refused obligation classes.
 *
 * @throws When `MAILWOMAN_DATA_POLICY` contains an unrecognized token.
 */
export function parseWorkerDataPolicy(env: Pick<GazetteerWorkerEnv, "MAILWOMAN_DATA_POLICY">): ObligationRefusal[] {
	return parseDataPolicy(env.MAILWOMAN_DATA_POLICY)
}

/**
 * Whether `env.MAILWOMAN_DATA_POLICY` refuses share-alike (`ODbL-1.0`) sources.
 *
 * @throws When `MAILWOMAN_DATA_POLICY` contains an unrecognized token.
 */
export function isShareAlikeDeclined(env: Pick<GazetteerWorkerEnv, "MAILWOMAN_DATA_POLICY">): boolean {
	return refusesShareAlike(parseWorkerDataPolicy(env))
}

/**
 * Throws when `sourceOrder` asks for OpenStreetMap-first retrieval while
 * `env.MAILWOMAN_DATA_POLICY` declines share-alike obligations.
 */
export function assertWorkerSourceOrderAllowed(
	sourceOrder: SourceOrder,
	env: Pick<GazetteerWorkerEnv, "MAILWOMAN_DATA_POLICY">
): void {
	if (isOSMFirstOrder(sourceOrder) && isShareAlikeDeclined(env)) {
		throw new Error(
			`MAILWOMAN_DATA_POLICY refuses share-alike (ODbL-1.0), which conflicts with sourceOrder "${sourceOrder}". ` +
				`Use "${SOURCE_ORDER.RegistersFirst}" or update MAILWOMAN_DATA_POLICY.`
		)
	}
}
