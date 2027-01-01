// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: MIT

/**
 *   Default (Node.js) entry point for `@mailwoman/logger`.
 *
 *   Browser and Cloudflare Workers builds resolve to `./out/browser.js` via `package.json#exports`.
 */

export * from "#node/runtime"
export * from "#shared"
