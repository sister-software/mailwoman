// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type * as Preset from "@docusaurus/preset-classic"
import remarkPluginNPM2Yarn from "@docusaurus/remark-plugin-npm2yarn"
import type { Config } from "@docusaurus/types"
import { isFileSync } from "@mailwoman/core/fs/readers/stat"
import { gitSync } from "@mailwoman/core/repo/git"
import { stringifyJSON } from "@mailwoman/core/values/json"
import { dirname, normalize, resolvePath } from "path-ts"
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

/**
 * Top-level route prefixes owned by the docs preset (`routeBasePath: "/"`).
 *
 * `@docusaurus/plugin-client-redirects` calls `createRedirects` for every route.
 * The prefix check limits `/docs<path>` redirects to doc routes so marketing
 * and research pages don't emit unused `/docs/...` files.
 */
const DOC_ROUTE_PREFIXES = ["/start", "/guides", "/reference", "/tutorials", "/explanation", "/tags"] as const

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

// country-branch: Docusaurus sets DOCUSAURUS_CURRENT_LOCALE per UI language build, defaulting to English.
// oxlint-disable-next-line sister-software/no-process-globals -- Docusaurus injects DOCUSAURUS_CURRENT_LOCALE per locale build.
const currentLocale = process.env.DOCUSAURUS_CURRENT_LOCALE ?? "en"
// country-branch: English glossary auto-linking applies exclusively to English docs pages.
const isDefaultLocale = currentLocale === "en"

// Docusaurus loads this file as CommonJS through jiti, so `__dirname` is the docs workspace.
const sidebarMegaMenu = createSidebarMegaMenu(__dirname)

/**
 * Monospace stack shared with Mermaid diagrams, matching `--font-mono` in `src/css/typography.css`.
 */
const MONO_FONT_FAMILY =
	'"Fira Code Web", "Fira Code", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace'

/**
 * WCAG AA contrast lifts for Okaidia tokens on `#272823`.
 *
 * Stock Okaidia sets `#f92672` (3.92:1, below AA), `#8292a2` (4.66:1), and `#ae81ff` (5.22:1).
 * These three shade adjustments bring every code token above 6:1 while preserving the Okaidia palette.
 */
const PRISM_CONTRAST_OVERRIDES: Record<string, string> = {
	"#f92672": "#ff7aa6",
	"#8292a2": "#a8b2bc",
	"#ae81ff": "#c29dff",
}

const prismCodeTheme = {
	...prismThemes.okaidia,
	plain: { ...prismThemes.okaidia.plain, backgroundColor: "#272823" },
	styles: prismThemes.okaidia.styles.map((entry) => {
		const replacement = entry.style.color ? PRISM_CONTRAST_OVERRIDES[entry.style.color.toLowerCase()] : undefined

		return replacement ? { ...entry, style: { ...entry.style, color: replacement } } : entry
	}),
}

/**
 * Resolves cross-boundary relative `.mdx` links during non-default locale builds.
 *
 * Docusaurus resolves `./` and `../` links only inside a file's own content root.
 * Links crossing `i18n/<locale>/...` and `articles/` miss `sourceToPermalink`.
 *
 * The returned localized route keeps `onBrokenLinks: "throw"` enforced.
 */
function resolveCrossBoundaryDocLink(sourceFilePath: string, url: string): string {
	const hashIndex = url.indexOf("#")
	const linkPath = hashIndex !== -1 ? url.slice(0, hashIndex) : url
	const hash = hashIndex !== -1 ? url.slice(hashIndex) : ""

	if (isDefaultLocale || !/^\.\.?\//.test(linkPath) || !/\.mdx?$/i.test(linkPath)) {
		throw new Error(`Broken markdown link ${url} in ${sourceFilePath}`)
	}

	const normalizedSource = sourceFilePath.replaceAll("\\", "/")

	const relMatch =
		/(?:^|\/)i18n\/[^/]+\/docusaurus-plugin-content-docs\/current\/(.+)$/.exec(normalizedSource) ??
		/(?:^|\/)articles\/(.+)$/.exec(normalizedSource)

	if (!relMatch) {
		throw new Error(`Broken markdown link ${url} in ${sourceFilePath}`)
	}

	const sourceDir = dirname(relMatch[1]!).replace(/^\.$/, "")
	const targetRel = normalize(sourceDir ? `${sourceDir}/${linkPath}` : linkPath).replace(/^\/+/, "")

	const existsInEnglish = isFileSync(resolvePath(__dirname, "articles", targetRel))

	const existsInLocale = isFileSync(
		resolvePath(__dirname, "i18n", currentLocale, "docusaurus-plugin-content-docs", "current", targetRel)
	)

	if (!existsInEnglish && !existsInLocale) {
		throw new Error(`Broken markdown link ${url} in ${sourceFilePath} (missing ${targetRel})`)
	}

	const withoutExt = targetRel.replace(/\.mdx?$/i, "")
	const route = withoutExt === "index" ? "" : withoutExt.replace(/\/index$/, "")

	return route ? `/${currentLocale}/${route}${hash}` : `/${currentLocale}${hash}`
}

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
				// Fira Code (`@sister.software/fonts/FiraCode/faces.css`) loads from here with CORS.
				href: "https://public.sister.software",
				crossorigin: "anonymous",
			},
		},
		{
			tagName: "link",
			attributes: {
				rel: "preconnect",
				// Map label glyphs (SDF ranges) load from here with CORS.
				href: "https://public.mailwoman.post",
				crossorigin: "anonymous",
			},
		},
		{
			tagName: "link",
			attributes: {
				rel: "preconnect",
				// Vector tiles load from here with CORS.
				href: "https://tiles.mailwoman.post",
				crossorigin: "anonymous",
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
						"@type": "WebSite",
						"@id": "https://mailwoman.post/#website",
						name: "Mailwoman",
						url: "https://mailwoman.post/",
						publisher: { "@id": "https://sister.software/#organization" },
						about: { "@id": "https://mailwoman.post/#software" },
					},
					{
						"@type": "SoftwareApplication",
						"@id": "https://mailwoman.post/#software",
						name: "Mailwoman",
						url: "https://mailwoman.post",
						applicationCategory: "DeveloperApplication",
						operatingSystem: "Linux, macOS, Windows, Web",
						description: "Open-source, self-hosted multilingual postal address parsing and geocoding software.",
						image: "https://mailwoman.post/img/social-card.jpg",
						license: "https://mailwoman.post/license",
						publisher: { "@id": "https://sister.software/#organization" },
						sameAs: [
							"https://github.com/sister-software/mailwoman",
							"https://gitlab.opencode.de/sister-software/mailwoman",
							"https://www.npmjs.com/package/mailwoman",
							"https://huggingface.co/sister-software",
							"https://wiki.openstreetmap.org/wiki/Mailwoman",
							"https://interoperable-europe.ec.europa.eu/eu-oss-catalogue/solutions/mailwoman",
						],
					},
					{
						"@type": "SoftwareSourceCode",
						"@id": "https://mailwoman.post/#source-code",
						name: "Mailwoman source code",
						codeRepository: "https://github.com/sister-software/mailwoman",
						programmingLanguage: ["TypeScript", "Rust"],
						license: "https://mailwoman.post/license",
						author: { "@id": "https://sister.software/#organization" },
						targetProduct: { "@id": "https://mailwoman.post/#software" },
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
		locales: ["en", "de", "es", "fr", "it", "pt-BR", "ar", "zh-Hans", "zh-Hant", "ja", "ko"],
		localeConfigs: {
			// Single-locale CI builds (`--locale <loc>`) disable automatic baseUrl localization.
			// Explicit `baseUrl` entries preserve switcher links and emit each locale under `build/<loc>/`.
			en: { label: "English", htmlLang: "en", baseUrl: "/" },
			de: { label: "Deutsch", htmlLang: "de", baseUrl: "/de/" },
			es: { label: "Español", htmlLang: "es", baseUrl: "/es/" },
			fr: { label: "Français", htmlLang: "fr", baseUrl: "/fr/" },
			it: { label: "Italiano", htmlLang: "it", baseUrl: "/it/" },
			"pt-BR": { label: "Português (Brasil)", htmlLang: "pt-BR", baseUrl: "/pt-BR/" },
			ar: { label: "العربية", htmlLang: "ar", direction: "rtl", baseUrl: "/ar/" },
			"zh-Hans": { label: "简体中文", htmlLang: "zh-Hans", baseUrl: "/zh-Hans/" },
			"zh-Hant": { label: "繁體中文", htmlLang: "zh-Hant", baseUrl: "/zh-Hant/" },
			ja: { label: "日本語", htmlLang: "ja", baseUrl: "/ja/" },
			ko: { label: "한국어", htmlLang: "ko", baseUrl: "/ko/" },
		},
	},

	plugins: [
		"./plugins/i18n-manifest/plugin.ts",
		[
			// Docs serve from `/` (`routeBasePath: "/"`), so redirect `/docs` and `/docs/*`.
			// Legacy `/solutions/*` routes moved to dedicated `/features/*` pages.
			"@docusaurus/plugin-client-redirects",
			{
				redirects: [
					{ from: "/docs", to: "/start" },
					{ from: "/solutions", to: "/features" },
					{ from: "/solutions/form-address-parsing", to: "/features/form-address-parsing" },
					{ from: "/solutions/browser-address-parsing", to: "/features/browser-address-parsing" },
					{ from: "/solutions/address-validation", to: "/features/address-validation" },
					{ from: "/solutions/record-deduplication", to: "/features/record-deduplication" },
					{ from: "/solutions/batch-geocoding", to: "/features/batch-geocoding" },
					{ from: "/solutions/private-self-hosted-geocoding", to: "/features/self-hosted-geocoding" },
					{ from: "/solutions/drop-in-api-migration", to: "/features/compatible-http-apis" },
				],
				createRedirects(existingPath: string) {
					if (DOC_ROUTE_PREFIXES.some((prefix) => existingPath === prefix || existingPath.startsWith(`${prefix}/`))) {
						return `/docs${existingPath}`
					}

					return undefined
				},
			},
		],
		"./plugins/runtime-assets/plugin.ts",
		"./plugins/search-index/plugin.ts",
		"./plugins/agent-docs/plugin.ts",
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

	// Wrap `@sister.software/docusaurus-theme` to load only Fira Code instead of the company font suite.
	// `@mailwoman/react` supplies base tokens, and `src/css/` applies typography and contrast overrides.
	themes: [
		["./plugins/theme/plugin.ts", { tokens: "@mailwoman/react/tokens.css", googleFonts: false }],
		"@docusaurus/theme-mermaid",
	],

	markdown: {
		mermaid: true,
		hooks: {
			onBrokenMarkdownLinks({ sourceFilePath, url }) {
				return resolveCrossBoundaryDocLink(sourceFilePath, url)
			},
		},
	},

	clientModules: ["./src/client/trust-policies.ts"],

	presets: [
		[
			"classic",
			{
				docs: {
					path: "articles",
					routeBasePath: "/",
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
						// Auto-linking English glossary terms inside translated prose produces false-positive English tooltips.
						...(isDefaultLocale
							? [
									[
										glossaryRemarkPlugin,
										{
											glossaryPath: "glossary/glossary.json",
											routePath: "/glossary",
											siteDir: __dirname,
											noAutoLink: GLOSSARY_NO_AUTO_LINK,
										},
									] as const,
								]
							: []),
					],
				},
				pages: {
					remarkPlugins: [remarkPluginNPM2Yarn, remarkCodeSnippet, remarkReleaseVersion],
					// Co-located `.ts` helpers are not pages and SSG-fail ("no default export")
					// if routed, so exclude them.
					// Non-default locales also exclude internal English-only debug/trace/demo workbenches.
					exclude: [
						"**/_*.{js,jsx,ts,tsx,md,mdx}",
						"**/_*/**",
						"**/*.test.{js,jsx,ts,tsx}",
						"**/__tests__/**",
						"**/*.ts",
						...(isDefaultLocale ? [] : ["**/debug/**", "**/trace/**", "**/demo/**"]),
					],
				},
				blog: isDefaultLocale
					? {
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
						}
					: false,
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
				fontFamily: MONO_FONT_FAMILY,
				flowchart: { htmlLabels: false, curve: "basis", padding: 18 },
				themeVariables: { primaryColor: "#ffffff", lineColor: "#1c1f26" },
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
			items: [
				sidebarMegaMenu("features", {
					label: "Features",
					className: "mw-feature-menu",
					activeBasePath: "/features",
					descriptions: {
						"Parsing & geocoding": "Read address text, find places, and add location context to your application.",
						"Record processing": "Prepare address data for forms, imports, and record matching.",
						"Deployment & integration": "Choose where the engine runs and how your application connects to it.",
					},
					featured: {
						title: "Try an address on the map",
						body: "Search in Earth and inspect the matched place, coordinates, and source.",
						image: "/img/midtown-hero.webp",
						to: "https://earth.mailwoman.post/",
						linkLabel: "Open Earth",
					},
				}),
				sidebarMegaMenu("compare", {
					label: "Compare",
					activeBasePath: "/compare",
					descriptions: {
						"SaaS APIs": "Compare flat self-hosted licensing and permanent storage against hosted geocoding APIs.",
						"Self-hosted":
							"Compare memory footprint, setup time, hosting options, and accuracy across open-source engines.",
					},
					footer: { label: "Compare all geocoders", to: "/compare" },
				}),
				sidebarMegaMenu("developers", {
					label: "Developers",
				}),
				sidebarMegaMenu("resources", {
					label: "Resources",
				}),
				{
					// A page of its own, outside the docs.
					to: "/pricing",
					label: "Pricing",
					position: "left",
				},
				{
					type: "localeDropdown",
					position: "right",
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
					title: "Features",
					items: [
						{ label: "All features", to: "/features" },
						{ label: "Address parsing and geocoding", to: "/product" },
						{ label: "Earth", href: "https://earth.mailwoman.post/" },
						{ label: "Pricing", to: "/pricing" },
					],
				},
				{
					title: "Developers",
					items: [
						{ label: "Parse your first address", to: "/start" },
						{ label: "Developer guides", to: "/guides" },
						{ label: "Library API", to: "/reference/library" },
					],
				},
				{
					title: "Resources",
					items: [
						{ label: "Compare geocoders", to: "/compare" },
						{ label: "Addresses by country", to: "/addresses" },
						{ label: "Benchmarks", to: "/evidence/benchmarks" },
						{ label: "Field notes", to: "pathname:///research" },
						{ label: "Model training metrics", to: "/training" },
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
			// The framed dark code block in both themes (contrast-adjusted Okaidia on `--ss-color-code-bg`).
			theme: prismCodeTheme,
		},
	} satisfies Preset.ThemeConfig,
}

export default config
