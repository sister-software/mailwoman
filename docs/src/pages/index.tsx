// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import Link from "@docusaurus/Link"
import { PRICE_MONTHLY } from "@mailwoman/license/product/plans"
import CodeBlock from "@theme/CodeBlock"
import Heading from "@theme/Heading"
import Layout from "@theme/Layout"
import clsx from "clsx"
import { lazy, Suspense, useEffect, useState, type ReactNode } from "react"

import { CoverageSection } from "../components/CoverageMap/CoverageSection.tsx"
import { TourStops } from "../components/HeroMap/tour.ts"
import { HeroSearch } from "../components/HeroSearch/HeroSearch.tsx"
import { ParserPlayground } from "../components/ParserPlayground/ParserPlayground.tsx"
import { useMediaQuery } from "../hooks/media-query.ts"
import { useSiteConfig } from "../hooks/site.ts"
import { useCodeSnippet } from "../hooks/snippet.ts"

import styles from "./index.module.css"

/**
 * Matches the desktop breakpoint where the hero panel sits beside open map canvas.
 *
 * Narrower viewports hide the map and skip loading the MapLibre bundle and tiles.
 */
const HERO_MAP_MEDIA_QUERY = "(min-width: 997px)"

const HeroMap = lazy(() => import("#components/HeroMap/HeroMap"))

function HomepageHeader(): ReactNode {
	const showMap = useMediaQuery(HERO_MAP_MEDIA_QUERY)
	const [mapReady, setMapReady] = useState(false)
	const [index, setIndex] = useState(0)
	const reducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)")
	const heroExample = showMap && mapReady ? TourStops[index]! : TourStops[0]

	useEffect(() => {
		if (!showMap || !mapReady || reducedMotion) return

		const timer = globalThis.setInterval(() => setIndex((current) => (current + 1) % TourStops.length), 7000)

		return () => globalThis.clearInterval(timer)
	}, [mapReady, reducedMotion, showMap])

	const [longitude, latitude] = heroExample.coordinates

	return (
		<header className={clsx(styles.hero, showMap && mapReady && styles.heroMapReady)}>
			{showMap && (
				<div className={clsx(styles.heroMap, mapReady && styles.mapVisible)}>
					<Suspense fallback={null}>
						<HeroMap stop={heroExample} reducedMotion={reducedMotion} onReady={() => setMapReady(true)} />
					</Suspense>
				</div>
			)}
			{(!showMap || !mapReady) && (
				<a className={styles.mapCredit} href="https://www.openstreetmap.org/copyright">
					© OpenStreetMap contributors
				</a>
			)}
			<div className={clsx("container", styles.heroInner)}>
				<div className={clsx(styles.heroPanel, "mw-glass-surface")}>
					<Heading as="h1" className={styles.heroTitle}>
						Parse addresses. Find places. Run it yourself.
					</Heading>
					<p className={styles.heroSubtitle}>
						Install Mailwoman from npm with a single 22 MB global neural parser built in. Add local geographic data when
						you need coordinates. Run both in your own application or server.
					</p>

					<HeroSearch
						action="https://earth.mailwoman.post/"
						placeholder={heroExample.query}
						classes={{
							form: styles.heroSearch,
							input: styles.heroInput,
							submit: clsx("button button--primary", styles.heroSubmit),
							label: styles.visuallyHidden,
						}}
					/>
					<p className={styles.heroNext}>
						Geocode opens Earth, or <a href="#parser-playground">test the browser parser below ↓</a>
					</p>
					<figure className={styles.heroResult}>
						<figcaption className={styles.heroLandmark}>
							<span className={styles.heroLandmarkName}>{heroExample.landmark}</span>
							<span className={styles.heroOut}>
								{latitude.toFixed(4)}, {longitude.toFixed(4)}
							</span>
						</figcaption>
						<p className={styles.heroTransform}>
							<span className={styles.heroIn} lang={heroExample.lang} title={heroExample.query}>
								{heroExample.query}
							</span>
						</p>
					</figure>
				</div>
			</div>
		</header>
	)
}

const PROOF_POINTS: readonly { value: string; label: string; to: string }[] = [
	{ value: "95.58%", label: "Rooftop accuracy (50 m)", to: "/evidence/benchmarks" },
	{ value: "< 1 GB", label: "Full-planet RAM footprint", to: "/compare/self-hosted" },
	{ value: "92.75%", label: "Non-address abstention", to: "/features/address-validation" },
	{ value: "Lean 4", label: "Machine-checked release verdicts", to: "/explanation/trust-and-evidence" },
	{ value: "EU OSS", label: "Interoperable Europe & openCode.de", to: "/features/security-and-sovereignty" },
]

function ProofStrip(): ReactNode {
	return (
		<section className={styles.proofStrip} aria-label="Benchmarks and verification">
			<div className={clsx("container", styles.proofGrid)}>
				{PROOF_POINTS.map((item) => (
					<Link key={item.label} to={item.to} className={styles.proofItem}>
						<strong className={styles.proofValue}>{item.value}</strong>
						<span className={styles.proofLabel}>{item.label}</span>
					</Link>
				))}
			</div>
		</section>
	)
}

function Benefits(): ReactNode {
	return (
		<section className={styles.benefits} aria-label="Why choose Mailwoman">
			<div className={clsx("container", styles.benefitRow)}>
				<div>
					<h2>Store every coordinate forever</h2>
					<p>
						Keep matched coordinates permanently in Postgres, Snowflake, or BigQuery without Google&apos;s 30-day cache
						expiry or Amazon Location&apos;s 8x storage surcharge.
					</p>
				</div>
				<div>
					<h2>Flat {PRICE_MONTHLY}/month at any volume</h2>
					<p>
						No per-lookup or per-keystroke fees at 100K or 100M addresses. Full-planet hosting fits on a $6–$24/month
						container, or run free under AGPL.
					</p>
				</div>
				<div>
					<h2>Zero PII leaves your network</h2>
					<p>
						Run the 22 MB global parser and read-only SQLite geocoder inside your VPC, air-gapped containers, or browser
						WebAssembly with zero third-party subprocessors.
					</p>
				</div>
			</div>
		</section>
	)
}

function HowItWorks(): ReactNode {
	return (
		<section className={clsx("container", styles.section)}>
			<Heading as="h2" className={styles.sectionHeading}>
				How a lookup works
			</Heading>
			<ol className={styles.steps}>
				<li>
					<h3>Parse</h3>
					<p>
						The parser labels parts of the address text and returns their positions in the normalized text. The
						published model runs in Node.js or a browser.
					</p>
					<code>"apt 4b 350 5th ave" → unit · house_number · street</code>
				</li>
				<li>
					<h3>Resolve</h3>
					<p>
						With local geographic data installed, the geocoder uses the parsed text to select a place or coordinate
						where the data supports one.
					</p>
					<code>parsed text + local geographic data → place or coordinate</code>
				</li>
				<li>
					<h3>Check the result</h3>
					<p>
						Inspect the returned resolution tier and provenance fields before using a coordinate. A city or region
						result gives that place's representative point.
					</p>
					<code>resolution tier · source · coordinate</code>
				</li>
			</ol>
		</section>
	)
}

function Coverage(): ReactNode {
	return (
		<section className={clsx("container", styles.section)}>
			<Heading as="h2" className={styles.sectionHeading}>
				Will it work on your addresses?
			</Heading>
			<p className={styles.sectionLead}>
				Mailwoman parses addresses anywhere in the world with no database required. Lookup precision depends on local
				map data—OpenStreetMap is included by default, with optional zero-ODbL national registers.
			</p>
			<CoverageSection />
		</section>
	)
}

const FEATURE_WORKFLOWS: readonly { to: string; title: string; body: string }[] = [
	{
		to: "/features/form-address-parsing",
		title: "Parse form entries",
		body: "Extract units, streets, cities, and postcodes from pasted single-line addresses.",
	},
	{
		to: "/features/browser-address-parsing",
		title: "Parse in the browser",
		body: "Run the WebAssembly parser inside the user's tab with zero API calls or keys.",
	},
	{
		to: "/features/address-validation",
		title: "Validate address intake",
		body: "Check required components and country postcode patterns against your rules.",
	},
	{
		to: "/features/record-deduplication",
		title: "Match duplicate records",
		body: "Normalize, block, and score address pairs without merging different apartments.",
	},
	{
		to: "/features/batch-geocoding",
		title: "Geocode files in bulk",
		body: "Resolve millions of rows locally with per-row precision tiers and no metered fees.",
	},
	{
		to: "/features/compatible-http-apis",
		title: "Swap compatible HTTP APIs",
		body: "Point existing Nominatim, Photon, and libpostal clients at a local Mailwoman server.",
	},
	{
		to: "/features/security-and-sovereignty",
		title: "Deploy with zero PII egress",
		body: "Run offline inside air-gapped VPCs with Ed25519 keys, CycloneDX SBOMs, and obligation controls.",
	},
	{
		to: "/features/telecom-fiber-mdu",
		title: "Plan fiber & MDU builds",
		body: "Separate building entrances from rooftops, audit premise dossiers, and layer FCC BDC or Ofcom data.",
	},
]

function SolutionFinder(): ReactNode {
	return (
		<section className={clsx("container", styles.section, styles.solutionSection)}>
			<Heading as="h2" className={styles.sectionHeading}>
				Address features
			</Heading>
			<div className={styles.solutions}>
				{FEATURE_WORKFLOWS.map((solution) => (
					<Link key={solution.to} to={solution.to} className={styles.solution}>
						<strong>{solution.title}</strong>
						<span>{solution.body}</span>
					</Link>
				))}
			</div>
			<p className={styles.cardLinks}>
				<Link to="/features">Explore all address features →</Link>
			</p>
		</section>
	)
}

function PricingTeaser(): ReactNode {
	return (
		<section className={styles.teaser}>
			<div className={clsx("container", styles.teaserInner)}>
				<div>
					<Heading as="h2" className={styles.teaserTitle}>
						Free under the AGPL. Commercial licensing is {PRICE_MONTHLY} a month.
					</Heading>
					<p>
						No seat or per-address charge for eligible companies. Full-planet hosting typically runs on a $6–$24/month
						container; licensed data bundles are available under a free 30-day evaluation key.
					</p>
				</div>
				<Link className="button button--primary button--lg" to="/pricing">
					See Pricing
				</Link>
			</div>
		</section>
	)
}

function FeaturedWork(): ReactNode {
	return (
		<section className={styles.featured}>
			<div className="container">
				<Heading as="h2" className={styles.featuredSectionHeading}>
					Address data in practice
				</Heading>
				<div className={clsx("row", styles.featuredRow)}>
					<div className="col col--6">
						<Link to="/research/provider-registry-meets-usf" className={styles.featuredImageLink}>
							<img
								src="/img/provider-registry-usf.png"
								alt="Three provider datasets resolved onto one map of Texas."
								className={styles.featuredImage}
								loading="lazy"
							/>
						</Link>
					</div>
					<div className="col col--6">
						<Heading as="h3" className={styles.featuredTitle}>
							Entity resolution across three government registries without a shared key
						</Heading>
						<p className={styles.featuredBody}>
							Three public datasets — a national provider registry, an FCC funding file, and a state licensing list —
							share zero common identifiers. Mailwoman normalized and geocoded each address locally so every matching
							organization resolved onto one map without transmitting sensitive records to an external API.
						</p>
						<p className={styles.cardLinks}>
							<Link to="/research/provider-registry-meets-usf">Read the registry study</Link>
						</p>
					</div>
				</div>
				<div className={clsx("row", styles.featuredRow, styles.featuredRowAlt)}>
					<div className="col col--6">
						<Heading as="h3" className={styles.featuredTitle}>
							Audit the exact dataset behind every matched coordinate
						</Heading>
						<p className={styles.featuredBody}>
							Every rooftop result carries its source dataset, release vintage, and coordinate placement class—shown
							here separating the federal National Address Database across New York State from OpenAddresses in New York
							City. Regulated teams keep an audit trail for every latitude and longitude stored in production.
						</p>
						<p className={styles.cardLinks}>
							<Link to="/research/keep-the-receipt">Explore the New York source map</Link>
						</p>
					</div>
					<div className="col col--6">
						<Link to="/research/keep-the-receipt" className={styles.featuredImageLink}>
							<img
								src="/img/address-provenance-ny.png"
								alt="Address points across New York, colored by source dataset."
								className={styles.featuredImage}
								loading="lazy"
							/>
						</Link>
					</div>
				</div>
			</div>
		</section>
	)
}

function QuickStart(): ReactNode {
	const homeSnippet = useCodeSnippet("home")

	return (
		<section className={styles.codeSection}>
			<div className="container">
				<Heading as="h2">Quick start</Heading>
				<div className={clsx("row", styles.codeRow)}>
					<div className="col col--6">
						<h4>JavaScript &amp; TypeScript</h4>
						<CodeBlock language="bash">npm install mailwoman</CodeBlock>
						<CodeBlock language="ts">{homeSnippet}</CodeBlock>
					</div>
					<div className="col col--6">
						<h4>Result</h4>
						<CodeBlock language="text">{`normalized: Apt 4B 350 5TH Ave New York NY 10118
region [28, 30): "NY"
  locality [19, 27): "New York"
    street [11, 14): "5TH"
      unit [0, 6): "Apt 4B"
      house_number [7, 10): "350"
      street_suffix [15, 18): "Ave"
    postcode [31, 36): "10118"`}</CodeBlock>
						<p>
							Each line gives a label, its position in the normalized text, and its value. The first-parse tutorial
							explains how to read the spans. Geocoding needs a separate geographic data layer.
						</p>
						<p>
							<Link to="/start">Run the first parse</Link>
						</p>
					</div>
				</div>
			</div>
		</section>
	)
}

/**
 * Renders the documentation site's home page.
 */
export default function Home(): ReactNode {
	const { title } = useSiteConfig()

	return (
		<Layout
			title={title}
			description="Parse addresses with the published npm packages. Add local geographic data to find places and coordinates. Run Mailwoman in your own application or server."
		>
			<HomepageHeader />
			<main>
				<ProofStrip />
				<section
					id="parser-playground"
					className={clsx("container", styles.section)}
					aria-label="Interactive browser address parser"
				>
					<ParserPlayground />
				</section>
				<Benefits />
				<SolutionFinder />
				<Coverage />
				<HowItWorks />
				<QuickStart />
				<FeaturedWork />
				<PricingTeaser />
			</main>
		</Layout>
	)
}
