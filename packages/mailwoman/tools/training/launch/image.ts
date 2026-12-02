// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The images a training sandbox runs: the Rust `trainer` binary linked against
 *   libtorch, for the CPU and for CUDA.
 *
 *   An image is built in two parts.
 *   The base layers ({@linkcode trainerBaseCommands}) download the libtorch archive at its
 *   pinned sha256 and install the Rust toolchain the root `rust-toolchain.toml` names.
 *
 *   A build sandbox on that base then receives a tarball of {@linkcode trainerSourceBundle}'s files on
 *   stdin and runs {@linkcode trainerBuildScript}, and its filesystem snapshot is the training image.
 *   The JavaScript SDK copies no local files into an image, so the sources travel this way.
 *
 *   The snapshot is published under {@linkcode trainerImageName}, which hashes every
 *   file the bundle holds, so a later launch with the same sources reuses it.
 */

import { sha256Hex } from "@mailwoman/core/crypto/hash"
import { readLocalBuffer, readLocalTextFile } from "@mailwoman/core/fs/readers"
import { repoRootPath } from "@mailwoman/core/paths"
import { workingTreeFiles } from "@mailwoman/core/repo/git"

/**
 * The libtorch version `tch` 0.26.0 links (`torch-sys`'s `TORCH_VERSION`).
 */
export const LIBTORCH_VERSION = "2.13.0"

/**
 * A trainer image's libtorch build.
 */
export const TrainerVariant = {
	CPU: "cpu",
	/**
	 * CUDA 13.0, the line Modal's host driver serves to an A100.
	 */
	CUDA: "cu130",
} as const

export type TrainerVariant = (typeof TrainerVariant)[keyof typeof TrainerVariant]

/**
 * The sha256 of each `libtorch-shared-with-deps-2.13.0+<variant>.zip`.
 *
 * The CPU digest is also CI's cache key in `.github/workflows/test.yml`.
 */
export const LIBTORCH_ARCHIVE_SHA256: Readonly<Record<TrainerVariant, string>> = {
	cpu: "edbf4cbed78433d803e90a65f1752e57783d164bce66c95c0872b2ab8f5c159e",
	cu130: "945c5a3d946a28b387ad9dc9fddda7ba03e35fae1375b84ebff15df789436f82",
}

/**
 * libtorch 2.13.0+cu130 loads the CUDA libraries.
 *
 * Its archive doesn't hold them: the `Requires-Dist` set of the `torch-2.13.0+cu130` manylinux wheel.
 *
 * The CUDA image installs them with pip into the base image's interpreter,
 * the install the Python launcher's image ran on Modal.
 * The interpreter only installs the wheels, and the image runs no repository Python.
 */
export const CUDA_RUNTIME_WHEELS = [
	// `crt` ships `crt/host_config.h`, which `cuda_runtime.h` includes, so `csrc/graph.cpp`
	// compiles against libtorch's `ATen/cuda/CUDAGraph.h`.
	"cuda-toolkit[cublas,crt,cudart,cufft,cufile,cupti,curand,cusolver,cusparse,nvjitlink,nvrtc,nvtx]==13.0.3",
	"nvidia-cudnn-cu13==9.20.0.48",
	"nvidia-cusparselt-cu13==0.8.1",
	"nvidia-nccl-cu13==2.29.7",
	"nvidia-nvshmem-cu13==3.4.5",
] as const

/**
 * The registry image each variant starts from.
 */
export const TRAINER_BASE_IMAGES: Readonly<Record<TrainerVariant, string>> = {
	cpu: "debian:bookworm-slim",
	cu130: "python:3.12-slim-bookworm",
}

/**
 * Where an image holds the repository files the trainer reads.
 * The binary reads them from `MAILWOMAN_REPO_ROOT`.
 */
export const TRAINER_REPO_ROOT = "/repo"

/**
 * The data files `DataFiles::in_repository` (`trainer-loop/src/config.rs`) reads
 * outside `packages/trainer`, relative to the root.
 *
 * The label schema, and the `postal` family's artifact and definition.
 * The postcode finders of `mtf-channels` read the two generated files of `@mailwoman/postcode`.
 *
 * No copy of them sits in `packages/trainer`.
 * The others sit under `packages/trainer/data`, which the bundle already holds.
 */
export const TRAINER_DATA_FILES = [
	"packages/neural/data/label-schema.v1.json",
	"packages/postcode/data/artifacts/postal.rca1",
	"packages/postcode/data/definitions/postal.definition.json",
	"packages/recognizer/data/artifacts/route.rca1",
	"packages/recognizer/data/definitions/route.definition.json",
] as const

/**
 * The build inputs outside `packages/*\/crates/**` that a crate embeds at compile time.
 *
 * `product-license` embeds the trust register with `include_str!`, so the register is
 * part of the image's digest, and a register change builds a new image.
 */
export const TRAINER_BUILD_INPUTS = ["packages/license/lib/product/trust-register.json"] as const

/**
 * The license branch a trainer image's binary trains under.
 *
 * The commercial image is built with `trainer-cli`'s `commercial` feature,
 * so its `trainer train` refuses unless a training grant admits the run.
 * The branch is compiled in, so no config or flag of a launch switches it off.
 */
export const TrainerLicense = {
	Commercial: "commercial",
	OpenSource: "open-source",
} as const

export type TrainerLicense = (typeof TrainerLicense)[keyof typeof TrainerLicense]

/**
 * The channel the root `rust-toolchain.toml` pins.
 *
 * @throws When the file states no channel.
 */
export async function trainerRustToolchain(): Promise<string> {
	const path = repoRootPath("rust-toolchain.toml")
	const channel = /^channel\s*=\s*"([^"]+)"/m.exec(await readLocalTextFile(path))?.[1]

	if (!channel) throw new Error(`${path} states no toolchain channel`)

	return channel
}

/**
 * The environment every trainer image sets.
 */
export const TRAINER_IMAGE_ENV: Readonly<Record<string, string>> = {
	PATH: "/root/.cargo/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
	LIBTORCH: "/opt/libtorch",
	LD_LIBRARY_PATH: "/opt/libtorch/lib",
	MAILWOMAN_REPO_ROOT: TRAINER_REPO_ROOT,
}

/**
 * The download URL of the `libtorch-shared-with-deps` archive of {@linkcode LIBTORCH_VERSION} for a variant.
 *
 * {@linkcode LIBTORCH_ARCHIVE_SHA256} pins each archive's sha256.
 */
export function libtorchArchiveURL(variant: TrainerVariant): string {
	return `https://download.pytorch.org/libtorch/${variant}/libtorch-shared-with-deps-${LIBTORCH_VERSION}%2B${variant}.zip`
}

/**
 * The base layers of a trainer image: build tools, libtorch at its pinned digest,
 * the CUDA wheels for the CUDA variant, and the Rust toolchain.
 */
export function trainerBaseCommands(variant: TrainerVariant, toolchain: string): string[] {
	const commands = [
		"RUN apt-get update && apt-get install -y --no-install-recommends build-essential binutils ca-certificates curl unzip && rm -rf /var/lib/apt/lists/*",
		`RUN curl -fsSL -o /tmp/libtorch.zip ${libtorchArchiveURL(variant)}`,
		`RUN echo '${LIBTORCH_ARCHIVE_SHA256[variant]}  /tmp/libtorch.zip' | sha256sum -c - && unzip -q /tmp/libtorch.zip -d /opt && rm /tmp/libtorch.zip`,
	]

	if (variant === TrainerVariant.CUDA) {
		commands.push(
			`RUN pip install --no-cache-dir ${CUDA_RUNTIME_WHEELS.map((wheel) => `'${wheel}'`).join(" ")}`,
			// Each wheel puts its libraries under `site-packages/nvidia/.../lib`; the loader learns every such directory.
			`RUN find "$(python -c 'import site; print(site.getsitepackages()[0])')/nvidia" -name 'lib*.so*' -printf '%h\\n' | sort -u > /etc/ld.so.conf.d/nvidia.conf && ldconfig`
		)
	}

	commands.push(
		`RUN curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal --default-toolchain ${toolchain}`,
		...Object.entries(TRAINER_IMAGE_ENV).map(([name, value]) => `ENV ${name}=${value}`)
	)

	return commands
}

/**
 * The script a build sandbox runs: unpack the bundle from stdin, build `trainer-cli` and
 * `trainer-export`, install both, and refuse a trainer binary whose shared objects do not resolve.
 *
 * A CUDA binary must list `libtorch_cuda.so` as NEEDED, or libtorch never loads its
 * CUDA backend and the trainer picks the CPU on a GPU host.
 * The CUDA driver's `libcuda.so.1` is the one library a build sandbox lacks.
 * Modal mounts it into a GPU sandbox.
 */
export function trainerBuildScript(variant: TrainerVariant, license: TrainerLicense): string {
	const linkage =
		variant === TrainerVariant.CUDA
			? "readelf -d /usr/local/bin/trainer | grep -q 'libtorch_cuda\\.so'"
			: "trainer device --device cpu"

	// The build compiles two packages, so the feature is written with its package's prefix.
	const features = license === TrainerLicense.Commercial ? " --features trainer-cli/commercial" : ""

	// `trainer-model`'s CUDA graph shim compiles against the CUDA headers.
	// The CUDA wheels put them under `site-packages/nvidia/.../include`,
	// and the build script refuses a CUDA libtorch without them.
	const cudaHeaders =
		variant === TrainerVariant.CUDA
			? [
					`export TRAINER_CUDA_INCLUDE="$(find "$(python -c 'import site; print(site.getsitepackages()[0])')/nvidia" -type d -name include | sort | paste -sd: -)"`,
				]
			: []

	return [
		"set -euo pipefail",
		`mkdir -p ${TRAINER_REPO_ROOT}`,
		`base64 -d | tar -xz -C ${TRAINER_REPO_ROOT}`,
		`cd ${TRAINER_REPO_ROOT}`,
		...cudaHeaders,
		`cargo build --profile trainer --locked -p trainer-cli -p trainer-export${features}`,
		`install -m 0755 ${TRAINER_REPO_ROOT}/target/trainer/trainer /usr/local/bin/trainer`,
		// A commercial run exports and signs its model inside the sandbox, where the provenance key is.
		`install -m 0755 ${TRAINER_REPO_ROOT}/target/trainer/trainer-export /usr/local/bin/trainer-export`,
		`rm -rf ${TRAINER_REPO_ROOT}/target /root/.cargo/registry`,
		"! ldd /usr/local/bin/trainer | grep 'not found' | grep -v 'libcuda\\.so\\.1'",
		linkage,
		"du -sxm / /opt/libtorch 2>/dev/null || true",
	].join("\n")
}

/**
 * The repository files a trainer image holds, relative to the repository root and sorted.
 *
 * Every file Git includes under `packages/trainer`, every workspace member crate under
 * `packages/*\/crates`, the root workspace's manifest, lockfile and toolchain file,
 * and the data files, except Markdown and each crate's tests, benches and examples.
 *
 * `cargo build -p trainer-cli` reads none of the excluded files, and the list is what
 * the image's digest covers, so a change to a test keeps the published image.
 */
export async function trainerSourceFiles(): Promise<string[]> {
	const trainer = await workingTreeFiles(["packages/trainer"])

	// Every workspace member's crate, beside the trainer's own: cargo loads the whole workspace
	// the root manifest declares, refuses a `default-members` entry that's no member,
	// and under `--locked` refuses a lockfile that lists crates the workspace lacks.
	// `-p trainer-cli` compiles only the trainer and what it depends on.
	const mtf = await workingTreeFiles(["Cargo.toml", "Cargo.lock", "rust-toolchain.toml", ":(glob)packages/*/crates/**"])

	return [
		...new Set([...[...trainer, ...mtf].filter(isBuildInput), ...TRAINER_DATA_FILES, ...TRAINER_BUILD_INPUTS]),
	].toSorted()
}

/**
 * Whether the trainer's release build reads a file: Markdown, a crate's `tests/`,
 * `benches/` and `examples/` directories, and TypeScript tests are left out.
 */
function isBuildInput(path: string): boolean {
	return (
		!path.endsWith(".md") &&
		!/\.test\.tsx?$/u.test(path) &&
		!/\/crates\/[^/]+\/(?:tests|benches|examples)\//u.test(path)
	)
}

/**
 * The bundle of trainer sources, and a digest over every path and its content.
 */
export interface TrainerSourceBundle {
	files: string[]
	digest: string
}

/**
 * Lists the trainer sources and hashes them, path and content, in sorted order.
 */
export async function trainerSourceBundle(): Promise<TrainerSourceBundle> {
	const files = await trainerSourceFiles()
	const entries: string[] = []

	for (const file of files) {
		entries.push(`${file}\u0000${sha256Hex(await readLocalBuffer(repoRootPath(file)))}`)
	}

	return { files, digest: sha256Hex(entries.join("\n")) }
}

/**
 * The published name of the trainer image for one license branch, variant, toolchain and source digest.
 *
 * The open-source image keeps the name it had before the branches existed.
 * The commercial image adds `commercial-`.
 * The two binaries never share a published name.
 */
export function trainerImageName(
	variant: TrainerVariant,
	toolchain: string,
	digest: string,
	license: TrainerLicense
): string {
	const branch = license === TrainerLicense.Commercial ? "commercial-" : ""

	return `mailwoman-trainer-${branch}${variant}-${toolchain}-${digest.slice(0, 16)}`
}
