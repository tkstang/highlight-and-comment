---
title: T3 threads
description: Choose a T3 Code thread, send comments together and find the answer in T3.
---

# T3 threads

Send a comment to an existing conversation in [T3 Code](https://github.com/pingdotgg/t3code),
an app for working with AI coding agents.
Obsidian shows the status below your comment. Choose **Open in T3** to read
the answer. The answer itself stays in T3, even when the status says
**Answered**.

## Sign in

1. Run T3 Code on the same Mac as Obsidian.
2. In **Settings → Highlight and Comment**, find **T3 Code** and choose
   **Sign in**. If you've changed T3's local address, enter it under
   **Address of T3** first.
3. Approve the sign-in in your browser. If the browser asks for a pairing
   code, make one in T3 under **Settings → Sharing & access**. Choose
   **Full access** if you need to reach threads that run with full access.
4. Return to Obsidian. The settings show when your sign-in expires. Choose
   **Sign in again** when it does.

![The T3 Code settings show “Signed in until January 27” and a Sign out button.](images/t3-signed-in.png)

## Choose a thread

Type `@t3` and a space in a comment to see the list. To use the last thread
again, type `@t3` and choose the row that shows its name.

![Typing “@t3 wed” in a comment brings up Wedding seating, Wedding flowers and Wedding plans, all labeled “this Mac”.](images/t3-threads.png)

The list starts with recently changed threads on this Mac and linked Macs.
Type part of the title or the name of a Mac to narrow the list. If a link
has expired, reconnect it in T3 under **Settings → Environments → Linked
environments**.

Pick the thread and check its name below the box. Review [what T3 receives](your-files-and-privacy.md#t3-code).
Press Enter or click the arrow to send. T3 queues the message so the thread
can finish what it's doing.

![Nora sends a comment to her T3 thread Wedding plans. The agent answers in T3 Code, and the family photos move to before the ceremony.](images/send-to-t3-thread.gif)

## Send several comments together

For each comment, choose **Collect** or press Shift+Cmd+Enter. The comment
says **Not sent yet** and appears under both **Open** and **Not sent**.

Check the thread and the number of comments in the bar at the top of the
sidebar. **Send** includes **every comment collected for that thread**,
even ones hidden by a filter. If any are on another note, the bar lists
all the notes in the message. Resolving a thread in Obsidian leaves its
collected comments in the group.

To send just one, open the comment and choose **Send only this**. To keep
the group in your vault, open the menu beside **Send** and choose **Only
keep them here**.

## Read the status

The status follows the work on your message, even if you use **Send now**
in T3 to add it to work already in progress.

| Below your comment    | What it means                                                                               |
| --------------------- | ------------------------------------------------------------------------------------------- |
| **Sent to**           | T3 confirmed delivery. There's no further status yet.                                       |
| **Waiting in T3**     | The message is queued or T3 is getting ready.                                               |
| **Working on it**     | The thread is starting or running. It can also be waiting for a password or another secret. |
| **Needs your answer** | Open T3 to answer a question or approve a request.                                          |
| **Answered**          | The work finished. Read the answer in T3.                                                   |
| **Failed in T3**      | The work failed. Open T3 for details.                                                       |
| **Stopped in T3**     | The work was interrupted, canceled or rolled back.                                          |

The plugin checks the status when you open the sidebar or a thread and when
you return to Obsidian with the sidebar open. While Obsidian is in front, it
checks unresolved threads for pending answers about once a minute. If it
can't get an update, you see the last status it received.

## If sending fails

Open the comment under **Not sent** to see why. If T3 refused the message,
choose **Try again** after fixing the problem.

**Not confirmed** means the message may have arrived. Choose **Open in T3**
and check first. **Send again anyway** could send a duplicate. For several
comments sent together, it repeats the whole original message, including
any comments you've deleted here since.
