# AGENTS.md — dsh-task-anchor

> 中文版：[AGENTS.zh-CN.md](AGENTS.zh-CN.md)

A DSH plugin repository. Scope: make the model decide how a mid-turn user message relates to the work in progress, and add a mechanical backstop when a turn is about to end with an unfinished plan.

## Hard constraints (breaking these prevents loading or session recovery)

- Plugin id = `export const name` in `lib/index.js` = `task-anchor`; package name = `dsh-task-anchor`. In `cordis.patch.yml`, `id` and `name` must equal those two values respectively.
- A notice injected for the model may only use the plugin's own source kind `plugin:task-anchor`. Encoding it as `{kind:'plugin', plugin:'task-anchor'}` is written to the log but cannot be read back; restoring the session then throws `SessionFormatError`.
- Zero-dependency ESM (Node >= 22.15). Do not import DSH internal packages: they do not resolve at runtime, and the plugin must run directly under plain Node for `node --check` and the tests.
- There is exactly one source of version truth: `package.json`. `lib/index.js` reads it via `import manifest from '../package.json' with { type: 'json' }`. Never hard-code a version string in code again; the first-run note stays consistent through this single read.

## Commands

- Tests: `node --test` — 51 tests, pure fake ctx, no DSH boot.
- Syntax: `node --check lib/index.js; node --check lib/policy.js; node --check lib/store.js`

## How it takes effect

See the Install section of `README.md` (profile `dependencies` uses `link:` plus the package name listed in `dsh.profile.bundles`). This checkout is currently linked into one desktop profile.

- Changing `lib/**`: restart the DSH process.
- Changing the profile's `package.json`: also run `pnpm install` in `<DSH_HOME>/profiles/desktop`.
- Changing `config` in `cordis.patch.yml`: restart to apply; for temporary experiments you may edit the config and restart.

## Boundaries

- Do not modify DSH core. To change the semantics of "an interjection looks identical to an ordinary user message to the model", first write an Agent Note in `.agents/notes` (the invariant comes from `2026-07-20-unwrap-injected-content-envelopes.md`).
- Do not create a `.codegraph/` index for this repository: it is small and stable, and the index would add more noise than benefit.
- The maintenance environment is Windows + PowerShell 7; command examples use pwsh syntax. Delete only from an explicit list, never by wildcard.

## Documentation languages

- Maintainer and user documentation is maintained in pairs: English is the default file, Chinese uses the `.zh-CN.md` suffix. Applies to `README`, `RELEASING`, `CHANGELOG`, `docs/DESIGN`, `docs/STATUS`, and `AGENTS`.
- When behaviour, config, commands, test counts, or release state change, update both files in the pair in the same commit; do not let the languages drift apart.
- `LICENSE` and `NOTICE` are legal source texts and are not translated. Code comments need not be bilingual.
- Public-repository docs never contain private session IDs, local absolute paths, or verbatim private chat. Preserve evidence as event numbers, timing, state shapes, and conclusions.

## Status

Progress, verification evidence, unverified items and next steps: [docs/STATUS.md](docs/STATUS.md). Design trade-offs: [docs/DESIGN.md](docs/DESIGN.md).
