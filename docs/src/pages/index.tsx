// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import Link from "@docusaurus/Link"
import Translate, { translate } from "@docusaurus/Translate"
import useDocusaurusContext from "@docusaurus/useDocusaurusContext"
import { PRICE_MONTHLY } from "@mailwoman/license/product/plans"
import CodeBlock from "@theme/CodeBlock"
import Heading from "@theme/Heading"
import Layout from "@theme/Layout"
import clsx from "clsx"
import { lazy, Suspense, useEffect, useState, type ReactNode } from "react"

import { CoverageSection } from "../components/CoverageMap/CoverageSection.tsx"
import { initialTourStopIndex, TourStops } from "../components/HeroMap/tour.ts"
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
	const {
		i18n: { currentLocale },
	} = useDocusaurusContext()

	const defaultIndex = initialTourStopIndex(currentLocale)
	const showMap = useMediaQuery(HERO_MAP_MEDIA_QUERY)
	const [mapReady, setMapReady] = useState(false)
	const [index, setIndex] = useState(defaultIndex)
	const reducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)")
	const heroExample = showMap && mapReady ? TourStops[index]! : TourStops[defaultIndex]!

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
						<Translate id="home.hero.title">Parse addresses. Find places. Run it yourself.</Translate>
					</Heading>
					<p className={styles.heroSubtitle}>
						<Translate id="home.hero.subtitle">
							Install Mailwoman from npm with a single 22 MB global neural parser built in. Add local geographic data
							when you need coordinates. Run both in your own application or server.
						</Translate>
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
						<Translate
							id="home.hero.next"
							values={{
								playgroundLink: (
									<a href="#parser-playground">
										<Translate id="home.hero.playgroundLink">test the browser parser below ↓</Translate>
									</a>
								),
							}}
						>
							{"Geocode opens Earth, or {playgroundLink}"}
						</Translate>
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

function proofPoints(): readonly { value: string; label: string; to: string }[] {
	return [
		{
			value: "95.58%",
			label: translate({ id: "home.proof.rooftopAccuracy", message: "Rooftop accuracy (50 m)" }),
			to: "/evidence/benchmarks",
		},
		{
			value: "< 1 GB",
			label: translate({ id: "home.proof.ramFootprint", message: "Full-planet RAM footprint" }),
			to: "/compare/self-hosted",
		},
		{
			value: "92.75%",
			label: translate({ id: "home.proof.abstention", message: "Non-address abstention" }),
			to: "/features/address-validation",
		},
		{
			value: "Lean 4",
			label: translate({ id: "home.proof.leanVerdicts", message: "Machine-checked release verdicts" }),
			to: "/explanation/trust-and-evidence",
		},
		{
			value: "EU OSS",
			label: translate({ id: "home.proof.euOSS", message: "Interoperable Europe & openCode.de" }),
			to: "/features/security-and-sovereignty",
		},
	]
}

function ProofStrip(): ReactNode {
	return (
		<section
			className={styles.proofStrip}
			aria-label={translate({ id: "home.proof.ariaLabel", message: "Benchmarks and verification" })}
		>
			<div className={clsx("container", styles.proofGrid)}>
				{proofPoints().map((item) => (
					<Link key={item.to} to={item.to} className={styles.proofItem}>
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
		<section
			className={styles.benefits}
			aria-label={translate({ id: "home.benefits.ariaLabel", message: "Why choose Mailwoman" })}
		>
			<div className={clsx("container", styles.benefitRow)}>
				<div>
					<h2>
						<Translate id="home.benefits.storeForever.title">Store every coordinate forever</Translate>
					</h2>
					<p>
						<Translate id="home.benefits.storeForever.body">
							Keep matched coordinates permanently in Postgres, Snowflake, or BigQuery without Google's 30-day cache
							expiry or Amazon Location's 8x storage surcharge.
						</Translate>
					</p>
				</div>
				<div>
					<h2>
						<Translate id="home.benefits.flatPrice.title" values={{ price: PRICE_MONTHLY }}>
							{"Flat {price}/month at any volume"}
						</Translate>
					</h2>
					<p>
						<Translate id="home.benefits.flatPrice.body">
							No per-lookup or per-keystroke fees at 100K or 100M addresses. Full-planet hosting fits on a $6–$24/month
							container, or run free under AGPL.
						</Translate>
					</p>
				</div>
				<div>
					<h2>
						<Translate id="home.benefits.zeroPII.title">Zero PII leaves your network</Translate>
					</h2>
					<p>
						<Translate id="home.benefits.zeroPII.body">
							Run the 22 MB global parser and read-only SQLite geocoder inside your VPC, air-gapped containers, or
							browser WebAssembly with zero third-party subprocessors.
						</Translate>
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
				<Translate id="home.howItWorks.heading">How a lookup works</Translate>
			</Heading>
			<ol className={styles.steps}>
				<li>
					<h3>
						<Translate id="home.howItWorks.parse.title">Parse</Translate>
					</h3>
					<p>
						<Translate id="home.howItWorks.parse.body">
							The parser labels parts of the address text and returns their positions in the normalized text. The
							published model runs in Node.js or a browser.
						</Translate>
					</p>
					<code>"apt 4b 350 5th ave" → unit · house_number · street</code>
				</li>
				<li>
					<h3>
						<Translate id="home.howItWorks.resolve.title">Resolve</Translate>
					</h3>
					<p>
						<Translate id="home.howItWorks.resolve.body">
							With local geographic data installed, the geocoder uses the parsed text to select a place or coordinate
							where the data supports one.
						</Translate>
					</p>
					<code>parsed text + local geographic data → place or coordinate</code>
				</li>
				<li>
					<h3>
						<Translate id="home.howItWorks.check.title">Check the result</Translate>
					</h3>
					<p>
						<Translate id="home.howItWorks.check.body">
							Inspect the returned resolution tier and provenance fields before using a coordinate. A city or region
							result gives that place's representative point.
						</Translate>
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
				<Translate id="home.coverage.heading">Will it work on your addresses?</Translate>
			</Heading>
			<p className={styles.sectionLead}>
				<Translate id="home.coverage.lead">
					Mailwoman parses addresses anywhere in the world with no database required. Lookup precision depends on local
					map data—OpenStreetMap is included by default, with optional zero-ODbL national registers.
				</Translate>
			</p>
			<CoverageSection />
		</section>
	)
}

function featureWorkflows(): readonly { to: string; title: string; body: string }[] {
	return [
		{
			to: "/features/form-address-parsing",
			title: translate({ id: "home.features.formParsing.title", message: "Parse form entries" }),
			body: translate({
				id: "home.features.formParsing.body",
				message: "Extract units, streets, cities, and postcodes from pasted single-line addresses.",
			}),
		},
		{
			to: "/features/browser-address-parsing",
			title: translate({ id: "home.features.browserParsing.title", message: "Parse in the browser" }),
			body: translate({
				id: "home.features.browserParsing.body",
				message: "Run the WebAssembly parser inside the user's tab with zero API calls or keys.",
			}),
		},
		{
			to: "/features/address-validation",
			title: translate({ id: "home.features.validation.title", message: "Validate address intake" }),
			body: translate({
				id: "home.features.validation.body",
				message: "Check required components and country postcode patterns against your rules.",
			}),
		},
		{
			to: "/features/record-deduplication",
			title: translate({ id: "home.features.dedup.title", message: "Match duplicate records" }),
			body: translate({
				id: "home.features.dedup.body",
				message: "Normalize, block, and score address pairs without merging different apartments.",
			}),
		},
		{
			to: "/features/batch-geocoding",
			title: translate({ id: "home.features.batch.title", message: "Geocode files in bulk" }),
			body: translate({
				id: "home.features.batch.body",
				message: "Resolve millions of rows locally with per-row precision tiers and no metered fees.",
			}),
		},
		{
			to: "/features/compatible-http-apis",
			title: translate({ id: "home.features.compatibleAPIs.title", message: "Swap compatible HTTP APIs" }),
			body: translate({
				id: "home.features.compatibleAPIs.body",
				message: "Point existing Nominatim, Photon, and libpostal clients at a local Mailwoman server.",
			}),
		},
		{
			to: "/features/security-and-sovereignty",
			title: translate({ id: "home.features.sovereignty.title", message: "Deploy with zero PII egress" }),
			body: translate({
				id: "home.features.sovereignty.body",
				message: "Run offline inside air-gapped VPCs with Ed25519 keys, CycloneDX SBOMs, and obligation controls.",
			}),
		},
		{
			to: "/features/telecom-fiber-mdu",
			title: translate({ id: "home.features.telecom.title", message: "Plan fiber & MDU builds" }),
			body: translate({
				id: "home.features.telecom.body",
				message: "Separate building entrances from rooftops, audit premise dossiers, and layer FCC BDC or Ofcom data.",
			}),
		},
	]
}

function SolutionFinder(): ReactNode {
	return (
		<section className={clsx("container", styles.section, styles.solutionSection)}>
			<Heading as="h2" className={styles.sectionHeading}>
				<Translate id="home.features.heading">Address features</Translate>
			</Heading>
			<div className={styles.solutions}>
				{featureWorkflows().map((solution) => (
					<Link key={solution.to} to={solution.to} className={styles.solution}>
						<strong>{solution.title}</strong>
						<span>{solution.body}</span>
					</Link>
				))}
			</div>
			<p className={styles.cardLinks}>
				<Link to="/features">
					<Translate id="home.features.exploreAll">Explore all address features →</Translate>
				</Link>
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
						<Translate id="home.pricingTeaser.title" values={{ price: PRICE_MONTHLY }}>
							{"Free under the AGPL. Commercial licensing is {price} a month."}
						</Translate>
					</Heading>
					<p>
						<Translate id="home.pricingTeaser.body">
							No seat or per-address charge for eligible companies. Full-planet hosting typically runs on a $6–$24/month
							container; licensed data bundles are available under a free 30-day evaluation key.
						</Translate>
					</p>
				</div>
				<Link className="button button--primary button--lg" to="/pricing">
					<Translate id="home.pricingTeaser.cta">See Pricing</Translate>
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
					<Translate id="home.featured.heading">Address data in practice</Translate>
				</Heading>
				<div className={clsx("row", styles.featuredRow)}>
					<div className="col col--6">
						<Link to="pathname:///research/provider-registry-meets-usf" className={styles.featuredImageLink}>
							<img
								src="/img/provider-registry-usf.png"
								alt={translate({
									id: "home.featured.texas.imageAlt",
									message: "Three provider datasets resolved onto one map of Texas.",
								})}
								className={styles.featuredImage}
								loading="lazy"
							/>
						</Link>
					</div>
					<div className="col col--6">
						<Heading as="h3" className={styles.featuredTitle}>
							<Translate id="home.featured.texas.title">
								Entity resolution across three government registries without a shared key
							</Translate>
						</Heading>
						<p className={styles.featuredBody}>
							<Translate id="home.featured.texas.body">
								Three public datasets — a national provider registry, an FCC funding file, and a state licensing list —
								share zero common identifiers. Mailwoman normalized and geocoded each address locally so every matching
								organization resolved onto one map without transmitting sensitive records to an external API.
							</Translate>
						</p>
						<p className={styles.cardLinks}>
							<Link to="pathname:///research/provider-registry-meets-usf">
								<Translate id="home.featured.texas.cta">Read the registry study</Translate>
							</Link>
						</p>
					</div>
				</div>
				<div className={clsx("row", styles.featuredRow, styles.featuredRowAlt)}>
					<div className="col col--6">
						<Heading as="h3" className={styles.featuredTitle}>
							<Translate id="home.featured.ny.title">Audit the exact dataset behind every matched coordinate</Translate>
						</Heading>
						<p className={styles.featuredBody}>
							<Translate id="home.featured.ny.body">
								Every rooftop result carries its source dataset, release vintage, and coordinate placement class—shown
								here separating the federal National Address Database across New York State from OpenAddresses in New
								York City. Regulated teams keep an audit trail for every latitude and longitude stored in production.
							</Translate>
						</p>
						<p className={styles.cardLinks}>
							<Link to="pathname:///research/keep-the-receipt">
								<Translate id="home.featured.ny.cta">Explore the New York source map</Translate>
							</Link>
						</p>
					</div>
					<div className="col col--6">
						<Link to="pathname:///research/keep-the-receipt" className={styles.featuredImageLink}>
							<img
								src="/img/address-provenance-ny.png"
								alt={translate({
									id: "home.featured.ny.imageAlt",
									message: "Address points across New York, colored by source dataset.",
								})}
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
				<Heading as="h2">
					<Translate id="home.quickStart.heading">Quick start</Translate>
				</Heading>
				<div className={clsx("row", styles.codeRow)}>
					<div className="col col--6">
						<h4>JavaScript &amp; TypeScript</h4>
						<CodeBlock language="bash">npm install mailwoman</CodeBlock>
						<CodeBlock language="ts">{homeSnippet}</CodeBlock>
					</div>
					<div className="col col--6">
						<h4>
							<Translate id="home.quickStart.resultHeading">Result</Translate>
						</h4>
						<CodeBlock language="text">{`normalized: Apt 4B 350 5TH Ave New York NY 10118
region [28, 30): "NY"
  locality [19, 27): "New York"
    street [11, 14): "5TH"
      unit [0, 6): "Apt 4B"
      house_number [7, 10): "350"
      street_suffix [15, 18): "Ave"
    postcode [31, 36): "10118"`}</CodeBlock>
						<p>
							<Translate id="home.quickStart.explanation">
								Each line gives a label, its position in the normalized text, and its value. The first-parse tutorial
								explains how to read the spans. Geocoding needs a separate geographic data layer.
							</Translate>
						</p>
						<p>
							<Link to="/start">
								<Translate id="home.quickStart.cta">Run the first parse</Translate>
							</Link>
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
			description={translate({
				id: "home.meta.description",
				message:
					"Parse addresses with the published npm packages. Add local geographic data to find places and coordinates. Run Mailwoman in your own application or server.",
			})}
		>
			<HomepageHeader />
			<main>
				<ProofStrip />
				<section
					id="parser-playground"
					className={clsx("container", styles.section)}
					aria-label={translate({
						id: "home.playground.ariaLabel",
						message: "Interactive browser address parser",
					})}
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
