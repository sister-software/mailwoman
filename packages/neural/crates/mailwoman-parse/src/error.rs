// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! Error types for `mailwoman-parse`.

use std::fmt;
use std::path::PathBuf;

/// Result alias for `mailwoman-parse` operations.
pub type Result<T> = std::result::Result<T, Error>;

/// Errors returned while locating artifacts, loading a model, or parsing an address.
#[derive(Debug)]
pub enum Error {
    /// Filesystem read error with the offending path.
    Io {
        path: PathBuf,
        source: std::io::Error,
    },
    /// Required artifact was not found or a data root was unset.
    MissingArtifact(String),
    /// Invalid or unsupported `model-card.json` metadata.
    ModelCard(String),
    /// Invalid or unsupported `MWN1` binary container.
    ModelFormat(String),
    /// Invalid binary or JSON auxiliary artifact (`PCB1`, `GLX1`, `crf-transitions.json`, recognizer).
    Artifact(String),
    /// Error from `mtf-channels` channel painting or recognizer execution.
    Channel(mtf_channels::Error),
    /// Error returned by `neural-infer` forward execution.
    Inference(String),
}

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Io { path, source } => write!(f, "failed to read {}: {source}", path.display()),
            Self::MissingArtifact(msg) => write!(f, "missing model artifact: {msg}"),
            Self::ModelCard(msg) => write!(f, "invalid model-card.json: {msg}"),
            Self::ModelFormat(msg) => write!(f, "invalid MWN1 model: {msg}"),
            Self::Artifact(msg) => write!(f, "invalid runtime artifact: {msg}"),
            Self::Channel(err) => write!(f, "channel error: {err}"),
            Self::Inference(msg) => write!(f, "neural inference error: {msg}"),
        }
    }
}

impl std::error::Error for Error {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        match self {
            Self::Io { source, .. } => Some(source),
            Self::Channel(err) => Some(err),
            _ => None,
        }
    }
}

impl From<mtf_channels::Error> for Error {
    fn from(err: mtf_channels::Error) -> Self {
        Self::Channel(err)
    }
}
