# Container VEX Triage Files (`docker/vex/`)

This directory holds optional, human-reviewed CycloneDX 1.6 VEX documents (`<version>.vex.json`) attached to `ghcr.io/sister-software/mailwoman` digests by `.github/workflows/docker-publish.yml` under predicate type `https://cyclonedx.org/vex`.

## Policy

- No vulnerability is auto-suppressed. Every entry in a release `<version>.vex.json` file is reviewed by a maintainer before merge.
- Use JSON (`*.vex.json`), never YAML. `template.vex.json` defines the required schema.
- Each entry in `vulnerabilities[]` must declare:
  - `id`: CVE or GHSA identifier.
  - `analysis.state`: one of `resolved`, `not_affected`, `false_positive`, `in_triage`, or `exploitable`.
  - `analysis.justification` (required when `state` is `not_affected`): one of `code_not_present`, `code_not_reachable`, `requires_configuration`, `requires_dependency`, `requires_environment`, `protected_by_compiler`, `protected_at_runtime`, `protected_at_perimeter`, or `protected_by_mitigating_control`.
  - `analysis.detail`: concrete technical evidence explaining why the component is unaffected or fixed.
  - `affects[]`: affected component PURL or BOM reference.
  - `properties[]`: `mailwoman:reviewer`, `mailwoman:reviewed-at` (ISO date), and `mailwoman:reassess-on` (trigger for re-review).
- Re-review every retained entry when bumping the base image digest, Node.js version, or package dependency tree.

## Verification

Validate all tracked VEX files locally or in CI with:

```sh
yarn mwops release smoke-container --vex-only
```

Verify an attached VEX attestation against a published digest with Cosign:

```sh
cosign verify-attestation \
  --type https://cyclonedx.org/vex \
  --certificate-identity-regexp "^https://github\.com/sister-software/mailwoman/\.github/workflows/docker-publish\.yml@" \
  --certificate-oidc-issuer "https://token.actions.githubusercontent.com" \
  ghcr.io/sister-software/mailwoman@sha256:<digest>
```

## License scope for third-party public-sector registries

`ghcr.io/sister-software/mailwoman` declares `org.opencontainers.image.licenses="AGPL-3.0-only OR LicenseRef-Commercial"` across all published tags. Mailwoman itself is dual-licensed under AGPL-3.0-only or a Sister Software commercial license.

If a third-party public-sector image registry such as `container.gov.de` (`oci-community/images`) rejects `LicenseRef-Commercial` in automated SPDX checks, any `AGPL-3.0-only` override applies exclusively to that published container image artifact and must explicitly state that it governs the container image distribution rather than the Mailwoman project as a whole.
