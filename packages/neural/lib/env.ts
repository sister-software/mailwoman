// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Environment variables the neural classifier reads at load time and model overrides accepted by its test suites.
 *   Node-only: the loader reaches this module through a `webpackIgnore` dynamic import so the browser chunk graph
 *   never follows it.
 */

import { $public as corePublic, liveEnv } from "@mailwoman/platform-node/env"
import { blankAsAbsent } from "@mailwoman/platform-node/env/utils"
import { z } from "zod"

/**
 * Inference tuning and evaluation overrides for the neural classifier.
 */
export const PublicNeuralEnvSchema = z.object({
	// ONNX intra-op thread cap.
	// Deployment-shaped rather than code-shaped: the right value depends on the
	// number of Mailwoman processes that share the host.
	// The library cannot know that number.
	// See DEFAULT_INTRA_OP_THREADS.
	MAILWOMAN_INTRA_OP_THREADS: blankAsAbsent(z.coerce.number().int().positive().optional()).meta({
		title: "ONNX intra-op threads",
		description: "Maximum ONNX Runtime intra-op worker threads for each Mailwoman process.",
	}),
	/**
	 * PIX1 whole-edge parent bias, the δ applied to the parent window of a placetype-pair
	 * hit over the child tag's allowed parents in `containmentFor(system)`.
	 *
	 * Unset (the default) gives child-only output, byte-identical to every earlier build.
	 *
	 * A bar-conditional toggle rather than a shipped knob.
	 * The mechanism stays off until the four bars in
	 * `docs/superpowers/plans/2026-08-04-pix1-whole-edge-preregistration.md` clear.
	 *
	 * This drives the on leg of B-1's on-vs-off comparison through `mailwoman eval gauntlet`
	 * without a code edit between the two runs.
	 */
	MAILWOMAN_PAIR_PARENT_DELTA: blankAsAbsent(z.coerce.number().optional()).meta({
		title: "Pair-parent delta",
		description: "Experimental PIX1 parent-window bias applied during placetype-pair evaluation.",
	}),
	MAILWOMAN_TEST_ONNX_MODEL: z.string().optional().meta({
		title: "Test ONNX model",
		description: "ONNX model override exercised by neural test suites.",
	}),
	MAILWOMAN_CAPABILITY_ONNX_MODEL: z.string().optional().meta({
		title: "Capability-check ONNX model",
		description: "ONNX model override exercised by the capability check.",
	}),
})

/**
 * Live neural settings over core's, sharing core's getters and cached values.
 */
export const $public = liveEnv(PublicNeuralEnvSchema, corePublic)
