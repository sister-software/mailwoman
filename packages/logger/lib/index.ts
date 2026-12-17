// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Default (Node.js) entry point for `@mailwoman/logger`.
 *
 *   Browser and Cloudflare Workers builds resolve to `./out/browser.js` via `package.json#exports`.
 */

export * from "#node/runtime"
export * from "#shared"
