# @mailwoman/license

Evaluate what operations third-party geospatial data licenses permit, summarize SPDX expression obligations, and work with Mailwoman platform license tokens, training grants, and model provenance manifests — with `zod` as the sole runtime dependency.

## Install

```sh
npm install @mailwoman/license
```

## Quick start

```ts
import { LicenseAction } from "@mailwoman/license/actions"
import { summarizeLicense } from "@mailwoman/license/obligations"
import { evaluateLicense } from "@mailwoman/license/tree"

summarizeLicense("ODbL-1.0 AND CC-BY-4.0").obligations
// ["attribution", "share_alike"]

const verdict = evaluateLicense(
	{ action: LicenseAction.Ingest, offering: null, sources: [{ source: "example", licenseID: "example-license" }] },
	{ licenses: [] }
)
// { verdict: "unknown", sources: [{ problems: ['license "example-license" is not declared in the register'], … }], … }
```

## Key modules

Pass your own source register and license decisions into the evaluator. Subpaths separate data-rights rules from product licensing:

- **Data rights and SPDX** — `decision`, `operations`, `actions`, `tree`, `obligations`, `expression`, `record`, `policy`, `admission`, `reservation`, `refusals`, `mixed`, and `quote` (including `quoteRow()` for safe row redaction in logs and docs).
- **Product license data** — `product/token`, `product/trust`, `product/entitlement`, `product/provenance`, `product/agreement`, `product/plans`, `product/expiry`, and `product/dates` define the `mwl1` platform key, `mwt1` training grant, trust register, and `TRAINING.json` provenance schemas.

License summaries are a technical aid and do not constitute legal advice.

## License

Dual-licensed under `AGPL-3.0-only OR LicenseRef-Commercial`. Commercial licensing waives AGPL source-sharing obligations — see [mailwoman.post/license](https://mailwoman.post/license).
