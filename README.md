# Highlight and Comment for Obsidian

Comment on Markdown notes and saved HTML pages, highlight passages and
suggest edits. If you like, you can ask Claude, Codex or a thread in
[T3 Code](https://github.com/pingdotgg/t3code), an app for working with AI
coding agents, to answer a comment. Replies from Claude and Codex appear
under your comment. For a T3 thread, check the status in Obsidian and read
the answer in T3.

You can save comments in `Comment Threads/` in your vault without signing
in. HTML pages open without running their scripts.

![Beside the highlighted sentence about the lemonade stand, Nora asks if the apple tree will give enough shade at two.](docs/docs/images/comment-beside-text.png)

Watch Nora plan a wedding in Obsidian (88 seconds, with music).

https://github.com/user-attachments/assets/6dcdc6bc-89fc-4f77-98a2-ec5c93af7e42

Music: ["Swing Party"](https://freemusicarchive.org/music/beat-mekanik/single/swing-party-1/)
by JMHBM, licensed under
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), shortened.

## Install

You need desktop Obsidian 1.15.1 or newer.

In Obsidian, open **Settings → Community plugins**. Restricted mode must
be off. If you see **Exit Restricted mode**, click it.

Choose **Browse** and search for
[Highlight and Comment](https://community.obsidian.md/plugins/highlight-and-comment).
Choose **Install**, then **Enable**.

To install by hand, see [Getting started](docs/docs/getting-started.md#install-by-hand).
To build the plugin yourself, see
[Contributing](docs/docs/contributing.md).

## Your first comment

Select a sentence and choose **Comment**. Type a question, check that the box
says **Only kept here** and press Enter. Click the speech bubble on the left
to find it again.

With Claude Code set up, type `@claude` in a comment. Claude can look things
up in your other notes and suggest a change.

![Nora asks Claude to check the guest list. It suggests 48 slices of cake instead of 40, and she clicks Make this change.](docs/docs/images/ask-claude.gif)

## Documentation

**Use the plugin**

- [Getting started](docs/docs/getting-started.md): install it, leave a first
  comment and set your name.
- [Comments and highlights](docs/docs/comments-and-highlights.md): reply,
  suggest edits and find a passage again.
- [HTML pages](docs/docs/html-pages.md): comment on a saved page, down to a
  single chart.

**Ask an agent**

- [Ask Claude or Codex](docs/docs/ask-claude-or-codex.md): get an answer under
  your comment, and accept or undo a suggested change.
- [T3 threads](docs/docs/t3-threads.md): send one comment or several to a
  thread in T3 Code.

**Good to know**

- [Your files and privacy](docs/docs/your-files-and-privacy.md): what stays in
  your vault and what each service gets.
- [Contributing](docs/docs/contributing.md): build and test the plugin, or edit
  these pages.

## What leaves your Mac

The plugin installs nothing. Sending a comment is optional.

- **Ask Claude or Codex.** `@claude` runs Claude Code (Anthropic). `@codex`
  runs Codex (OpenAI). Each needs an account and may cost money. The service gets
  your name, note path, heading, passage, comment or suggestion, earlier
  exchanges with that agent in this thread and anything it reads in your
  vault. Codex can also read some system and temporary files and its own
  instructions. The answer appears under your comment. By default, you must
  click to accept a change to the Markdown note.
- **T3 Code.** During sign-in, the plugin briefly runs a server on this Mac
  (`127.0.0.1`) so your browser can return to it from T3.
  `@t3` sends your comment or suggestion to T3 Code on this Mac.
  It includes your name, passage, heading, file, vault and Mac names, full
  path and line numbers when available, and up to five earlier comments sent
  there. T3 may forward it to a linked Mac and the thread's AI service.
  The thread's agent may change the note without asking in Obsidian.
  Obsidian shows the status. Read the answer with **Open in T3**, which
  sends the Mac and thread IDs to `app.t3.codes`. Words you type after `@t3`
  and a space can already go to T3 and linked Macs to search for a thread,
  before you send anything.
- **Outside the vault.** To find Claude Code and Codex, the plugin checks
  program paths and lists Node versions in `.nvm/versions/node` in your home
  folder. For Codex, it writes a temporary file with the answer format, then
  removes it. Obsidian keeps drafts and agent settings on your Mac and the
  T3 sign-in in its keychain.

## What was tried

The plugin was tried on a Mac in a test vault with Obsidian 1.15.1, Claude
Code 2.1.355 and a thread in T3 Code 0.1.19 (Nightly) on the same Mac.
On December 30, 2026, Codex 0.180.0 replied with a suggested edit that we
accepted.

Windows and Linux are untested. The plugin disables Claude and Codex on
Windows. It doesn't load on phones or tablets.

Inspired by [Annotate](https://github.com/junuxyz/Annotate),
[Highnote](https://github.com/jinchengrui/obsidian-highnote) and
[Agent Comments](https://github.com/ivyyang1999/obsidian-inline-comments).

[MIT license](LICENSE) · [Third-party notices](THIRD_PARTY_NOTICES.md)
