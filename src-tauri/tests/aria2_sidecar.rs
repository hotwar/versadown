use sha2::{Digest, Sha256};
use versadown_lib::engine_binary::EngineBinary;

#[test]
fn bundled_windows_aria2_next_matches_the_pinned_official_release() {
    let engine = EngineBinary::for_target("windows", "x86_64").unwrap();
    let binary = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("binaries")
        .join(engine.resource_name());
    let digest = format!("{:x}", Sha256::digest(std::fs::read(binary).unwrap()));
    assert_eq!(
        digest,
        "e74899ce4a39815a509bc663d29aca5028f9bdd6b390fe33141eb11d478d1c13"
    );
}

#[test]
fn original_engine_hashes_match_the_published_notices() {
    let documents = [
        include_str!("../../THIRD_PARTY_NOTICES.md"),
        include_str!("../../THIRD_PARTY_NOTICES.zh-CN.md"),
        include_str!("../binaries/README.md"),
    ];
    for (os, arch) in [
        ("linux", "x86_64"),
        ("windows", "x86_64"),
        ("macos", "aarch64"),
        ("macos", "x86_64"),
    ] {
        let name = EngineBinary::for_target(os, arch).unwrap().resource_name();
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("binaries")
            .join(name);
        let digest = format!("`{:x}`", Sha256::digest(std::fs::read(path).unwrap()));
        for document in documents {
            assert!(
                document
                    .lines()
                    .any(|line| line.contains(name) && line.contains(&digest)),
                "missing or incorrect SHA-256 for {name}"
            );
        }
    }
}
