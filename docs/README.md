# Website

This website is built using [Docusaurus](https://docusaurus.io/), a modern static website generator.

The menus in `sidebars.mts` group pages by what the visitor needs:

- **Features** shows what Mailwoman does and links to a tutorial or pricing.
- **Developers** holds getting started, tutorials, API reference, and integration guides.
- **Resources** holds comparisons, country guides, data sources, and benchmark reports.

A page can move between menus without changing its URL. Menu labels stand on their own;
add a description only when it helps distinguish two destinations. The glossary plugin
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
