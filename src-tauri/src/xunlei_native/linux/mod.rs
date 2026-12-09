mod axdl;
mod peer_id;
mod protocol;
mod runtime;
mod worker;
mod worker_engine;

use crate::xunlei_native::engine::{NativeEngineError, NativeEngineSession};
pub(super) use worker_engine::LinuxWorkerEngine;

pub(super) fn run_worker_from_args() -> Result<(), ()> {
    worker::run_from_args()
}

pub(super) fn start_engine(
    session: NativeEngineSession,
) -> Result<LinuxWorkerEngine, NativeEngineError> {
    let runtime = runtime::discover_best_runtime().ok_or(NativeEngineError::Unavailable)?;
    worker_engine::LinuxWorkerEngine::start(runtime, session)
}

/// The disposable worker checks exports and initializes the SDK. Detection
/// uses no account or download and does not depend on a release allowlist.
pub(super) fn engine_status() -> super::XunleiEngineStatus {
    let Some(runtime) = runtime::discover_best_runtime() else {
        return super::XunleiEngineStatus::unavailable(false, "not_installed");
    };
    let version = runtime.version.clone();
    let reason = match worker_engine::LinuxWorkerEngine::probe(runtime) {
        Ok(()) => None,
        Err(NativeEngineError::Incompatible) => Some("unsupported_version"),
        Err(_) => Some("unavailable"),
    };
    super::XunleiEngineStatus {
        detected: true,
        available: reason.is_none(),
        version: Some(version),
        reason,
    }
}
