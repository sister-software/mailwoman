// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: MIT

/**
 * Pure synchronous FIPS 180-4 SHA-256 digest for deterministic ID derivation in isomorphic
 * packages (`@mailwoman/core`, browsers, Workers, React Native, and Node) without Node builtins.
 */

const K = new Uint32Array([
	0x42_8a_2f_98, 0x71_37_44_91, 0xb5_c0_fb_cf, 0xe9_b5_db_a5, 0x39_56_c2_5b, 0x59_f1_11_f1, 0x92_3f_82_a4,
	0xab_1c_5e_d5, 0xd8_07_aa_98, 0x12_83_5b_01, 0x24_31_85_be, 0x55_0c_7d_c3, 0x72_be_5d_74, 0x80_de_b1_fe,
	0x9b_dc_06_a7, 0xc1_9b_f1_74, 0xe4_9b_69_c1, 0xef_be_47_86, 0x0f_c1_9d_c6, 0x24_0c_a1_cc, 0x2d_e9_2c_6f,
	0x4a_74_84_aa, 0x5c_b0_a9_dc, 0x76_f9_88_da, 0x98_3e_51_52, 0xa8_31_c6_6d, 0xb0_03_27_c8, 0xbf_59_7f_c7,
	0xc6_e0_0b_f3, 0xd5_a7_91_47, 0x06_ca_63_51, 0x14_29_29_67, 0x27_b7_0a_85, 0x2e_1b_21_38, 0x4d_2c_6d_fc,
	0x53_38_0d_13, 0x65_0a_73_54, 0x76_6a_0a_bb, 0x81_c2_c9_2e, 0x92_72_2c_85, 0xa2_bf_e8_a1, 0xa8_1a_66_4b,
	0xc2_4b_8b_70, 0xc7_6c_51_a3, 0xd1_92_e8_19, 0xd6_99_06_24, 0xf4_0e_35_85, 0x10_6a_a0_70, 0x19_a4_c1_16,
	0x1e_37_6c_08, 0x27_48_77_4c, 0x34_b0_bc_b5, 0x39_1c_0c_b3, 0x4e_d8_aa_4a, 0x5b_9c_ca_4f, 0x68_2e_6f_f3,
	0x74_8f_82_ee, 0x78_a5_63_6f, 0x84_c8_78_14, 0x8c_c7_02_08, 0x90_be_ff_fa, 0xa4_50_6c_eb, 0xbe_f9_a3_f7,
	0xc6_71_78_f2,
])

const INITIAL_HASH = new Uint32Array([
	0x6a_09_e6_67, 0xbb_67_ae_85, 0x3c_6e_f3_72, 0xa5_4f_f5_3a, 0x51_0e_52_7f, 0x9b_05_68_8c, 0x1f_83_d9_ab,
	0x5b_e0_cd_19,
])

const BLOCK_BYTES = 64
const BLOCK_WORDS = 16
const SCHEDULE_WORDS = 64
const ENCODER = new TextEncoder()

function rotr(value: number, bits: number): number {
	return (value >>> bits) | (value << (32 - bits))
}

/**
 * Computes a lowercase hexadecimal SHA-256 digest synchronously over UTF-8 text or raw bytes.
 */
export function sha256Hex(input: string | Uint8Array): string {
	const bytes = typeof input === "string" ? ENCODER.encode(input) : input
	const bitLength = BigInt(bytes.byteLength) * 8n
	const totalBytes = Math.ceil((bytes.byteLength + 9) / BLOCK_BYTES) * BLOCK_BYTES
	const padded = new Uint8Array(totalBytes)
	padded.set(bytes)
	padded[bytes.byteLength] = 0x80

	const view = new DataView(padded.buffer)
	view.setBigUint64(totalBytes - 8, bitLength, false)

	let h0 = INITIAL_HASH[0]!
	let h1 = INITIAL_HASH[1]!
	let h2 = INITIAL_HASH[2]!
	let h3 = INITIAL_HASH[3]!
	let h4 = INITIAL_HASH[4]!
	let h5 = INITIAL_HASH[5]!
	let h6 = INITIAL_HASH[6]!
	let h7 = INITIAL_HASH[7]!

	const schedule = new Uint32Array(SCHEDULE_WORDS)

	for (let offset = 0; offset < totalBytes; offset += BLOCK_BYTES) {
		for (let i = 0; i < BLOCK_WORDS; i++) {
			schedule[i] = view.getUint32(offset + i * 4, false)
		}

		for (let i = BLOCK_WORDS; i < SCHEDULE_WORDS; i++) {
			const w15 = schedule[i - 15]!
			const w2 = schedule[i - 2]!
			const s0 = rotr(w15, 7) ^ rotr(w15, 18) ^ (w15 >>> 3)
			const s1 = rotr(w2, 17) ^ rotr(w2, 19) ^ (w2 >>> 10)
			schedule[i] = (schedule[i - 16]! + s0 + schedule[i - 7]! + s1) >>> 0
		}

		let a = h0
		let b = h1
		let c = h2
		let d = h3
		let e = h4
		let f = h5
		let g = h6
		let h = h7

		for (let i = 0; i < SCHEDULE_WORDS; i++) {
			const s1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)
			const ch = (e & f) ^ (~e & g)
			const temp1 = (h + s1 + ch + K[i]! + schedule[i]!) >>> 0
			const s0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)
			const maj = (a & b) ^ (a & c) ^ (b & c)
			const temp2 = (s0 + maj) >>> 0

			h = g
			g = f
			f = e
			e = (d + temp1) >>> 0
			d = c
			c = b
			b = a
			a = (temp1 + temp2) >>> 0
		}

		h0 = (h0 + a) >>> 0
		h1 = (h1 + b) >>> 0
		h2 = (h2 + c) >>> 0
		h3 = (h3 + d) >>> 0
		h4 = (h4 + e) >>> 0
		h5 = (h5 + f) >>> 0
		h6 = (h6 + g) >>> 0
		h7 = (h7 + h) >>> 0
	}

	return [h0, h1, h2, h3, h4, h5, h6, h7].map((word) => word.toString(16).padStart(8, "0")).join("")
}
