//! Records keyed on a [`CloudError`]: only the variant name and, for a
//! `Transport` whose text is one of the fixed labels below, that label.
//! Provider messages and any other dynamic text are never logged.
use super::{emit, line, token, type_name};
use crate::cloud::CloudError;
use std::collections::BTreeMap;
use std::sync::Mutex;
use std::time::{Duration, Instant};

/// Every fixed `Transport(..)` label constructed in the cloud code. Any other
/// text (formatted, provider- or engine-supplied) is treated as dynamic.
const FIXED_TRANSPORT_LABELS: &[&str] = &[
    "代理配置无效",
    "无法初始化 HTTPS 客户端",
    "HTTP 会话状态不可用",
    "连接失败",
    "连接超时",
    "HTTPS 请求失败",
    "上传分片连接失败，请重试",
    "上传任务中断",
    "下载探针初始化失败",
    "下载探针请求失败",
    "下载探针读取失败",
    "天翼官网授权页请求失败",
    "无法创建目录下载目标文件夹",
    "网盘任务中断",
    "分享下载准备已取消",
    "分享下载准备超时",
];

/// The same repeated condition is logged at most once per window, so polling
/// cannot flood the log.
const THROTTLE_WINDOW: Duration = Duration::from_secs(30);

#[derive(Default)]
struct Throttle {
    seen: BTreeMap<(String, String), Instant>,
}

impl Throttle {
    fn admit(&mut self, first: &str, second: &str, now: Instant) -> bool {
        self.seen
            .retain(|_, at| now.saturating_duration_since(*at) < THROTTLE_WINDOW);
        let key = (first.to_owned(), second.to_owned());
        if self.seen.contains_key(&key) {
            return false;
        }
        self.seen.insert(key, now);
        true
    }
}

static THROTTLE: Mutex<Throttle> = Mutex::new(Throttle {
    seen: BTreeMap::new(),
});

fn admit(first: &str, second: &str) -> bool {
    let mut throttle = THROTTLE.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    throttle.admit(first, second, Instant::now())
}

/// `variant=Name` plus `transport=<label>` for a fixed `Transport` label.
fn describe(error: &CloudError) -> String {
    let mut text = format!("variant={}", type_name(error));
    if let CloudError::Transport(label) = error {
        if FIXED_TRANSPORT_LABELS.contains(&label.as_str()) {
            text.push_str(&format!(" transport={label}"));
        }
    }
    text
}

/// A failure with its variant as the category; `extra` is fixed-vocabulary
/// context such as `consecutive_failures=2`.
pub(crate) fn record_cloud_error(provider: &str, stage: &str, extra: &str, error: &CloudError) {
    emit(|timestamp| {
        let kind = type_name(error);
        line(timestamp, provider, stage, None, &kind, &format!("{extra} {}", describe(error)))
    });
}

/// Every error the UI is shown, keyed by the wire `code`, so a failure that no
/// upstream path logged still leaves a line.
pub(crate) fn record_ui_error(code: &str, error: &CloudError) {
    if super::LOG.get().is_none() {
        return;
    }
    let detail = describe(error);
    if admit(code, &detail) {
        emit(|timestamp| line(timestamp, "unknown", "ui_error", None, code, &detail));
    }
}

/// A persisted failure replayed during its cooldown without any request.
pub(crate) fn record_cooldown_replay(
    provider: &str,
    category: &str,
    remaining_secs: i64,
    consecutive_failures: u32,
    health: &str,
) {
    if super::LOG.get().is_none() || !admit(provider, category) {
        return;
    }
    emit(|timestamp| {
        cooldown_replay_line(timestamp, provider, category, remaining_secs, consecutive_failures, health)
    });
}

fn cooldown_replay_line(
    timestamp: &str,
    provider: &str,
    category: &str,
    remaining_secs: i64,
    consecutive_failures: u32,
    health: &str,
) -> String {
    let kind = format!("deferred_{}", token(category));
    let detail = format!(
        "remaining_secs={remaining_secs} consecutive_failures={consecutive_failures} health={}",
        token(health)
    );
    line(timestamp, provider, "cooldown_replay", None, &kind, &detail)
}

#[cfg(test)]
#[path = "diagnostics_cloud_errors_tests.rs"]
mod tests;
