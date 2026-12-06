# Manual QA Checklist: AASTU Events Hub Serverless Bot

This checklist guides manual end-to-end verification of all bot behaviors, role gates, and flows.

---

## 1. Setup & Discovery Diagnostics
- [ ] Send `/whoami` in a private chat with the bot.
  - Verify bot returns your numeric Telegram ID and handle.
- [ ] Send `/chatid` in your private chat, Admin Group, and Public Channel.
  - Verify chat ID formats (e.g. private: `123456789`, supergroups/channels: `-100...`).
- [ ] Fill in `tgcloud/lib/config.js` with your `OWNER_ID`, `ADMIN_GROUP_ID`, and `CHANNEL_ID`.
- [ ] Push code (`npx tgcloud push`) and apply schema migrations (`npx tgcloud migrate`).
- [ ] Run `/setup` as owner:
  - Verify Telegram menu commands appear in the bot chat menu.
- [ ] Run `/seed` as owner:
  - Verify categories, clubs, and sample events are inserted.
  - Run `/seed` a second time; verify no errors or duplicate entries occur.

---

## 2. Public Student User Experience
- [ ] Send `/start`:
  - Verify welcome greeting to "Addis Ababa Science and Technology University (AASTU) Events Hub".
  - Verify [☀️ Today's Events], [🗓️ This Week], and [🏷️ Browse by Category] buttons appear.
  - Verify [📝 Submit Post], [➕ Add Club Admin], and [🏛️ Register New Club] DO NOT appear for non-representatives.
- [ ] Tap [☀️ Today's Events] or run `/today`:
  - Verify HTML-formatted header `📅 Today · <Weekday> <day> <month> · N events`, spaced event cards with live/countdown/ended status tags, snippets, and `Read more ›` links (when `channel_message_id` exists) with link previews disabled.
  - Verify pagination (`◀️ Prev`, `Next ▶️`, `1 / N`) and `🔍 #N` detail buttons work and stay under 4096 characters.
  - Verify `🏠 Main Menu` returns to the main menu.
- [ ] Tap [🗓️ This Week] or run `/week`:
  - Verify header with date range and total count, bold day headers (`Today`, `Tomorrow`, `<Weekday> <day> <month>`), empty days skipped, and pagination when needed.
- [ ] Tap [🌐 Online] or run `/online`:
  - Verify upcoming online events appear soonest-first with `🌐 Online` badge and pagination.
- [ ] Tap [⏰ Deadlines] or run `/deadlines`:
  - Verify open items with a deadline appear soonest-first with deadline timestamp and remaining time (`⏳ Xd Yh left`); expired items are excluded.
- [ ] Tap [🎓 Opportunities] or run `/opportunities`:
  - Verify category filter (`🌐 All Categories` or specific category) and paginated open opportunities.
- [ ] Submission Program Types & Links:
  - Test `/submit` -> `📅 Event` -> `Where` (`Physical` / `Online` / `Both`) -> link validation (`http://` / `https://` only) -> optional registration link + deadline.
  - Test `/submit` -> `🎓 Opportunity / Sign-up` -> required deadline (rejects past deadlines, supports `End of day`) -> optional opens-on -> link + kind.
  - Test `/submit` -> `📢 Announcement` -> optional relevant date -> optional link + kind.
  - Verify channel posts attach the inline URL button (`🔗 Join online`, `📝 Register`, `🎓 Apply`, `ℹ️ More info`) when `ADD_LINK_BUTTON_TO_CHANNEL_POST` is `true`, including on in-place edits and long-caption media reply splits.
- [ ] Tap [🏷️ Browse by Category] or run `/events`:
  - Verify 2-column grid of categories.
  - Tap a category (e.g. `🎓 Academic`): verify HTML event cards display with dates, pagination, and `🔙 Categories`.
- [ ] Tap any `🔍 #N` button to open the single-event view:
  - Verify full HTML details, status tag, and `🔗 Read full post` URL button above `Today's Events` / `Main Menu` when a channel post link exists.
- [ ] Send a forwarded message or random text while idle:
  - Verify polite menu hint greeting appears, and NO submission wizard is started.
- [ ] Send `/submit`:
  - Verify "⚠️ Access Restricted" message explaining only verified officers can submit.

---

## 3. Club Representative Submission Flow
- [ ] As Owner, register the representative: `/add_club_admin` -> select club -> forward representative message or type ID.
- [ ] From Representative account, run `/start`:
  - Verify [📝 Submit Post] button is now visible.
- [ ] Tap [📝 Submit Post] or run `/submit`:
  - Verify prompt: "Forward an announcement post... or send photo/text directly".
- [ ] **Forward an announcement photo** from a club channel:
  - Verify media is captured and Step 1 asks for Title.
- [ ] Type Title:
  - If officer represents only 1 club: verify club is auto-selected and wizard skips directly to Category.
  - If officer represents > 1 club: verify verified club picker appears.
- [ ] Category Step:
  - Select a preset category, or choose `➕ Other` and enter custom category name (<= 50 chars).
  - Verify > 50 characters is rejected with clear error.
- [ ] Date & Time Step (Inline Picker):
  - Verify Quick-pick screen shows Today, Tomorrow, the next 5 weekdays (e.g. `Sat 7 Dec`), `📅 Pick another date`, and `⌨️ Type it instead`.
  - Tap `📅 Pick another date`: verify Monday-first calendar grid, today marked `[D]`, past days disabled with alert, and `‹` blocked on current month.
  - Pick a date: verify Hour screen shows 12-hour labels (`6 AM` – `11 PM`) with `🌙 Other hours` and passed hours disabled for today.
  - Pick an hour: verify Minute screen shows `:00`, `:15`, `:30`, `:45` plus `⌨️ Exact minute` (`0-59` validation).
  - Verify fallback `⌨️ Type it instead` still accepts `DD/MM/YYYY HH:MM` and rejects invalid formats.
- [ ] End Time Step (Optional):
  - Verify duration buttons (`+1 hour`, `+2 hours`, `+3 hours`, `Until end of day`, `Pick end time`, `Skip`) appear after start time.
  - Verify `Pick end time` reuses the picker and rejects end times before or equal to the start time.
- [ ] Venue / Location Step:
  - Enter venue string (e.g. `ICT 508`).
- [ ] Preview Screen (`STATE_CONFIRM`):
  - Verify preview displays Title, Host Club, Category, Date/Time in both 12-hour and 24-hour forms (e.g. `Mon 7 Dec 2026, 2:30 PM (14:30)`), optional End Time, Venue, Media status, and original text snippet.
  - Tap `✏️ Title`, update title, verify returns directly to Preview Screen.
  - Tap `📅 Date & Time`, verify inline picker reopens and returns directly to Preview Screen.
  - Tap `❌ Cancel Submission`: verify session cancelled cleanly.
- [ ] Repeat and tap `✅ Confirm & Submit`:
  - Verify representative receives confirmation: "🎉 Event Submitted Successfully! ... submitted to admin approval queue."
  - Verify Admin Group receives review card with photo, structured fields, and [✅ Approve], [❌ Reject], [✏️ Edit Fields] buttons.

---

## 4. Admin Group Approval & Moderation
- [ ] Tap [✅ Approve]:
  - Verify card in Admin Group edits in place to `✅ APPROVED by <AdminName> (Channel Post #<id>)`.
  - Verify event is immediately broadcasted to the Public Channel.
  - Verify Submitter receives DM: "🎉 Great News! Your Event is Approved!".
  - Double-tap [✅ Approve]: verify no duplicate broadcast occurs and alert says already processed.
- [ ] Submit another event and tap [❌ Reject]:
  - Verify card edits in place to `❌ REJECTED by <AdminName>`.
  - Verify submitter receives update DM that event was not approved.
- [ ] Submit an event and tap [✏️ Edit Fields]:
  - Verify field selection menu appears (`Edit Title`, `Edit Date/Time`, `Edit Location`, `Edit Category`, `Edit Club`, `Done`).
  - Choose `Edit Title`, type new title: verify updated successfully.
  - Tap `Done`: verify review card reflects new title.

---

## 5. Direct Publish (Owner & Admins)
- [ ] From Owner or Admin account, tap [📝 Submit Post] or `/submit`:
  - Verify preview displays: `⚡ This will be published immediately to the channel (you are an admin/owner).`
- [ ] Tap `✅ Confirm & Submit`:
  - Verify message confirms: `⚡ Event Published Directly!`.
  - Verify event appears immediately in Public Channel.
  - Verify Admin Group receives a one-line info log: `📢 Event *Title* posted directly by Owner/Admin.` without approval buttons.

---

## 6. Long Captions & Splitting Broadcast Test
- [ ] Submit an announcement with 900-character caption:
  - Verify published as a single media post with caption.
- [ ] Submit an announcement with 1024-character caption:
  - Verify published as a single media post with caption.
- [ ] Submit a forwarded post with 1025+ character caption:
  - Verify photo/media sent with empty/short caption and full original text sent as a reply message.
  - Verify both message IDs are stored.
- [ ] If bot token lacks channel admin permission during approval:
  - Verify submitter is informed of broadcast issue.
  - Verify Admin Group receives alert with `🔄 Retry Channel Broadcast` button.
  - Grant bot admin permission in channel and tap Retry: verify channel broadcast succeeds.

---

## 7. Owner Club & Officer Management
- [ ] Run `/add_club` or tap [🏛️ Register New Club]:
  - Enter name (e.g. `AASTU Coding Society`).
  - Select genre (e.g. `Technology`).
  - Verify club created with ID.
- [ ] Run `/add_club_admin` or tap [➕ Add Club Admin]:
  - Select club.
  - Forward a message from a candidate representative.
  - Verify candidate registered as verified officer.
- [ ] Run `/remove_club_admin` or tap [➖ Remove Club Admin]:
  - Select club.
  - Tap representative to remove: verify removed.
- [ ] Run `/officers`:
  - Verify all clubs and verified officer lists are printed.
