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

/// Loading private libraries happens in a disposable worker. Detection neither
/// initializes a user identity nor creates a download. Symbol-compatible new
/// versions are admitted without adding their release hashes to VD.
pub(super) fn engine_status() -> super::XunleiEngineStatus {
    let Some(runtime) = runtime::discover_best_runtime() else {
        return super::XunleiEngineStatus::unavailable(false, "not_installed");
    };
    let version = runtime.version.clone();
    let available = worker_engine::LinuxWorkerEngine::probe(runtime).is_ok();
    super::XunleiEngineStatus {
        detected: true,
        available,
        version: Some(version),
        reason: (!available).then_some("unavailable"),
    }
}
