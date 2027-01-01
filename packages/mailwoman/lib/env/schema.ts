// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Environment variables the `mailwoman` CLI and runtime pipeline read,
 * plus the overrides its evaluation tooling accepts.
 *
 * The resolver's database paths are inherited from `@mailwoman/resolver-wof-sqlite/env`.
 */

import { blankAsAbsent } from "@mailwoman/platform-node/env/utils"
import { z } from "zod"

const MIN_TCP_PORT = 1
const MAX_TCP_PORT = 65_535
const KUBERNETES_SERVICE_LINK_RE = /^(?:tcp|udp|sctp):\/\//i

/**
 * Treats an empty string or a Kubernetes service-link URI as absent.
 *
 * Kubernetes injects service-link URIs when pod service links are enabled.
 */
function blankOrServiceLinkAsAbsent<T extends z.ZodType>(schema: T) {
	return z.preprocess((value) => {
		if (value === "") return undefined

		if (typeof value === "string" && KUBERNETES_SERVICE_LINK_RE.test(value.trim())) return undefined

		return value
	}, schema)
}

const RuntimeEnvSchema = z.object({
	/**
	 * Operator locale override used when a request supplies no locale.
	 *
	 * Safe to expose in diagnostics.
	 */
	MW_LOCALE: z
		.string()
		.min(1)
		.optional()
		.meta({
			title: "Default locale",
			description: "BCP-47 locale override used when a request supplies no locale.",
			examples: ["en-US", "fr-FR"],
		}),
	// Geocode server batch row cap (`post /batch`).
	//
	// `MAILWOMAN_BATCH_CONCURRENCY` was removed.
	// It was inert.
	// In-process concurrency cannot overlap a geocode: `onnxruntime-node`'s `session.run()`
	// blocks the JS thread instead of releasing to the libuv pool.
	// `node:sqlite` reads are synchronous.
	// Measured 1.00x flat from 1→16 workers on both parse and full geocode.
	// Don't reintroduce it without re-measuring.
	// Worker threads (see `mailwoman/geocode-stream.ts`) are the only change that moves this in Node.
	// Receipts: `docs/engineering/reference/performance.mdx`.
	MAILWOMAN_BATCH_MAX: blankAsAbsent(z.coerce.number().int().positive().default(1000)).meta({
		title: "Batch row limit",
		description: "Maximum rows accepted by `POST /batch` and `POST /parse/batch` when running `mailwoman serve`.",
	}),
	// The informal-standard color kill switch (no-color.org). chalk/Ink honor it on their own.
	// Declared here because the debug view's map pane emits raw SGR and must consult
	// it itself — the schema strips unlisted vars.
	NO_COLOR: z.string().optional().meta({
		title: "Disable color",
		description: "Disables ANSI color output, following the informal NO_COLOR convention.",
	}),
	MAILWOMAN_FST_BIN: z.string().optional().meta({
		title: "Autocomplete gazetteer index",
		description: "Path to the FST gazetteer index used by Mailwoman autocomplete.",
	}),
	MAILWOMAN_MODEL_CARD: z.string().optional().meta({
		title: "Model card",
		description: "Path to the model card exposed by server health reporting.",
	}),
	// PMTiles archive for the geocode --debug map pane; --tiles outranks it at the call site.
	MAILWOMAN_TILES: z.string().optional().meta({
		title: "Debug map tiles",
		description: "Path to the PMTiles archive used by the geocode debug map pane; `--tiles` takes precedence.",
	}),
	PYTHON: z.string().optional().meta({
		title: "Python executable",
		description: "Python executable override used by the export-verification developer tools.",
	}),
	// The customer's standing data-license policy (`standard`, `strict`, or comma-separated `no-*` rules).
	// `mailwoman data pull --policy` reads it as its default.
	// `mailwoman doctor` reports whether the layers on disk satisfy it.
	MAILWOMAN_DATA_POLICY: z
		.string()
		.optional()
		.meta({
			title: "Data license policy",
			description:
				"Standing data-license policy for downloads and runtime layer loading: `standard` (default), `strict`, " +
				"or comma-separated exclusion rules (`no-share-alike`, `no-data-residency`, `no-confidentiality`, " +
				"`no-deletion-on-termination`, `no-third-party-software-restriction`, `no-unresolved`). " +
				"`mailwoman data pull` refuses matching bundles and `mailwoman doctor` reports whether layers on disk satisfy it.",
			examples: ["standard", "no-share-alike", "no-share-alike,no-data-residency", "strict"],
		}),
	MAILWOMAN_SOURCE_ORDER: z
		.string()
		.optional()
		.meta({
			title: "Default source order",
			description:
				"Default retrieval source order (`registers-first`, `osm-first`, or `osm-first-strict`) " +
				"used when a call or CLI flag omits `sourceOrder`. Takes precedence over config-file `sourceOrder`.",
			examples: ["registers-first", "osm-first", "osm-first-strict"],
		}),
	MAILWOMAN_LOG_REDACT: blankAsAbsent(z.enum(["1", "true", "0", "false"]).optional()).meta({
		title: "Redact server warning logs",
		description:
			"Set to `1` or `true` to fingerprint street names and client IP addresses in `mailwoman serve` " +
			"OSM enumeration warnings so structured server logs never emit plaintext street or IP values.",
		examples: ["1", "true"],
	}),
	MAILWOMAN_PORT: blankOrServiceLinkAsAbsent(
		z.coerce.number().int().min(MIN_TCP_PORT).max(MAX_TCP_PORT).optional()
	).meta({
		title: "Container server port",
		description:
			"TCP port the Mailwoman container server listens on. Takes precedence over `PORT` and defaults to `9895`. " +
			"Kubernetes service-link values (`tcp://...`, `udp://...`, `sctp://...`) are ignored.",
		examples: ["9895", "8080"],
	}),
	PORT: blankAsAbsent(z.coerce.number().int().min(MIN_TCP_PORT).max(MAX_TCP_PORT).optional()).meta({
		title: "Fallback server port",
		description:
			"Standard TCP port environment variable read by the Mailwoman container server when `MAILWOMAN_PORT` is unset. " +
			"Defaults to `9895`.",
		examples: ["9895", "8080"],
	}),
	MAILWOMAN_HOST: blankAsAbsent(z.string().trim().min(1).optional()).meta({
		title: "Container server bind host",
		description:
			"Network interface address the Mailwoman container server binds to. Takes precedence over `HOST` and defaults to `::` for dual-stack IPv6 and IPv4.",
		examples: ["::", "0.0.0.0", "127.0.0.1"],
	}),
	HOST: blankAsAbsent(z.string().trim().min(1).optional()).meta({
		title: "Fallback server bind host",
		description:
			"Standard bind host environment variable read by the Mailwoman container server when `MAILWOMAN_HOST` is unset. " +
			"Defaults to `::` for dual-stack IPv6 and IPv4.",
		examples: ["::", "0.0.0.0", "127.0.0.1"],
	}),
	MAILWOMAN_ENABLE: blankAsAbsent(z.string().trim().min(1).optional()).meta({
		title: "Enabled API capabilities",
		description:
			"Comma-separated API capabilities to mount on the HTTP server (`parse`, `format`, `geocode`, `reverse`, `poi`, `tiles`, `ogc`, `processes`, `ogc:items`).",
		examples: ["parse,format", "parse,format,geocode,reverse", "tiles,ogc"],
	}),
	MAILWOMAN_PROFILE: blankAsAbsent(z.string().trim().min(1).optional()).meta({
		title: "Preset API capability profile",
		description: "Preset capability profile for the HTTP server (`parse-only`, `geocoder`, `tiles-only`, `full`).",
		examples: ["parse-only", "geocoder", "tiles-only", "full"],
	}),
	MAILWOMAN_TILES_DIR: blankAsAbsent(z.string().trim().min(1).optional()).meta({
		title: "Local PMTiles directory",
		description: "Directory containing `.pmtiles` archives served by the portable OGC API - Tiles capability.",
		examples: ["/data/tiles"],
	}),
	MAILWOMAN_AUTO_PULL: blankAsAbsent(z.string().trim().min(1).optional()).meta({
		title: "Auto-pull data bundles on startup",
		description:
			"Comma- or whitespace-separated data bundle names downloaded on container startup when no candidate gazetteer is mounted.",
		examples: ["places", "places,us"],
	}),
})

const EvaluationEnvSchema = z.object({
	MAILWOMAN_WOF_GLOBAL_DB: z.string().optional().meta({
		title: "Evaluation global admin database",
		description: "Admin gazetteer override used by the default-country evaluation panel.",
	}),
	MAILWOMAN_DIAG_INTERP: z.string().optional().meta({
		title: "Interpolation diagnostics",
		description: "Set to `1` to emit interpolation coverage diagnostics during resolver evaluation.",
	}),
	MAILWOMAN_DUMP_MISS_TAG: z.string().optional().meta({
		title: "Dump missed tag",
		description: "Tag whose false negatives and mislabels are printed by per-locale evaluation tooling.",
	}),
	MAILWOMAN_WORD_CONSISTENCY: z.string().optional().meta({
		title: "Word consistency mode",
		description: "Evaluation override controlling the word-consistency healing behavior used by neural parsing.",
	}),
	MAILWOMAN_COLD_START_FULL: z.string().optional().meta({
		title: "Full cold-start test",
		description: "Enables the with-data cold-start suite that pulls candidate data and boots all drop-in servers.",
	}),
	MAILWOMAN_COLD_START_DATA_ROOT: z.string().optional().meta({
		title: "Cold-start data root",
		description: "Existing populated data root reused by the conditional full cold-start suite.",
	}),
})

/**
 * Non-secret settings the CLI, the runtime pipeline and the evaluation tooling read.
 */
export const PublicMailwomanEnvSchema = z.object({
	...RuntimeEnvSchema.shape,
	...EvaluationEnvSchema.shape,
})

/**
 * Secrets the CLI's publishing and evaluation commands send.
 *
 * Never log their values.
 */
export const PrivateMailwomanEnvSchema = z.object({
	// R2/S3 upload credentials for `tiles publish` and `corpus upload` (rclone `:s3:` remote).
	RCLONE_S3_ENDPOINT: z.string().optional().meta({
		title: "S3 endpoint",
		description: "S3-compatible endpoint used by rclone when publishing tile and corpus artifacts.",
	}),
	RCLONE_S3_ACCESS_KEY_ID: z.string().optional().meta({
		title: "S3 access key ID",
		description: "S3-compatible access key ID used by rclone when publishing tile and corpus artifacts.",
	}),
	RCLONE_S3_SECRET_ACCESS_KEY: z.string().optional().meta({
		title: "S3 secret access key",
		description: "S3-compatible secret access key used by rclone when publishing tile and corpus artifacts.",
	}),
	RCLONE_S3_PUBLIC_ENDPOINT: z.string().optional().meta({
		title: "Public S3 endpoint",
		description: "S3-compatible endpoint used when publishing public demo assets.",
	}),
	RCLONE_S3_PUBLIC_ACCESS_KEY_ID: z.string().optional().meta({
		title: "Public S3 access key ID",
		description: "S3-compatible access key ID used when publishing public demo assets.",
	}),
	RCLONE_S3_PUBLIC_SECRET_ACCESS_KEY: z.string().optional().meta({
		title: "Public S3 secret access key",
		description: "S3-compatible secret access key used when publishing public demo assets.",
	}),
	RCLONE_S3_PUBLIC_REGION: z.string().optional().meta({
		title: "Public S3 region",
		description: "S3-compatible region used when publishing public demo assets. Defaults to auto.",
	}),
	/**
	 * Per-run secret salting the published case identifiers of a controlled premise-linkage
	 * evaluation (`mailwoman eval premise-linkage`).
	 *
	 * Two reports salted alike can be joined row for row into a longer record of the same premises.
	 * The per-run secret prevents that linkage.
	 */
	MAILWOMAN_PREMISE_LINKAGE_SALT: z.string().optional().meta({
		title: "Premise-linkage salt",
		description: "Per-run secret used to salt published case identifiers in controlled premise-linkage evaluations.",
	}),
	US_CENSUS_API_KEY: z
		.string()
		.optional()
		.meta({
			title: "US Census API key",
			description:
				"Key for api.census.gov, which the US address coverage census reads its county housing table from. " +
				"Request one at https://api.census.gov/data/key_signup.html.",
		}),
	CLOUDFLARE_FIREWALL_TOKEN: z
		.string()
		.optional()
		.meta({
			title: "Cloudflare firewall-rules token",
			description:
				"The firewall role's token from `mwops release mint-cloudflare-tokens`: Zone WAF edit and Zone read on " +
				"mailwoman.post, which the bucket's browser-only access-rule tool needs.",
		}),
	CLOUDFLARE_API_TOKEN: z
		.string()
		.optional()
		.meta({
			title: "Cloudflare API token",
			description:
				"A token with Transform Rules edit on the zone the response-header tool writes to, such as sister.software " +
				"for the public font host's resource policy.",
		}),
	AWS_TILE_BUILD_ACCESS_KEY_ID: z.string().optional().meta({
		title: "AWS tile-build access key ID",
		description: "IAM access key ID for the `mailwoman-tile-build` role that launches EC2 `hrt` tile-build hosts.",
	}),
	AWS_TILE_BUILD_SECRET_ACCESS_KEY: z.string().optional().meta({
		title: "AWS tile-build secret access key",
		description: "IAM secret access key paired with `AWS_TILE_BUILD_ACCESS_KEY_ID`.",
	}),
	MAILWOMAN_RELOAD_TOKEN: z.string().optional().meta({
		title: "HTTP reload endpoint token",
		description:
			"Secret token enabling authenticated `POST /reload` on `mailwoman serve` via `Authorization: Bearer` or `X-Reload-Token`.",
	}),
})
