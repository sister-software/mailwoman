// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * The credentials the landmark model tools send to model hosts.
 */

import { $private as corePrivate, liveEnv } from "@mailwoman/platform-node/env"
import { z } from "zod"

/**
 * Credentials for downloading landmark models.
 *
 * Never log their values.
 */
export const PrivateStructuresEnvSchema = z.object({
	SKETCHFAB_API_KEY: z.string().optional().meta({
		title: "Sketchfab API key",
		description:
			"API key sent as `Authorization: Token <key>` to Sketchfab's download endpoint, which refuses anonymous requests.",
	}),
})

/**
 * Live structures credentials over core's.
 *
 * Never log their values.
 */
export const $private = liveEnv(PrivateStructuresEnvSchema, corePrivate)
