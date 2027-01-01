// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: MIT

/**
 * Utilities for structured resource errors across HTTP, worker, and browser runtimes.
 */

/**
 * Type-helper to extract the status code from a `ResourceError`.
 */
export type ExtractResourceErrorStatusCode<T> = T extends ResourceError<infer S> ? S : never

const kResourceError = "_kResourceError"

/**
 * Structured HTTP-status error carrying a machine-readable URN and optional cause chain.
 */
export class ResourceError<S extends number = number> extends Error {
	static DefaultStatus = 500
	static DefaultMessage = "An unknown error occurred."

	public [kResourceError] = true

	static override [Symbol.hasInstance](input: unknown): input is ResourceError {
		if (!input) return false

		if (typeof input !== "object") return false

		if (kResourceError in input) return true

		return false
	}

	static from<S extends number = number>(statusCode: S, message: string, ...urnSegments: string[]): ResourceError<S> {
		return new ResourceError(statusCode, urnSegments.length ? urnSegments.join(":") : "unknown", message)
	}

	/**
	 * Given an error, wraps it in a ResourceError instance.
	 */
	static wrap<E extends Error>(
		error: E,
		message?: string,
		...urnSegments: string[]
	): E extends ResourceError<infer ActualStatusCode> ? ResourceError<ActualStatusCode> : ResourceError
	/**
	 * Given a possible instance of `Error`, wraps it in a `ResourceError` instance.
	 *
	 * Note that if the error is already an instance of `ResourceError`, it will be returned as-is.
	 */
	static wrap<S extends number>(error: unknown, message?: string, ...urnSegments: string[]): ResourceError<S>

	static wrap(error: unknown, message: string, ...urnSegments: string[]) {
		if (error instanceof ResourceError) {
			return error as ResourceError
		}

		let status = this.DefaultStatus

		if (error instanceof Error) {
			message ||= error.message || this.DefaultMessage

			if ("status" in error) {
				switch (typeof error.status) {
					case "number":
						status = error.status
						break
					case "string":
						status = Number.parseInt(error.status, 10) || this.DefaultStatus
						break
				}
			}
		} else {
			message ||= this.DefaultMessage
		}

		const wrapper = this.from(status, message, ...urnSegments)
		wrapper.cause = error

		return wrapper
	}

	public get [Symbol.toStringTag]() {
		return `ResourceError<${this.name}>`
	}

	status: S
	override message!: string
	override name: string

	constructor(status: S = 500 as S, urn: string, message = "An unknown error occurred.") {
		super(message)

		this.message = message
		this.name = urn || [status, "sister.software", "mailwoman"].join(":")
		this.status = status
	}

	public toJSON() {
		return {
			name: this.name,
			status: this.status,
			message: this.message,
		}
	}

	public override toString(): string {
		const messageSegments: string[] = [`[${this.status}] (${this.name}) ${this.message}`]

		if (this.cause instanceof Error && this.cause.message && this.cause !== this) {
			messageSegments.push(`\nCaused by: ${this.cause.message}`)
		}

		return messageSegments.join("\n")
	}
}

/**
 * Serialized error payload shape for a {@linkcode ResourceError}.
 *
 * @public
 */
export type ResourceErrorSchema = Pick<ResourceError, "status" | "message" | "name">

/**
 * The display string of an unknown throwable.
 *
 * The one-liner beside {@link ResourceError.wrap} for the message-only case.
 */
export function errorMessage(error: unknown): string {
	return error instanceof Error ? error.message : String(error)
}
