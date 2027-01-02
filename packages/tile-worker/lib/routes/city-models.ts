// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   City models as 3D Tiles 1.1, one file per request, from the tiles bucket's `3dtiles/`
 *   prefix, and landmark models as single binary glTF files from its `landmarks/` prefix.
 *
 *   The converter stores each file gzipped.
 *   The route sends the stored bytes with `Content-Encoding: gzip`, so the Worker
 *   passes them through and the browser decompresses them.
 *
 *   Each request reads one file of one tileset.
 *   The route offers no listing, so a whole city can be fetched only file by file,
 *   as the renderer asks for it.
 */

import { ResourceError } from "@mailwoman/sdk/errors/schema"
import type { Context } from "hono"

import type { TileWorkerHono } from "#caching"
import { assertR2KeyMatch, assertR2ObjectBody } from "#storage"

/**
 * A converted tileset's directory name, such
 * as `13101_chiyoda-ku_pref_2025_citygml_1_op_bldg_3dtiles_13101_chiyoda-ku_lod2`.
 */
export const CITY_TILESET_NAME = "[a-zA-Z0-9_.\\-]+"

/**
 * A file path inside a tileset: `/`-separated names ending in `.json` or `.glb`.
 */
export const CITY_TILESET_FILE = "[a-zA-Z0-9_\\-]+(?:/[a-zA-Z0-9_\\-]+)*\\.(?:json|glb)"

const CONTENT_TYPES: Readonly<Record<string, string>> = {
	json: "application/json",
	glb: "model/gltf-binary",
	bin: "application/octet-stream",
}

/**
 * Serves one file of a converted city tileset.
 */
export async function serveCityModelFile(c: Context<TileWorkerHono>): Promise<Response> {
	const tileset = c.req.param("tileset") ?? ""
	const file = c.req.param("file") ?? ""
	const extension = file.slice(file.lastIndexOf(".") + 1)
	const contentType = CONTENT_TYPES[extension]

	if (!tileset || !file || !contentType) throw ResourceError.from(400, "Invalid city model path")

	return serveGzippedObject(c, `3dtiles/${tileset}/${file}`, contentType)
}

/**
 * A converted landmark model's path under `landmarks/`: either a legacy flat file such as
 * `eiffel-tower.glb` or a content-addressed LOD path such as `brooklyn-bridge/a1b2c3d4-lod0.glb`.
 */
export const LANDMARK_MODEL_FILE = "[a-z0-9]+(?:-[a-z0-9]+)*(?:/[0-9a-f]{8,64}(?:-lod[0-9]+)?)?\\.glb"

const MUTABLE_CACHE_CONTROL = "public, max-age=86400"
const IMMUTABLE_CACHE_CONTROL = "public, max-age=31536000, immutable"
const CATALOG_CACHE_CONTROL = "public, max-age=300, stale-while-revalidate=86400"

/**
 * Exact route path for the public R2-hosted landmarks catalog JSON.
 */
export const LANDMARK_CATALOG_ROUTE = "/landmarks/catalog.json"

/**
 * Serves the public R2-hosted landmarks catalog JSON from `landmarks/catalog.json`.
 */
export async function serveLandmarkCatalog(c: Context<TileWorkerHono>): Promise<Response> {
	return serveGzippedObject(c, "landmarks/catalog.json", CONTENT_TYPES["json"]!, CATALOG_CACHE_CONTROL)
}

/**
 * Serves one converted landmark model from the tiles bucket's `landmarks/` prefix.
 *
 * Content-addressed paths containing a subdirectory segment receive immutable cache headers.
 */
export async function serveLandmarkModel(c: Context<TileWorkerHono>): Promise<Response> {
	const file = c.req.param("file") ?? ""

	if (!file) throw ResourceError.from(400, "Invalid landmark model path")

	const cacheControl = file.includes("/") ? IMMUTABLE_CACHE_CONTROL : MUTABLE_CACHE_CONTROL

	return serveGzippedObject(c, `landmarks/${file}`, CONTENT_TYPES["glb"]!, cacheControl)
}

/**
 * A content-addressed `MWF1` foliage pack under `foliage/`, such as `505f10f7-pack.bin`.
 */
export const FOLIAGE_PACK_FILE = "[0-9a-f]{8,64}-pack\\.bin"

/**
 * Serves one content-addressed `MWF1` foliage pack from the tiles bucket's `foliage/` prefix.
 */
export async function serveFoliagePack(c: Context<TileWorkerHono>): Promise<Response> {
	const file = c.req.param("file") ?? ""

	if (!file) throw ResourceError.from(400, "Invalid foliage pack path")

	return serveGzippedObject(c, `foliage/${file}`, CONTENT_TYPES["bin"]!, IMMUTABLE_CACHE_CONTROL)
}

/**
 * Sends a stored gzipped object with `Content-Encoding: gzip`, so the browser decompresses it.
 */
async function serveGzippedObject(
	c: Context<TileWorkerHono>,
	key: string,
	contentType: string,
	cacheControl: string = MUTABLE_CACHE_CONTROL
): Promise<Response> {
	const object = await c.env.MAILWOMAN_TILES_BUCKET.get(key)

	assertR2KeyMatch(object)
	assertR2ObjectBody(object)

	const response = new Response(c.req.method === "HEAD" ? null : object.body, {
		encodeBody: "manual",
		headers: {
			"Content-Type": contentType,
			"Content-Encoding": "gzip",
			"Content-Length": String(object.size),
			Etag: object.httpEtag,
			"Cache-Control": cacheControl,
		},
	})

	// The response cache would store the gzip bytes as an unencoded body, so this route
	// answers from R2 every time and the browser caches by `Cache-Control`.
	return response
}
