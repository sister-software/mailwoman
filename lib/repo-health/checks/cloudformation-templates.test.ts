// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, test } from "vitest"

import { DiagnosticSeverity } from "#repo-health/check"
import {
	cloudformationTemplatesCheck,
	validateCloudFormationSource,
} from "#repo-health/checks/cloudformation-templates"
import { collectRepoContext } from "#repo-health/index"

describe("the AWS CloudFormation template check", () => {
	test("validates every tracked deploy/aws template with zero errors or warnings", async () => {
		const context = await collectRepoContext()
		const diagnostics = await cloudformationTemplatesCheck.run(context)

		expect(diagnostics).toEqual([])
	})

	test("reports a schema error when a template uses an unknown CloudFormation property", () => {
		const broken = [
			'AWSTemplateFormatVersion: "2010-09-09"',
			"Resources:",
			"  BadBucket:",
			"    Type: AWS::S3::Bucket",
			"    Properties:",
			"      NonExistentProperty: true",
		].join("\n")

		const diagnostics = validateCloudFormationSource(broken, "deploy/aws/broken.yaml")

		expect(diagnostics.length).toBeGreaterThan(0)
		expect(diagnostics.some((d) => d.severity === DiagnosticSeverity.Error)).toBe(true)
	})
})
