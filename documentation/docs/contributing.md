---
title: Contributing
description: Build the plugin, run the checks, find the code for a feature and edit the documentation.
---

# Contributing

Use Node.js 24 and pnpm 12.18.0. Read `AGENTS.md` at the repository root
before you change the plugin.
GitHub runs the same plugin and documentation checks on every pull request
to `main`.

## Build and test the plugin

From the repository root, run these commands.

```bash
pnpm install --frozen-lockfile
pnpm check
```

`pnpm check` runs lint, formatting checks, type checks, tests and the build.
Use `pnpm test` for the tests alone and `pnpm format` to apply formatting.

The build writes `main.js`, `manifest.json`, `styles.css` and
`THIRD_PARTY_NOTICES.md` to `dist/highlight-and-comment/`. Keep the notices
with the plugin. To try your build, copy it into a test vault. Replace
`<vault>` with the full path to that vault.

```bash
plugin=highlight-and-comment
mkdir -p "<vault>/.obsidian/plugins/$plugin"
cp "dist/$plugin/"* "<vault>/.obsidian/plugins/$plugin/"
```

Then turn on **Highlight and Comment** under
**Settings → Community plugins**.

## Find the code

`src/main.ts` loads the plugin and connects three parts. The tests in
`src/core/boundary.test.ts` check which parts can import each other.

| Part          | Where to start                                                                                                                                         |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `src/core/`   | `shell.ts` connects Obsidian to the comment tools. `destination.ts` describes what can appear after `@`, how to send a message and how to check on it. |
| `src/agents/` | `part.ts` prepares a question. `run.ts` starts Claude or Codex. `change.ts` applies and undoes edits.                                                  |
| `src/t3/`     | `client.ts` signs in and talks to T3 Code. `destination.ts` lists threads, sends comments and translates the status.                                   |

Both `agents` and `t3` can use `core`. Keep `core` independent of both.
Use `./` within a part and `#core/`, `#agents/` or `#t3/` across parts.

In `src/core/`, follow the feature you're changing.

- `project.ts` and `anchor.ts` find a passage in the source. `marks.ts`
  draws it in reading view. `editing.ts` draws it in the editor, where
  `following.ts` tracks it as you type.
- `store.ts` reads and writes files. `comments.ts` handles replies, delivery
  and changes to a thread. `conversation.ts` displays it and `composer.ts`
  provides the box you write in.
- `sidebar.ts` lists threads. `margin.ts` places cards beside the text
  using the rules in `stack.ts`. Colors and sizes are at the top of
  `styles.css` in the repository root.
- `page-view.ts` adds pictures and styles to HTML. `page.ts` creates the
  frame and checks messages from it. The plugin's `bridge.ts` runs inside
  the frame and reports character positions and tag numbers. `html.ts`
  finds what they refer to in the file.

## Coordinate shared changes

Metas Comments, another Obsidian plugin by the same author, uses a copy of
the stored comment format, `src/core/`, `src/t3/` and `styles.css`, and the
same versions of `@lezer/markdown` and `entities`. Open an issue before
changing any of these.

Keep the identifiers and stored names listed in the root `AGENTS.md` stable.

## Edit these pages

The site has its own dependencies. Run these commands from the repository
root. For a local preview, run `pnpm dev` inside `documentation/`.

```bash
cd documentation
pnpm install --frozen-lockfile
pnpm docs:format:check
pnpm exec oat docs nav sync --target-dir .
pnpm docs:check
pnpm build
```

Edit Markdown in `documentation/docs/`. Give each page a title, a
description and one main heading. Add its relative `.md` link under
**Contents** in `docs/index.md`. The navigation command updates
`docs/meta.json`. The build checks navigation, regenerates
`documentation/index.md` and writes the static site to `documentation/out/`.
