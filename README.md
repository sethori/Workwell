# Thoughtwell

A desktop app for creating, tracking and managing your workflows: processes
such as a procurement request, where each request moves through stages, each
stage has tasks for particular people or groups, and the work produces its own
documents.

- **Templates** describe how a kind of work goes: its stages, tasks, who
  usually does each one, due dates, sign-offs, the fields to fill in, and the
  document templates to complete.
- **Workflows** are the individual requests. Each one gets its own folder with
  copies of its documents, a task checklist that moves stage by stage, assignees
  you can change as it goes, and an activity history.
- **SOPs** hold your standard operating procedures, linked from the tasks they
  explain.
- **The org chart** lists your groups and people, so every task can be
  assigned to a group, a person, or both.

Everything is plain Markdown in a folder on your computer. There is no server
and no account. A shared, multi-user backend may come later.

Thoughtwell runs on Linux (AppImage) and Windows (installer), and updates
itself from GitHub releases.

## The workspace

The first time you start Thoughtwell, you choose a folder for your workspace
(by default `~/Workflows`). It looks like this:

```
~/Workflows/
  AGENTS.md                         Rules for AI agents. Edit freely; Thoughtwell never overwrites it.
  Workflows/
    PR-0001 Laptops for new hires/
      workflow.md                   Stages, tasks, assignees, due dates, fields and activity (YAML frontmatter)
      Request form.md               Documents copied from the template, with {{fields}} filled in
      Notes.md
      attachments/                  Quotes, signed forms, spreadsheets
  Templates/
    Procurement request/
      template.md                   Stages, tasks and fields (YAML frontmatter) and a description
      Request form.md               Document templates with {{placeholders}}
      attachments/                  Blank forms copied into each new workflow
  SOPs/                             Procedures, in any folders you like
  Org/Org chart.md                  Groups and people (YAML frontmatter)
```

A new workspace starts with an example **Procurement request** template, its
documents and an SOP, so you can see how it fits together and change it.

Everything is ordinary files, so backups, git or a sync tool all work on the
same folder. Hidden files and folders (`.git`) are ignored.

### How a workflow moves

Starting a workflow asks for its title, its template's fields (requester,
vendor, cost…), an owner and an optional due date. It gets the next id (PR-0001,
PR-0002…) and its first stage starts: tasks get due dates from the template's
"due in N days". Tick tasks off, or set them to In progress or Skipped, with a
note. When every task in a stage is finished, the next stage starts. When all
are finished, the workflow is complete. Reopening a task reopens it. You can
reassign any task to a group and person at any time, put the workflow on hold,
or cancel it. Every change is recorded in its activity feed with who made it.

Approval tasks are sign-offs: ticking one records it as approved.

## Features

| Area | What you get |
| --- | --- |
| Home | Open tasks across all active workflows (everyone's or just yours), overdue and due-soon counts, recent activity |
| Workflows | A table or a board by stage, filtered by status, kind or text. Each workflow page has a stage tracker, details, tasks with assignees, due dates and notes, its documents and attachments, and an activity feed with comments |
| Templates | Edit stages, tasks (assignee, due in N days, approval, document, SOP, instructions), fields and the id prefix. Add document templates and blank forms |
| Documents and SOPs | The rich editor: headings, lists and checklists, tables with formulas, code, quotes, images, links, wikilinks, charts, Excalidraw sketches and Mermaid diagrams. Autosaves. Export any document as a PDF |
| Files | Drop quotes and forms onto a workflow. PDFs, images, video, audio and text open in the app; Word and Excel files open in their own app and stay in the workflow folder |
| Org chart | Groups in a tree with their people, who leads each group, and how many open tasks each person has. Add, edit and move groups and people in place |
| Search | Ctrl+K searches every workflow (including its fields and tasks), document, template and SOP |
| Safe editing | Atomic writes, and a warning instead of an overwrite when something you're editing changes on disk |
| Appearance | Light or dark, comfortable or compact, five accents |

### File formats

Documents are GitHub-flavored Markdown. Rich blocks use conventions that other
Markdown tools still show sensibly:

| Block | In the file |
| --- | --- |
| Diagrams (flowcharts, timelines, mind maps) | a ```` ```mermaid ```` fence |
| Charts | a ```` ```chart ```` fence holding `{"type": "bar", "title": …, "labels": […], "series": [{"name": …, "values": […]}]}` |
| Sketches (Excalidraw) | `![Sketch](attachments/name.excalidraw.svg)`, with the editable scene beside it as `name.excalidraw` |
| Table formulas | cell text such as `=SUM(B2:B5)` |
| Anything else (HTML, link definitions) | kept exactly as written |

`workflow.md`, `template.md` and `Org chart.md` keep their structure in YAML
frontmatter with readable keys (`stages`, `tasks`, `status`, `group`, `person`,
`due`, `due_in`, `approval`…). You can edit them by hand; keys Thoughtwell
doesn't know are kept. Task `status` is `todo`, `doing`, `done` or `skipped`;
workflow `status` is `active`, `on-hold`, `done` or `cancelled`.

## AI agents (MCP)

Thoughtwell is also an [MCP](https://modelcontextprotocol.io) server, so agents
such as Claude Code get proper tools instead of raw file access. **Agents can
read everything, start workflows, update tasks and write documents inside
workflow folders. They can't change templates, SOPs or the org chart, and
can't delete anything.** Their changes show in the activity feed under their
name. Settings has the command to add it, with your real path:

```bash
claude mcp add --scope user thoughtwell -- /path/to/Thoughtwell.AppImage --mcp --ozone-platform=headless
# Windows (Settings shows the path to Thoughtwell.exe):
claude mcp add --scope user thoughtwell -- "<path to Thoughtwell.exe>" --mcp
```

It serves the workspace the app last opened (`--workspace <folder>` picks
another).

| Tool | What it does |
| --- | --- |
| `workspace_overview` | Templates, active workflows with their open tasks, the org chart's groups |
| `list_workflows`, `get_workflow` | Workflows filtered by status, kind or assignee; one workflow with every task, its activity and files |
| `list_templates`, `get_org` | Templates with their fields and stages; groups and people (ids for assigning) |
| `start_workflow` | Start one from a template with field values and an owner |
| `update_task`, `update_workflow`, `comment` | Change a task's status, assignee, due date or note; a workflow's status, title, owner or fields; add to its activity |
| `search`, `list_files`, `read_document`, `file_info` | Find and read documents; get a file's location on disk |
| `write_document` | Create or update a document in a workflow folder (refused if it changed since it was read) |

The `status_report` prompt asks an agent for a summary of what's active,
overdue and waiting on whom.

## How it is built

```
apps/desktop     Electron: workspace service, IPC bridge (preload), app:// and vault:// protocols, updater, PDF export, smoke test
apps/web         React + Vite + TipTap (the window's UI)
packages/mcp     MCP server for agents (tools over the workspace; writes only in workflow folders), stdio CLI
packages/vault   The folder: safe paths, atomic writes, import, search index, file watcher, workflow operations, starter files
packages/shared  Workflow, template and org models, Markdown <-> editor conversion, frontmatter, bridge types, formulas, charts, theme
scripts/         Release versioning (version.py)
```

The web app reaches the disk only through the `window.thoughtwell` bridge.
Every path is checked to stay inside the workspace, symlinks included. Files are
shown through `vault://`. HTML and scripts are served as text or sandboxed, so a
saved web page can't run code in the app.

## Develop

Node 22 and pnpm 10.

```bash
pnpm install
pnpm dev                   # Vite on :5173 and the Electron window
pnpm typecheck
pnpm test                  # shared, vault and MCP unit tests, version-script tests
pnpm desktop:package       # AppImage in apps/desktop/release
pnpm desktop:package:win   # Windows installer (on Windows)
```

Smoke tests (CI runs both on the AppImage and the Windows build), each on a
throwaway workspace and settings folder:

- App: build, then `THOUGHTWELL_RESOURCES=<folder with web/> electron apps/desktop --smoke`.
- MCP: `node apps/desktop/scripts/mcp-smoke.mjs <path to electron, the AppImage or Thoughtwell.exe> [args]`.

Run the MCP server from source with `pnpm --filter @notes/mcp start --workspace <folder>`.

## Releases and updates

Every push to `main` builds, tests and smoke-tests the AppImage and the Windows
installer, then publishes them as GitHub release `vX.Y.Z` with `SHA256SUMS`.
Versions come from git tags; see `scripts/version.py`. The AppImage needs glibc
2.39+ and FUSE 2. The Windows installer isn't code-signed yet, so Windows
SmartScreen asks you to confirm the first install.

Thoughtwell updates itself. When it opens (and from **Settings → Updates** or
**File → Check for updates…**) it looks at the latest release. If there is a
newer one, it downloads it and checks it against `SHA256SUMS`:

- **Linux:** the AppImage file is replaced in place, keeping its path so
  shortcuts and MCP configs still work. The new version runs the next time you
  open Thoughtwell.
- **Windows:** the installer runs silently when you close Thoughtwell, and the
  new version runs next time.

Either way, **Restart now** switches straight away. Turn off the check on open
in Settings.

## License

Thoughtwell is free software under the [GNU General Public License v3.0 or later](LICENSE).
You may use, share and change it for any purpose. If you distribute it or a modified
version, you must do so under the same license, with its source code.
