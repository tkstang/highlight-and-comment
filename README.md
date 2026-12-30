# Highlight and Comment for Obsidian

Comment on Markdown notes and saved HTML pages, highlight passages and
suggest edits. If you like, you can ask Claude, Codex or a thread in
[T3 Code](https://github.com/pingdotgg/t3code), an app for working with AI
coding agents, to answer a comment. Replies from Claude and Codex appear
under your comment. For a T3 thread, check the status in Obsidian and read
the answer in T3.

You can save comments in `Comment Threads/` in your vault without signing
in. HTML pages open without running their scripts.

![Beside the highlighted sentence about the lemonade stand, Nora asks if the apple tree will give enough shade at two.](documentation/docs/images/comment-beside-text.png)

## Install

You need desktop Obsidian 1.15.1 or newer.

1. Download `main.js`, `manifest.json` and `styles.css` from the
   [latest release](https://github.com/tkstang/highlight-and-comment/releases/latest).
2. In your vault, create the folder
   `.obsidian/plugins/highlight-and-comment/` and move the three files into it.
3. Turn on **Highlight and Comment** under **Settings → Community plugins**.

[Getting started](documentation/docs/getting-started.md) shows how to find
the folder. To build the plugin yourself, see
[Contributing](documentation/docs/contributing.md).

## Your first comment

Select a sentence and choose **Comment**. Type a question, check that the box
says **Only kept here** and press Enter. Click the speech bubble on the left
to find it again.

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
Codex 0.180.0 was tried with an earlier build.

Windows and Linux are untested. The plugin disables Claude and Codex on
Windows. It doesn't load on phones or tablets.

[Start](documentation/docs/index.md) ·
[Getting started](documentation/docs/getting-started.md) ·
[Comments and highlights](documentation/docs/comments-and-highlights.md) ·
[HTML pages](documentation/docs/html-pages.md) ·
[Ask Claude or Codex](documentation/docs/ask-claude-or-codex.md) ·
[T3 threads](documentation/docs/t3-threads.md) ·
[Your files and privacy](documentation/docs/your-files-and-privacy.md) ·
[Contributing](documentation/docs/contributing.md)

Inspired by [Annotate](https://github.com/junuxyz/Annotate),
[Highnote](https://github.com/jinchengrui/obsidian-highnote) and
[Agent Comments](https://github.com/ivyyang1999/obsidian-inline-comments).

[MIT license](LICENSE) · [Third-party notices](THIRD_PARTY_NOTICES.md)
