// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import Link from "@docusaurus/Link"
import Heading from "@theme/Heading"
import Layout from "@theme/Layout"
import type { ReactNode } from "react"

import { DeploymentCalculator } from "../components/DeploymentCalculator/DeploymentCalculator.tsx"

/**
 * Interactive cloud deployment architecture and TCO break-even calculator page.
 */
export default function DeploymentCalculatorPage(): ReactNode {
	return (
		<Layout
			title="Deployment Cost Calculator"
			description="Compare Cloudflare Workers + R2, serverless ObjectRangeVFS, local-SSD Fargate/GCE/VM, and multi-cloud hybrid costs against hosted geocoding APIs."
		>
			<main className="container margin-vert--lg">
				<Heading as="h1">Deployment Cost Calculator</Heading>
				<p>
					Compare self-hosted Mailwoman topologies (Cloudflare Workers + R2, AWS/GCP serverless ObjectRangeVFS, local
					SSD compute, and multi-cloud R2 tile hybrids) against AWS Amazon Location v2, Google Maps Platform, Azure Maps
					Gen2, and Mapbox v6. See <Link to="/pricing">Pricing</Link> for license plan terms.
				</p>
				<DeploymentCalculator />
			</main>
		</Layout>
	)
}
