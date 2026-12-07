// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * The example uses the address and coordinates from Earth's recorded response.
 */
export const heroExample = {
	landmark: "Empire State Building",
	query: "350 5th Ave, New York, NY 10118",
	lang: "en",
	coordinates: [-73.985, 40.7478],
	tier: "interpolated address, ±64 m",
	zoom: 15.5,
	recordedOn: "2026-10-22",
} as const
