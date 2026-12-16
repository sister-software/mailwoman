// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Dedicated Parser Web Worker entry for Earth.
 *
 * Vite bundles this entry as an isolated worker chunk so ONNX Runtime Web, MTF tokenization, FST
 * matchers, postcode binaries, pair indexes, and SHA-256 verification stay off the browser main thread.
 */

import "@mailwoman/browser-runtime/parser-worker/worker"
