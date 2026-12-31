# Security Policy

## Report a vulnerability

If you find a security issue in Mailwoman, please report it privately — **do not
open a public GitHub issue** for anything that could be exploited.

Email **security@mailwoman.post** (fallback: **hello@sister.software**) with:

- a description of the issue and the impact you think it has,
- the steps (or a proof of concept) to reproduce it,
- the version or commit you found it on.

You can encrypt reports with our OpenPGP disclosure key (fingerprint `2112 8BD7 B912 4975 13E2 EA09 7D32 0DD7 A9D5 AED9`), published via OpenPGP Web Key Directory (WKD) and at `https://mailwoman.post/.well-known/security.asc`:

```sh
gpg --auto-key-locate clear,wkd --locate-external-keys security@mailwoman.post
```

You'll get an acknowledgement as soon as we can, and we'll keep you in the loop
while we work on a fix. We're a small team, so we won't promise a same-day
turnaround — but a real vulnerability jumps the queue.

Please give us a reasonable window to ship a fix before disclosing publicly.
We're happy to credit you in the release notes if you'd like.

## Supported versions

Mailwoman's public API is still settling. Security fixes land on the **latest
published minor**. We don't backport to older minors. Upgrade to the latest
published version to receive fixes.

## Scope

What's in scope: the published npm packages (`mailwoman`, `@mailwoman/*`), the
CLI, and the resolver/server code in this repository.

What's out of scope: third-party data we bundle or attribute (libpostal,
libaddressinput, Who's On First, GeoNames — see
[`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md)), and issues that require a
malicious local data file you supplied yourself. The model is a statistical
parser. A wrong parse is a quality bug rather than a security bug. Please file those
as normal issues.

## Security requirements and assurance case

See [`ASSURANCE_CASE.md`](./ASSURANCE_CASE.md) for Mailwoman's security
requirements (what users can and cannot expect), threat model, trust boundaries,
applied secure design principles, and implementation mitigations. See
[`GOVERNANCE.md`](./GOVERNANCE.md) for maintainer roles and access continuity.
