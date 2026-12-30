---
title: Comments and highlights
description: Write and reply, suggest edits, find open questions and attach a comment to new text.
---

# Comments and highlights

Select a passage and choose **Comment** to start a thread. To mark a passage
without writing anything, pick a color instead. You can add a comment to
that highlight later.

## Write or reply

Press Enter to save or send. Shift+Enter starts a new line. Check the name
below the box before you press Enter, especially when you reply. A reply
goes where the last comment went. If that comment stayed in your vault, the
reply stays there too.

Type `@` to change where the comment goes. Choose **Only keep it here**,
[ask Claude or Codex](ask-claude-or-codex.md) or send it to a
[T3 thread](t3-threads.md).

For a question about the whole note, use **Comment on the whole note** in
the sidebar or the command palette. The speech bubble at the top of the
note counts open threads about the whole note. It opens the latest one or
starts one if there are none.

To finish later, close the box. Select the same passage again or reopen the
thread to find your draft. If Obsidian closed while you were sending, look
there for any unsaved words. Reopening a draft never sends it.

### Format a comment

Use the buttons in the box or these Mac shortcuts.

| Format | Shortcut    |
| ------ | ----------- |
| Bold   | Cmd+B       |
| Italic | Cmd+I       |
| Code   | Cmd+E       |
| Link   | Cmd+K       |
| List   | Shift+Cmd+8 |

Comments support only a small part of Markdown. You can't paste a picture
into a comment. Markdown images appear as links or plain text. HTML and code blocks appear
as text. Displaying a comment runs none of its code and loads no pictures
from the web.

## Suggest an edit

Select the words to change. Choose **Suggest edit** and type the replacement
under **New text**, or choose **Delete this**. You can explain why in the
field below. Press Enter. The suggestion shows the original and the change
you want. Saving it doesn't change the note.

![The note still says to meet by the pond, but Nora suggests meeting under the apple trees because the pond is for photos.](images/suggested-edit.png)

## Find a thread

In reading view, click the marked passage or its card to read and reply.
Open comments appear in the right margin when the pane is at least 800 pixels
wide. In a narrower pane, the thread opens at the passage. Use **Show or
hide comments beside the text** in the command palette to switch the cards
off or back on.

In editing view, click in the passage to put the cursor there. Click the
number after it to open the thread. In a Live Preview table, look in the
sidebar if you don't see a mark.

### Use the sidebar

Click the speech bubble on the left or run **Open the comments sidebar**.
Choose the current note, a folder or all notes. Click the folder button
again to choose a parent folder. Search by note, passage, comment,
suggested wording or answer. Click a result to go to the passage.

![The Comments sidebar shows a search box and three open threads in the Orchard folder, two under Flowers and one under Seating.](images/sidebar.png)

- **Open** shows conversations you haven't resolved. Choose **Resolve** to
  put one away.
- **Resolved** keeps those threads. Choose **Open again** to bring one back.
- **Not sent** shows comments waiting to go out and ones that failed.
  Resolving a thread takes its failed ones off this list. Open a comment for
  the reason. If it says **Not confirmed**, [check T3 before
  sending again](t3-threads.md#if-sending-fails).
- **Highlights** shows passages marked with a color and no comment.

A dot on the speech bubble, a card or a passage number means there's news.
For T3, that includes a thread that finished or needs you. **Show** or
**Next** at the top of the sidebar takes you to an unread thread on any
note. Opening it marks it as read. The menu beside the button offers
**Mark all as read**.

Choose **Copy as text** on a thread or use the copy button above the list
for everything the sidebar shows. Check [what the copy includes](your-files-and-privacy.md#copy-as-text)
before pasting it elsewhere.

## Change or delete a comment

Point at a comment and choose **Edit**. You can change one you kept here,
one waiting to go out or one the recipient refused. If it went out or may
have arrived, write a reply instead.

If another window changed the comment, copy your draft before you cancel
and reopen it. If it went out while you were editing, open **Unsent edit**
below it and copy your words into a reply.

Use the trash button on a comment or on the whole thread to remove it here.
Choose **Undo** to bring it back. Deleting a comment doesn't remove
[the saved message](your-files-and-privacy.md#in-your-vault) or any copies
you sent.

## When the text moves

In the editor, the mark follows the passage as you write in or around it.
If you replace the passage, the new words take its place.

If the plugin loses track of the passage or the card says **This may have
moved**, choose **Attach to new text**. Select words in the same note and
choose **Attach here**. Escape cancels. Replies quote the new passage.
Comments you already collected keep the old one.

If you move or rename a note or folder in Obsidian, its comments and drafts
move with it. If there's already a draft at the new name, it comes back when
you finish the draft that moved. If there are already saved comments at the
new name, the old comments stay at the old path.
Changing only a folder's capitalization can hide its comments. Rename it
back to see them again.

If the note is gone, **Dismiss** moves the thread to **Resolved**.

## Select with the keyboard

In reading view or on an HTML page, select text and press Tab to move to the
bar. In editing view, a mouse selection shows the bar. For a keyboard
selection, use a command. The plugin saves pending edits to the note before
opening the comment or suggestion box.

You can assign hotkeys in **Settings → Hotkeys** to these commands.

- **Comment on the selected text**
- **Suggest an edit to the selected text**
- **Highlight the selected text** (yellow)
