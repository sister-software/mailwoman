// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The calls the training launcher makes to Modal, behind one interface
 *   so the launch logic is tested without them.
 */

/**
 * What a training or build sandbox runs on.
 */
export interface SandboxResources {
	/**
	 * A Modal GPU type, absent for a CPU sandbox.
	 */
	gpu?: string
	cpu: number
	memoryMiB: number
	timeoutMs: number
}

/**
 * Modal refused a sandbox because a running sandbox of the app already holds its name.
 */
export class SandboxNameTakenError extends Error {
	readonly sandboxName: string

	constructor(sandboxName: string) {
		super(`a running sandbox already holds the name ${sandboxName}`)
		this.name = "SandboxNameTakenError"
		this.sandboxName = sandboxName
	}
}

/**
 * One training sandbox to start.
 */
export interface TrainingSandboxSpec extends SandboxResources {
	/**
	 * Unique among the app's running sandboxes, so Modal itself refuses a second sandbox under
	 * one name, and {@linkcode ModalBoundary.start} throws a {@linkcode SandboxNameTakenError}.
	 */
	name: string
	imageID: string
	command: string[]
	env: Record<string, string>
	/**
	 * Files written into the sandbox after it starts, in order.
	 */
	files: Array<{ path: string; contents: Uint8Array }>
	tags: Record<string, string>
	/**
	 * The names of the Modal secrets attached beside the R2 secret: a commercial run's training secret.
	 *
	 * A secret's values reach the sandbox's environment only.
	 * The spec holds names, never values.
	 */
	secretNames: string[]
}

/**
 * A sandbox's state as Modal reports it.
 */
export interface SandboxState {
	id: string
	tags: Record<string, string>
	/**
	 * The exit code once the sandbox has finished, `null` while it runs.
	 */
	exitCode: number | null
}

/**
 * The inputs of a trainer image build: its registry base, its base layers,
 * its cached Rust dependency layer, the build script and the source tarball.
 */
export interface TrainerImageBuild {
	name: string
	baseImage: string
	baseCommands: string[]
	/**
	 * Optional Dockerfile commands layered after `baseCommands` to pre-compile third-party
	 * Rust dependencies keyed by the workspace manifests and `Cargo.lock` (#3530).
	 */
	dependencyCommands?: string[]
	buildScript: string
	/**
	 * A gzip tarball of the trainer sources, written to the build script's stdin as base64.
	 */
	bundle: Uint8Array
}

/**
 * A sandbox the launcher waits on: a registry image, the training volume mounted,
 * and the secret identified by `withSecret` when that option is set.
 */
export interface OneShotSandboxSpec extends SandboxResources {
	registryImage: string
	command: string[]
	env: Record<string, string>
	withSecret: boolean
}

/**
 * Modal, as the launcher uses it.
 */
export interface ModalBoundary {
	/**
	 * The published image under `build.name`, building and publishing it first when there's none.
	 */
	ensureTrainerImage(build: TrainerImageBuild): Promise<string>
	start(spec: TrainingSandboxSpec): Promise<SandboxState>
	/**
	 * The app's sandboxes whose tags include every entry of `tags`, running ones only
	 * unless `includeFinished`.
	 */
	list(tags: Record<string, string>, includeFinished?: boolean): Promise<SandboxState[]>
	get(id: string): Promise<SandboxState>
	/**
	 * The sandbox's last `lines` lines of output.
	 */
	logs(id: string, lines: number): Promise<string>
	terminate(id: string): Promise<void>
	/**
	 * Runs a sandbox to its exit and returns its exit code and combined output.
	 */
	runToCompletion(spec: OneShotSandboxSpec): Promise<{ exitCode: number; output: string }>
	/**
	 * Copies every file under `remoteDir` on the volume into `localDir`, keeping each
	 * file's path relative to `remoteDir`, and returns those relative paths.
	 *
	 * @throws When `remoteDir` holds no file.
	 */
	fetchDirectory(remoteDir: string, localDir: string): Promise<string[]>
}
