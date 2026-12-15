use std::{
    net::TcpListener,
    sync::atomic::{AtomicU16, Ordering},
};

// aria2 cannot inherit a listening socket, so its RPC port must be released
// before it starts. Do not use bind(:0) here: Linux can immediately reuse that
// ephemeral port for another test's outgoing HTTP connection. Use a distinct
// non-ephemeral port for each fixture, and still check whether it is occupied.
pub fn reserve_rpc_port() -> TcpListener {
    static NEXT_PORT: AtomicU16 = AtomicU16::new(20_000);
    loop {
        let port = NEXT_PORT.fetch_add(1, Ordering::Relaxed);
        assert!(port < 30_000, "exhausted the test RPC port range");
        match TcpListener::bind(("127.0.0.1", port)) {
            Ok(listener) => return listener,
            Err(error) if error.kind() == std::io::ErrorKind::AddrInUse => continue,
            Err(error) => panic!("cannot reserve test RPC port {port}: {error}"),
        }
    }
}
