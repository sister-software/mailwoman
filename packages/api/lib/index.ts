// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   `@mailwoman/api` — the unified Mailwoman HTTP and OGC API (parse, parse/batch, geocode,
 *   batch, reverse, resolve, format, OGC API Common/Features/Search/DGGS, health, and metrics).
 *
 *   It emits an OpenAPI document.
 *   It implements the native Mailwoman API.
 *
 *   Schemas are strict and validator-enforced.
 *   Routes take a {@link MailwomanAPIEngine}, which the `mailwoman` CLI wires
 *   to the real parse/geocode/resolve stack.
 */

export * from "#app"
export * from "#capabilities"
export * from "#doc-info"
export * from "#engine"
export * from "#ogc"
export * from "#provenance"
export * from "#routes"
export * from "#input-limits"
