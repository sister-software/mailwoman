// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, test } from "vitest"

import { summarizeTestNGReport } from "#release-kit/release/ogc-ets/ets-report"

describe("summarizeTestNGReport", () => {
	test("parses counts and failed or skipped details", () => {
		const xml = `<?xml version="1.0" encoding="UTF-8"?>
<testng-results ignored="0" total="3" passed="1" failed="1" skipped="1">
  <suite name="ogcapi-features-1.0">
    <test-method status="PASS" name="okTest" description="Passes"/>
    <test-method status="FAIL" name="badTest" description="Fails">
      <params><param index="0"><value><![CDATA[places]]></value></param></params>
      <exception><message><![CDATA[Expected 200]]></message></exception>
    </test-method>
    <test-method status="SKIP" name="skipTest" description="Optional CRS">
      <exception><message><![CDATA[CRS not declared]]></message></exception>
    </test-method>
  </suite>
</testng-results>`

		expect(summarizeTestNGReport(xml)).toEqual({
			total: 3,
			passed: 1,
			failed: 1,
			skipped: 1,
			tests: [
				{ status: "FAIL", name: "badTest", description: "Fails", parameters: ["places"], message: "Expected 200" },
				{ status: "SKIP", name: "skipTest", description: "Optional CRS", parameters: [], message: "CRS not declared" },
			],
		})
	})
})
