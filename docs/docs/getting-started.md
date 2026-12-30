---
title: Getting started
description: Install the plugin, leave a comment and highlight a sentence.
---

# Getting started

Use desktop Obsidian 1.15.1 or newer.
See [what was tried](index.md#what-was-tried) before you install it.

## Install on a Mac

### From the Obsidian plugin directory

1. In Obsidian, open the vault you want to use, then
   **Settings → Community plugins**.
2. Restricted mode must be off. If you see **Exit Restricted mode**, click it.
3. Choose **Browse** and search for
   [Highlight and Comment](https://community.obsidian.md/plugins/highlight-and-comment).
4. Choose **Install**, then **Enable**.

To update, open **Settings → Community plugins** and choose **Check for updates**.
If an update is available for **Highlight and Comment**, click **Update**.

### Install by hand

1. Open the [latest release](https://github.com/tkstang/highlight-and-comment/releases/latest)
   on GitHub. Under **Assets**, download `main.js`, `manifest.json` and
   `styles.css`.
2. In Obsidian, open the vault you want to use, then
   **Settings → Community plugins**. If you see **Exit Restricted mode**,
   click it to allow community plugins.
3. Next to **Installed plugins**, click the folder icon, **Open plugins
   folder**. Finder opens the vault's `plugins` folder.
4. Create a folder there called `highlight-and-comment` and move the three
   files into it.
5. Back in Obsidian, click the round arrows beside the folder icon, **Reload
   plugins**. Then turn on **Highlight and Comment** in the list.

To update, replace the three files with those of the new release, then turn
the plugin off and back on.

## Leave your first comment

Open a Markdown note in reading view. Select a sentence with the mouse and
choose **Comment** on the bar that appears.

![A bar above the selected sentence offers Comment, Suggest edit and four highlight colors.](images/selection-bar.png)

Type a question, check that **Only kept here** appears below the box and
press Enter. The question is now saved in your vault. Click the marked
sentence to open the comment again.

Select another passage and choose a color on the same bar. Click the
**Comments** speech bubble on the left edge of Obsidian. Look under
**Open** for your question and **Highlights** for the second passage.

## Set your name

Open **Settings → Highlight and Comment**. **Your name** appears on your
comments and in messages you send.

![Your name is set to Nora, Agents may change notes is set to Ask me first, and the Claude and Codex command fields are blank.](images/settings.png)

You can leave the other settings alone. Before you send a comment, check
[what you share](your-files-and-privacy.md). Then set up
[Claude or Codex](ask-claude-or-codex.md) or [T3 Code](t3-threads.md).
