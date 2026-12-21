use serde::Serialize;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};

use crate::native_menu_labels::{NativeMenuLabelStore, NativeMenuLabels};

use tauri::{
    menu::{Menu, MenuItem, PredefinedMenuItem, Submenu},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager, State, WebviewWindow,
};

pub const HIDE_MANAGER: &str = "launcher.hide_manager";
pub const NEW_DOWNLOAD: &str = "launcher.new_download";
pub const START_ALL: &str = "launcher.start_all";
pub const PAUSE_ALL: &str = "launcher.pause_all";
pub const OPEN_SETTINGS: &str = "launcher.settings";
pub const QUIT: &str = "launcher.quit";
pub const TRAY_LAUNCHER_ALWAYS: &str = "tray.launcher.always";
pub const TRAY_LAUNCHER_DOWNLOADING: &str = "tray.launcher.downloading";
pub const TRAY_LAUNCHER_HIDDEN: &str = "tray.launcher.hidden";
pub(crate) const TRAY_ID: &str = "manager-tray";
const EXIT_TRAY_REMOVE_DELAY: std::time::Duration = std::time::Duration::from_secs(2);
const EXIT_ARIA2_SHUTDOWN_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(7);

#[cfg(target_os = "macos")]
pub(crate) fn macos_application_menu(app: &AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    let menu = Menu::default(app)?;
    if let Some(tauri::menu::MenuItemKind::Submenu(application)) = menu.items()?.first() {
        let items = application.items()?;
        if let Some(tauri::menu::MenuItemKind::Predefined(quit)) = items.last() {
            // The default AppKit Quit selector terminates immediately. Keep
            // its system-localized label but route Cmd-Q through our engine
            // shutdown instead, so active downloads save their session first.
            let label = quit.text()?;
            application.remove(quit)?;
            application.append(&MenuItem::with_id(app, QUIT, label, true, Some("CmdOrCtrl+Q"))?)?;
        }
    }
    Ok(menu)
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LauncherInteractionSnapshot {
    pub menu_requests: usize,
    pub bounds_update_requests: usize,
    pub input_region_update_requests: usize,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ManagerWindowSnapshot {
    pub exists: bool,
    pub visible: bool,
    pub minimized: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExitWindowSnapshot {
    pub manager_visible: bool,
    pub launcher_visible: bool,
}

pub struct LauncherInteractionState {
    background_test: bool,
    menu_requests: AtomicUsize,
    // Regression sentinel for the old renderer-driven bounds command. AppKit
    // now fits the native surface to the input map without a separate command.
    bounds_update_requests: AtomicUsize,
    input_region_update_requests: AtomicUsize,
}

/// Handles to every tray item whose text depends on the interface language,
/// plus the manager visibility that picks the first item's label.
pub struct TrayMenuState {
    manager_item: MenuItem<tauri::Wry>,
    new_download: MenuItem<tauri::Wry>,
    start_all: MenuItem<tauri::Wry>,
    pause_all: MenuItem<tauri::Wry>,
    launcher_visibility: Submenu<tauri::Wry>,
    launcher_always: MenuItem<tauri::Wry>,
    launcher_downloading: MenuItem<tauri::Wry>,
    launcher_hidden: MenuItem<tauri::Wry>,
    quit: MenuItem<tauri::Wry>,
    manager_visible: AtomicBool,
}

impl LauncherInteractionState {
    pub fn new(background_test: bool) -> Self {
        Self {
            background_test,
            menu_requests: AtomicUsize::new(0),
            bounds_update_requests: AtomicUsize::new(0),
            input_region_update_requests: AtomicUsize::new(0),
        }
    }

    pub fn is_background_test(&self) -> bool {
        self.background_test
    }

    pub fn record_menu(&self) {
        self.menu_requests.fetch_add(1, Ordering::Relaxed);
    }

    pub fn record_input_region_update(&self) {
        self.input_region_update_requests
            .fetch_add(1, Ordering::Relaxed);
    }

    pub fn snapshot(&self) -> LauncherInteractionSnapshot {
        LauncherInteractionSnapshot {
            menu_requests: self.menu_requests.load(Ordering::Relaxed),
            bounds_update_requests: self.bounds_update_requests.load(Ordering::Relaxed),
            input_region_update_requests: self.input_region_update_requests.load(Ordering::Relaxed),
        }
    }
}

/// Actions the floating launcher's own (renderer-drawn) menu may run. Its
/// labels come from the renderer catalogs, so only the ids live here.
pub fn launcher_menu_actions() -> [&'static str; 6] {
    [HIDE_MANAGER, NEW_DOWNLOAD, START_ALL, PAUSE_ALL, OPEN_SETTINGS, QUIT]
}

pub fn tray_menu_entries(
    labels: &NativeMenuLabels,
    manager_visible: bool,
) -> [(&'static str, &str); 8] {
    [
        (HIDE_MANAGER, labels.manager_item(manager_visible)),
        (NEW_DOWNLOAD, &labels.new_download),
        (START_ALL, &labels.start_all),
        (PAUSE_ALL, &labels.pause_all),
        (TRAY_LAUNCHER_ALWAYS, &labels.launcher_always),
        (TRAY_LAUNCHER_DOWNLOADING, &labels.launcher_downloading),
        (TRAY_LAUNCHER_HIDDEN, &labels.launcher_hidden),
        (QUIT, &labels.quit),
    ]
}

/// A minimized manager is "visible" to the windowing API but not on screen.
/// Treat it as hidden so menus offer to show it and their toggle restores it.
fn manager_is_shown(visible: bool, minimized: bool) -> bool {
    visible && !minimized
}

fn manager_window_shown(manager: &WebviewWindow) -> bool {
    manager_is_shown(
        manager.is_visible().unwrap_or(false),
        manager.is_minimized().unwrap_or(false),
    )
}

pub fn setup_manager_tray(app: &AppHandle) -> Result<(), String> {
    let manager_visible = app
        .get_webview_window("main")
        .is_some_and(|window| manager_window_shown(&window));
    let labels = app
        .try_state::<NativeMenuLabelStore>()
        .ok_or_else(|| "原生菜单文案尚未初始化".to_string())?
        .current();
    let entries = tray_menu_entries(&labels, manager_visible);
    let manager_item = MenuItem::with_id(app, entries[0].0, entries[0].1, true, None::<&str>)
        .map_err(|error| error.to_string())?;
    let new_download = MenuItem::with_id(app, entries[1].0, entries[1].1, true, None::<&str>)
        .map_err(|error| error.to_string())?;
    let start_all = MenuItem::with_id(app, entries[2].0, entries[2].1, true, None::<&str>)
        .map_err(|error| error.to_string())?;
    let pause_all = MenuItem::with_id(app, entries[3].0, entries[3].1, true, None::<&str>)
        .map_err(|error| error.to_string())?;
    let always = MenuItem::with_id(app, entries[4].0, entries[4].1, true, None::<&str>)
        .map_err(|error| error.to_string())?;
    let downloading = MenuItem::with_id(app, entries[5].0, entries[5].1, true, None::<&str>)
        .map_err(|error| error.to_string())?;
    let hidden = MenuItem::with_id(app, entries[6].0, entries[6].1, true, None::<&str>)
        .map_err(|error| error.to_string())?;
    let quit = MenuItem::with_id(app, entries[7].0, entries[7].1, true, None::<&str>)
        .map_err(|error| error.to_string())?;
    let first_separator = PredefinedMenuItem::separator(app).map_err(|error| error.to_string())?;
    let second_separator = PredefinedMenuItem::separator(app).map_err(|error| error.to_string())?;
    let visibility_menu = Submenu::with_id_and_items(
        app,
        "tray.launcher.visibility",
        &labels.launcher_visibility,
        true,
        &[&always, &downloading, &hidden],
    )
    .map_err(|error| error.to_string())?;
    let menu = Menu::with_items(
        app,
        &[
            &manager_item,
            &new_download,
            &start_all,
            &pause_all,
            &first_separator,
            &visibility_menu,
            &second_separator,
            &quit,
        ],
    )
    .map_err(|error| error.to_string())?;
    TrayIconBuilder::with_id(TRAY_ID)
        .icon(crate::tray_icon::image())
        .icon_as_template(crate::tray_icon::IS_TEMPLATE)
        .tooltip(&labels.tooltip)
        .menu(&menu)
        .show_menu_on_left_click(cfg!(target_os = "macos"))
        .on_tray_icon_event(|tray, event| {
            if matches!(
                event,
                TrayIconEvent::Click {
                    button: MouseButton::Left,
                    button_state: MouseButtonState::Up,
                    ..
                }
            ) {
                // Native tray events run on the platform event loop.  Window
                // activation must never hold that loop while the download
                // engine is starting, stopping, or recovering.
                let app = tray.app_handle().clone();
                tauri::async_runtime::spawn(async move {
                    reveal_manager(&app, None);
                });
            }
        })
        .build(app)
        .map_err(|error| error.to_string())?;
    app.manage(TrayMenuState {
        manager_item,
        new_download,
        start_all,
        pause_all,
        launcher_visibility: visibility_menu,
        launcher_always: always,
        launcher_downloading: downloading,
        launcher_hidden: hidden,
        quit,
        manager_visible: AtomicBool::new(manager_visible),
    });
    Ok(())
}

/// Keeps the tray label in step when the user minimizes or restores the
/// manager from its own title bar, which bypasses our show/hide paths.
pub fn refresh_tray_manager_visibility(app: &AppHandle) {
    if let Some(manager) = app.get_webview_window("main") {
        set_tray_manager_visibility(app, manager_window_shown(&manager));
    }
}

/// The only way the manager window may be hidden. Tao has no visibility
/// event, so nothing else would tell the tray label that the window is gone:
/// every hide path (title-bar close button, native close request, tray/launcher
/// menu, launcher double click) must come through here.
pub fn hide_manager(app: &AppHandle) -> Result<(), String> {
    let manager = app
        .get_webview_window("main")
        .ok_or_else(|| "主界面窗口不存在".to_string())?;
    crate::window_lifecycle::hide_window_immediately(&manager)?;
    set_tray_manager_visibility(app, false);
    Ok(())
}

/// Hides the manager for the title-bar close button. The renderer must not
/// call the window API's `hide()` itself, which would leave the tray label stale.
#[tauri::command]
pub fn hide_manager_window(window: WebviewWindow) -> Result<(), String> {
    if window.label() != "main" {
        return Err("只能从主界面隐藏主界面".to_string());
    }
    hide_manager(window.app_handle())
}

pub fn set_tray_manager_visibility(app: &AppHandle, manager_visible: bool) {
    if let Some(state) = app.try_state::<TrayMenuState>() {
        // Hiding the native window does not necessarily hide the web document.
        // Only send changes, since a resize reports this state repeatedly.
        if state.manager_visible.swap(manager_visible, Ordering::Relaxed) != manager_visible {
            let _ = app.emit_to("main", "main-window-visibility", manager_visible);
        }
        if let Some(labels) = app.try_state::<NativeMenuLabelStore>() {
            let _ = state.manager_item.set_text(labels.current().manager_item(manager_visible));
        }
    }
}

/// Rewrites every tray text from the stored labels, keeping the current
/// show/hide state for the first item.
fn apply_native_menu_labels(app: &AppHandle) {
    let (Some(state), Some(store)) = (
        app.try_state::<TrayMenuState>(),
        app.try_state::<NativeMenuLabelStore>(),
    ) else {
        return;
    };
    let labels = store.current();
    let entries = tray_menu_entries(&labels, state.manager_visible.load(Ordering::Relaxed));
    let _ = state.manager_item.set_text(entries[0].1);
    let _ = state.new_download.set_text(entries[1].1);
    let _ = state.start_all.set_text(entries[2].1);
    let _ = state.pause_all.set_text(entries[3].1);
    let _ = state.launcher_always.set_text(entries[4].1);
    let _ = state.launcher_downloading.set_text(entries[5].1);
    let _ = state.launcher_hidden.set_text(entries[6].1);
    let _ = state.quit.set_text(entries[7].1);
    let _ = state.launcher_visibility.set_text(&labels.launcher_visibility);
    if let Some(tray) = app.tray_by_id(TRAY_ID) {
        let _ = tray.set_tooltip(Some(&labels.tooltip));
    }
}

/// The manager renderer pushes its localized native-menu text at startup and
/// on every language change; the tray follows immediately and the next launch
/// starts from the cached text.
#[tauri::command]
pub fn set_native_menu_labels(
    app: AppHandle,
    window: WebviewWindow,
    labels: NativeMenuLabels,
    store: State<'_, NativeMenuLabelStore>,
) -> Result<(), String> {
    if window.label() != "main" {
        return Err("只能从主界面更新原生菜单文案".to_string());
    }
    if store.update(labels)? {
        apply_native_menu_labels(&app);
    }
    Ok(())
}

fn background_ui_test_enabled() -> bool {
    std::env::var("VERSADOWN_BACKGROUND_UI_TEST").as_deref() == Ok("1")
}

fn require_background_ui_test() -> Result<(), String> {
    if background_ui_test_enabled() {
        Ok(())
    } else {
        Err("窗口观测仅在后台测试模式可用".to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::{
        launcher_menu_actions, manager_is_shown, tray_menu_entries, EXIT_ARIA2_SHUTDOWN_TIMEOUT,
        EXIT_TRAY_REMOVE_DELAY, HIDE_MANAGER, NEW_DOWNLOAD, OPEN_SETTINGS, PAUSE_ALL, QUIT,
        START_ALL, TRAY_LAUNCHER_ALWAYS, TRAY_LAUNCHER_DOWNLOADING, TRAY_LAUNCHER_HIDDEN,
    };
    use crate::native_menu_labels::NativeMenuLabels;

    fn chinese() -> NativeMenuLabels {
        NativeMenuLabels {
            tooltip: "万能下载 VersaDown".into(),
            hide_manager: "隐藏主界面".into(),
            show_manager: "显示主界面".into(),
            new_download: "新建下载".into(),
            start_all: "开始全部任务".into(),
            pause_all: "暂停全部任务".into(),
            launcher_visibility: "悬浮球显示".into(),
            launcher_always: "总是显示".into(),
            launcher_downloading: "仅下载时显示".into(),
            launcher_hidden: "关闭显示".into(),
            quit: "退出万能下载".into(),
            startup_failed_title: "VersaDown 启动失败".into(),
            startup_failed_body: "VersaDown 无法完成启动。{summary}{logPath}".into(),
        }
    }

    #[test]
    fn tray_first_item_follows_the_manager_visibility() {
        let labels = chinese();
        assert_eq!(tray_menu_entries(&labels, false)[0], (HIDE_MANAGER, "显示主界面"));
        assert_eq!(tray_menu_entries(&labels, true)[0], (HIDE_MANAGER, "隐藏主界面"));
    }

    #[test]
    fn tray_entries_take_every_label_from_the_pushed_table() {
        let mut labels = NativeMenuLabels::fallback();
        assert_eq!(
            tray_menu_entries(&labels, false),
            [
                (HIDE_MANAGER, "Show main window"),
                (NEW_DOWNLOAD, "New download"),
                (START_ALL, "Start all tasks"),
                (PAUSE_ALL, "Pause all tasks"),
                (TRAY_LAUNCHER_ALWAYS, "Always show"),
                (TRAY_LAUNCHER_DOWNLOADING, "Show only while downloading"),
                (TRAY_LAUNCHER_HIDDEN, "Turn off"),
                (QUIT, "Quit VersaDown"),
            ]
        );
        // A newly pushed table changes the text but keeps the visibility state.
        labels = chinese();
        let entries = tray_menu_entries(&labels, true);
        assert_eq!(entries[0], (HIDE_MANAGER, "隐藏主界面"));
        assert_eq!(entries[1].1, "新建下载");
        assert_eq!(entries[7].1, "退出万能下载");
    }

    #[test]
    fn the_launcher_menu_runs_only_its_known_actions() {
        assert_eq!(
            launcher_menu_actions(),
            [HIDE_MANAGER, NEW_DOWNLOAD, START_ALL, PAUSE_ALL, OPEN_SETTINGS, QUIT]
        );
    }

    #[test]
    fn no_native_menu_text_is_hardcoded_in_the_tray_builder() {
        let implementation = include_str!("launcher.rs").split("#[cfg(test)]").next().unwrap();
        for literal in ["\"隐藏主界面\"", "\"显示主界面\"", "\"新建下载\"", "\"总是显示\"", "\"万能下载\""] {
            assert!(!implementation.contains(literal), "{literal}");
        }
    }

    #[test]
    fn every_manager_hide_path_goes_through_the_tray_syncing_entry_point() {
        let launcher = include_str!("launcher.rs")
            .split("#[cfg(test)]")
            .next()
            .unwrap();
        // Before the test module only `hide_manager` may hide the window; no
        // menu/launcher path hides it on its own.
        assert_eq!(launcher.matches("hide_window_immediately(").count(), 1);
        assert!(!launcher.contains("manager.hide()"));
        let lifecycle = include_str!("window_lifecycle.rs")
            .split("#[cfg(test)]")
            .next()
            .unwrap();
        assert!(lifecycle.contains("crate::launcher::hide_manager(&app)"));
        assert!(!lifecycle.contains("set_tray_manager_visibility"));
        // The title-bar close button must use the native command, not the JS
        // window API, which would bypass the tray label sync.
        let app_tsx = include_str!("../../src/App.tsx");
        assert!(!app_tsx.contains("window.hide()"));
        assert!(app_tsx.contains("'hide_manager_window'"));
    }

    #[test]
    fn a_minimized_manager_is_offered_and_toggled_as_hidden() {
        assert!(manager_is_shown(true, false));
        // Minimized: visible to the windowing API, but off screen. The menu
        // must offer "show" and its toggle must restore, not hide, it.
        assert!(!manager_is_shown(true, true));
        assert_eq!(
            chinese().manager_item(manager_is_shown(true, true)),
            "显示主界面"
        );
        assert!(!manager_is_shown(false, false));
    }

    #[test]
    fn launcher_popup_commands_do_not_reintroduce_window_region_redraws() {
        let source = include_str!("launcher.rs");
        assert!(!source.contains(&["pub fn set", "_launcher_bounds"].concat()));
        assert!(!source.contains(&["pub fn set", "_launcher_compact_shape"].concat()));
        assert!(!source.contains(&["SetWindow", "Rgn"].concat()));
    }

    #[test]
    fn explicit_exit_gives_aria2_a_bounded_grace_period_after_hiding_windows() {
        assert_eq!(EXIT_TRAY_REMOVE_DELAY.as_secs(), 2);
        assert_eq!(EXIT_ARIA2_SHUTDOWN_TIMEOUT.as_secs(), 7);
    }

    #[test]
    fn tray_clicks_are_dispatched_off_the_native_event_loop() {
        // Git may check this source out with CRLF on Windows.
        let source = include_str!("launcher.rs").replace("\r\n", "\n");
        assert!(source.contains(
            "tauri::async_runtime::spawn(async move {\n                    reveal_manager"
        ));
    }

    #[test]
    fn tray_uses_platform_artwork_independently_of_the_window_theme() {
        let implementation = include_str!("launcher.rs").split("#[cfg(test)]").next().unwrap();
        assert!(implementation.contains(".icon(crate::tray_icon::image())"));
        assert!(implementation.contains(".icon_as_template(crate::tray_icon::IS_TEMPLATE)"));
        assert!(!implementation.contains("default_window_icon()"));
        let theme_updates = include_str!("window_icon.rs").split("#[cfg(test)]").next().unwrap();
        assert!(!theme_updates.contains("tray_by_id"));
    }
}

pub fn should_apply_launcher_window_visibility(
    requested_visible: bool,
    application_exiting: bool,
) -> bool {
    !requested_visible || !application_exiting
}

/// Shows or hides the floating launcher from its own renderer.  Keeping this
/// native-side is important for the isolated background smoke process: that
/// process must be able to exercise the launcher without ever surfacing a
/// window on the user's desktop.
#[tauri::command]
pub fn set_launcher_window_visible(
    window: WebviewWindow,
    visible: bool,
    interaction: State<'_, LauncherInteractionState>,
) -> Result<(), String> {
    if window.label() != "launcher" {
        return Err("只能设置悬浮球窗口的可见性".to_string());
    }
    let application_exiting = window
        .app_handle()
        .try_state::<std::sync::Arc<crate::ApplicationLifecycle>>()
        .is_some_and(|lifecycle| lifecycle.is_exiting());
    if !should_apply_launcher_window_visibility(visible, application_exiting) {
        return Ok(());
    }
    if interaction.is_background_test() {
        return Ok(());
    }
    if visible {
        // The platform input monitor owns click-through; showing a macOS
        // launcher must not reset its last known pointer state.
        window.show().map_err(|error| error.to_string())
    } else {
        // The X11 shape remains installed while a Linux launcher is hidden.
        // Calling Tao's generic toggle would replace it with an empty shape.
        #[cfg(not(all(unix, not(target_os = "macos"))))]
        window
            .set_ignore_cursor_events(true)
            .map_err(|error| error.to_string())?;
        window.hide().map_err(|error| error.to_string())
    }
}

#[tauri::command]
pub fn show_launcher_menu(
    window: WebviewWindow,
    interaction: State<'_, LauncherInteractionState>,
) -> Result<(), String> {
    if window.label() != "launcher" {
        return Err("右键菜单只能从悬浮窗打开".to_string());
    }
    interaction.record_menu();
    Ok(())
}

#[tauri::command]
pub fn run_launcher_menu_action(
    app: AppHandle,
    window: WebviewWindow,
    action: String,
) -> Result<(), String> {
    if window.label() != "launcher" {
        return Err("悬浮球菜单动作只能从悬浮窗执行".to_string());
    }
    if !launcher_menu_actions().contains(&action.as_str()) {
        return Err("未知的悬浮球菜单动作".to_string());
    }
    handle_launcher_menu_action(&app, &action);
    Ok(())
}

#[tauri::command]
pub fn launcher_manager_visible(app: AppHandle) -> bool {
    app.get_webview_window("main")
        .is_some_and(|manager| manager_window_shown(&manager))
}

#[tauri::command]
pub fn launcher_interaction_snapshot(
    interaction: State<'_, LauncherInteractionState>,
) -> Result<LauncherInteractionSnapshot, String> {
    if !interaction.is_background_test() {
        return Err("交互观测仅在后台测试模式可用".to_string());
    }
    Ok(interaction.snapshot())
}

#[tauri::command]
pub fn manager_window_snapshot(app: AppHandle) -> Result<ManagerWindowSnapshot, String> {
    require_background_ui_test()?;
    let manager = app
        .get_webview_window("main")
        .ok_or_else(|| "下载管理器窗口不存在".to_string())?;
    Ok(ManagerWindowSnapshot {
        exists: true,
        visible: manager.is_visible().map_err(|error| error.to_string())?,
        minimized: manager.is_minimized().map_err(|error| error.to_string())?,
    })
}

#[tauri::command]
pub fn activate_launcher_menu_for_test(
    app: AppHandle,
    action: String,
) -> Result<Option<ExitWindowSnapshot>, String> {
    require_background_ui_test()?;
    if !launcher_menu_actions().contains(&action.as_str()) {
        return Err("未知的悬浮窗菜单动作".to_string());
    }
    handle_launcher_menu_action(&app, &action);
    (action == QUIT)
        .then(|| exit_window_snapshot(&app))
        .transpose()
}

pub fn handle_launcher_menu_action(app: &AppHandle, id: &str) {
    match id {
        HIDE_MANAGER => toggle_manager_visibility(app),
        NEW_DOWNLOAD => {
            reveal_manager(app, Some("downloads"));
            let _ = app.emit_to("main", "launcher-command", "new-download");
        }
        START_ALL => {
            let _ = app.emit_to("main", "launcher-command", "resume-all");
        }
        PAUSE_ALL => {
            let _ = app.emit_to("main", "launcher-command", "pause-all");
        }
        OPEN_SETTINGS => reveal_manager(app, Some("settings")),
        TRAY_LAUNCHER_ALWAYS => {
            let _ = crate::commands::update_launcher_visibility_from_native_menu(
                app,
                crate::LauncherVisibility::Always,
            );
        }
        TRAY_LAUNCHER_DOWNLOADING => {
            let _ = crate::commands::update_launcher_visibility_from_native_menu(
                app,
                crate::LauncherVisibility::Downloading,
            );
        }
        TRAY_LAUNCHER_HIDDEN => {
            let _ = crate::commands::update_launcher_visibility_from_native_menu(
                app,
                crate::LauncherVisibility::Hidden,
            );
        }
        QUIT => begin_application_exit(app),
        _ => {}
    }
}

fn toggle_manager_visibility(app: &AppHandle) {
    let Some(manager) = app.get_webview_window("main") else {
        return;
    };
    if manager_window_shown(&manager) {
        let _ = hide_manager(app);
    } else {
        reveal_manager(app, None);
    }
}

/// Launcher double click: hides the manager the user was looking at, and
/// otherwise brings it to the front on its task list. Returns whether the
/// manager is visible afterwards.
#[tauri::command]
pub fn toggle_manager_from_launcher(
    window: WebviewWindow,
    focus: State<'_, crate::launcher_focus::ManagerFocusHistory>,
) -> Result<bool, String> {
    if window.label() != "launcher" {
        return Err("只能从悬浮窗切换主界面".to_string());
    }
    let app = window.app_handle();
    let manager = app
        .get_webview_window("main")
        .ok_or_else(|| "主界面窗口不存在".to_string())?;
    let hide = crate::launcher_focus::launcher_toggle_hides_manager(
        manager.is_visible().unwrap_or(false),
        manager.is_minimized().unwrap_or(false),
        manager.is_focused().unwrap_or(false),
        focus.manager_was_foreground(),
    );
    if hide {
        hide_manager(app)?;
        return Ok(false);
    }
    reveal_manager(app, None);
    let _ = app.emit_to("main", "launcher-open-all-tasks", ());
    Ok(true)
}

pub(crate) fn reveal_manager(app: &AppHandle, destination: Option<&str>) {
    if crate::agent_runtime::defer_reveal(app, destination) {
        return;
    }
    let target = app.clone();
    let destination = destination.map(str::to_owned);
    // WebView2 creation from a synchronous UI event can deadlock. A blocking
    // worker creates the desktop; its native subclass is installed separately
    // on the owner thread before the finished window is revealed there.
    tauri::async_runtime::spawn_blocking(move || {
        if crate::agent_runtime::ensure_desktop_ui_from_worker(&target).is_err() {
            return;
        }
        let visible_app = target.clone();
        let _ = target.run_on_main_thread(move || {
            reveal_existing_manager(&visible_app, destination.as_deref());
        });
    });
}

fn reveal_existing_manager(app: &AppHandle, destination: Option<&str>) {
    let Some(manager) = app.get_webview_window("main") else {
        return;
    };
    if let Some(destination) = destination {
        let _ = app.emit_to("main", "launcher-navigate", destination);
    }
    if background_ui_test_enabled() {
        let _ = crate::window_lifecycle::show_manager_without_activation(&manager);
    } else {
        let _ = manager.unminimize();
        let _ = manager.show();
        let _ = manager.set_focus();
        #[cfg(target_os = "linux")]
        present_manager(app, &manager);
    }
    set_tray_manager_visibility(app, true);
}

/// Tao cannot restore a minimized manager on X11 window managers that keep
/// minimized windows mapped (deepin's KWin): `unminimize` only queues GDK's
/// `deiconify`, which is a no-op for a mapped window, and `set_focus` is
/// skipped while Tao's minimized flag is still set. `gtk_window_present`
/// sends `_NET_ACTIVE_WINDOW`, which the window manager honours.
#[cfg(target_os = "linux")]
fn present_manager(app: &AppHandle, manager: &WebviewWindow) {
    let manager = manager.clone();
    let _ = app.run_on_main_thread(move || {
        use gtk::prelude::GtkWindowExt;
        if let Ok(window) = manager.gtk_window() {
            window.present();
        }
    });
}

/// The launcher's own manager activation (e.g. for dropped links) must use the
/// same path as the tray and menu so a minimized manager is restored.
#[tauri::command]
pub fn reveal_manager_from_launcher(window: WebviewWindow) -> Result<(), String> {
    if window.label() != "launcher" {
        return Err("只能从悬浮窗显示主界面".to_string());
    }
    reveal_manager(window.app_handle(), None);
    Ok(())
}

fn begin_application_exit(app: &AppHandle) {
    if let Some(lifecycle) = app.try_state::<std::sync::Arc<crate::ApplicationLifecycle>>() {
        lifecycle.begin_exit();
    }
    hide_application_windows(app);
    let Some(state) = app.try_state::<crate::commands::AppState>() else {
        app.exit(0);
        return;
    };
    let runtime = std::sync::Arc::clone(&state.runtime);
    #[cfg(target_os = "macos")]
    let native = std::sync::Arc::clone(&state.xunlei_native_backend);
    let videos = state.web_video.clone();
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        // The user-facing windows disappear immediately, but leave the tray in
        // place briefly so the explicit exit has visible continuity while aria2
        // saves its session.  Do not end the host process before shutdown has
        // either completed gracefully or forced and reaped its owned child.
        let remove_tray_app = app.clone();
        let remove_tray = async move {
            tokio::time::sleep(EXIT_TRAY_REMOVE_DELAY).await;
            #[cfg(target_os = "macos")]
            {
                // Removing the registry entry returns the final TrayIcon.
                // Its Drop calls AppKit, so both removal AND destruction
                // must happen on the main thread before the event loop ends.
                let target = remove_tray_app.clone();
                let (sender, receiver) = tokio::sync::oneshot::channel();
                if remove_tray_app
                    .run_on_main_thread(move || {
                        drop(target.remove_tray_by_id(TRAY_ID));
                        let _ = sender.send(());
                    })
                    .is_ok()
                {
                    let _ = receiver.await;
                }
            }
            #[cfg(not(target_os = "macos"))]
            let _ = remove_tray_app.remove_tray_by_id(TRAY_ID);
        };
        let shutdown = runtime.shutdown(EXIT_ARIA2_SHUTDOWN_TIMEOUT);
        let (_, report, _) = tokio::join!(remove_tray, shutdown, videos.shutdown());
        #[cfg(target_os = "macos")]
        let _ = tauri::async_runtime::spawn_blocking(move || native.shutdown()).await;
        if !report.child_stopped {
            // `shutdown_report` only reaches this branch after its force-kill
            // fallback failed.  Keep the process alive instead of orphaning a
            // still-running child; the user can retry normal exit safely.
            return;
        }
        app.exit(0);
    });
}

fn hide_application_windows(app: &AppHandle) {
    for label in ["main", "launcher"] {
        if let Some(window) = app.get_webview_window(label) {
            let _ = crate::window_lifecycle::hide_window_immediately(&window);
        }
    }
}

fn exit_window_snapshot(app: &AppHandle) -> Result<ExitWindowSnapshot, String> {
    let manager = app
        .get_webview_window("main")
        .ok_or_else(|| "下载管理器窗口不存在".to_string())?;
    // A `hidden` launcher may never have been created on Linux.
    let launcher_visible = match app.get_webview_window("launcher") {
        Some(launcher) => launcher.is_visible().map_err(|error| error.to_string())?,
        None => false,
    };
    Ok(ExitWindowSnapshot {
        manager_visible: manager.is_visible().map_err(|error| error.to_string())?,
        launcher_visible,
    })
}
