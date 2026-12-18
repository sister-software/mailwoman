// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Parses TestNG XML reports written by OGC's TEAM Engine `ets-ogcapi-features10` suite.
 */

/**
 * One failed or skipped test extracted from a TestNG XML report.
 */
export interface OGCETSReportedTest {
	status: "FAIL" | "SKIP"
	name: string
	description: string
	parameters: string[]
	message: string
}

/**
 * Aggregate counts and failed or skipped details from a `testng-results.xml` document.
 */
interface OGCETSReportSummary {
	total: number
	passed: number
	failed: number
	skipped: number
	tests: OGCETSReportedTest[]
}

function xmlAttribute(attributes: string, name: string): string {
	return new RegExp(`\\b${name}="([^"]*)"`).exec(attributes)?.[1] ?? ""
}

/**
 * Reads test counts and failed or skipped details from a `testng-results.xml` document.
 */
export function summarizeTestNGReport(xml: string): OGCETSReportSummary {
	const header = /<testng-results([^>]*)>/.exec(xml)?.[1]

	if (header == null) throw new Error("the report has no <testng-results> element")

	const tests: OGCETSReportedTest[] = []

	for (const match of xml.matchAll(/<test-method([^>]*?)(?:\/>|>([\s\S]*?)<\/test-method>)/g)) {
		const attributes = match[1]!
		const status = xmlAttribute(attributes, "status")

		if (status !== "FAIL" && status !== "SKIP") continue

		const body = match[2] ?? ""

		tests.push({
			status,
			name: xmlAttribute(attributes, "name"),
			description: xmlAttribute(attributes, "description"),
			parameters: [...body.matchAll(/<value[^>]*>\s*<!\[CDATA\[([\s\S]*?)\]\]>/g)].map((value) => value[1]!.trim()),
			message: /<message>\s*<!\[CDATA\[([\s\S]*?)\]\]>/.exec(body)?.[1]?.trim() ?? "",
		})
	}

	return {
		total: Number(xmlAttribute(header, "total")),
		passed: Number(xmlAttribute(header, "passed")),
		failed: Number(xmlAttribute(header, "failed")),
		skipped: Number(xmlAttribute(header, "skipped")),
		tests,
	}
}
