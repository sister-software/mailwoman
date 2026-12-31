# Project Governance

This document defines Mailwoman's decision-making process, project roles, current role holders, and access-continuity plan if the Project Lead is unavailable.

## Governance model

Mailwoman uses a single-maintainer governance model led by the Project Lead.

Routine code, documentation, and dependency changes enter through pull requests
against `main` and merge after automated CI checks and maintainer review pass.
Larger architectural proposals, breaking API changes, and new locale or layer
additions start as a GitHub issue or design specification so the approach is
agreed before implementation begins.

The Project Lead holds final decision authority on architecture, release
promotion, security triage, license policy, and maintainer appointments.

## Roles and responsibilities

| Role                        | Responsibilities                                                                                                                                                                                                                    | Current holder                 |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------ |
| Project Lead and Maintainer | Reviews and merges pull requests, maintains CI and repository health checks, approves release promotions, sets project scope and roadmap, enforces [CODE_OF_CONDUCT.md](./CODE_OF_CONDUCT.md), and appoints additional maintainers. | Teffen Ellis (`@GirlBossRush`) |
| Security Contact            | Monitors `hello@sister.software`, triages private vulnerability reports, coordinates fixes and disclosure windows, and publishes advisories under [SECURITY.md](./SECURITY.md).                                                     | Teffen Ellis (`@GirlBossRush`) |
| Contributors                | Submit bug reports, feature proposals, documentation improvements, and pull requests under the DCO and license terms in [CONTRIBUTING.md](./CONTRIBUTING.md).                                                                       | Open to the community          |

### Maintainer appointments

The Project Lead may invite sustained contributors with merged work across the
codebase to become co-maintainers with merge and release permissions. New
maintainers are added to the table above when appointed. A maintainer may step
down at any time by updating this file or notifying the Project Lead.

## Access continuity

Mailwoman maintains an offline continuity arrangement so the project can
continue with minimal interruption if the Project Lead is incapacitated or
unavailable.

A designated backup custodian holds sealed emergency recovery credentials and
written handover instructions for GitHub organization ownership
(`sister-software`), npm publishing administration (`mailwoman` and
`@mailwoman/*`), domain registration and DNS (`mailwoman.post` and
`sister.software`), hosting infrastructure, and signing-key recovery, paired
with legal authority to administer or transfer those assets. Under this
arrangement, the custodian can manage issues, review or delegate pull requests,
and publish releases or transfer repository stewardship within seven days of
confirmation that the Project Lead cannot continue.
