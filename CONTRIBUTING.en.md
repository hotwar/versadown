# Contributing to VersaDown

[中文](CONTRIBUTING.md) · [English](CONTRIBUTING.en.md)

## Reporting problems

Check the [roadmap](ROADMAP.en.md) and search [upstream Issues](https://github.com/liuwenhuan/versadown/issues) first. Choose a bug report, cloud drive issue, or feature request. For a cloud drive issue, include the provider and the operation that failed. Remove account details, cookies, tokens, access codes, and private links from logs and screenshots.

## Submitting changes

1. Set up your environment using [Development and builds](docs/development.en.md). Fork the repository and create a branch from the latest upstream `master`, such as `fix/linux-download-path`.
2. Check `git config user.name` and `git config user.email`. Use your own Git identity and either an email verified by GitHub or your GitHub-provided privacy address. Replace any placeholder identity set by a tool.
3. Keep each change focused. Follow the `type(scope): summary` convention, for example `fix(linux): preserve the original download engine in AppImage` or `feat(cloud): support download folder selection`.
4. Run the checks that apply to your changes in the [development and verification guidelines](AGENTS.en.md). Update both Chinese and English translations for interface text.
5. Push your branch to your fork and open a pull request against upstream `master`. Explain the reason for the change, affected platforms, what you tested, and any gaps in coverage. Link related issues and include screenshots for visual changes when useful.

## Licensing

By submitting a contribution, you agree to license it under the project's license and confirm you have the right to do so. Credit the source of any third-party code or assets and retain their licenses and copyright notices.
