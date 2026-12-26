// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import "@mailwoman/react/styles.css"
import Link from "@docusaurus/Link"
import Translate, { translate } from "@docusaurus/Translate"
import useDocusaurusContext from "@docusaurus/useDocusaurusContext"
import { PRICE_BUSINESS_MONTHLY, PRICE_PRO_MONTHLY } from "@mailwoman/license/product/plans"
import Heading from "@theme/Heading"
import Layout from "@theme/Layout"
import clsx from "clsx"
import { lazy, Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from "react"

import { AllSelfHostedAccuracyChart, FullPlanetMemoryChart } from "../components/Comparison/Charts.tsx"
import { CoverageSection } from "../components/CoverageMap/CoverageSection.tsx"
import { HeroAddressRibbon } from "../components/HeroMap/HeroAddressRibbon.tsx"
import { useHeroDemoSequence } from "../components/HeroMap/sequence.ts"
import { initialTourStopIndex } from "../components/HeroMap/tour.ts"
import { ParserPlayground } from "../components/ParserPlayground/ParserPlayground.tsx"
import { ViterbiExplorer } from "../components/ViterbiExplorer/ViterbiExplorer.tsx"
import { useMediaQuery } from "../hooks/media-query.ts"
import { useSiteConfig } from "../hooks/site.ts"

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
	const heroRef = useRef<HTMLElement>(null)
	const showMap = useMediaQuery(HERO_MAP_MEDIA_QUERY)
	const [mapReady, setMapReady] = useState(false)
	const [heroInView, setHeroInView] = useState(true)
	const reducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)")
	const handleMapReady = useCallback(() => setMapReady(true), [])

	useEffect(() => {
		const element = heroRef.current

		if (!element || typeof IntersectionObserver === "undefined") return

		const observer = new IntersectionObserver(
			(entries) => {
				const entry = entries[0]

				if (entry) {
					setHeroInView(entry.isIntersecting)
				}
			},
			{ threshold: 0.05 }
		)

		observer.observe(element)

		return () => observer.disconnect()
	}, [])

	const {
		stop: heroExample,
		phase,
		placeIndex,
		cameraSettled,
		venueLabelVisible,
		onCameraSettled,
	} = useHeroDemoSequence({
		defaultIndex,
		showMap,
		mapReady,
		reducedMotion,
		paused: !heroInView,
	})

	return (
		<header ref={heroRef} className={clsx(styles.hero, showMap && mapReady && styles.heroMapReady)}>
			{showMap && (
				<div className={clsx(styles.heroMap, mapReady && styles.mapVisible)}>
					<Suspense fallback={null}>
						<HeroMap
							stop={heroExample}
							phase={phase}
							placeIndex={placeIndex}
							cameraSettled={cameraSettled}
							venueLabelVisible={venueLabelVisible}
							reducedMotion={reducedMotion}
							paused={!heroInView}
							onReady={handleMapReady}
							onCameraSettled={onCameraSettled}
						/>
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
						<Translate id="home.hero.title">Self-hosted address parsing and geocoding</Translate>
					</Heading>

					<HeroAddressRibbon
						stop={heroExample}
						phase={phase}
						placeIndex={placeIndex}
						reducedMotion={reducedMotion}
						classes={{
							figure: styles.heroResult,
							landmark: styles.heroLandmark,
							landmarkName: styles.heroLandmarkName,
							coords: styles.heroOut,
							address: styles.heroIn,
						}}
					/>

					<p className={styles.heroSubtitle}>
						<Translate id="home.hero.subtitle">
							Turn messy international addresses into structured fields and verified coordinates. Run inside your own
							application, browser, or server with no per-lookup fees.
						</Translate>
					</p>

					<div className={styles.heroActions}>
						<Link className="button button--primary" to="/start">
							<Translate id="home.hero.getStarted">Get started</Translate>
						</Link>
						<Link className="button button--secondary" to="/features">
							<Translate id="home.hero.learnMore">Learn more</Translate>
						</Link>
					</div>
				</div>
			</div>
		</header>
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
						<Translate id="home.benefits.storeForever.title">Store matched coordinates permanently</Translate>
					</h2>
					<p>
						<Translate id="home.benefits.storeForever.body">
							Keep geocoded coordinates permanently in Postgres, Snowflake, or BigQuery without Google's 30-day cache
							expiry or Amazon Location's 8x storage surcharge.
						</Translate>
					</p>
				</div>
				<div>
					<h2>
						<Translate id="home.benefits.flatPrice.v2.title" values={{ price: PRICE_PRO_MONTHLY }}>
							{"From {price}/month flat at any volume"}
						</Translate>
					</h2>
					<p>
						<Translate
							id="home.benefits.flatPrice.v2.body"
							values={{ proPrice: PRICE_PRO_MONTHLY, businessPrice: PRICE_BUSINESS_MONTHLY }}
						>
							{
								"Avoid per-lookup and per-keystroke fees whether you process 100K or 100M addresses. Pro ({proPrice}/month) covers teams under 50 FTE and $5M revenue; Business ({businessPrice}/month) covers any organization size, or run free under AGPL."
							}
						</Translate>
					</p>
				</div>
				<div>
					<h2>
						<Translate id="home.benefits.zeroPII.title">Keep customer addresses on your network</Translate>
					</h2>
					<p>
						<Translate id="home.benefits.zeroPII.body">
							Run the 5.2 MiB Workers WASM / Node neural parser and read-only SQLite geocoder inside your private cloud,
							local servers, or browser. Customer records never leave your network.
						</Translate>
					</p>
				</div>
			</div>
		</section>
	)
}

function MemoryFootprint(): ReactNode {
	return (
		<section className={clsx("container", styles.section)}>
			<Heading as="h2" className={styles.sectionHeading}>
				<Translate id="home.memory.heading">Full-planet geocoding in under 1 GB of RAM</Translate>
			</Heading>
			<p className={styles.sectionLead}>
				<Translate id="home.memory.lead">
					Most self-hosted geocoders require large search clusters and multi-day imports. Mailwoman reads compact
					offline map files directly from disk, lowering hosting cost and setup time.
				</Translate>
			</p>
			<div className={styles.memoryCard}>
				<FullPlanetMemoryChart compact />
			</div>
			<p className={styles.cardLinks}>
				<Link to="/compare/self-hosted#memory">
					<Translate id="home.memory.cta">Compare hosting requirements, setup time, and accuracy →</Translate>
				</Link>
			</p>
		</section>
	)
}

function RealWorldAccuracy(): ReactNode {
	return (
		<section className={clsx("container", styles.section)}>
			<Heading as="h2" className={styles.sectionHeading}>
				<Translate id="home.accuracy.heading">Real-world address accuracy</Translate>
			</Heading>
			<p className={styles.sectionLead}>
				<Translate id="home.accuracy.lead">
					Messy customer records include business names ahead of streets, apartment units, and delivery notes. Mailwoman
					handles all four categories locally without a country hint.
				</Translate>
			</p>
			<AllSelfHostedAccuracyChart />
			<p className={styles.cardLinks}>
				<Link to="/compare/self-hosted#accuracy">
					<Translate id="home.accuracy.cta">See full benchmark methodology and per-engine scores →</Translate>
				</Link>
			</p>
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
					Mailwoman parses addresses worldwide with no database required. Coordinate accuracy depends on local map
					data—OpenStreetMap is included by default, with optional official government address lists.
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
				message: "Extract units, streets, cities, and postcodes from single-line addresses.",
			}),
		},
		{
			to: "/features/browser-address-parsing",
			title: translate({ id: "home.features.browserParsing.title", message: "Parse in the browser" }),
			body: translate({
				id: "home.features.browserParsing.body",
				message: "Run directly inside your user's browser with no API calls or exposed keys.",
			}),
		},
		{
			to: "/features/address-validation",
			title: translate({ id: "home.features.validation.title", message: "Validate address intake" }),
			body: translate({
				id: "home.features.validation.body",
				message: "Check required fields and country postcode formats against your rules.",
			}),
		},
		{
			to: "/features/record-deduplication",
			title: translate({ id: "home.features.dedup.title", message: "Match duplicate records" }),
			body: translate({
				id: "home.features.dedup.body",
				message: "Identify duplicate customer addresses without merging different apartments.",
			}),
		},
		{
			to: "/features/batch-geocoding",
			title: translate({ id: "home.features.batch.title", message: "Geocode files in bulk" }),
			body: translate({
				id: "home.features.batch.body",
				message: "Resolve millions of rows locally with per-row accuracy labels and no metered fees.",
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
			title: translate({ id: "home.features.sovereignty.title", message: "Deploy inside private networks" }),
			body: translate({
				id: "home.features.sovereignty.body",
				message: "Run offline inside private clouds with signed releases and full audit trails.",
			}),
		},
		{
			to: "/features/telecom-fiber-mdu",
			title: translate({ id: "home.features.telecom.title", message: "Plan fiber & MDU builds" }),
			body: translate({
				id: "home.features.telecom.body",
				message: "Separate building entrances from rooftops and layer official telecom address datasets.",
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
						<Translate
							id="home.pricingTeaser.v2.title"
							values={{ proPrice: PRICE_PRO_MONTHLY, businessPrice: PRICE_BUSINESS_MONTHLY }}
						>
							{"Free under the AGPL, or {proPrice}/month (Pro) and {businessPrice}/month (Business)."}
						</Translate>
					</Heading>
					<p>
						<Translate id="home.pricingTeaser.v2.body">
							No seat or per-address charge at any volume. Hosting starts around $5/month on Workers or $17–$30/month on
							a single-node SSD container, and licensed data bundles are available under a free 30-day evaluation key.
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
								Match organizations across three government lists with no shared ID
							</Translate>
						</Heading>
						<p className={styles.featuredBody}>
							<Translate id="home.featured.texas.body">
								Three public lists—a national provider directory, an FCC funding file, and a state licensing list—share
								zero common identifiers. Mailwoman cleaned and geocoded every address locally so matching organizations
								resolved onto one map without sending records to an external API.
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
								Every rooftop result carries its source dataset, publication date, and pin accuracy—shown here
								separating the federal National Address Database across New York State from OpenAddresses in New York
								City. Regulated teams keep a clear audit trail for every stored coordinate.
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

function documentationDestinations(): readonly { to: string; title: string; body: string }[] {
	return [
		{
			to: "/start",
			title: translate({ id: "home.docs.start.title", message: "Quickstart" }),
			body: translate({
				id: "home.docs.start.body",
				message: "Install Mailwoman from npm, parse your first address, or scaffold a starter project.",
			}),
		},
		{
			to: "/deployments",
			title: translate({ id: "home.docs.deployments.title", message: "Embed in your server" }),
			body: translate({
				id: "home.docs.deployments.body",
				message: "Drop Mailwoman into Hono, Fastify, Express, or Docker containers with local SQLite bundles.",
			}),
		},
		{
			to: "/guides/maplibre-geocoder",
			title: translate({ id: "home.docs.maplibre.title", message: "MapLibre & search UI" }),
			body: translate({
				id: "home.docs.maplibre.body",
				message: "Add interactive autocomplete and geocoding controls directly to MapLibre GL JS or React.",
			}),
		},
		{
			to: "/guides",
			title: translate({ id: "home.docs.integrations.title", message: "SDKs & integrations" }),
			body: translate({
				id: "home.docs.integrations.body",
				message: "Connect Python, Rust, DuckDB, PostGIS, QGIS, MCP clients, or compatible HTTP adapters.",
			}),
		},
		{
			to: "/reference/library",
			title: translate({ id: "home.docs.library.title", message: "Library & HTTP reference" }),
			body: translate({
				id: "home.docs.library.body",
				message: "TypeScript and JavaScript interfaces, HTTP endpoints, and response schemas.",
			}),
		},
		{
			to: "/reference/cli",
			title: translate({ id: "home.docs.cli.title", message: "CLI & data bundles" }),
			body: translate({
				id: "home.docs.cli.body",
				message: "Commands for managing local map layers, batch jobs, servers, and register audits.",
			}),
		},
	]
}

function DocumentationLinks(): ReactNode {
	return (
		<section className={clsx("container", styles.section)}>
			<Heading as="h2" className={styles.sectionHeading}>
				<Translate id="home.docs.heading">Documentation and guides</Translate>
			</Heading>
			<p className={styles.sectionLead}>
				<Translate id="home.docs.lead">
					Explore step-by-step tutorials, integration guides, and API references when you are ready to build.
				</Translate>
			</p>
			<div className={styles.docsGrid}>
				{documentationDestinations().map((item) => (
					<Link key={item.to} to={item.to} className={styles.docCard}>
						<strong>{item.title}</strong>
						<span>{item.body}</span>
					</Link>
				))}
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
			<p className={styles.sectionLead}>
				<Translate id="home.howItWorks.lead">
					Most geocoders split addresses with word-by-word rules and rely on keyword search. Mailwoman reads the entire
					address together so multi-word names stay intact and coordinates match the right place.
				</Translate>
			</p>
			<ViterbiExplorer />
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
				<HowItWorks />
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
				<MemoryFootprint />
				<SolutionFinder />
				<RealWorldAccuracy />
				<Coverage />
				<DocumentationLinks />
				<FeaturedWork />
				<PricingTeaser />
			</main>
		</Layout>
	)
}
