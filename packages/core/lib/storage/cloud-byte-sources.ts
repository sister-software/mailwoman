// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Thin cloud `ObjectByteSource` drivers over pure Web Fetch and WebCrypto.
 *
 * Supplies `createHTTPByteSource`, `createS3ByteSource` (AWS Signature V4),
 * and `createGCSByteSource` so both `@mailwoman/api/tiles` (PMTiles) and byte-range SQLite
 * readers read cloud object storage with zero heavyweight cloud SDK dependencies.
 */

import {
	type ObjectByteHead,
	type ObjectByteRangeOptions,
	type ObjectByteRangeResult,
	type ObjectByteSource,
	ObjectByteEtagMismatchError,
} from "@mailwoman/sdk/storage/object-byte-source"

import { isoSeconds } from "#utils/time"

const HTTP_PRECONDITION_FAILED = 412
const HTTP_NOT_FOUND = 404
const HTTP_OK = 200
const HTTP_PARTIAL_CONTENT = 206
const EMPTY_SHA256_HEX = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"

/**
 * Shared options for HTTP-backed cloud byte sources.
 */
export interface HTTPByteSourceOptions {
	/**
	 * Optional custom `fetch` implementation (defaults to `globalThis.fetch`).
	 */
	fetch?: typeof fetch
	/**
	 * Optional static headers sent on every `HEAD` and `GET Range` request.
	 */
	headers?: Readonly<Record<string, string>>
	/**
	 * Optional dynamic header builder invoked per request (for example to refresh bearer tokens).
	 */
	getHeaders?: () => Promise<Readonly<Record<string, string>>> | Readonly<Record<string, string>>
}

function parseContentLength(headers: Headers): number {
	const contentRange = headers.get("content-range")

	if (contentRange) {
		const slash = contentRange.lastIndexOf("/")

		if (slash !== -1) {
			const total = Number(contentRange.slice(slash + 1))

			if (Number.isFinite(total) && total >= 0) return total
		}
	}

	const contentLength = Number(headers.get("content-length"))

	return Number.isFinite(contentLength) && contentLength >= 0 ? contentLength : 0
}

function mergeRequestHeaders(
	base?: Readonly<Record<string, string>>,
	extra?: Readonly<Record<string, string>>
): Headers {
	const headers = new Headers()

	if (base) {
		for (const [k, v] of Object.entries(base)) {
			headers.set(k, v)
		}
	}

	if (extra) {
		for (const [k, v] of Object.entries(extra)) {
			headers.set(k, v)
		}
	}

	return headers
}

/**
 * Creates a generic HTTP `Range` {@link ObjectByteSource} against `url`.
 *
 * @public
 */
export function createHTTPByteSource(url: string, options: HTTPByteSourceOptions = {}): ObjectByteSource {
	const fetchFn = options.fetch ?? globalThis.fetch

	const buildHeaders = async (extra?: Readonly<Record<string, string>>): Promise<Headers> => {
		const dynamic = options.getHeaders ? await options.getHeaders() : undefined
		const headers = mergeRequestHeaders(options.headers, dynamic)

		if (extra) {
			for (const [k, v] of Object.entries(extra)) {
				headers.set(k, v)
			}
		}

		return headers
	}

	return {
		key: url,

		async head(signal?: AbortSignal): Promise<ObjectByteHead | null> {
			const response = await fetchFn(url, {
				method: "HEAD",
				headers: await buildHeaders(),
				...(signal ? { signal } : {}),
			})

			if (response.status === HTTP_NOT_FOUND) return null

			if (!response.ok) {
				throw new Error(`HEAD ${url} failed with HTTP ${response.status}`)
			}

			return {
				size: parseContentLength(response.headers),
				etag: response.headers.get("etag") ?? undefined,
				cacheControl: response.headers.get("cache-control") ?? undefined,
				expires: response.headers.get("expires") ?? undefined,
			}
		},

		async readRange(
			offset: number,
			length: number,
			rangeOptions?: ObjectByteRangeOptions
		): Promise<ObjectByteRangeResult | null> {
			const end = Math.max(offset, offset + length - 1)
			const ifMatch = rangeOptions?.etag

			const headers = await buildHeaders({
				Range: `bytes=${offset}-${end}`,
				...(ifMatch ? { "If-Match": ifMatch } : {}),
			})

			const response = await fetchFn(url, {
				method: "GET",
				headers,
				...(rangeOptions?.signal ? { signal: rangeOptions.signal } : {}),
			})

			if (response.status === HTTP_PRECONDITION_FAILED) {
				throw new ObjectByteEtagMismatchError(`ETag mismatch reading ${url}`)
			}

			if (response.status === HTTP_NOT_FOUND) return null

			if (response.status !== HTTP_PARTIAL_CONTENT && response.status !== HTTP_OK) {
				throw new Error(`GET Range ${url} (${offset}+${length}) failed with HTTP ${response.status}`)
			}

			return {
				data: await response.arrayBuffer(),
				etag: response.headers.get("etag") ?? undefined,
				cacheControl: response.headers.get("cache-control") ?? undefined,
				expires: response.headers.get("expires") ?? undefined,
			}
		},
	}
}

/**
 * Options for {@link createS3ByteSource}.
 *
 * @public
 */
export interface S3ByteSourceOptions {
	bucket: string
	key: string
	region: string
	/**
	 * Optional custom S3-compatible endpoint (for example R2, MinIO, or a local test server).
	 *
	 * Defaults to virtual-hosted AWS S3 (`https://<bucket>.s3.<region>.amazonaws.com`).
	 */
	endpoint?: string
	accessKeyID?: string
	secretAccessKey?: string
	sessionToken?: string
	fetch?: typeof fetch
	now?: () => Date
}

function toHex(bytes: Uint8Array): string {
	let out = ""

	for (const byte of bytes) {
		out += byte.toString(16).padStart(2, "0")
	}

	return out
}

async function hmacSHA256(keyBytes: Uint8Array<ArrayBuffer>, message: string): Promise<Uint8Array<ArrayBuffer>> {
	const cryptoKey = await crypto.subtle.importKey("raw", keyBytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign"])
	const encoded = new TextEncoder().encode(message)
	const sig = await crypto.subtle.sign("HMAC", cryptoKey, encoded)

	return new Uint8Array(sig)
}

async function digestSHA256Hex(message: string): Promise<string> {
	const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(message))

	return toHex(new Uint8Array(digest))
}

function formatAmzDate(date: Date): { amzDate: string; dateStamp: string } {
	const iso = isoSeconds(date).replaceAll(/[:-]/gu, "")

	return { amzDate: iso, dateStamp: iso.slice(0, 8) }
}

async function signS3Headers(input: {
	method: "HEAD" | "GET"
	url: URL
	region: string
	accessKeyID: string
	secretAccessKey: string
	sessionToken?: string
	extraHeaders?: Readonly<Record<string, string>>
	now: Date
}): Promise<Record<string, string>> {
	const { amzDate, dateStamp } = formatAmzDate(input.now)

	const headerEntries = new Map<string, string>([
		["host", input.url.host],
		["x-amz-content-sha256", EMPTY_SHA256_HEX],
		["x-amz-date", amzDate],
	])

	if (input.sessionToken) {
		headerEntries.set("x-amz-security-token", input.sessionToken)
	}

	if (input.extraHeaders) {
		for (const [k, v] of Object.entries(input.extraHeaders)) {
			headerEntries.set(k.toLowerCase(), v.trim())
		}
	}

	const sortedNames = [...headerEntries.keys()].toSorted()
	const canonicalHeaders = sortedNames.map((name) => `${name}:${headerEntries.get(name)!}\n`).join("")
	const signedHeaders = sortedNames.join(";")

	const canonicalRequest = [
		input.method,
		input.url.pathname || "/",
		input.url.searchParams.toString(),
		canonicalHeaders,
		signedHeaders,
		EMPTY_SHA256_HEX,
	].join("\n")

	const credentialScope = `${dateStamp}/${input.region}/s3/aws4_request`

	const stringToSign = ["AWS4-HMAC-SHA256", amzDate, credentialScope, await digestSHA256Hex(canonicalRequest)].join(
		"\n"
	)

	const kDate = await hmacSHA256(new TextEncoder().encode(`AWS4${input.secretAccessKey}`), dateStamp)
	const kRegion = await hmacSHA256(kDate, input.region)
	const kService = await hmacSHA256(kRegion, "s3")
	const kSigning = await hmacSHA256(kService, "aws4_request")
	const signature = toHex(await hmacSHA256(kSigning, stringToSign))

	const out: Record<string, string> = {
		"x-amz-content-sha256": EMPTY_SHA256_HEX,
		"x-amz-date": amzDate,
		Authorization: `AWS4-HMAC-SHA256 Credential=${input.accessKeyID}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
		...(input.sessionToken ? { "x-amz-security-token": input.sessionToken } : {}),
		...input.extraHeaders,
	}

	return out
}

/**
 * Creates a thin AWS S3 / S3-compatible {@link ObjectByteSource} signing requests with WebCrypto SigV4.
 *
 * @public
 */
export function createS3ByteSource(options: S3ByteSourceOptions): ObjectByteSource {
	const cleanKey = options.key.replace(/^\/+/u, "")
	const encodedKey = cleanKey.split("/").map(encodeURIComponent).join("/")

	const baseURL = options.endpoint
		? `${options.endpoint.replace(/\/+$/u, "")}/${encodeURIComponent(options.bucket)}/${encodedKey}`
		: `https://${options.bucket}.s3.${options.region}.amazonaws.com/${encodedKey}`

	if (!options.accessKeyID || !options.secretAccessKey) {
		return createHTTPByteSource(baseURL, { fetch: options.fetch })
	}

	const fetchFn = options.fetch ?? globalThis.fetch
	const nowFn = options.now ?? (() => new Date())
	const accessKeyID = options.accessKeyID
	const secretAccessKey = options.secretAccessKey
	const targetURL = new URL(baseURL)

	return {
		key: `s3://${options.bucket}/${cleanKey}`,

		async head(signal?: AbortSignal): Promise<ObjectByteHead | null> {
			const headers = await signS3Headers({
				method: "HEAD",
				url: targetURL,
				region: options.region,
				accessKeyID,
				secretAccessKey,
				sessionToken: options.sessionToken,
				now: nowFn(),
			})

			const response = await fetchFn(baseURL, { method: "HEAD", headers, ...(signal ? { signal } : {}) })

			if (response.status === HTTP_NOT_FOUND) return null

			if (!response.ok) {
				throw new Error(`S3 HEAD ${cleanKey} failed with HTTP ${response.status}`)
			}

			return {
				size: parseContentLength(response.headers),
				etag: response.headers.get("etag") ?? undefined,
				cacheControl: response.headers.get("cache-control") ?? undefined,
				expires: response.headers.get("expires") ?? undefined,
			}
		},

		async readRange(
			offset: number,
			length: number,
			rangeOptions?: ObjectByteRangeOptions
		): Promise<ObjectByteRangeResult | null> {
			const end = Math.max(offset, offset + length - 1)
			const ifMatch = rangeOptions?.etag

			const headers = await signS3Headers({
				method: "GET",
				url: targetURL,
				region: options.region,
				accessKeyID,
				secretAccessKey,
				sessionToken: options.sessionToken,
				extraHeaders: {
					Range: `bytes=${offset}-${end}`,
					...(ifMatch ? { "If-Match": ifMatch } : {}),
				},
				now: nowFn(),
			})

			const response = await fetchFn(baseURL, {
				method: "GET",
				headers,
				...(rangeOptions?.signal ? { signal: rangeOptions.signal } : {}),
			})

			if (response.status === HTTP_PRECONDITION_FAILED) {
				throw new ObjectByteEtagMismatchError(`S3 ETag mismatch reading ${cleanKey}`)
			}

			if (response.status === HTTP_NOT_FOUND) return null

			if (response.status !== HTTP_PARTIAL_CONTENT && response.status !== HTTP_OK) {
				throw new Error(`S3 GET Range ${cleanKey} (${offset}+${length}) failed with HTTP ${response.status}`)
			}

			return {
				data: await response.arrayBuffer(),
				etag: response.headers.get("etag") ?? undefined,
				cacheControl: response.headers.get("cache-control") ?? undefined,
				expires: response.headers.get("expires") ?? undefined,
			}
		},
	}
}

/**
 * Options for {@link createGCSByteSource}.
 *
 * @public
 */
export interface GCSByteSourceOptions {
	bucket: string
	object: string
	/**
	 * Optional custom endpoint overriding `https://storage.googleapis.com` (for tests or private endpoints).
	 */
	endpoint?: string
	/**
	 * Static OAuth2 bearer token for private GCS buckets.
	 */
	accessToken?: string
	/**
	 * Optional token provider invoked per request (for example GCE/Cloud Run metadata server tokens).
	 */
	getAccessToken?: () => Promise<string | null> | string | null
	fetch?: typeof fetch
}

/**
 * Creates a thin Google Cloud Storage {@link ObjectByteSource} using HTTP byte-range reads.
 *
 * @public
 */
export function createGCSByteSource(options: GCSByteSourceOptions): ObjectByteSource {
	const cleanObject = options.object.replace(/^\/+/u, "")
	const encodedObject = cleanObject.split("/").map(encodeURIComponent).join("/")
	const origin = (options.endpoint ?? "https://storage.googleapis.com").replace(/\/+$/u, "")
	const url = `${origin}/${encodeURIComponent(options.bucket)}/${encodedObject}`

	const httpSource = createHTTPByteSource(url, {
		fetch: options.fetch,
		getHeaders: async (): Promise<Readonly<Record<string, string>>> => {
			const token = options.getAccessToken ? await options.getAccessToken() : (options.accessToken ?? null)

			return token ? { Authorization: `Bearer ${token}` } : {}
		},
	})

	return {
		key: `gs://${options.bucket}/${cleanObject}`,
		head: (signal) => httpSource.head(signal),
		readRange: (offset, length, rangeOptions) => httpSource.readRange(offset, length, rangeOptions),
	}
}
