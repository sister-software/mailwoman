// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type * as Preset from "@docusaurus/preset-classic"
import remarkPluginNPM2Yarn from "@docusaurus/remark-plugin-npm2yarn"
import type { Config } from "@docusaurus/types"
import { gitSync } from "@mailwoman/core/repo/git"
import { stringifyJSON } from "@mailwoman/core/values/json"
import { FontFamilies } from "@sister.software/theme"
import { themes as prismThemes } from "prism-react-renderer"

import type { CodeSnippetPluginOptions } from "#plugins/code-snippet/plugin"
// Fills a ` ```ts file=./x.snippet.mts ` fence from the snippet file (see plugins/code-snippet/remark.ts).
import remarkCodeSnippet from "#plugins/code-snippet/remark"
import type { GlossaryPluginOptions } from "#plugins/glossary/plugin"
// Upstream remark auto-linker wrapped with the proper-noun and homonym guards (see plugins/glossary/remark.ts).
import glossaryRemarkPlugin from "#plugins/glossary/remark"
import { createSidebarMegaMenu } from "#plugins/navbar-menus"
// Substitutes `{{release.version}}` in code with the synced release version (see plugins/release-version/remark.ts).
import remarkReleaseVersion from "#plugins/release-version/remark"

/**
 * Surfaces the glossary auto-linker must never link, whatever term claims them.
 *
 * The words `state`, `tier`, and `register` have meanings outside their glossary entries.
 * `state` is also an alias of `region`.
 *
 * Suppression uses the matched surface.
 * The word `region` and multi-word phrases containing a suppressed word still link.
 */
const GLOSSARY_NO_AUTO_LINK = ["state", "tier", "register"] as const

const gitHash = (() => {
	try {
		return gitSync(["rev-parse", "--short", "HEAD"])
	} catch {
		return "unknown"
	}
})()

const buildDate = new Date()
const buildTime = buildDate.toISOString()

// Locale-stable display format, identical on server and client, so no React hydration mismatch.
const buildTimeDisplay = (() => {
	const pad = (n: number) => String(n).padStart(2, "0")
	const Y = buildDate.getUTCFullYear()
	const M = pad(buildDate.getUTCMonth() + 1)
	const D = pad(buildDate.getUTCDate())
	const h = pad(buildDate.getUTCHours())
	const m = pad(buildDate.getUTCMinutes())

	return `${Y}-${M}-${D} ${h}:${m} UTC`
})()

// Docusaurus loads this file as CommonJS through jiti, so `__dirname` is the docs workspace.
const sidebarMegaMenu = createSidebarMegaMenu(__dirname)

const config: Config = {
	customFields: {
		buildCommit: gitHash,
		buildTime,
		buildTimeDisplay,
	},
	title: "Mailwoman",
	tagline: "TypeScript-first address parser + geocoder. No API key — runs in Node and the browser.",
	favicon: "img/favicon-32.png",
	headTags: [
		{
			tagName: "meta",
			attributes: {
				name: "theme-color",
				content: "#00093b",
			},
		},
		{
			tagName: "link",
			attributes: {
				rel: "preconnect",
				// The page faces (`@sister.software/fonts`) load from here with CORS.
				href: "https://public.sister.software",
				crossorigin: "anonymous",
			},
		},
		{
			tagName: "link",
			attributes: {
				rel: "preconnect",
				// Map label glyphs (SDF ranges) still load from here.
				// The page faces come from @sister.software/fonts.
				href: "https://public.mailwoman.post",
			},
		},
		{
			tagName: "link",
			attributes: {
				rel: "preconnect",
				href: "https://tiles.mailwoman.post",
			},
		},
		{
			tagName: "link",
			attributes: {
				rel: "me",
				href: "https://github.com/sister-software/mailwoman",
			},
		},
		{
			tagName: "link",
			attributes: {
				rel: "me",
				href: "https://gitlab.opencode.de/sister-software/mailwoman",
			},
		},
		{
			tagName: "link",
			attributes: {
				rel: "me",
				href: "https://huggingface.co/sister-software",
			},
		},
		{
			tagName: "link",
			attributes: {
				rel: "me",
				href: "https://www.npmjs.com/package/mailwoman",
			},
		},
		{
			tagName: "script",
			attributes: {
				type: "application/ld+json",
			},
			innerHTML: stringifyJSON({
				"@context": "https://schema.org",
				"@graph": [
					{
						"@type": "Organization",
						"@id": "https://sister.software/#organization",
						name: "Sister Software",
						legalName: "Nirrius LLC",
						url: "https://sister.software",
						email: "mailto:hello@sister.software",
						sameAs: [
							"https://github.com/sister-software",
							"https://gitlab.opencode.de/sister-software",
							"https://huggingface.co/sister-software",
						],
					},
					{
						"@type": "SoftwareApplication",
						"@id": "https://mailwoman.post/#software",
						name: "Mailwoman",
						url: "https://mailwoman.post",
						applicationCategory: "DeveloperApplication",
						operatingSystem: "Linux, macOS, Windows, Web",
						license: "https://mailwoman.post/license",
						publisher: { "@id": "https://sister.software/#organization" },
						codeRepository: [
							"https://github.com/sister-software/mailwoman",
							"https://gitlab.opencode.de/sister-software/mailwoman",
						],
						sameAs: [
							"https://github.com/sister-software/mailwoman",
							"https://gitlab.opencode.de/sister-software/mailwoman",
							"https://www.npmjs.com/package/mailwoman",
							"https://huggingface.co/sister-software",
							"https://wiki.openstreetmap.org/wiki/Mailwoman",
							"https://interoperable-europe.ec.europa.eu/eu-oss-catalogue/solutions/mailwoman",
						],
					},
				],
			}),
		},
	],

	future: {
		v4: true,
		// rspack bundles the site.
		// Both bundlers report maplibre-gl's dynamic `import()` of an expression as a
		// "Critical dependency" warning, so that's not a bundler difference.
		// The persistent cache stays off until a build has been measured with it.
		faster: {
			rspackBundler: true,
			rspackPersistentCache: false,
		},
	},

	url: "https://mailwoman.post",
	baseUrl: "/",
	trailingSlash: false,

	organizationName: "sister-software",
	projectName: "mailwoman",

	onBrokenLinks: "throw",
	onBrokenAnchors: "throw",

	i18n: {
		defaultLocale: "en",
		locales: ["en"],
	},

	plugins: [
		[
			// `/docs` is `routeBasePath`, not a page, so a reader who trims the path to `/docs` gets a 404.
			// This sends it to the new first-parse tutorial.
			"@docusaurus/plugin-client-redirects",
			{
				redirects: [{ from: "/docs", to: "/docs/start" }],
			},
		],
		"./plugins/runtime-assets/plugin.ts",
		"./plugins/search-index/plugin.ts",
		"./plugins/release-version/plugin.ts",
		"./plugins/country-guides/plugin.ts",
		[
			// The snippet files TSX pages show, by the name `useCodeSnippet` reads.
			"./plugins/code-snippet/plugin.ts",
			{ snippets: { home: "src/snippets/home.snippet.mts" } } satisfies CodeSnippetPluginOptions,
		],
		[
			// Wraps docusaurus-plugin-glossary with the same validation, tooltips and remark.
			// Adds a custom page with tag filters and a category TOC.
			"./plugins/glossary/plugin.ts",
			{
				glossaryPath: "glossary/glossary.json",
				routePath: "/glossary",
				expandAcronymsOnFirstUse: true,
				autoLinkTerms: true,
				// Same list the remark linker gets, so backlinks and tooltips agree.
				noAutoLink: GLOSSARY_NO_AUTO_LINK,
			} satisfies GlossaryPluginOptions,
		],
	],

	// The Sister Software brand: fonts, the Infima bridge, the classic-theme restyle, footer and code blocks.
	// Its tokens come from @mailwoman/react, with Mailwoman's blue product theme merged in.
	// Pixelify Sans (`googleFonts`) is used only by the theme's desktop-window components.
	// This site omits those components.
	themes: [
		["@sister.software/docusaurus-theme", { tokens: "@mailwoman/react/tokens.css", googleFonts: false }],
		"@docusaurus/theme-mermaid",
	],

	markdown: {
		mermaid: true,
	},

	clientModules: ["./src/client/trust-policies.ts"],

	presets: [
		[
			"classic",
			{
				docs: {
					path: "articles",
					routeBasePath: "docs",
					sidebarPath: "./sidebars.mts",
					// Single shared tag registry (also used by the blog and the glossary plugin).
					// Docusaurus resolves this relative to the content dir, hence the "../".
					tags: "../tags.yml",
					onInlineTags: "throw",
					editUrl: "https://github.com/sister-software/mailwoman/tree/main/docs/",
					remarkPlugins: [
						[remarkPluginNPM2Yarn, { sync: true }],
						remarkCodeSnippet,
						remarkReleaseVersion,
						[
							glossaryRemarkPlugin,
							{
								glossaryPath: "glossary/glossary.json",
								routePath: "/glossary",
								siteDir: __dirname,
								noAutoLink: GLOSSARY_NO_AUTO_LINK,
							},
						],
					],
				},
				pages: {
					remarkPlugins: [remarkPluginNPM2Yarn, remarkCodeSnippet, remarkReleaseVersion],
					// Co-located `.ts` helpers are not pages and SSG-fail ("no default export")
					// if routed, so exclude them.
					// The other entries reproduce Docusaurus's defaults.
					exclude: [
						"**/_*.{js,jsx,ts,tsx,md,mdx}",
						"**/_*/**",
						"**/*.test.{js,jsx,ts,tsx}",
						"**/__tests__/**",
						"**/*.ts",
					],
				},
				blog: {
					path: "research",
					routeBasePath: "research",
					tags: "../tags.yml",
					onInlineTags: "throw",
					blogTitle: "Field notes",
					blogDescription: "Iteration notes, ship retrospectives, design log entries.",
					blogSidebarTitle: "All posts",
					blogSidebarCount: "ALL",
					showReadingTime: true,
					postsPerPage: 10,
					remarkPlugins: [remarkPluginNPM2Yarn],

					feedOptions: {
						type: ["rss", "atom"],
						title: "Mailwoman Research Log",
						copyright: `Copyright © ${new Date().getFullYear()} Teffen Ellis.`,
					},
				},
				sitemap: {
					// Internal utility pages stay reachable but out of the sitemap.
					// Patterns cover both slash forms.
					ignorePatterns: ["/demo", "/demo/", "/debug", "/debug/", "/trace", "/trace/"],
				},
				theme: {
					customCss: ["./src/css/mermaid.css", "./src/css/custom.css"],
				},
			} satisfies Preset.Options,
		],
	],

	themeConfig: {
		// Default og:image / twitter:card for every page.
		// Regenerate via docs/scripts/social-card.html.
		image: "img/social-card.jpg",
		colorMode: {
			respectPrefersColorScheme: true,
		},
		mermaid: {
			theme: { light: "base", dark: "base" },
			options: {
				fontFamily: FontFamilies.mono,
				flowchart: { htmlLabels: false, curve: "basis", padding: 18 },
				themeVariables: { primaryColor: "#ffffff", lineColor: "#373d40" },
			},
		},
		navbar: {
			// The top row of the bar hides on scroll.
			// The category row below it stays (the shared theme).
			hideOnScroll: true,
			title: "Mailwoman",
			logo: {
				alt: "Mailwoman 〒 hanko seal",
				// Magenta is the design system's primary mark on the navy navbar in both themes.
				// Navy/blue alternatives ship under /img for lighter surfaces.
				src: "img/mailwoman-seal-magenta.svg",
			},
			// The doors, in reading order; `docSidebar` items point at sidebar ids declared in sidebars.mts.
			// Resources follows Docs (the evidence door) and Product leads Docs (the undecided visitor.
			items: [
				sidebarMegaMenu("product", {
					label: "Product",
					descriptions: { Product: "Turn addresses into useful location data." },
					featured: {
						eyebrow: "Try it",
						title: "Geocode an address in your browser",
						body: "Earth queries the hosted API by default, or pass ?geocoder=local to run the parser in your tab.",
						to: "https://earth.mailwoman.post/",
						linkLabel: "Open Earth",
					},
				}),
				sidebarMegaMenu("solutions", {
					label: "Solutions",
					descriptions: {
						"By workflow": "Address parsing, validation, deduplication, and batch geocoding.",
						"By operating requirement": "Browser execution, self-hosted privacy, and compatibility servers.",
					},
					featured: {
						eyebrow: "Evaluate",
						title: "Test Mailwoman on your addresses",
						body: "Run the published parser on your own labeled sample and inspect every difference.",
						to: "/docs/guides/evaluate-your-addresses",
						linkLabel: "Run the evaluation guide",
					},
					footer: {
						label: "All address solutions",
						to: "/solutions",
					},
				}),
				sidebarMegaMenu("developers", {
					label: "Developers",
					topGroup: "Docs",
					descriptions: {
						"Get started": "Install the parser and inspect a first result.",
						Tutorials: "Controlled exercises with observed results.",
						"How-to guides": "One task, start to finish.",
						Reference: "The APIs, the CLI, packages, and data.",
						Explanation: "How addresses and the parser work.",
					},
					featured: {
						eyebrow: "Featured",
						title: "Your first parse",
						body: "Install the parser and inspect its labeled result.",
						to: "/docs/start",
					},
				}),
				sidebarMegaMenu("resources", {
					label: "Resources",
					descriptions: {
						"Compare geocoders": "Deployment, hardware, data terms, and measured panels beside alternatives.",
						"Address guides by country": "Primary postal layouts, postcode syntax, local customs, and support status.",
						"Evidence and field notes": "Dated measurements, jurisdiction holdings, terminology, and design logs.",
					},
					featured: {
						eyebrow: "Address atlas",
						title: "43 cited country address guides",
						body: "Inspect primary postal layouts, test postcode collisions, and format addresses live in your browser.",
						to: "/addresses",
						linkLabel: "Browse country guides",
					},
					footer: {
						label: "Browse all 43 country guides",
						to: "/addresses",
					},
				}),
				{
					to: "/about",
					label: "About",
					position: "left",
				},
				{
					// A page of its own, outside the docs.
					to: "/pricing",
					label: "Pricing",
					position: "left",
				},
				{
					// The call to action, styled as a button rather than a nav label.
					href: "https://earth.mailwoman.post/",
					label: "Try the geocoder",
					position: "right",
					className: "navbar__cta",
				},
				{
					href: "https://github.com/sister-software/mailwoman",
					label: "GitHub",
					position: "right",
					// A utility key with the GitHub mark (the shared theme's classic.css).
					className: "navbar__item--github",
				},
			],
		},
		footer: {
			links: [
				{
					title: "Product",
					items: [
						{ label: "Earth", href: "https://earth.mailwoman.post/" },
						{ label: "Compare geocoders", to: "/compare" },
						{ label: "Addresses by country", to: "/addresses" },
						{ label: "Pricing", to: "/pricing" },
						{ label: "Field notes", to: "/research" },
						// /training is a published page with no other route into it.
						{ label: "Training", to: "/training" },
						{ label: "About", to: "/about" },
					],
				},
				{
					title: "Ecosystem",
					items: [
						{ label: "GitHub", href: "https://github.com/sister-software/mailwoman" },
						{ label: "openCode (EU Mirror)", href: "https://gitlab.opencode.de/sister-software/mailwoman" },
						{ label: "npm", href: "https://www.npmjs.com/package/mailwoman" },
						{ label: "Hugging Face", href: "https://huggingface.co/sister-software" },
						{ label: "OpenStreetMap Wiki", href: "https://wiki.openstreetmap.org/wiki/Mailwoman" },
						{
							label: "Interoperable Europe",
							href: "https://interoperable-europe.ec.europa.eu/eu-oss-catalogue/solutions/mailwoman",
						},
					],
				},
				{
					title: "Licensing & Guidelines",
					items: [
						{ label: "License", to: "/license" },
						{ label: "Data & Licensing", to: "/product/data-and-licensing" },
						{ label: "Community Guidelines", to: "/community-guidelines" },
						{ label: "Data Extraction Guidelines", to: "/data-extraction-guidelines" },
					],
				},
				{
					title: "Legal",
					items: [
						{ label: "Privacy Policy", to: "/privacy" },
						{ label: "Terms of Service", to: "/terms-of-service" },
						{ label: "Copyright Takedown", to: "/copyright-takedown" },
						{ label: "Data Takedown", to: "/data-takedown" },
						{ label: "About Sister Software", href: "https://sister.software" },
						{
							label: "Inquiries",
							href: "mailto:hello@sister.software?subject=Hello%20Sister...",
						},
					],
				},
			],
			copyright: `© ${new Date().getFullYear()} Teffen Ellis. Sister Software is a DBA of Nirrius LLC.`,
		},
		prism: {
			// The brand's framed dark code block in both themes (okaidia on --ss-color-code-bg).
			theme: {
				...prismThemes.okaidia,
				plain: { ...prismThemes.okaidia.plain, backgroundColor: "#272823" },
			},
		},
	} satisfies Preset.ThemeConfig,
}

export default config
