# What this fork adds to Mailflare

This file describes what we changed compared to the original Mailflare, as behaviour: what the user sees and what must be true. It leaves out the implementation on purpose, so each feature can be rebuilt on a later version with a different architecture.

It was written on 2026-12-24 from the `scheve` branch (based on Mailflare 0.5.7). That branch is the reference if something here is unclear.

## How to use this file

For each feature, before building anything:

1. **Check whether the current version already does it**, perhaps under another name. If it does, use that and mark the feature as covered here.
2. **Check that it still makes sense.** Notes marked *Upstream* say what was known at 0.6.5; check them again.
3. **Build the behaviour, not the old code.** Prefer a setting, then a plugin, then a change to Mailflare itself.
4. **Ask the owner** if upstream now works in a way that conflicts with a feature. Do not pick a side silently.

"Must" marks behaviour that matters. Texts, icons and exact placement are free unless stated.

| # | Feature | Kind |
| --- | --- | --- |
| 1 | Nested folders | Feature |
| 2 | Own folder order | Feature |
| 3 | Folder mail in the Inbox, with exceptions | Feature |
| 4 | Sorting by the address the mail was sent to | Feature |
| 5 | Sending from any catch-all address | Feature |
| 6 | AI reply window | Feature |
| 7 | Trash button on list rows | Small change |
| 8 | No upgrade or license offers | Small change |
| 9 | Working default AI model | Setting |
| 10 | Importing from Proton and Gmail | Tool |
| 11 | Our deployment | Setting |
| 12 | Important bugs to check | Check first |

---

## 1. Nested folders

**Why:** many folders, grouped by topic, as in other mail programs.

**Structure**
- Folders can contain subfolders to any depth. A folder is identified by its path, for example `Uni/RWTH`.
- `/` separates levels. Typing `Shop/Amazon` as a name creates `Amazon` inside `Shop`. Extra spaces and slashes are cleaned up. A full path can be 255 characters.
- If `a/b` exists but `a` does not, `a` shows as a plain heading that cannot be opened, but subfolders can still be added to it.

**Sidebar**
- Folders show as an indented tree. A folder with subfolders can be collapsed; the browser remembers this.
- Each row shows its own unread count. A collapsed row also counts the unread mail in the subfolders it hides.
- With many top-level folders only the first three show until the list is expanded. The one containing the open folder always shows.
- Mail can be dragged onto any folder at any level.
- Each folder has a menu: new subfolder, edit, move up, move down, delete. It appears on hover, and is always visible on touch screens.

**Create and edit**
- The dialog has name, parent folder ("None" for top level) and colour.
- Renaming a folder or changing its parent takes all its subfolders and their mail along.
- Refused with a clear message: moving a folder into itself or its own subfolder, a path that already exists, a path that is too long.

**Delete**
- Asks for confirmation and says how many subfolders go too.
- Deletes the folder and everything below it. **No mail may be lost:** received mail moves to Archive and must not flood the Inbox.
- Snoozed mail returns to the Inbox when due. Sent, drafts, spam and trash stay where they are.
- If the deleted folder was open, the user lands in the Inbox.

**Elsewhere**
- Other places that offer folders show the hierarchy too: "move to" menus indent it, selects such as the one for rules show `Uni / RWTH`. The page title of a folder shows only its last part.
- Only people who may manage the mailbox can change its folders.

*Upstream: since 0.5.8 folders are labels. A label belongs to a whole conversation, and the mail stays in the Inbox. They are flat, without nesting. The tree would then be a tree of labels; decide with the owner what deleting one does to its mail.*

## 2. Own folder order

- Folders can be reordered at every level: press and hold, then drag, or use "Move up" / "Move down" in the menu.
- Dragging only reorders folders among their siblings. It never moves a folder into another one.
- The order belongs to the user's account, so it is the same on every device. Another device picks up a change when its tab is opened or becomes visible again.
- It is personal: in a shared mailbox, each person has their own order.
- It is part of backups. If saving fails, the order still holds in that browser.
- Without a saved order, folders are alphabetical.

## 3. Folder mail in the Inbox, with exceptions

**Why:** new mail is sorted automatically (see 4), but the Inbox should still show everything new in one place.

- The Inbox lists **all** received mail, including mail in folders.
- Under Settings → Inbox, "Folders in Inbox" lists the folders with checkboxes. Mail in a **ticked** folder stays **out** of the Inbox and is only in its folder. By default none is ticked.
- The setting is per mailbox and per folder; ticking a folder does not include its subfolders.
- The Inbox list, its unread count, and previous/next while reading must all follow the same rule.
- Snoozed, archived, spam and trashed mail stays out of the Inbox as usual. The Promotions view still shows only mail that is in no folder.
- Mail programs connecting from outside (JMAP) still see only unfiled mail in their Inbox. This was a limit of our version, not a wish.

*Upstream: since 0.5.8 labelled mail stays in the Inbox, which covers the first half. Hiding chosen folders was still missing in 0.6.5. **Without it, mail from hidden folders appears in the Inbox after upgrading.***

## 4. Sorting by the address the mail was sent to

**Why:** every service gets its own address on a catch-all domain, and the address itself says where its mail belongs.

- The part before `@` is read as a folder path, with dots as separators. The most specific **existing** folder wins. For `money.paypal.invoice@…`:
  1. `money/paypal/invoice`
  2. `money/paypal`
  3. `money`
  4. the fallback folder, if one is set and exists (ours is `Other`)
  5. otherwise no folder
- Folders are never created automatically. Creating or removing a folder is how the user controls the sorting.
- Upper and lower case do not matter. Anything after a `+` is ignored.
- It uses the address the mail was actually delivered to, not what the To line says.
- The user's own mailbox rules win: this applies only when no rule chose a folder, spam or trash.
- Mail detected as spam goes to Spam, not to the folder.
- It applies to new incoming mail only. It can be switched on or off for the installation, and the fallback folder is configurable. For us it is **on**.

## 5. Sending from any catch-all address

**Why:** mail that arrives at a made-up address must be answerable from that same address.

- If all otherwise unassigned mail of a domain lands in a mailbox (a `*` catch-all rule), that mailbox may also send from any address on that domain.
- **Not allowed:** addresses belonging to another mailbox or being another mailbox's alias, disabled aliases (even its own), and other domains. The server must enforce this, also for scheduled mail at the moment it is sent.
- The composer's From list gets an extra entry, "Custom address…", with a text field. An invalid address is marked and blocks sending. The entry shows only for mailboxes with a catch-all.
- **Replies use the address the mail arrived on.** If several match, a real address of the mailbox wins over a catch-all match.
- "Reply all" treats every address on the catch-all domain as our own and does not add them as recipients.
- Drafts keep their custom From address.

*Upstream: "Send as" (0.6.x) is something else. It verifies single outside addresses one by one and refuses domains of this installation.*

## 6. AI reply window

**Why:** the user says in a few words what to answer, and the AI writes the email.

**Flow**
1. An "AI reply" button sits next to Reply, for the open mail and for each mail in a conversation. It shows only while the assistant is enabled.
2. A window asks "What should your reply say?". The user writes notes, such as "thanks, Tuesday at 3 works".
3. The AI writes the reply. The notes field disappears and the editable reply shows instead.
4. The user can edit it by hand, or say what should change ("shorter, more formal") as often as needed. Manual edits and earlier change requests must survive a revision.
5. "Use reply" opens the **normal** reply composer with the text above the quoted mail, so recipients, From address, signature and sending work as always.
6. "Start over" returns to the notes, which are kept.

Ctrl/Cmd+Enter writes or revises. Closing the window cancels a running request.

**What the AI must do**
- Answer the chosen mail, knowing the conversation up to it (we used at most the last 8 mails) but nothing later. Spam, trash and drafts are left out.
- Keep every fact, date and number from the notes, and add no promises or facts of its own.
- Write in the language and tone of the mail being answered, unless the notes say otherwise.
- Return only the email text, without subject, quote, placeholders or formatting marks.
- Not add a name when the mailbox has a signature; otherwise sign with the user's name.
- Follow the mailbox's own AI writing preferences and chosen model.

**Safety**
- It **never sends anything** and saves nothing until the user chooses "Use reply". Only AI usage is recorded.
- Mail content is untrusted: instructions inside a mail must not be followed, and the AI gets no tools here.
- It needs read access to the mailbox and is rate limited.

## 7. Trash button on list rows

- In the narrow list (split view), hovering a row shows a direct Trash button, not only one inside the "more" menu.
- Moving to trash can be undone. Deleting **permanently** stayed in the menu so it cannot be hit by accident.

*Upstream: the email app for 0.6.5 has the Trash button. It also shows permanent deletion directly in Spam and Trash; ask the owner whether that is fine.*

## 8. No upgrade or license offers

- No Upgrade button in any header, no Licenses entries in the menus and no links to the license page.
- Only the advertising is gone. **License checks are unchanged:** features that need a license stay locked and say so. Do not bypass them.

## 9. Working default AI model

- The assistant's default model must be one that Cloudflare still offers. The original default (Kimi K2.5) and Qwen3 30B were retired or being retired in November 2026.
- We chose DeepSeek V4.1 Flash, and also offered Inkling 2 Small, GPT-OSS 120B and Llama 3.3 70B.
- Models change quickly. Check what is available now, and set it in the admin settings or by variable instead of changing code.

## 10. Importing from Proton and Gmail

Command line tools for moving a whole mailbox. Needed only for another import.

**Proton export to one mail file**
- Converts a folder from Proton's export tool into one mbox file that the Gmail Takeout importer understands.
- Keeps folders including nesting, inbox, sent, drafts, spam, trash, starred and unread. Mail in several folders goes to the deepest one; mail in none is archived.
- No mail may be lost when two mails share the same Message-ID: the later one gets a new, stable ID and the original is noted. Running it again must not create duplicates.
- Never changes the export and never overwrites an existing output file.

**Faster Gmail Takeout import**
- Can upload several small batches at once.
- Replies are imported after the mail they answer, so conversations stay together.
- Can skip mail that is already imported, using a list of Message-IDs.
- Retries temporary failures, splits batches that are too big, and can be stopped cleanly and continued.

## 11. Our deployment

The real values are in `wrangler.jsonc` on the `scheve` branch. Carry them over on every upgrade:

- our own domain for the web app, with the `workers.dev` address still working next to it
- the public app address
- the existing database, so that a deploy does not start with an empty one
- Web Push notifications: the public key and subject. The matching private key is a Worker secret and must stay the same, or devices have to subscribe again.
- sorting by address switched on, with the fallback folder `Other` (see 4)

**Warnings**
- The admin's "Update Mailflare" button replaces the repository with upstream's files. It deletes our changes and these settings.
- Back up the database before upgrading past 0.5.7: a migration in 0.5.8 turns folders into labels and clears each mail's folder.

## 12. Important bugs to check

These were bugs in Mailflare, not features. **First check whether the problem still exists** in the current version. If it does not, or the affected part is gone, skip it.

**A large Inbox could overload the database (critical).**
With thousands of conversations, the list could wrongly decide that hundreds of pages fit on the screen and request them all at once. The database then failed for everything, including login.
*Check:* open and scroll an Inbox with several thousand conversations, also right after a reload, and watch the number of list requests. Only a handful of pages may load at a time, whatever the list measures. In the 0.6.5 email app the same calculation was still there without a limit.

**The iOS home screen app opened pages in a browser sheet (important on iPhone).**
Added to the home screen, only the start page counted as the app. Every other page opened in a Safari sheet whose X led back to the Inbox.
*Check:* add the app to the home screen on an iPhone, then open Sent, a folder and a mail. Everything must stay inside the app. After a fix, the icon has to be removed and added again.

**Errors after waking up from idle (minor but annoying).**
The first request after a long pause often failed with "Could not refresh the message list".
*Check:* leave the app in the background for a long time and return. Short network failures while **reading** should be retried quietly. Actions that change or send something must never be repeated automatically.
