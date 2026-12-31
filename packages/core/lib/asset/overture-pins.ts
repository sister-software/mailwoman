// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file The pinned Overture releases for the addresses, divisions, and places themes.
 *
 *   Overture publishes one release tag across its themes and prunes old releases from the bucket on roughly a monthly
 *   window, so every reader records a pin. The pins are per theme rather than per tool: the divisions theme (the admin
 *   gazetteer) and the places theme (`poi.db` and the corpus Indian-places fetch) share {@link OVERTURE_GAZETTEER_RELEASE},
 *   and the addresses theme used by every address-point, postcode-centroid, district and coarse-placer build uses
 *   {@link OVERTURE_ADDRESSES_RELEASE}. A new-vintage decision changes these pins together. Both constants live in core
 *   because readers sit in `@mailwoman/corpus`, `@mailwoman/gazetteer`, and `mailwoman`.
 *
 *   Five tools used their own literal before `OVERTURE_ADDRESSES_RELEASE` existed at two different releases. One of them
 *   would have defaulted to a directory that holds no addresses parquet at all: on the lab data root the addresses
 *   theme is fetched at `2026-06-17.0` (53 country parquets). The older `2026-05-20.0` holds 23. The divisions
 *   pin's directory holds none. A tool that needs another vintage takes it through its own `--release` option. The
 *   default is this one, so the vintage a build read is the vintage the corpus and the CJK board were built from.
 */

/**
 * The addresses-theme release directory under `<data-root>/snapshots/overture/`.
 */
export const OVERTURE_ADDRESSES_RELEASE = "2026-06-17.0"

/**
 * Pinned Overture release for the divisions and places themes read by the gazetteer and corpus tools.
 *
 * One artifact must use a single vintage, and Overture deletes old releases from
 * its bucket about a month after publishing a newer one.
 * A pruned pin fails the admin build at its preflight.
 */
export const OVERTURE_GAZETTEER_RELEASE = "2026-09-23.1"
