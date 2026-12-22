## Outcome

Describe the user-visible or contributor-visible result.

## Why

Link the issue or Discussion and explain the problem being solved.

## Verification

List the checks you ran and the devices/emulators you used. Typical commands, run from the repository root:

- `npm test` (Jest suite under `apps/saddle/__tests__`)
- `npm run typecheck`, `npm run check:tools`, `npm run check:webview-assets`, and `npm run check:ts-membership`
- `npm run lint`
- `npm run check:app-version` and `npm run check:license-notices` (when versions or dependencies change)
- `cargo fmt --manifest-path rust/Cargo.toml --all -- --check`, `cargo clippy --manifest-path rust/Cargo.toml --workspace --all-targets --locked -- -D warnings`, and `cargo test --manifest-path rust/Cargo.toml --workspace --locked` (when Rust changes)
- `./gradlew :app:testDebugUnitTest` from `apps/saddle/android` (when Kotlin changes)

## Screenshots or recording

Include before/after evidence for UI changes. Redact hosts, network addresses, credentials, and terminal contents.

## Checklist

- [ ] The change is focused and does not include unrelated generated files or dependency updates.
- [ ] I added or updated tests where behavior changed.
- [ ] I ran the relevant validation commands listed above.
- [ ] I updated documentation for user-visible behavior.
- [ ] I did not include secrets, credentials, private keys, or sensitive terminal output.
- [ ] I documented copied, generated, adapted, or ported material and preserved required notices.
