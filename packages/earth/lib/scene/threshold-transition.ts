// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { clamp, smoothstep } from "@mailwoman/core/math/numeric"

/**
 * Default eased animation duration in milliseconds for discrete zoom and pitch mode transitions.
 */
export const DEFAULT_THRESHOLD_TRANSITION_MS = 260

/**
 * Parameters governing one {@link ThresholdTransition.sample} evaluation.
 */
export interface ThresholdTransitionOptions {
	/**
	 * Metric value at or above which the transition activates (`active = true`).
	 */
	readonly threshold: number
	/**
	 * Deadband below `threshold` required to deactivate (`value <= threshold - hysteresis`).
	 *
	 * @defaultValue `0`
	 */
	readonly hysteresis?: number
	/**
	 * Timed easing duration in milliseconds after crossing the threshold.
	 *
	 * @defaultValue {@link DEFAULT_THRESHOLD_TRANSITION_MS}
	 */
	readonly durationMs?: number
}

/**
 * Output of one {@link ThresholdTransition.sample} evaluation.
 */
export interface ThresholdTransitionSample {
	/**
	 * Logical state after applying threshold and hysteresis (`true` above, `false` below).
	 */
	readonly active: boolean
	/**
	 * Current smoothly eased scalar weight in `[0, 1]`.
	 */
	readonly weight: number
	/**
	 * True while the timed ease is still advancing toward `0` or `1`.
	 */
	readonly animating: boolean
	/**
	 * True on the sample where `active` switched state.
	 */
	readonly changed: boolean
}

/**
 * Threshold-triggered timed transition with hysteresis and continuous mid-flight reversal.
 *
 * Snaps to the initial state on the first sample, then eases smoothly over `durationMs`
 * when the input crosses `threshold` or `threshold - hysteresis`.
 */
export class ThresholdTransition {
	#initialized = false
	#active = false
	#startWeight = 0
	#targetWeight = 0
	#startMs = 0
	#durationMs = DEFAULT_THRESHOLD_TRANSITION_MS

	/**
	 * Current logical state (`true` when active).
	 */
	get active(): boolean {
		return this.#active
	}

	/**
	 * Evaluates `value` at timestamp `nowMs` and returns the eased weight and animation flags.
	 */
	sample(value: number, nowMs: number, options: ThresholdTransitionOptions): ThresholdTransitionSample {
		const { threshold, hysteresis = 0, durationMs = DEFAULT_THRESHOLD_TRANSITION_MS } = options

		if (!this.#initialized) {
			this.#initialized = true
			this.#active = value >= threshold
			this.#startWeight = this.#active ? 1 : 0
			this.#targetWeight = this.#startWeight
			this.#startMs = nowMs
			this.#durationMs = Math.max(durationMs, 0)

			return {
				active: this.#active,
				weight: this.#targetWeight,
				animating: false,
				changed: false,
			}
		}

		const currentWeight = this.#weightAt(nowMs)
		const nextActive = this.#active ? value > threshold - hysteresis : value >= threshold

		if (nextActive !== this.#active) {
			this.#active = nextActive
			this.#startWeight = currentWeight
			this.#targetWeight = nextActive ? 1 : 0
			this.#startMs = nowMs
			this.#durationMs = Math.max(durationMs, 0)

			if (this.#durationMs <= 0) {
				this.#startWeight = this.#targetWeight

				return {
					active: this.#active,
					weight: this.#targetWeight,
					animating: false,
					changed: true,
				}
			}

			return {
				active: this.#active,
				weight: currentWeight,
				animating: true,
				changed: true,
			}
		}

		const animating = currentWeight !== this.#targetWeight && nowMs < this.#startMs + this.#durationMs

		return {
			active: this.#active,
			weight: animating ? currentWeight : this.#targetWeight,
			animating,
			changed: false,
		}
	}

	/**
	 * Clears initialization state so the next sample snaps without animating.
	 */
	reset(): void {
		this.#initialized = false
		this.#active = false
		this.#startWeight = 0
		this.#targetWeight = 0
		this.#startMs = 0
	}

	#weightAt(nowMs: number): number {
		if (this.#durationMs <= 0 || this.#startWeight === this.#targetWeight) {
			return this.#targetWeight
		}

		const progress = clamp((nowMs - this.#startMs) / this.#durationMs, 0, 1)
		const eased = smoothstep(0, 1, progress)

		return this.#startWeight + (this.#targetWeight - this.#startWeight) * eased
	}
}
