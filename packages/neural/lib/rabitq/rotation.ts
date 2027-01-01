// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Deterministic orthogonal rotation matrices for Extended RaBitQ quantization.
 *
 * Uses seeded Gaussian draws (`SeededRandom`) and Modified Gram-Schmidt.
 *
 * Produces an orthogonal matrix `P` (`P^T P = I`) for every dimension `dim >= 1`.
 * Hashes canonical float32 matrix bytes with WebCrypto SHA-256.
 */

import { SeededRandom } from "@mailwoman/core/math/random"
import { hexOf, sha256Bytes } from "@mailwoman/license/crypto/digest"

const TWO_PI = 2 * Math.PI
const MIN_UNIFORM = 1e-12
const MIN_NORM = 1e-12

/**
 * Maximum redraw attempts per row if a random Gaussian sample lands in the prior span.
 */
const MAX_ORTHOGONAL_ATTEMPTS = 8

/**
 * Deterministic orthogonal rotation matrix paired with its canonical SHA-256 digest.
 *
 * @public
 */
export interface RaBitQRotation {
	/**
	 * Vector dimensionality `d` of the `d x d` orthogonal matrix.
	 */
	readonly dim: number

	/**
	 * Row-major `dim * dim` orthogonal matrix `P` satisfying `P^T P = I`.
	 */
	readonly matrix: Float32Array<ArrayBuffer>

	/**
	 * Lowercase 64-character hex SHA-256 digest of the canonical little-endian matrix bytes.
	 */
	readonly seedHash: string
}

/**
 * Draws one standard normal sample via Box-Muller using a seeded uniform generator.
 */
function nextGaussian(rng: SeededRandom): number {
	const u1 = Math.max(rng.random(), MIN_UNIFORM)
	const u2 = rng.random()

	return Math.sqrt(-2 * Math.log(u1)) * Math.cos(TWO_PI * u2)
}

/**
 * Builds a deterministic `dim x dim` row-major orthogonal matrix from `seed`.
 */
function buildOrthogonalMatrix(dim: number, seed: number | string): Float32Array<ArrayBuffer> {
	if (!Number.isInteger(dim) || dim < 1) {
		throw new RangeError(`RaBitQ rotation dimension must be a positive integer; received ${dim}`)
	}

	const rng = new SeededRandom(seed)
	const rows = new Float64Array(dim * dim)

	for (let r = 0; r < dim; r++) {
		const rowOff = r * dim

		for (let attempt = 0; attempt < MAX_ORTHOGONAL_ATTEMPTS; attempt++) {
			for (let c = 0; c < dim; c++) {
				rows[rowOff + c] = nextGaussian(rng)
			}

			// Two passes of Modified Gram-Schmidt preserve orthogonality near float64 precision.
			for (let pass = 0; pass < 2; pass++) {
				for (let prev = 0; prev < r; prev++) {
					const prevOff = prev * dim
					let dot = 0

					for (let c = 0; c < dim; c++) {
						dot += rows[rowOff + c]! * rows[prevOff + c]!
					}

					for (let c = 0; c < dim; c++) {
						rows[rowOff + c]! -= dot * rows[prevOff + c]!
					}
				}
			}

			let normSq = 0

			for (let c = 0; c < dim; c++) {
				const v = rows[rowOff + c]!

				normSq += v * v
			}

			if (normSq > MIN_NORM) {
				const invNorm = 1 / Math.sqrt(normSq)

				for (let c = 0; c < dim; c++) {
					rows[rowOff + c]! *= invNorm
				}

				break
			}
		}
	}

	const matrix = new Float32Array(new ArrayBuffer(dim * dim * 4))

	for (let i = 0; i < rows.length; i++) {
		matrix[i] = rows[i]!
	}

	return matrix
}

/**
 * Computes the canonical lowercase 64-hex-character SHA-256 digest of a rotation matrix.
 *
 * Writes the 4-byte little-endian dimension followed by little-endian float32 entries.
 *
 * @public
 */
export async function computeRotationMatrixHash(dim: number, matrix: Float32Array): Promise<string> {
	if (matrix.length !== dim * dim) {
		throw new RangeError(`expected ${dim * dim} matrix entries for dim=${dim}; received ${matrix.length}`)
	}

	const payload = new Uint8Array(new ArrayBuffer(4 + matrix.length * 4))
	const view = new DataView(payload.buffer)

	view.setUint32(0, dim >>> 0, true)

	for (let i = 0; i < matrix.length; i++) {
		view.setFloat32(4 + i * 4, matrix[i]!, true)
	}

	return hexOf(await sha256Bytes(payload))
}

/**
 * Generates a deterministic orthogonal rotation matrix of size `dim x dim` from `seed`
 * and computes its SHA-256 `seedHash` for version-bound RaBitQ headers.
 *
 * @public
 */
export async function createRaBitQRotation(dim: number, seed: number | string): Promise<RaBitQRotation> {
	const matrix = buildOrthogonalMatrix(dim, seed)
	const seedHash = await computeRotationMatrixHash(dim, matrix)

	return { dim, matrix, seedHash }
}

/**
 * Applies `rotation.matrix` (`P`) to `vector` (`x`), writing `P x` into `out` (or a new array).
 *
 * @public
 */
export function rotateVector(rotation: RaBitQRotation, vector: ArrayLike<number>, out?: Float32Array): Float32Array {
	const { dim, matrix } = rotation

	if (vector.length !== dim) {
		throw new RangeError(`vector length ${vector.length} does not match rotation dim ${dim}`)
	}

	const dst = out ?? new Float32Array(dim)

	if (dst.length < dim) {
		throw new RangeError(`output length ${dst.length} is smaller than rotation dim ${dim}`)
	}

	for (let r = 0; r < dim; r++) {
		const rowBase = r * dim
		let sum = 0

		for (let c = 0; c < dim; c++) {
			sum += matrix[rowBase + c]! * vector[c]!
		}

		dst[r] = sum
	}

	return dst
}
