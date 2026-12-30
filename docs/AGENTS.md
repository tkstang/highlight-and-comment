# Highlight and Comment documentation

Read the repository's `AGENTS.md` and [Contributing](docs/contributing.md).
This directory is a separate Fumadocs app. Keep its dependencies and lockfile
here. Keep `mdast-util-to-markdown` at 2.1.2 in `pnpm-workspace.yaml` for
Fumadocs to render bold and italic text.

## Readers and navigation

Write for someone using Obsidian. Start with the task in plain language.
Keep setup, comments, HTML, direct questions, T3 and privacy on the pages
listed in [Start](docs/index.md). Keep code and build details on Contributing.
Explain a fact on one page and link there from the others. Check behavior
against the plugin source and distinguish trials from declared requirements.
Leave private names, paths and identifiers out of examples and pictures.

Edit `docs/*.md`. Use a title and description in frontmatter, one H1, and
relative links ending in `.md`. The dash list under `## Contents` in
`docs/index.md` sets the sidebar order. Update it and inbound links together.
Use `<!-- screenshot: what it shows -->` until a picture is available.
Pictures go in `docs/images/` and show only made-up notes.

## Check the site

From this directory, run the following commands with Node.js 24 and pnpm
12.18.0.

```bash
pnpm install --frozen-lockfile
pnpm docs:format:check
pnpm exec oat docs nav sync --target-dir .
pnpm docs:check
pnpm build
```

Use `pnpm docs:format` to format reader pages. Commit the generated
`docs/meta.json` and `index.md` alongside source changes. Never hand-edit
either one or commit `.source/`, `.next/` or `out/`. Check the rendered links
and navigation. Publishing requires separate approval.
