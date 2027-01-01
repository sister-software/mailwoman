// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Mailwoman's own license: the branch of its dual license that applies to an installation,
 *   the signed commercial license key with its offline verification and the engine stamp.
 *
 *   The rights of third-party data sources, from license decisions to the obligations
 *   an SPDX expression imposes, are `@mailwoman/license`.
 *
 *   Everything here is offline.
 *   The well-known freshness check is `@mailwoman/core/license/publication`,
 *   kept out of this barrel because it imports the HTTP client and this barrel is
 *   on the CLI launcher's path for every invocation.
 */

export * from "#runtime/branch"
export * from "#runtime/configured"
export * from "#runtime/declaration"
export * from "#runtime/docs-site"
export * from "#runtime/install-id"
export * from "#runtime/key"
export * from "#runtime/key/file"
export * from "#runtime/register"
export * from "#runtime/stamp"
export * from "#runtime/training"
