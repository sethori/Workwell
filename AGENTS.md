# Workwell: agent guide

## What this project is
Workwell is a local-first desktop app for creating, tracking and managing workflows (Electron; Linux AppImage and Windows NSIS installer). A workspace is a plain folder of Markdown: `Workflows/<ID Title>/` (one folder per workflow: `workflow.md` with stages, tasks, assignees, fields and activity in YAML frontmatter, plus its documents), `Templates/<Name>/` (`template.md` plus document templates with `{{field}}` placeholders), `SOPs/`, and `Org/Org chart.md` (groups and people; tasks are assigned by id). The workspace's own `AGENTS.md` and the example procurement template come from `packages/vault/src/templates.ts`. There is no server: a shared multi-user backend is a later, optional addition. README.md has the features and file formats.

```
apps/desktop     Electron main: IPC handlers (main.ts), preload bridge, app:// + vault:// (protocols.ts), updater (updates.ts), PDF export, --smoke (smoke.ts); build/icon.svg (PNGs: scripts/icons.sh)
apps/web         React + Vite + TipTap UI (Home, Workflows, Templates, SOPs, Org chart); reaches disk only via window.workwell (lib/vault.ts); app data in lib/data.ts
packages/mcp     MCP server for agents: workflow tools over VaultService, writes only in workflow folders (assertWritable); run by `--mcp` in the app
packages/vault   Folder access (safe paths, atomic writes, import), search index, watcher, Workspace (workflow/template/org operations); tests
packages/shared  workflow.ts (templates, workflows, stage logic), org.ts, layout.ts, Markdown <-> editor JSON, frontmatter, bridge types, html.ts (PDF), formulas, charts, theme
scripts/version.py  Release version from git tags (next / latest / stamp) + test_version.py
```

## Build, run, test
```bash
pnpm install                      # Node 22, pnpm 10
pnpm dev                          # Vite :5173 + Electron window
pnpm typecheck
pnpm test                         # shared + vault unit tests, version tests
pnpm desktop:package              # AppImage in apps/desktop/release (desktop:package:win on Windows: NSIS installer)
WORKWELL_RESOURCES=<dir containing web/> electron apps/desktop --smoke   # end-to-end check, throwaway vault
node apps/desktop/scripts/mcp-smoke.mjs <electron or AppImage> [args]       # MCP mode over stdio, throwaway vault
```
Generated, never commit: `node_modules/`, `dist/`, `apps/desktop/release/`, `apps/desktop/resources/`, `coverage/`, `.env`.

## Things every agent must know
- **The workspace is the user's real data.** Never run the app, tests or scripts against it (default `~/Workflows`; their old Thoughtwell notes vault `~/Thoughtwell` too). Tests and `--smoke` use temp folders. Deleting goes to the system trash (`shell.trashItem`), never `rm`.
- **Markdown is the storage format, not an export.** Every editor node needs a Markdown form in `markdown.ts` and a parse in `parse.ts`, and must round-trip (test in `packages/shared/test/markdown.test.ts`). Unknown content becomes `rawMarkdown`, written back verbatim. Workflow, template and org YAML must round-trip too, keeping unknown keys (`workflow.test.ts`, `org.test.ts`). A document is only written when the user edits it.
- Workflow changes go through `Workspace` (`packages/vault/src/workspace.ts`): read, apply a pure function from `workflow.ts`, write with the version read, retry on conflict. Don't write `workflow.md` from the UI directly.
- **All disk access goes through `Vault`** (`resolve()` blocks `..` and symlink escapes), and the web app reaches it only via the bridge (`packages/shared/src/bridge.ts`, `CALLS`). Add a call in all three places: bridge type, `CALLS`, handler in `main.ts`.
- **MCP agents may write documents only inside `Workflows/<workflow>/` (not `workflow.md`: they use update_task/update_workflow/comment), and never delete.** Templates, SOPs and the org chart are read-only to them. Keep `assertWritable` on every write path, and add no delete tool. MCP owns stdout in `--mcp` mode: log to stderr only.
- Writes are atomic and carry `expectedVersion` (inode:size:mtime, since Linux mtimes tick in coarse steps). A `conflict` means someone (often an agent) changed the file. Don't overwrite silently.
- Errors cross `contextBridge` as `[code] message`. Use `errorCode`/`errorText` in the web app.
- `vault://` serves HTML/JS as text and sandboxes everything except PDFs. Keep it that way: agents save untrusted web content.
- Don't change the workspace layout, YAML keys or AGENTS.md template lightly: existing workspaces and agents depend on them. Starter files are written only into a new workspace.
- `pnpm-lock.yaml` is committed; CI installs with `--frozen-lockfile`. Commit lockfile changes with the dependency change.
- Self-update (`apps/desktop/src/updates.ts`) reads the latest GitHub release of `sethori/Workwell` and needs `Workwell-<ver>-x86_64.AppImage`, `Workwell-Setup-<ver>-x64.exe` and `SHA256SUMS`. Keep those names in CI. Linux swaps the AppImage in place (same path); Windows runs the installer silently on quit. The check on open runs only in release builds (not 0.0.0, `--smoke` or `--mcp`). Thoughtwell 1.0.4 installs look for `Thoughtwell-<ver>-x86_64.AppImage`, so the release job also publishes the AppImage under that name; keep it until no 1.0.4 copies are left.
- Say clearly what was and wasn't tested for real (unit tests vs. the smoke test vs. a person using the app vs. CI).

## Git and Orca workflow
- The main checkout (the project folder itself) stays on `main` and is only for pulling, building and installing. No work is done there.
- Each task gets its own short-lived Orca workspace, named for the task (e.g. `fix-tray-icon`) and branched from `main`. No long-lived devel/next branches.
- Start a new chat when the topic changes, so context stays small.
- When done: push the branch, open a pull request into `main`, and merge once CI is green. GitHub deletes the branch on merge (auto-delete head branches is on).
- After the merge: remove the workspace in Orca, then pull `main` in the main checkout.
- Two tasks at once means two workspaces, never two agents in the same workspace.
- Releases are tagged from `main`.

## Versioning and releases
- Versions are `MAJOR.MINOR.PATCH`, and each part counts 0-9 before rolling over: `1.0.9 → 1.1.0`, `1.9.9 → 2.0.0`. The first release is `1.0.1`.
- **Every push to `main` is a release.** The version comes from the `vX.Y.Z` tags (`vX.Y` = `vX.Y.0`), and nobody edits it by hand. Source keeps `0.0.0` in every `package.json`, and you must never commit a stamped version.
- `.github/workflows/build.yml` runs typecheck, tests, the web build, and the AppImage and Windows builds plus their smoke tests on every push and PR. On `main` it also runs `scripts/version.py next`, then `stamp`, then publishes GitHub release `vX.Y.Z` with the AppImage, the installer and `SHA256SUMS`. The release notes are the commit subjects since the previous tag. Runs on the same ref are serialized (`concurrency: build-<ref>`). A waiting run can be superseded by a newer push, and the next release then includes its commits.

## Milestones
- 2026-11-05: Phase 1 multi-user server (org tree, roles, review, co-editing, notifications). Renamed to Thoughtwell.
- 2026-11-19: Automatic versioning and GitHub releases set up. The first release will be 1.0.1.
- 2026-11-19: Pivot to local-first. Server, Postgres and Docker deploy removed; Markdown vault with Me/ and Brain/ areas for AI agents.
- 2026-11-20: Self-update from GitHub releases; repo public under GPL-3.0-or-later.
- 2026-11-30: Rebuilt as a workflow manager (workflows, templates, SOPs, org chart); notes/Brain removed; Windows installer added. Renamed from Thoughtwell to Workwell (repo `sethori/Workwell`).

## Known open issues
- Still to come: shared multi-user backend (assign to other people who see their own tasks), branching rules in templates (for example extra approval above an amount), PDF form filling, `[[` link autocomplete, macOS build, code signing for Windows.
- The Windows build has been tested only by CI's smoke tests (app and MCP), not by a person on Windows, and its self-update has never run for real. On Windows, `--mcp` runs `dist/mcp.mjs` in a child with `ELECTRON_RUN_AS_NODE=1`, because Electron's main process can't read stdin there.
- The AppImage needs glibc 2.39+ and FUSE 2, and it can't run as root. Without FUSE, `--appimage-extract-and-run` prints to stdout, which breaks `--mcp`: extract once and run `squashfs-root/workwell --mcp` instead.

## How to work here (owner preferences)
- **Communication:** give concise, plain answers and lead with the outcome. Explain trade-offs only when they matter. No filler. When reporting work, say what was verified and what wasn't.
- **Questions:** when something is unclear or the decision is the owner's, ask instead of guessing. Give concrete options and a recommendation.
- **Git:** commit freely on feature branches with clear messages, and branch first if you're on `main`. **Ask before pushing**, opening PRs, touching `main`, creating or deleting releases or tags, or force-pushing. Pushing to `main` publishes a release. Write commit subjects a user could read, because they become the release notes.
- **No AI attribution:** never add yourself or any AI as an author or contributor. No `Co-Authored-By` trailers, "Generated with …" lines, or AI names in commits, PR descriptions, release notes, changelogs or file headers.
- **Destructive or outward-facing actions:** confirm first. That includes deleting files or branches, rewriting history, publishing, changing CI secrets, deploying, and contacting external services. Approval for one action doesn't carry over to the next.
- **Upkeep (required on every change):** add a line to `CHANGELOG.md` for any user-visible change or fix. Update Milestones and Known open issues when they change. Keep this file under ~80 lines.
