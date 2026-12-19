// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Pure statistical and geodetic helpers for the Mailwoman v12.5.0 offline scorer.
 */

/* oxlint-disable unicorn/numeric-separators-style -- standard statistical and Lanczos constants */
const C = {
	z95: 1.959963984540054,
	degToRad: Math.PI / 180,
	// oxlint-disable-next-line mailwoman/prefer-home -- standalone offline scorer outside workspace imports
	earthM: 6_371_000,
	pct: 100,
	seed: 20_261_208,
	uint32: 4_294_967_296,
	qLo: 0.025,
	qHi: 0.975,
	qMed: 0.5,
	lanczosG: 7,
	lanczos: [
		0.9999999999998099, 676.5203681218851, -1259.1392167224028, 771.3234287776531, -176.6150291621406,
		12.507343278686905, -0.13857109526572012, 9.984369578019572e-6, 1.5056327351493116e-7,
	],
}

/* oxlint-enable unicorn/numeric-separators-style */

export const round = (x, d = 2) => (x == null || !Number.isFinite(x) ? null : Math.round(x * 10 ** d) / 10 ** d)

const sum = (xs) => xs.reduce((a, b) => a + b, 0)

export function groupBy(rows, keyFn) {
	const map = new Map()

	for (const r of rows) {
		const k = keyFn(r)
		const arr = map.get(k)

		if (arr) {
			arr.push(r)
		} else {
			map.set(k, [r])
		}
	}

	return map
}

export const sortedEntries = (map) => [...map].toSorted((a, b) => String(a[0]).localeCompare(String(b[0])))

export function haversineM(lat1, lon1, lat2, lon2) {
	const dLat = (lat2 - lat1) * C.degToRad
	const dLon = (lon2 - lon1) * C.degToRad

	const a =
		Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * C.degToRad) * Math.cos(lat2 * C.degToRad) * Math.sin(dLon / 2) ** 2

	return 2 * C.earthM * Math.asin(Math.min(1, Math.sqrt(a)))
}

export function quantile(sorted, q) {
	if (!sorted.length) {
		return null
	}

	const pos = (sorted.length - 1) * q
	const lo = Math.floor(pos)
	const hi = Math.ceil(pos)

	return lo === hi ? sorted[lo] : sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo)
}

export function wilsonCI(k, n, z = C.z95) {
	if (n <= 0) {
		return { pct: null, lo: null, hi: null, half_width: null }
	}

	const p = k / n
	const z2 = z * z
	const denom = 1 + z2 / n
	const center = (p + z2 / (2 * n)) / denom
	const margin = (z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / denom
	const lo = Math.max(0, center - margin) * C.pct
	const hi = Math.min(1, center + margin) * C.pct

	return { pct: round(p * C.pct, 2), lo: round(lo, 2), hi: round(hi, 2), half_width: round((hi - lo) / 2, 2) }
}

function logGamma(z) {
	if (z < C.qMed) {
		return Math.log(Math.PI / Math.sin(Math.PI * z)) - logGamma(1 - z)
	}

	const zm1 = z - 1
	let x = C.lanczos[0]

	for (let i = 1; i < C.lanczosG + 2; i += 1) {
		x += C.lanczos[i] / (zm1 + i)
	}

	const t = zm1 + C.lanczosG + C.qMed

	return C.qMed * Math.log(2 * Math.PI) + (zm1 + C.qMed) * Math.log(t) - t + Math.log(x)
}

export function exactMcNemar(n10, n01) {
	const d = n10 + n01

	if (d === 0) {
		return 1
	}

	const logHalfN = -d * Math.LN2
	let tail = 0

	for (let i = 0; i <= Math.min(n10, n01); i += 1) {
		tail += Math.exp(logGamma(d + 1) - logGamma(i + 1) - logGamma(d - i + 1) + logHalfN)
	}

	return Math.min(1, 2 * tail)
}

export function holmAdjust(items) {
	const indexed = items.map((item, idx) => ({ ...item, idx })).toSorted((a, b) => a.p - b.p)
	const result = new Map()
	let runningMax = 0

	for (let i = 0; i < indexed.length; i += 1) {
		runningMax = Math.max(runningMax, Math.min(1, indexed[i].p * (indexed.length - i)))
		result.set(indexed[i].key, runningMax)
	}

	return result
}

function mulberry32(seed) {
	let a = seed >>> 0

	return () => {
		// oxlint-disable-next-line mailwoman/prefer-home -- standalone offline scorer outside workspace imports
		a = (a + 0x6d_2b_79_f5) >>> 0
		let t = Math.imul(a ^ (a >>> 15), 1 | a)
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t

		return ((t ^ (t >>> 14)) >>> 0) / C.uint32
	}
}

export function clusterPairedBootstrapCI(rows, fnA, fnB, iters, seed = C.seed) {
	const clusterMap = new Map()

	for (const r of rows) {
		const cid = r.cluster_id || r.base_id || r.id
		const bucket = clusterMap.get(cid) ?? { n: 0, diffSum: 0 }
		bucket.n += 1
		bucket.diffSum += Number(Boolean(fnA(r))) - Number(Boolean(fnB(r)))
		clusterMap.set(cid, bucket)
	}

	const clusters = [...clusterMap.values()]
	const k = clusters.length

	if (k < 2) {
		return { delta_pp: null, ci_lo: null, ci_hi: null, clusters: k }
	}

	const totalN = sum(clusters.map((c) => c.n))
	const totalDiff = sum(clusters.map((c) => c.diffSum))
	const rng = mulberry32(seed)
	const samples = new Float64Array(iters)

	for (let b = 0; b < iters; b += 1) {
		let sN = 0
		let sDiff = 0

		for (let i = 0; i < k; i += 1) {
			const c = clusters[Math.floor(rng() * k)]
			sN += c.n
			sDiff += c.diffSum
		}

		samples[b] = (sDiff / sN) * C.pct
	}

	samples.sort()

	return {
		delta_pp: round((totalDiff / totalN) * C.pct, 2),
		ci_lo: round(quantile(samples, C.qLo), 2),
		ci_hi: round(quantile(samples, C.qHi), 2),
		clusters: k,
	}
}

export function computeClusterICC(rows, hitFn) {
	const groups = [...groupBy(rows, (r) => r.base_id || r.cluster_id || r.id).values()].map((arr) =>
		arr.map((r) => Number(Boolean(hitFn(r))))
	)

	const k = groups.length
	const nTotal = rows.length

	if (k < 2 || nTotal <= k) {
		return { icc: 0, deff: 1, n_eff: nTotal, clusters: k }
	}

	const grandMean = sum(groups.map(sum)) / nTotal
	const sumM2 = sum(groups.map((g) => g.length * g.length))
	let ssb = 0
	let ssw = 0

	for (const vals of groups) {
		const gMean = sum(vals) / vals.length
		ssb += vals.length * (gMean - grandMean) ** 2
		ssw += sum(vals.map((v) => (v - gMean) ** 2))
	}

	const msb = ssb / (k - 1)
	const msw = ssw / (nTotal - k)
	const m0 = (nTotal - sumM2 / nTotal) / (k - 1)
	const denom = msb + (m0 - 1) * msw
	const icc = denom > 0 ? Math.max(0, (msb - msw) / denom) : 0
	const mMean = nTotal / k
	const deff = 1 + (mMean - 1) * icc

	return {
		icc: round(icc, 3),
		deff: round(deff, 2),
		n_eff: round(nTotal / deff, 1),
		clusters: k,
		mean_cluster_size: round(mMean, 2),
	}
}
