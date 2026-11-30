# Changelog

All notable changes to Workwell (called Thoughtwell before 2026-11-30) are recorded here, based on
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/). Entries are grouped
by date instead of by version, because versions are assigned automatically:
every push to `main` is released as the next `vX.Y.Z`, and each GitHub release
lists that version's commits. A heading's version is the first release that
included those changes.

## 2026-11-30 (from 1.0.5)

Thoughtwell is now **Workwell**, rebuilt as an app for creating, tracking and managing
workflows. The notes and Brain areas are gone; your old notes folder (`~/Thoughtwell`) is
left untouched, and the app asks for a new workspace folder (default `~/Workflows`) the
first time it opens. An installed Thoughtwell AppImage updates itself to Workwell.

### Added
- **Workflows**: start one from a template with its fields, owner and due date. Each gets an
  id (PR-0001…), its own folder of documents, tasks that move stage by stage, assignees you
  can change at any time (a group, a person, or both), due dates, notes, approvals, on-hold
  and cancel, and an activity feed with comments.
- **Home**: open tasks across every active workflow (everyone's or yours), overdue and
  due-this-week counts, and recent activity.
- A table and a board view of all workflows, with filters.
- **Templates**: edit stages, tasks (assignee, due in N days, approval, document, SOP,
  instructions), fields and the id prefix, plus document templates with `{{field}}`
  placeholders and blank forms that are copied into each new workflow. A new workspace
  starts with an example procurement request template and SOP.
- **SOPs**: a folder of procedures in the rich editor, linked from the tasks they explain.
- **Org chart**: groups and people, edited in place, showing who leads each group and how
  many open tasks each person has.
- Export any document as a PDF.
- Word, Excel and other office files open in their own app and stay with the workflow.
- A Windows installer, which updates itself like the AppImage: the update installs when
  you close the app.
- The MCP server now gives agents workflow tools: start workflows, update tasks, comment,
  and read and write documents in workflow folders. They can't change templates, SOPs or
  the org chart, and can't delete anything.

### Removed
- The Me and Brain areas, the Brain inbox, related notes and the agent tools for them.

## 2026-11-20 (from 1.0.2)

### Changed
- Thoughtwell is now local-first: a desktop app that keeps your notes as Markdown files in a
  folder you choose (default `~/Thoughtwell`), with no server, database or account.
- The vault has two areas: **Me** for your notes, and **Brain** for your AI agents to ingest,
  summarize and organize (Inbox, Sources, Summaries, Topics, Log). A generated `AGENTS.md`
  tells agents such as Claude Code the rules, including never changing Me/.
- Charts, sketches and diagrams are saved in Markdown (```` ```chart ````, `.excalidraw.svg`
  images, ```` ```mermaid ````), so agents and other Markdown tools can read them.

### Added
- File tree per area: create, rename, drag to move, drop files in to import, move to trash.
- Viewers for PDFs, video, audio, images and text files.
- "From your Brain": agent notes related to the note you are writing, plus backlinks.
- Search across all notes and file names (Ctrl+K), wikilinks (`[[Note name]]`), and a
  properties row for agent notes (type, author, source, tags, summary).
- Live updates when agents or other tools change files, with a warning instead of an
  overwrite if a note you are editing changed on disk.
- An MCP server for AI agents, built into the app (`Thoughtwell.AppImage --mcp`). Agents get
  tools to search the vault, see what you have been writing about, file inbox items and
  write summaries that link topics and log themselves. They can write only in Brain/, and
  cannot delete anything. The Brain home screen shows the command to add it to Claude Code.
- Thoughtwell has an app icon: looking down into a well, in teal and mint.
- The AppImage updates itself: it checks for a new release when it opens, downloads and
  verifies it in the background, and runs it the next time you open Thoughtwell (or offers
  to restart now). Settings has an Updates section to check by hand or turn off the check
  on open.
- Thoughtwell is free software under the GNU GPL v3.0 or later (see LICENSE).

### Removed
- The multi-user server: sign-in, org tree, roles, review and approval, live co-editing,
  email and Teams notifications, Docker/Unraid deploy and the bundled PostgreSQL. A sync
  backend is planned for later.

## 2026-11-19 (from 1.0.1)

### Added
- Automatic releases: every push to `main` publishes a GitHub release with the
  desktop AppImage and a `SHA256SUMS` file, versioned 1.0.1, 1.0.2, … from git tags.
- The AppImage is built and smoke-tested on every push and pull request, not only on demand.
- Agent instructions (`AGENTS.md`, with `CLAUDE.md` and `GEMINI.md` pointing to it) and this changelog.

### Changed
- The `CI` and `Desktop build` workflows are merged into one `Build` workflow.
  `desktop-v*` tags no longer trigger builds.
- Source checkouts carry version `0.0.0`. Only release builds carry a real version.

## 2026-11-05 (before versioned releases)

### Added
- Org tree with directorates, divisions, branches, sections and projects, an admin
  tree editor, a directory, and per-person workspaces.
- Roles (viewer, contributor, editor, approver, admin) on units, folders and pages,
  inherited downward and enforced in Postgres with row-level security.
- Pages with text, lists, tasks, tables, images, quotes, and immutable numbered versions.
- Live co-editing with cursors, presence, offline sync and saving as you type.
- Review workflow: require approval per unit or folder, inline change markup,
  accepting or rejecting each change, comments, and optional self-approval.
- Watching, in-app notifications, and email (SMTP) and Teams delivery.
- Table formulas (`SUM`, `AVERAGE`, `MIN`, `MAX`, `COUNT`, `ROUND`, references, arithmetic).
- Bar, line and pie graphs, Excalidraw sketches, Mermaid flowcharts, and code
  highlighting for about 35 languages.
- Markdown import and export, appearance settings, brand color, attachment limits, and an audit log.
- Home-server deploy (`deploy.sh` with backups, migrations and a health check), plus an Unraid guide.
- Self-contained Linux desktop AppImage with bundled PostgreSQL.

### Changed
- Renamed the product to Thoughtwell.

### Fixed
- Desktop: Postgres gets a file descriptor for its log, so it starts reliably.
- CI: the AppImage smoke test runs with `--no-sandbox`, and the AppImage uploads before testing.
