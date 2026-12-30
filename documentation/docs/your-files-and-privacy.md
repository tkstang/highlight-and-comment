---
title: Your files and privacy
description: See where comments, drafts and sign-ins live and what each recipient gets.
---

# Your files and privacy

When the box says **Only kept here**, the plugin saves your comment in
your vault without sending it. Check [where a reply goes](comments-and-highlights.md#write-or-reply)
before you send it.

## In your vault

The plugin keeps comments separate from the files you read.

| File                               | What it holds                                                                                                                                                   |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Comment Threads/<note path>.json` | Threads and highlights for one note or HTML page. For example, `Reading.md` has `Comment Threads/Reading.md.json`.                                              |
| `Comment Threads/_sent/<ID>.json`  | One outgoing message, its destination and what happened to it. Several comments can share a message. Claude and Codex answers and proposed edits stay here too. |
| The plugin's `data.json`           | Your name, whether to show cards, the address of T3 and the last T3 thread you chose.                                                                           |

These files can also hold some text before and after a passage or an edit,
so that the plugin can find the place again.

Deleting a note leaves its comment file in place. Deleting a comment in
Obsidian doesn't recall a message or erase its file in `_sent`. Comments
for T3 are saved with the name of your Mac, the full path of the note and
the title of the T3 thread. If the thread is on a linked Mac, that Mac's
name is saved too. Keep these files in mind when you share a vault or a copy
of it.

## Outside your vault

- Obsidian's local storage keeps unfinished drafts on this Mac. You can get
  a draft back for a week after the last edit. The plugin clears older ones
  the next time it loads or looks for them. The storage also keeps the paths to Claude and Codex and
  your choice about letting them change notes.
- To find `claude` and `codex`, the plugin checks the paths you set or
  searches the folders in `PATH`, `/opt/homebrew/bin` and `/usr/local/bin`.
  In your home folder it checks `.local/bin`, `.volta/bin` and
  `.npm-global/bin`. It lists `.nvm/versions/node` to check each version's
  `bin` folder. It installs nothing.
- For Codex, the plugin writes a temporary file called `answer.json` with
  instructions for formatting the answer. It removes the file when the
  command ends.
- Obsidian keeps the T3 sign-in in **Settings → Keychain**. Other plugins
  you enable can read that storage too.

## Claude and Codex

Each question starts a new run of the command. Claude Code sends your
question and what it reads to Anthropic. Codex sends them to OpenAI.

The question includes your name, the file's path in the vault, the heading
if available, your selection and your comment or suggested edit. For a
whole note, the plugin names the note without quoting its contents. It
includes earlier comments and answers in full from the same thread with
the same agent. Comments you kept here or sent elsewhere aren't included
in that history.

The agent can read other files in the vault. That includes
`Comment Threads/`, where comments you only kept here are saved. The plugin gives the agent's
tools read access and disables their web access. Claude can find and read
files. Codex can run commands within those limits and can also read some
system and temporary files and its own user instructions. The plugin passes
no API keys to the commands. Your organization's settings still apply.

A suggested edit to a Markdown note can include more than you selected:
formatting, the addresses of links, hidden text such as `%%comments%%`
between paragraphs, and the rest of a link or formatted phrase that your
selection cuts through. The box shows all of it before you send.

See [how to review changes](ask-claude-or-codex.md#choose-how-changes-are-made)
before allowing automatic edits.

## T3 Code

During sign-in, the plugin briefly runs a server on this Mac (`127.0.0.1`)
so your browser can return to it from T3.

The plugin sends your sign-in token only to T3 Code on this Mac. T3 can
pass your message to a linked Mac and to the AI service the thread uses.

- **Before you send:** as you type after `@t3` and a space, the plugin may
  send those words to T3 to search for a thread. T3 passes the search on to
  linked Macs. This can happen even if you never send the comment.
- The message names you, the file, the vault and the Mac. It includes the
  full path, heading and line numbers when available.
- It includes your comment and up to 2,000 characters of the passage as you
  saw it. For a chart or picture, it sends a description such as “Drawing”
  and the label if available. A suggested edit includes the full original
  and your proposed replacement or request to delete it. In a Markdown note,
  the original can include more than you selected, as with
  [Claude and Codex](#claude-and-codex).
- A reply includes up to five earlier comments from this conversation sent
  to the same T3 thread, each shortened to at most 300 characters of text.

The thread's agent works with the access it has in T3. It may open the note
and change it without asking in Obsidian. The setting **Agents may change
notes** applies only to `@claude` and `@codex`.

**Open in T3** goes through `app.t3.codes`. The address includes the IDs of
the Mac and thread. Obsidian saves [the status](t3-threads.md#read-the-status).
The answer itself stays in T3.

To end access, choose **Sign out** in the plugin settings. If the plugin
can't reach T3, it clears the sign-in here and warns you. In that case,
end the sign-in in T3 under **Settings → Sharing & access**.

## Copy as text

The copy can include comments, passages, suggested edits and answers from
Claude and Codex. It also names the file, vault and Mac and includes the
full path when available. Check those details before you paste it.
