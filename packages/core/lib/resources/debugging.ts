// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * A resource with a display name.
 */
export type Displayable<T> = T & {
	displayName?: string | null
}
