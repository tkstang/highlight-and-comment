---
title: Ask Claude or Codex
description: Ask about a passage, review proposed changes to a Markdown note and undo an edit.
---

# Ask Claude or Codex

Ask a question about a passage and read the answer under your comment.
For example, select a paragraph and ask “Which sentence could I cut without
losing the main point?”

## Set up the command

Install Claude Code or Codex on your Mac and sign in to that program.
You need an account and there may be a charge. Use a current version.
Claude Code must be 2.1.248 or newer.

Type `@` in a comment. If **@claude** or **@codex** is missing, open
**Settings → Highlight and Comment** and enter the full path to that
program's command. To find the path, run `which claude` or `which codex` in
Terminal. If the command rejects an option, update the program
and choose **Try again**.

## Ask a question

Choose **@claude** or **@codex** from the list, type your question and press
Enter. Before sending, check [what goes to Anthropic or OpenAI](your-files-and-privacy.md#claude-and-codex).
The agent can read other notes too. Text in a note or saved web page can
mislead it.

You can keep writing, save a comment here or ask in a different thread.
Wait for the answer before asking again in this thread. Send each question
separately, without a picture.

Choose **Stop** to end the request. Deleting the comment, turning off the
plugin or closing Obsidian also stops it. After ten minutes the plugin
stops waiting and ends the command.

## Choose how changes are made

The agent can propose edits only to the Markdown note you asked about.
On an HTML page you get an answer only. In the plugin settings, **Agents
may change notes** has three choices. It doesn't apply to agents in
[T3 threads](your-files-and-privacy.md#t3-code).

| Setting                    | What happens                                                                                       |
| -------------------------- | -------------------------------------------------------------------------------------------------- |
| **Ask me first** (default) | The plugin waits for you to accept a change.                                                       |
| **Yes, at once**           | The plugin applies eligible changes when the answer arrives, even if you've moved to another note. |
| **No, answer only**        | You get an answer without proposed changes.                                                        |

![Nora asks Claude for the right number of cake slices. Claude proposes 48 instead of 40 for 48 guests, with a Make this change button.](images/answer-with-change.png)

**Not in this note** means the change hasn't been made, or was undone.

Read the old and new text under the answer. To accept one proposal, choose
**Make this change**. If you want all of them, use the button above them,
such as **Make all 3 changes**. To accept just a few, choose them one by one.

![Nora asks Codex what is for dinner. It suggests adding four dishes to the plan, and she clicks Make this change.](images/ask-codex.gif)

The plugin checks the note again when it applies a change. The old text
must appear exactly once. If you have two editors open and they disagree,
check both copies before trying again.

### Changes that need their own click

Even with **Yes, at once** or **Make all**, review each of these changes
and choose **Make this change** separately.

- Changes that overlap.
- Changes to or inside a picture, link definition, HTML tag or block, code
  block, query or template command.
- Changes to inline code that starts with the word `dv` or `dvjs`, or whose
  first non-space character is anything other than a letter, digit or
  underscore. That includes `/path` and `--flag`. Dataview lets people
  choose how a query starts, so even these can be queries.

## Undo a change

Choose **Undo** beside the change. The plugin looks for the replacement
and checks that the text on both sides still matches. If it can't find
that spot, copy the old text from the answer.

In the editor, Cmd+Z undoes changes made together. If you've already used
Cmd+Z, **Undo** in the comment checks whether the original text is back
in the same spot.
