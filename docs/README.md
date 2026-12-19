# Website

This website is built using [Docusaurus](https://docusaurus.io/), a modern static website generator.

The menus in `sidebars.mts` group pages by what the visitor needs:

- **Features** shows what Mailwoman does and links to a tutorial or pricing.
- **Developers** holds getting started, tutorials, API reference, and integration guides.
- **Resources** holds comparisons, country guides, data sources, and benchmark reports.

A page can move between menus without changing its URL. Menu labels stand on their own.
Add a description only when it helps distinguish two destinations. The glossary plugin
annotates the first eligible use of a term on each page, including its aliases.

## Installation

```sh
yarn
```

## Local Development

```sh
yarn start
```

This command starts a local development server and opens up a browser window. Most changes are reflected live without having to restart the server.

## Build

```sh
yarn build
```

This command generates static content into the `build` directory and can be served using any static contents hosting service.

## Machine-readable documentation

The build converts rendered pages to Markdown with `@signalwire/docusaurus-plugin-llms-txt`.
`/llms.txt` indexes the published pages, `/llms-full.txt` bundles their contents, and each page has a `.md` counterpart (`/start.md`, for example).
The homepage uses `/index.md`. Localized builds produce their own Markdown and indexes without exporting untranslated English fallbacks.
The build also emits `/sitemap-index.xml` to discover the locale-specific sitemaps.

The Markdown files are static assets. To negotiate them at the original page URL, configure a Cloudflare URL Rewrite Rule after the static assets are deployed.
Match only public documentation routes that have a Markdown counterpart, and use the `Accept` request header to select Markdown.
Handle the root and locale roots separately (`/index.md` and `/<locale>/index.md`).
Set `Vary: Accept` on both representations, and verify cache separation before enabling the rule publicly.
Check a normal HTML request, a Markdown request, and another normal HTML request to the same page, including cached responses.
The repository doesn't change the Cloudflare zone configuration.

## Deployment

Deploy with SSH:

```sh
USE_SSH=true yarn deploy
```

Not using SSH:

```sh
GIT_USER=<Your GitHub username> yarn deploy
```

If you're using GitHub pages for hosting, this command is a convenient way to build the website and push to the `gh-pages` branch.
