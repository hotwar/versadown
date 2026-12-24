use serde_json::Value;

#[path = "../vendor/tao/src/platform_impl/windows/frame_size.rs"]
mod windows_frame_size;

fn main_window() -> Value {
    let raw = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/tauri.conf.json"))
        .expect("tauri configuration should be readable");
    let config: Value =
        serde_json::from_str(&raw).expect("tauri configuration should be valid JSON");
    config["app"]["windows"]
        .as_array()
        .and_then(|windows| windows.iter().find(|window| window["label"] == "main"))
        .cloned()
        .expect("main window configuration should exist")
}

fn launcher_window() -> Value {
    let raw = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/tauri.conf.json"))
        .expect("tauri configuration should be readable");
    let config: Value =
        serde_json::from_str(&raw).expect("tauri configuration should be valid JSON");
    config["app"]["windows"]
        .as_array()
        .and_then(|windows| windows.iter().find(|window| window["label"] == "launcher"))
        .cloned()
        .expect("launcher window configuration should exist")
}

#[test]
fn main_window_uses_the_requested_960_by_640_minimum() {
    let window = main_window();

    assert_eq!(window["width"], 960);
    assert_eq!(window["height"], 640);
    assert_eq!(window["minWidth"], 960);
    assert_eq!(window["minHeight"], 640);
    assert_eq!(window["decorations"], false);
    assert_eq!(window["shadow"], true);
}

#[test]
fn launcher_window_leaves_room_for_the_context_menu_and_its_shadow() {
    let window = launcher_window();

    // The canvas has a fixed size (no min/max constraints), so it must
    // itself fit the context menu and its shadow.
    assert!(window["width"].as_u64().unwrap_or_default() >= 304);
    assert!(window["height"].as_u64().unwrap_or_default() >= 392);
    assert_eq!(window["title"], "");
    assert_eq!(window["decorations"], false);
    assert_eq!(window["shadow"], false);
}

fn config_windows(file: &str) -> Vec<Value> {
    let raw = std::fs::read_to_string(format!("{}/{file}", env!("CARGO_MANIFEST_DIR")))
        .expect("tauri configuration should be readable");
    let config: Value =
        serde_json::from_str(&raw).expect("tauri configuration should be valid JSON");
    config["app"]["windows"]
        .as_array()
        .cloned()
        .unwrap_or_default()
}

#[test]
fn desktop_webviews_disable_the_native_inspector_on_every_platform() {
    for file in [
        "tauri.conf.json",
        "tauri.windows.conf.json",
        "tauri.linux.conf.json",
        "tauri.macos.conf.json",
    ] {
        // Platform window lists replace the shared list rather than merging entries.
        for window in config_windows(file) {
            assert_eq!(window["devtools"], false, "{file}: {}", window["label"]);
        }
    }
}

#[test]
fn local_windows_deny_the_devtools_shortcut_included_in_core_default() {
    for raw in [
        include_str!("../capabilities/default.json"),
        include_str!("../capabilities/agent-access.json"),
    ] {
        let capability: Value = serde_json::from_str(raw).unwrap();
        assert!(
            capability["permissions"]
                .as_array()
                .unwrap()
                .iter()
                .any(|p| p == "core:webview:deny-internal-toggle-devtools"),
            "missing shortcut denial in {}",
            capability["identifier"]
        );
    }
}

#[test]
fn windows_main_uses_the_full_client_area_before_webview_resize_handles_attach() {
    // Tauri merges arrays by replacement. Keep the launcher transparent and
    // preserve the shared size, minimum, visibility and decoration settings.
    let mut expected = config_windows("tauri.conf.json");
    let main = expected.iter_mut().find(|w| w["label"] == "main").unwrap();
    main["shadow"] = Value::Bool(false);
    main["transparent"] = Value::Bool(false);
    assert_eq!(config_windows("tauri.windows.conf.json"), expected);
}

#[test]
fn linux_creates_the_launcher_in_code_from_the_shared_window_config() {
    // Tauri replaces the whole `windows` array when merging platform configs,
    // so the Linux copy must stay identical apart from deferring the launcher
    // (it is built at runtime to share the manager's web process).
    let base = config_windows("tauri.conf.json");
    let linux = config_windows("tauri.linux.conf.json");
    let expected: Vec<Value> = base
        .into_iter()
        .map(|mut window| {
            if window["label"] == "launcher" {
                window["create"] = Value::Bool(false);
            }
            window
        })
        .collect();

    assert_eq!(linux, expected);
}

#[test]
fn launcher_canvas_leaves_a_popup_slot_on_both_sides_of_the_icon() {
    // Mirrors `launcherCanvas` in src/lib/launcherWindow.ts: a 346px popup
    // slot, the 64px icon, then another 346px slot.
    let window = launcher_window();

    assert_eq!(window["width"], 346 * 2 + 64);
    assert_eq!(window["height"], 720);
}
