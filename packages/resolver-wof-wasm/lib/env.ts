// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Environment variables naming the browser-shaped WOF artifact this resolver and its evaluations open.
 */

import { $public as corePublic, liveEnv } from "@mailwoman/platform-node/env"
import { z } from "zod"

/**
 * The hot-set WOF database the wasm resolver serves.
 */
export const PublicWOFWASMEnvSchema = z.object({
	MAILWOMAN_WOF_HOT_DB: z.string().optional().meta({
		title: "WOF hot database",
		description: "Path to the hot-set Who's On First database the WASM resolver and its evaluations open.",
	}),
})

/**
 * Live wasm resolver settings over core's, sharing core's getters and cached values.
 */
export const $public = liveEnv(PublicWOFWASMEnvSchema, corePublic)
