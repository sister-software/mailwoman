// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! Compiles the autocast, runtime and optimizer shims, and the CUDA graph shim against a CUDA libtorch, against the libtorch that `torch-sys` links, and records the locked `tch`
//! version for the runtime block of a parity record.
//!
//! `torch-sys` declares `links = "tch"` and prints `cargo:libtorch_lib=<dir>`, which reaches this script as
//! `DEP_TCH_LIBTORCH_LIB`. The headers sit beside that directory, as in the `libtorch-shared-with-deps` archive.

use std::path::PathBuf;

fn main() {
	println!("cargo:rerun-if-changed=csrc/autocast.cpp");
	println!("cargo:rerun-if-changed=csrc/runtime.cpp");
	println!("cargo:rerun-if-changed=csrc/optim.cpp");
	println!("cargo:rerun-if-changed=csrc/graph.cpp");
	println!("cargo:rerun-if-changed=csrc/crf_cuda.cu");
	println!("cargo:rerun-if-changed=csrc/crf_autograd.cpp");
	println!("cargo:rerun-if-changed=../../Cargo.lock");
	println!("cargo:rerun-if-env-changed={UBSAN_VARIABLE}");
	println!("cargo:rerun-if-env-changed={NVCC_VARIABLE}");
	println!("cargo:rustc-check-cfg=cfg(trainer_cuda_graph)");
	println!("cargo:rustc-check-cfg=cfg(trainer_fused_crf)");
	let ubsan = std::env::var(UBSAN_VARIABLE).as_deref() == Ok("1");
	println!("cargo:rustc-env=TRAINER_TCH_VERSION={}", locked_version("tch"));
	let lib =
		PathBuf::from(std::env::var("DEP_TCH_LIBTORCH_LIB").expect("torch-sys reports the libtorch library directory"));
	// The crate's tests find libtorch's shared libraries through an rpath, with no LD_LIBRARY_PATH.
	println!("cargo:rustc-link-arg=-Wl,-rpath,{}", lib.display());
	let root = lib
		.parent()
		.expect("the libtorch library directory has a parent")
		.to_path_buf();
	let shim = || {
		let mut build = cc::Build::new();
		build
			.cpp(true)
			.pic(true)
			.warnings(false)
			.include(root.join("include"))
			.include(root.join("include/torch/csrc/api/include"))
			.flag("-std=c++17")
			.flag("-D_GLIBCXX_USE_CXX11_ABI=1")
			.flag("-DGLOG_USE_GLOG_EXPORT");
		if ubsan {
			build
				.flag("-fsanitize=undefined")
				.flag("-fno-sanitize-recover=undefined");
		}
		build
	};
	shim()
		.file("csrc/autocast.cpp")
		.file("csrc/runtime.cpp")
		.file("csrc/optim.cpp")
		.compile("trainer_autocast");
	if ubsan {
		println!("cargo:rustc-link-lib=ubsan");
	}
	// `csrc/graph.cpp` wraps `at::cuda::CUDAGraph`, which `libtorch_cuda.so` defines and the CUDA headers declare. A
	// CPU libtorch ships the headers' libtorch half but no `libtorch_cuda.so`, so the file is compiled only against a
	// CUDA libtorch, and `trainer_cuda_graph` tells `src/cuda_graph.rs` the symbols exist.
	println!("cargo:rerun-if-env-changed={CUDA_INCLUDE_VARIABLE}");
	if !lib.join("libtorch_cuda.so").is_file() {
		return;
	}
	let includes = cuda_include_dirs();
	let mut build = shim();
	for dir in &includes {
		build.include(dir);
	}
	build.file("csrc/graph.cpp").compile("trainer_cuda_graph");
	if let Some(nvcc) = find_nvcc() {
		let out_dir = PathBuf::from(std::env::var("OUT_DIR").expect("cargo sets OUT_DIR"));
		let obj = out_dir.join("crf_cuda.o");
		let mut cmd = std::process::Command::new(&nvcc);
		cmd.args([
			"-std=c++17",
			"-O3",
			"--expt-relaxed-constexpr",
			"-Xcompiler=-fPIC",
			"-gencode=arch=compute_80,code=sm_80",
			"-gencode=arch=compute_86,code=sm_86",
			"-gencode=arch=compute_89,code=sm_89",
			"-gencode=arch=compute_90,code=sm_90",
			"-gencode=arch=compute_90,code=compute_90",
			"-c",
			"csrc/crf_cuda.cu",
			"-o",
		])
		.arg(&obj);
		for dir in &includes {
			cmd.arg(format!("-I{}", dir.display()));
		}
		let status = cmd
			.status()
			.unwrap_or_else(|e| panic!("failed to launch {} for csrc/crf_cuda.cu: {e}", nvcc.display()));
		if !status.success() {
			panic!("nvcc failed to compile csrc/crf_cuda.cu with status {status}");
		}
		let mut crf_build = shim();
		for dir in &includes {
			crf_build.include(dir);
		}
		crf_build
			.file("csrc/crf_autograd.cpp")
			.object(&obj)
			.compile("trainer_fused_crf");
		println!("cargo:rustc-cfg=trainer_fused_crf");
	}
	println!("cargo:rustc-link-lib=dylib=torch_cuda");
	println!("cargo:rustc-link-lib=dylib=c10_cuda");
	// `graph.cpp` calls the CUDA runtime (`cudaStreamIsCapturing`, `cudaEventRecord` and others through c10's
	// headers), which neither libtorch library re-exports to the linker. A `rustc-link-arg` applies only to this
	// package's own binaries, so the library is named with `rustc-link-lib`, which reaches the trainer binary that
	// depends on this crate. `+verbatim` takes the file name as it is, because NVIDIA's wheels ship only the
	// versioned `libcudart.so.13`.
	let cudart = cuda_runtime_library(&lib, &includes);
	let dir = cudart.parent().expect("a library file has a directory");
	let name = cudart
		.file_name()
		.and_then(|name| name.to_str())
		.expect("a UTF-8 library file name");
	println!("cargo:rustc-link-search=native={}", dir.display());
	println!("cargo:rustc-link-lib=dylib:+verbatim={name}");
	println!("cargo:rustc-cfg=trainer_cuda_graph");
}

/// The CUDA runtime shared library to link: the copy libtorch bundles in `lib`, so the process loads one runtime, or
/// else the one in a `lib` directory beside a CUDA include directory, where NVIDIA's pip wheels put it.
fn cuda_runtime_library(lib: &std::path::Path, includes: &[PathBuf]) -> PathBuf {
	let mut dirs = vec![lib.to_path_buf()];
	dirs.extend(
		includes
			.iter()
			.filter_map(|dir| dir.parent().map(|parent| parent.join("lib"))),
	);
	for dir in &dirs {
		let Ok(entries) = std::fs::read_dir(dir) else {
			continue;
		};
		let mut found: Vec<PathBuf> = entries
			.filter_map(|entry| entry.ok().map(|e| e.path()))
			.filter(|path| {
				path.file_name()
					.and_then(|name| name.to_str())
					.is_some_and(|name| name.starts_with("libcudart") && name.contains(".so"))
			})
			.collect();
		found.sort();
		if let Some(path) = found.into_iter().next() {
			return path;
		}
	}
	panic!("the linked libtorch is a CUDA build, but none of {dirs:?} holds a libcudart shared library")
}

/// Set to `1` to compile the C++ shims with UndefinedBehaviorSanitizer.
const UBSAN_VARIABLE: &str = "TRAINER_UBSAN";

/// The variable that names the CUDA header directories, separated by `:`.
const CUDA_INCLUDE_VARIABLE: &str = "TRAINER_CUDA_INCLUDE";

/// Optional explicit path to the `nvcc` binary for compiling `csrc/crf_cuda.cu`.
const NVCC_VARIABLE: &str = "TRAINER_NVCC";

/// Finds `nvcc` via `TRAINER_NVCC`, `$CUDA_HOME/bin/nvcc`, `/usr/local/cuda/bin/nvcc`, or `PATH`.
fn find_nvcc() -> Option<PathBuf> {
	if let Ok(explicit) = std::env::var(NVCC_VARIABLE) {
		if !explicit.is_empty() {
			let p = PathBuf::from(explicit);
			if p.is_file() {
				return Some(p);
			}
		}
	}
	if let Ok(home) = std::env::var("CUDA_HOME") {
		let p = PathBuf::from(home).join("bin/nvcc");
		if p.is_file() {
			return Some(p);
		}
	}
	let default_cuda = PathBuf::from("/usr/local/cuda/bin/nvcc");
	if default_cuda.is_file() {
		return Some(default_cuda);
	}
	if let Ok(path_env) = std::env::var("PATH") {
		for dir in std::env::split_paths(&path_env) {
			let candidate = dir.join("nvcc");
			if candidate.is_file() {
				return Some(candidate);
			}
		}
	}
	None
}

/// The directories that hold `cuda.h` and `cuda_runtime_api.h`: those `TRAINER_CUDA_INCLUDE` names, or
/// `$CUDA_HOME/include`, or `/usr/local/cuda/include`.
///
/// A CUDA libtorch without these headers would build a trainer that can't capture a graph, and `train.cuda_graph`
/// would then fall back to the eager step on every run. The build refuses instead.
fn cuda_include_dirs() -> Vec<PathBuf> {
	let dirs: Vec<PathBuf> = match std::env::var(CUDA_INCLUDE_VARIABLE) {
		Ok(value) if !value.is_empty() => std::env::split_paths(&value).collect(),
		_ => {
			let home = std::env::var("CUDA_HOME").unwrap_or_else(|_| "/usr/local/cuda".to_owned());
			vec![PathBuf::from(home).join("include")]
		}
	};
	for header in ["cuda.h", "cuda_runtime_api.h"] {
		if !dirs.iter().any(|d| d.join(header).is_file()) {
			panic!(
				"the linked libtorch is a CUDA build, but none of {dirs:?} holds {header}; set {CUDA_INCLUDE_VARIABLE} \
				 to the CUDA include directories so csrc/graph.cpp compiles"
			);
		}
	}
	dirs
}

/// The version of `package` in the workspace's `Cargo.lock`, which is the version compiled into this build. A crate's
/// version is fixed when it is compiled, so it is read here rather than at run time.
fn locked_version(package: &str) -> String {
	let manifest = PathBuf::from(std::env::var("CARGO_MANIFEST_DIR").expect("cargo sets CARGO_MANIFEST_DIR"));
	let lock_path = manifest.join("../../../../Cargo.lock");
	let lock = std::fs::read_to_string(&lock_path).unwrap_or_else(|e| panic!("{}: {e}", lock_path.display()));
	let name_line = format!("name = \"{package}\"");
	let mut lines = lock.lines();
	let mut versions = Vec::new();
	while let Some(line) = lines.next() {
		if line == name_line {
			if let Some(version) = lines.next().and_then(|l| l.strip_prefix("version = \"")) {
				versions.push(version.trim_end_matches('"').to_owned());
			}
		}
	}
	match versions.as_slice() {
		[one] => one.clone(),
		_ => panic!(
			"{} names {} versions of {package}: {versions:?}",
			lock_path.display(),
			versions.len()
		),
	}
}
