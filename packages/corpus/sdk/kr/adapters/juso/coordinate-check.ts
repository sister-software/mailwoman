// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Runtime checks that refuse South Korean coordinate and entrance-point files
 * before any text-only Juso reader parses them.
 *
 * South Korea's Road Name Address Act Article 25(10) (`도로명주소법 제25조 제10항`) restricts
 * exporting spatial address maps (`주소정보기본도`, `주소정보안내도`) without ministerial permission.
 * Enforcement Decree Article 46 (`시행령 제46조`) requires a separate application for entrance-coordinate
 * summaries (`도로명주소 위치정보요약DB`, `entrc_<region>.txt`) and electronic address maps (`도로명주소 전자지도`).
 *
 * Only the coordinate-free text registers (`주소DB`, `영문도로명주소DB`) may enter the training corpus.
 */

import { basename, type PathBuilderLike } from "path-ts"

/**
 * Filename and archive-member patterns that identify coordinate, entrance-point, or GIS products.
 */
const RESTRICTED_NAME_PATTERNS: ReadonlyArray<readonly [pattern: RegExp, label: string]> = [
	[/(?:^|[/\\_-])entrc(?:[_.-]|$)/iu, "entrance-coordinate file (entrc_*)"],
	[/korea-feb2017/iu, "legacy 2017 OpenAddresses entrance-coordinate upload (korea-feb2017)"],
	[
		/위치정보요약|위치정보|전자지도|주소정보기본도|주소정보안내도|기본도|안내도|배경지도|기초구역도|좌표/u,
		"restricted Korean spatial or coordinate product",
	],
	[/\.(?:shp|shx|dbf|prj|geojson|gpkg|kml|kmz)$/iu, "GIS geometry file"],
]

/**
 * Unambiguous column header tokens that identify coordinate fields on their own.
 *
 * Short words that also appear as Korean place or building names (`경도`, `위도`, `x`, `y`, `lat`, `lon`, `lng`)
 * are matched only when both axes of a coordinate pair appear in the same row.
 */
const COORDINATE_HEADER_NAMES: ReadonlySet<string> = new Set([
	"x좌표",
	"y좌표",
	"출입구x좌표",
	"출입구y좌표",
	"latitude",
	"longitude",
	"entrc_x",
	"entrc_y",
	"pos_x",
	"pos_y",
	"tm_x",
	"tm_y",
	"x_coord",
	"y_coord",
	"coord_x",
	"coord_y",
	"wgs84_x",
	"wgs84_y",
])

/**
 * Decimal WGS84 longitude values covering the Korean peninsula (`124` to `132` degrees East).
 */
const KOREA_WGS84_LON = /^1(?:2[4-9]|3[0-2])\.\d{3,}$/u

/**
 * Decimal WGS84 latitude values covering the Korean peninsula (`33` to `39.999...` degrees North).
 */
const KOREA_WGS84_LAT = /^3[3-9]\.\d{3,}$/u

/**
 * Decimal planar coordinates in Korea's TM projections (EPSG:5179 / EPSG:5174, five to seven integer digits).
 */
const KOREA_TM_FLOAT = /^\d{5,7}\.\d+$/u

const STATUTE_NOTICE =
	"Coordinate and entrance-point products are refused under 도로명주소법 제25조 제10항 and 시행령 제46조."

/**
 * Refuses an archive path or ZIP member matching a Korean coordinate,
 * entrance-point, or spatial-map product.
 */
export function assertCoordinateFreeJusoArchive(archivePath: PathBuilderLike, memberNames: readonly string[]): void {
	const archiveName = basename(archivePath.toString())

	for (const [pattern, label] of RESTRICTED_NAME_PATTERNS) {
		if (pattern.test(archiveName)) {
			throw new Error(`juso-kr: archive ${archiveName} matched ${label}. ${STATUTE_NOTICE}`)
		}
	}

	for (const member of memberNames) {
		for (const [pattern, label] of RESTRICTED_NAME_PATTERNS) {
			if (pattern.test(member)) {
				throw new Error(`juso-kr: member ${member} in ${archiveName} matched ${label}. ${STATUTE_NOTICE}`)
			}
		}
	}
}

/**
 * Refuses a delimited row whose column count falls outside the published text-only schema.
 *
 * Also refuses rows containing coordinate header labels or Korean WGS84 or TM coordinate pairs.
 */
export function assertCoordinateFreeJusoRow(
	memberName: string,
	columns: readonly string[],
	expectedColumnCounts: readonly number[]
): void {
	if (columns.length === 1 && columns[0] === "") return

	if (!expectedColumnCounts.includes(columns.length)) {
		throw new Error(
			`juso-kr: member ${memberName} has ${columns.length} pipe-delimited columns, expected ` +
				`${expectedColumnCounts.join(" or ")}. ${STATUTE_NOTICE}`
		)
	}

	let hasWgsLon = false
	let hasWgsLat = false
	let tmFloatCount = 0
	let hasBareXHeader = false
	let hasBareYHeader = false
	let hasShortLonHeader = false
	let hasShortLatHeader = false
	let hasKrLonHeader = false
	let hasKrLatHeader = false

	for (const rawValue of columns) {
		const value = rawValue.trim()

		if (!value) continue

		const lowered = value.toLowerCase()

		if (COORDINATE_HEADER_NAMES.has(lowered)) {
			throw new Error(`juso-kr: member ${memberName} contains coordinate header column "${value}". ${STATUTE_NOTICE}`)
		}

		if (lowered === "x") {
			hasBareXHeader = true
		}

		if (lowered === "y") {
			hasBareYHeader = true
		}

		if (lowered === "lon" || lowered === "lng") {
			hasShortLonHeader = true
		}

		if (lowered === "lat") {
			hasShortLatHeader = true
		}

		if (value === "경도") {
			hasKrLonHeader = true
		}

		if (value === "위도") {
			hasKrLatHeader = true
		}

		if (value.includes(".")) {
			if (KOREA_WGS84_LON.test(value)) {
				hasWgsLon = true
			}

			if (KOREA_WGS84_LAT.test(value)) {
				hasWgsLat = true
			}

			if (KOREA_TM_FLOAT.test(value)) {
				tmFloatCount += 1
			}
		}
	}

	if (
		(hasBareXHeader && hasBareYHeader) ||
		(hasShortLonHeader && hasShortLatHeader) ||
		(hasKrLonHeader && hasKrLatHeader)
	) {
		throw new Error(`juso-kr: member ${memberName} contains coordinate header columns. ${STATUTE_NOTICE}`)
	}

	if ((hasWgsLon && hasWgsLat) || tmFloatCount >= 2) {
		throw new Error(`juso-kr: member ${memberName} contains coordinate-valued columns. ${STATUTE_NOTICE}`)
	}
}
