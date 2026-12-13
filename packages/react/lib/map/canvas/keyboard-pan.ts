// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Velocity kinematics and focus guards for continuous keyboard map navigation.
 *
 * Replaces OS key-repeat stepping with smooth acceleration on hold and coasting on release.
 */

/**
 * Duration in milliseconds passed to each continuous `easeTo` lookahead step.
 */
export const KEYBOARD_EASE_DURATION_MS = 120

/**
 * Maximum camera pan velocity in viewport pixels per second.
 */
const MAX_PAN_SPEED_PX_PER_SEC = 580

/**
 * Maximum orbit rotation speed in degrees per second when holding `Shift` with left/right arrows.
 */
const MAX_BEARING_DEG_PER_SEC = 65

/**
 * Maximum tilt speed in degrees per second when holding `Shift` with up/down arrows.
 */
const MAX_PITCH_DEG_PER_SEC = 42

/**
 * Maximum zoom rate in zoom levels per second when holding `+` or `-`.
 */
const MAX_ZOOM_PER_SEC = 1.65

/**
 * Exponential approach rate (`1/s`) while accelerating toward a non-zero target velocity.
 */
const ACCEL_RATE = 10

/**
 * Exponential decay rate (`1/s`) while coasting smoothly to rest after key release.
 */
const DECEL_RATE = 14

/**
 * Maximum integration timestep in seconds to prevent camera jumps after a background tab resumes.
 */
const MAX_DT_SECONDS = 0.05

const STOP_PAN_EPSILON = 4
const STOP_ROTATE_EPSILON = 0.5
const STOP_ZOOM_EPSILON = 0.02

const NAVIGATION_KEYS = new Set(["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "+", "=", "-", "_"])

const INTERACTIVE_TAGS = new Set(["INPUT", "TEXTAREA", "SELECT"])

const INTERACTIVE_ROLES = new Set([
	"combobox",
	"listbox",
	"menu",
	"menubar",
	"menuitem",
	"option",
	"dialog",
	"alertdialog",
	"slider",
	"radiogroup",
	"tablist",
	"tree",
])

/**
 * Current camera navigation velocities across pan, orbit, tilt, and zoom axes.
 */
export interface KeyboardPanVelocity {
	vx: number
	vy: number
	vBearing: number
	vPitch: number
	vZoom: number
}

/**
 * Minimal DOM element surface inspected by {@link shouldIgnoreKeyboardTarget}.
 */
export interface KeyboardTargetLike {
	readonly tagName?: string
	readonly isContentEditable?: boolean
	readonly getAttribute?: (name: string) => string | null
	readonly closest?: (selector: string) => unknown
}

/**
 * Minimal keyboard event surface inspected by {@link isNavigationKey}.
 */
export interface KeyboardEventLike {
	readonly key: string
	readonly shiftKey: boolean
	readonly ctrlKey: boolean
	readonly metaKey: boolean
	readonly altKey: boolean
	readonly defaultPrevented: boolean
}

const GUARDED_ANCESTOR_SELECTOR =
	'input,textarea,select,[contenteditable=""],[contenteditable="true"],[role="combobox"],[role="listbox"],[role="menu"],[role="menubar"],[role="dialog"],[role="alertdialog"],[role="slider"],[role="radiogroup"],[role="tablist"],[role="tree"]'

/**
 * Returns true when `key` drives smooth keyboard map navigation.
 */
export function isNavigationKey(key: string): boolean {
	return NAVIGATION_KEYS.has(key)
}

/**
 * Returns true when an event targets a form input, modal, menu, or modifier shortcut.
 */
export function shouldIgnoreKeyboardTarget(event: KeyboardEventLike, target: KeyboardTargetLike | null): boolean {
	if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return true

	if (!target) return false

	if (target.isContentEditable) return true

	const tag = target.tagName?.toUpperCase()

	if (tag && INTERACTIVE_TAGS.has(tag)) return true

	const role = target.getAttribute?.("role")?.toLowerCase()

	if (role && INTERACTIVE_ROLES.has(role)) return true

	if (target.closest?.(GUARDED_ANCESTOR_SELECTOR)) return true

	return false
}

/**
 * Creates a zeroed velocity vector for keyboard navigation.
 */
export function createKeyboardPanVelocity(): KeyboardPanVelocity {
	return { vx: 0, vy: 0, vBearing: 0, vPitch: 0, vZoom: 0 }
}

function approachVelocity(current: number, target: number, dt: number, epsilon: number): number {
	const rate = target !== 0 ? ACCEL_RATE : DECEL_RATE
	const factor = 1 - Math.exp(-dt * rate)
	const next = current + (target - current) * factor

	return target === 0 && Math.abs(next) < epsilon ? 0 : next
}

/**
 * Advances continuous camera velocity by `dtSeconds` given currently held keys and `shiftHeld`.
 *
 * Returns true while any axis remains in motion.
 */
export function stepKeyboardPanVelocity(
	velocity: KeyboardPanVelocity,
	heldKeys: ReadonlySet<string>,
	shiftHeld: boolean,
	dtSeconds: number
): boolean {
	const dt = Math.max(0, Math.min(dtSeconds, MAX_DT_SECONDS))

	const left = heldKeys.has("ArrowLeft") ? 1 : 0
	const right = heldKeys.has("ArrowRight") ? 1 : 0
	const up = heldKeys.has("ArrowUp") ? 1 : 0
	const down = heldKeys.has("ArrowDown") ? 1 : 0
	const zoomIn = heldKeys.has("+") || heldKeys.has("=") ? 1 : 0
	const zoomOut = heldKeys.has("-") || heldKeys.has("_") ? 1 : 0

	const panInputX = shiftHeld ? 0 : right - left
	const panInputY = shiftHeld ? 0 : down - up
	const panScale = panInputX !== 0 && panInputY !== 0 ? Math.SQRT1_2 : 1

	const targetVx = panInputX * panScale * MAX_PAN_SPEED_PX_PER_SEC
	const targetVy = panInputY * panScale * MAX_PAN_SPEED_PX_PER_SEC
	const targetBearing = shiftHeld ? (right - left) * MAX_BEARING_DEG_PER_SEC : 0
	const targetPitch = shiftHeld ? (up - down) * MAX_PITCH_DEG_PER_SEC : 0
	const targetZoom = (zoomIn - zoomOut) * MAX_ZOOM_PER_SEC

	velocity.vx = approachVelocity(velocity.vx, targetVx, dt, STOP_PAN_EPSILON)
	velocity.vy = approachVelocity(velocity.vy, targetVy, dt, STOP_PAN_EPSILON)
	velocity.vBearing = approachVelocity(velocity.vBearing, targetBearing, dt, STOP_ROTATE_EPSILON)
	velocity.vPitch = approachVelocity(velocity.vPitch, targetPitch, dt, STOP_ROTATE_EPSILON)
	velocity.vZoom = approachVelocity(velocity.vZoom, targetZoom, dt, STOP_ZOOM_EPSILON)

	return (
		velocity.vx !== 0 || velocity.vy !== 0 || velocity.vBearing !== 0 || velocity.vPitch !== 0 || velocity.vZoom !== 0
	)
}
