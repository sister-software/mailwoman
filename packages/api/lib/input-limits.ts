// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Longest accepted address input, in characters.
 *
 * The classifier reads a 128-piece SentencePiece window, roughly 330 Latin-script characters.
 * The larger bound leaves room for denser scripts and form prefixes while refusing a body whose
 * tail the parser would discard and whose preprocessing would occupy Node's request thread.
 */
export const MAX_ADDRESS_LENGTH = 1024

/**
 * Most bias points one geocode request may hold.
 *
 * A browser sends the viewport center and the device location, and the API Worker adds the
 * request's approximate location, so three points cover every caller this repository has.
 * The bound keeps the resolver's per-candidate distance work small for a request that sends more.
 */
export const MAX_BIAS_POINTS = 8

/**
 * Most placetype layers one reverse-geocode request may list.
 *
 * Who's On First defines fourteen administrative and address placetypes.
 * Sixteen covers every valid layer filter while rejecting unbounded filter lists.
 */
export const MAX_REVERSE_LAYERS = 16

/**
 * Largest `limit` accepted by `GET /reverse` and `POST /reverse`.
 *
 * An administrative containment chain has at most a dozen tiers.
 * Sixty-four leaves headroom without accepting arbitrary upper bounds.
 */
export const MAX_REVERSE_LIMIT = 64

/**
 * Largest search `radius` in meters accepted by `GET /reverse` and `POST /reverse` for nearest-POI lookups.
 */
export const MAX_REVERSE_RADIUS_M = 5000
