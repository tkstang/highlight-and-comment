---
title: HTML pages
description: Comment on text, charts and tables in a saved page and see why parts may be missing.
---

# HTML pages

Open an `.html` or `.htm` file in your vault. If another plugin opens it,
choose **Open for comments** from the file's menu.

Select text and [comment, highlight or suggest an edit](comments-and-highlights.md)
as you would in a note. If the bar doesn't appear, try a shorter selection.
There may be hidden words between the ones you selected.

## Comment on a chart

Click the dashed square at the top of the page, then click the chart,
picture or table. Choose **Comment** on the bar and write in the box.
To stop choosing an object, press Escape.

![Below the outlined wedding budget chart, Nora asks if reusing the flowers at dinner would keep the cost under $240.](images/html-chart.png)

Click a mark on the page or a thread in the sidebar to read a comment.
There are no cards beside a page. To use Obsidian hotkeys, click outside
the page first.

If the file changes, the plugin looks for the passage again. It can find
the same words even if the HTML around them changed. If it can't tell which
passage you meant, it keeps the comment in the sidebar. This can happen
when the only clue is a number that appears elsewhere, or a table whose
surroundings have changed.

## Why part of a page may be missing

You can read text, see drawings and follow links within the page. The
plugin can show pictures and style sheets named in the HTML if they're in
the same folder as the page or a folder below it. It skips files in other
folders and pictures named only in a style sheet.

A page can't run its scripts, load anything from the web, submit a form or
open another page. There's no switch to enable scripts. If a script draws
a chart or fills in a table, that content may be missing. A message above
the page warns you when the plugin spots this.

## Read a slide deck

Some decks need a script to advance to the next slide. If you see **Show
all of it**, choose it to see the slides one below another, as if printed.
Choose **As it was** to return. If you open a comment on a hidden slide
from the sidebar, the plugin may switch to the print view for you.
