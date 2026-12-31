// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { APIErrorSchema } from "@mailwoman/api-kit/error"

/**
 * The 501 a route answers when the backing engine method is absent.
 */
export const NotImplementedErrorSchema = APIErrorSchema.meta({
	description: "The backing engine method is not wired for this deployment.",
})

/**
 * The 503 a route answers when the geocoding dependencies are missing.
 */
export const GeocoderUnavailableErrorSchema = APIErrorSchema.meta({
	description: "The geocoding engine is not wired for this deployment (dependencies missing).",
})

/**
 * The 503 a route answers when no admin database with `place_bbox` is available for reverse geocoding.
 */
export const ReverseUnavailableErrorSchema = APIErrorSchema.meta({
	description:
		"Reverse geocoding is not wired for this deployment (requires an admin database with `place_bbox`: `admin-global-priority.db` or `MAILWOMAN_WOF_ADMIN_DB`).",
})
