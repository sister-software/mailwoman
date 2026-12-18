// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   /license/issued — the page Stripe returns a buyer to.
 *
 *   Browser-only: it reads `session_id` from the query and polls the license worker's claim route.
 *   A page that renders a key isn't for search engines.
 */

import BrowserOnly from "@docusaurus/BrowserOnly"
import Head from "@docusaurus/Head"
import Translate, { translate } from "@docusaurus/Translate"
import Layout from "@theme/Layout"
import type React from "react"

import { IssuedLicense } from "../../components/License/IssuedLicense.tsx"

const IssuedPage: React.FC = () => (
	<Layout
		title={translate({ id: "license.issued.title", message: "Your license" })}
		description={translate({
			id: "license.issued.description",
			message: "The page Stripe returns you to after payment: your key, once your payment is confirmed.",
		})}
	>
		<Head>
			<meta name="robots" content="noindex" />
		</Head>
		<main style={{ padding: "2rem", maxWidth: 800, margin: "0 auto" }}>
			<h1>
				<Translate id="license.issued.heading">Your license</Translate>
			</h1>
			<BrowserOnly fallback={<p>{translate({ id: "license.issued.loading", message: "Loading…" })}</p>}>
				{() => <IssuedLicense sessionID={new URLSearchParams(globalThis.location.search).get("session_id")} />}
			</BrowserOnly>
		</main>
	</Layout>
)

export default IssuedPage
