// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Calendar dates in UTC, as recorded in the token: a license runs to the end of its
 *   last day in UTC, so the arithmetic is on days, never on instants.
 */

import {
	calendarDateUTC as sdkCalendarDateUTC,
	plusDays as sdkPlusDays,
	todayUTC as sdkTodayUTC,
} from "@mailwoman/sdk/values/time"

export function calendarDateUTC(unixSeconds: number): string {
	return sdkCalendarDateUTC(unixSeconds)
}

/**
 * Today's UTC calendar date under a clock that answers milliseconds; `Date.now` unless a test injects one.
 */
export function todayUTC(now: () => number = Date.now): string {
	return sdkTodayUTC(now)
}

export function plusDays(date: string, days: number): string {
	return sdkPlusDays(date, days)
}
