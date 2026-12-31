# Mailwoman release process

Mailwoman publishes a coordinated set of npm packages: the `mailwoman` CLI, its `@mailwoman/*` runtime closure,
the `@mailwoman/neural-weights-*` model weight bundles, and the permissive client SDKs (`create-mailwoman`,
`@mailwoman/maplibre-geocoder`, Python `mailwoman-client`, and Rust `mailwoman-client`). `.release-it.json` declares
the exact npm workspace set and keeps all published workspaces aligned at one version.

Releases publish through GitHub Actions (`.github/workflows/publish.yml`, `.github/workflows/publish-clients.yml`, and
`.github/workflows/docker-publish.yml`) using npm Trusted Publishing (OIDC) and PyPI Trusted Publishing (OIDC).

## Release preflight

Before publishing a release, audit every published tarball against an isolated `git archive` staging tree without
mutating git, GitHub, or package registries:

```sh
yarn compile
yarn release:preflight                # --source repo (default): weights from $MAILWOMAN_DATA_ROOT
yarn release:preflight --source hf    # weights from the public Hugging Face bucket
```

Preflight checks that `.release-it.json` published workspaces plus sanctioned `absences` match the workspace set,
packs each workspace with `packWorkspaceForPublish`, verifies each tarball with `verifyTarball`, and checks weight
bundle digests against each package's `model-card.json`.

## Rights audit and provenance verification

Every release runs the rights and metadata checks before publishing:

```sh
yarn mwops release rights-audit
yarn mwops release verify-metadata
```

`rights-audit` verifies the source register (`packages/source-register/`), license decisions, frozen training
manifests under `packages/corpus/data/training-manifests/`, generated `LICENSE.md` and `PROVENANCE.json` files
in every weights workspace, and the current CycloneDX data bill of materials under `docs/static/sbom/`.

`verify-metadata` checks that `package.json`, `release.config.json`, model cards, `evals/scores-by-version.json`,
and `docs/engineering/benchmarks.mdx` agree on the released model and package versions.

## Two-phase CI release flow

1. **Prepare (`mode=prepare`):** Dispatch `.github/workflows/publish.yml` with the target version bump (`patch`,
   `minor`, `major`, or explicit semver). CI bumps workspace manifests, refreshes generated rights files
   (`LICENSE.md` and `PROVENANCE.json`), and opens a release pull request against `main`.
2. **Publish (`mode=publish`):** After the prepare pull request passes required checks and merges, dispatch
   `.github/workflows/publish.yml` in `publish` mode. CI runs preflight, publishes each `.release-it.json` workspace
   to npm with `--provenance`, creates the annotated `v<version>` tag and GitHub release, generates SPDX 2.3 and
   CycloneDX 1.5 SBOMs plus the data bill of materials (`docs/static/sbom/`), and triggers container image publication
   (`.github/workflows/docker-publish.yml`) and Python/Rust client publication (`.github/workflows/publish-clients.yml`).

## Verify published artifacts

- **npm provenance:** `npm audit signatures` verifies Sigstore OIDC provenance attestations on published tarballs.
- **SBOMs and VEX:** Release software and data bills of materials live under `docs/static/sbom/`, and container VEX
  statements live under `docker/vex/`.
- **Container signatures:** `ghcr.io/sister-software/mailwoman:<version>` includes Cosign keyless OIDC signatures and
  SLSA provenance attestations verifiable with `cosign verify`.
- **Model provenance:** Each published model bundle's `PROVENANCE.json` and `model-card.json` record its training
  corpus manifest, artifact digests, and license attribution.
