# Development and verification guidelines

[中文](./AGENTS.md) | [English](./AGENTS.en.md)

## Development compatibility and scope

- When interface, protocol, model, or fixture changes make old development data incompatible, update the current implementation and relevant tests directly. Avoid compatibility branches, migration code, guards, and redundant tests for unreleased data.
- Implement compatibility or migration when the user explicitly asks to preserve old data or protocols. An explicit statement that the project is still in development means forward compatibility is unnecessary by default. Report which compatibility work was skipped.
- When fixing or extending a cloud provider, check whether other providers use the same flow or face the same identifiable risk. Reuse the shared capability or apply the fix consistently when they do. Otherwise, limit the change to the affected provider.

## Complexity and temporary exceptions

- Act directly on explicit, well-scoped requests. Scale review, design, and testing to the actual risk. Avoid repeated design, review, and testing for highly unlikely edge cases or races or for unaffected systems.
- Make straightforward text and static layout changes directly. Skip additional review, unit tests, and builds unless interactions or responsive layouts are affected or the user explicitly requests them.
- A user-requested exception applies to the specific operation. Ask after completing it whether to change the rule permanently. Resume following all existing rules unless the user explicitly agrees to a permanent change.

## Localized interface text

- Add new or changed user-facing interface text to localization keys. Avoid hard-coded, untranslatable interface copy.
- Add Simplified Chinese and English by default. Other supported languages can be translated together later. Keep the same keys and use the established fallback behavior.

## Fixing root causes

- For a bug report, first identify likely causes and confirm the diagnosis through code paths, logs, reproduction, or a minimal check. Avoid adding a special case, fallback, or workaround based only on the symptom.
- Fix shared flows, state, data contracts, lifecycle behavior, and other root causes at their source. Assess direct callers of the affected flow. Confirm the fix covers more than the particular task or screenshot that exposed the problem.
- Use a local patch only when evidence shows the issue is independent and no root-cause fix can be reused. Briefly explain that choice in the commit message.

## Verification and builds

Choose the smallest verification set that covers the impact of each change. Commits, merges to `master`, and regular binary builds do not automatically trigger the full suite.

| Scope | Default verification | Skip by default |
| --- | --- | --- |
| Copy, static CSS or layout | Edit directly. Check affected pages if there is an actual layout risk. | Review, Vitest, Rust tests, and builds |
| One frontend interaction component | Targeted Vitest for the component and affected page, plus `pnpm run build` | Full Vitest, Rust tests |
| One Rust module | Targeted `cargo test` for the module | Unrelated Rust modules, full frontend Vitest, release builds |
| Download core, cloud connector, frontend/backend contract, or shared infrastructure | Targeted frontend and backend checks | Full suite unless one of the conditions below applies |

- Prefer incremental and modular builds. Run `pnpm run build:windows:quick` for everyday runnable verification, `pnpm run build:windows:release` for release binaries, and `pnpm run build:windows:installer` for installers. Avoid repeating a full release build just to verify, commit, or merge.
- **Binary build mode.** If the user only asks for a binary or an `.exe`, use `scripts/build-windows.ps1 -Mode Quick` or the equivalent quick command. A full release build requires an explicit request in the current task for a release build, a release version, or an installer. Never run `scripts/build-windows.ps1` without `-Mode Quick` for a quick build, because its default is Release.
- Run the full frontend or Rust test suite only if the user explicitly requests a full suite, full regression run, or full pre-release verification, if the change crosses independent subsystems that targeted checks cannot cover, or if targeted checks expose a risk in shared infrastructure.
- Exclude historical worktrees when running frontend Vitest with `--exclude '.worktrees/**'`.
- Run native binary builds only when the current request explicitly calls for compiling a binary, generating an `.exe`, or equivalent release work. Release authorization is subject to the rule above. Otherwise, when a build is authorized, use Quick. Do not run `cargo build --release`, `tauri build`, `scripts/build-windows.ps1` without `-Mode Quick`, or another full release build. Binary builds do not replace targeted tests.
- Before committing to `master`, check whether source, configuration, or tests have changed since the last successful verification. Commit directly if they have not. Repeat checks only for new changes, an explicit request, or evidence that invalidates the previous result.
- Report only commands that ran and their actual results. Before expanding verification, explain the specific risk and reason.

## Commands and toolchain

- Prefer Git Bash to avoid PowerShell encoding and temporary command-composition issues. Do not write or run temporary PowerShell build commands. Use the checked-in `scripts/build-windows.ps1` only as the established release entry point when the binary build rules allow it.
- Prefer the known local tool paths below. Keep repository build scripts portable through environment discovery or relative paths. Do not hard-code personal absolute paths into build scripts.

| Tool | Absolute path |
| --- | --- |
| Git Bash | `C:\Program Files\Git\bin\bash.exe` |
| Git | `C:\Program Files\Git\cmd\git.exe` |
| Cargo | `C:\Users\deepin\.cargo\bin\cargo.exe` |
| Node.js | `C:\Users\deepin\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe` |
| pnpm | `C:\Users\deepin\.cache\codex-runtimes\codex-primary-runtime\dependencies\bin\fallback\pnpm.cmd` |
| MSVC 环境 | `C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Auxiliary\Build\vcvars64.bat` |
