// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * WebGL2 draw passes for standard walls, `RECP` recipe walls, roofs, outlines, and shadows.
 */

import { MIN_DRAW_OPACITY } from "../dither.ts"
import type { CompactFrameUniforms, PreparedTileDraw } from "./look-uniforms.ts"
import type { CompactProgramSet, CompactShaderProgram } from "./shader.ts"

const SHADOW_STENCIL_BIT = 0x80
const ROOF_OUTLINE_RGB: readonly [number, number, number] = [181 / 255, 175 / 255, 164 / 255]

interface PassBinders {
	readonly bindFrameUniforms: (program: CompactShaderProgram) => void
	readonly bindTileUniforms: (program: CompactShaderProgram, entry: PreparedTileDraw) => void
}

function drawWallBatch(
	gl: WebGL2RenderingContext,
	program: CompactShaderProgram,
	tiles: readonly PreparedTileDraw[],
	binders: PassBinders,
	useRecipe: boolean
): void {
	const entries = useRecipe
		? tiles.filter((entry) => entry.tile.recipeWallVAO && entry.tile.recipeWallCount > 0)
		: tiles

	if (!entries.length) return

	gl.useProgram(program.program)
	binders.bindFrameUniforms(program)

	for (const entry of entries) {
		binders.bindTileUniforms(program, entry)
		gl.bindVertexArray(useRecipe ? entry.tile.recipeWallVAO : entry.tile.wallVAO)
		gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, useRecipe ? entry.tile.recipeWallCount : entry.tile.wallCount)
	}
}

/**
 * Draws opaque and dither-faded walls (including split `RECP` recipe walls) and roofs.
 */
export function drawCompactSolidPasses(
	gl: WebGL2RenderingContext,
	programs: CompactProgramSet,
	opaqueTiles: readonly PreparedTileDraw[],
	fadeTiles: readonly PreparedTileDraw[],
	binders: PassBinders
): void {
	gl.enable(gl.CULL_FACE)
	gl.cullFace(gl.BACK)
	gl.frontFace(gl.CCW)
	gl.enable(gl.POLYGON_OFFSET_FILL)
	gl.polygonOffset(1, 1)

	drawWallBatch(gl, programs.wallOpaque, opaqueTiles, binders, false)
	drawWallBatch(gl, programs.recipeWallOpaque, opaqueTiles, binders, true)
	drawWallBatch(gl, programs.wall, fadeTiles, binders, false)
	drawWallBatch(gl, programs.recipeWall, fadeTiles, binders, true)

	gl.disable(gl.POLYGON_OFFSET_FILL)
	gl.disable(gl.CULL_FACE)

	for (const [program, entries] of [
		[programs.roofOpaque, opaqueTiles],
		[programs.roof, fadeTiles],
	] as const) {
		if (!entries.length) continue

		gl.useProgram(program.program)
		binders.bindFrameUniforms(program)

		for (const entry of entries) {
			binders.bindTileUniforms(program, entry)
			gl.bindVertexArray(entry.tile.roofVAO)
			gl.drawElements(gl.TRIANGLES, entry.tile.roofIndexCount, gl.UNSIGNED_INT, 0)
		}
	}
}

/**
 * Draws roof-edge perimeter lines for both standard and `RECP` recipe buildings.
 */
export function drawCompactRoofOutlinePass(
	gl: WebGL2RenderingContext,
	programs: CompactProgramSet,
	_frameUniforms: CompactFrameUniforms,
	tiles: readonly PreparedTileDraw[],
	outlineAlpha: number,
	binders: PassBinders
): void {
	if (!tiles.length || outlineAlpha <= MIN_DRAW_OPACITY) return

	gl.enable(gl.BLEND)
	gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA)
	gl.depthMask(false)
	gl.useProgram(programs.roofOutline.program)
	binders.bindFrameUniforms(programs.roofOutline)

	const colorLoc = programs.roofOutline.uniforms.get("u_outline_color") ?? null
	const alphaLoc = programs.roofOutline.uniforms.get("u_outline_alpha") ?? null
	gl.uniform3f(colorLoc, ROOF_OUTLINE_RGB[0], ROOF_OUTLINE_RGB[1], ROOF_OUTLINE_RGB[2])
	gl.uniform1f(alphaLoc, outlineAlpha)

	for (const entry of tiles) {
		binders.bindTileUniforms(programs.roofOutline, entry)
		gl.bindVertexArray(entry.tile.wallVAO)
		gl.drawArraysInstanced(gl.LINES, 2, 2, entry.tile.wallCount)

		if (entry.tile.recipeWallVAO && entry.tile.recipeWallCount > 0) {
			gl.bindVertexArray(entry.tile.recipeWallVAO)
			gl.drawArraysInstanced(gl.LINES, 2, 2, entry.tile.recipeWallCount)
		}
	}

	gl.disable(gl.BLEND)
	gl.depthMask(true)
}

/**
 * Casts stencil-masked directional ground shadows for standard walls, `RECP` recipe walls, and roofs.
 */
export function drawCompactShadowPasses(
	gl: WebGL2RenderingContext,
	programs: CompactProgramSet,
	shadowPassTiles: readonly PreparedTileDraw[],
	binders: PassBinders
): void {
	gl.enable(gl.BLEND)
	gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA)
	gl.depthMask(false)
	gl.enable(gl.STENCIL_TEST)
	gl.stencilMask(SHADOW_STENCIL_BIT)
	gl.clearStencil(0)
	gl.clear(gl.STENCIL_BUFFER_BIT)
	gl.stencilFunc(gl.NOTEQUAL, SHADOW_STENCIL_BIT, SHADOW_STENCIL_BIT)
	gl.stencilOp(gl.KEEP, gl.KEEP, gl.REPLACE)

	gl.useProgram(programs.wallShadow.program)
	binders.bindFrameUniforms(programs.wallShadow)

	for (const entry of shadowPassTiles) {
		binders.bindTileUniforms(programs.wallShadow, entry)
		gl.bindVertexArray(entry.tile.wallVAO)
		gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, entry.tile.wallCount)

		if (entry.tile.recipeWallVAO && entry.tile.recipeWallCount > 0) {
			gl.bindVertexArray(entry.tile.recipeWallVAO)
			gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, entry.tile.recipeWallCount)
		}
	}

	gl.useProgram(programs.roofShadow.program)
	binders.bindFrameUniforms(programs.roofShadow)

	for (const entry of shadowPassTiles) {
		binders.bindTileUniforms(programs.roofShadow, entry)
		gl.bindVertexArray(entry.tile.roofVAO)
		gl.drawElements(gl.TRIANGLES, entry.tile.roofIndexCount, gl.UNSIGNED_INT, 0)
	}

	gl.stencilMask(0xff)
	gl.disable(gl.STENCIL_TEST)
	gl.disable(gl.BLEND)
	gl.depthMask(true)
}
