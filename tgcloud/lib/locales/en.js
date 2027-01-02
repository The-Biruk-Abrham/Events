// lib/locales/en.js
// English strings for Addis Ababa Science and Technology University (AASTU) Events Hub

export default {
  // Common & Navigation
  'common.university_name': 'Addis Ababa Science and Technology University (AASTU)',
  'common.bot_name': 'AASTU Events Hub',
  'common.back': '🔙 Back',
  'common.categories': '🔙 Categories',
  'common.main_menu': '🏠 Main Menu',
  'common.cancel': '❌ Cancel',
  'common.cancelled': '❌ Action cancelled. Returning to main menu.',
  'common.access_denied': '⛔ Access Denied',
  'common.error_occurred': '⚠️ An unexpected error occurred. Please try again.',
  'common.not_found': 'Event or resource not found.',
  'common.prev': '◀️ Prev',
  'common.next': 'Next ▶️',
  'common.page_info': ({ current, total }) => `${current} / ${total}`,
  'common.page_footer': ({ page, total }) => `\n\n_Page ${page} of ${total}_`,
  'common.page_footer_html': ({ page, total }) => `\n\n<i>Page ${page} of ${total}</i>`,

  // /whoami and /chatid commands
  'command.whoami': ({ userId, username, role, clubs, permissions }) =>
    `👤 *Your Telegram Profile:*\n` +
    `• User ID: \`${userId}\`\n` +
    (username ? `• Username: @${username}\n` : '') +
    `• Role: ${role || '👤 Student / Campus Member'}\n` +
    (clubs ? `• Associated Club(s): *${clubs}*\n` : '') +
    (permissions ? `• Permissions: _${permissions}_\n` : ''),
  'command.chatid': ({ chatId, chatType, chatTitle }) => `📍 *Current Chat Information:*\n• Chat ID: \`${chatId}\`\n• Type: \`${chatType}\`${chatTitle ? `\n• Title: *${chatTitle}*` : ''}`,
  'command.setup_success': '✅ Bot commands menu successfully configured via Telegram Bot API!',

  // Start & Help
  'start.welcome': ({ name, roleBadge }) =>
    `👋 *Welcome to AASTU Events Hub${name ? `, ${name}` : ''}!* 🎓\n\n` +
    'Your central campus hub for student club activities, tech workshops, hackathons, and sports.\n\n' +
    (roleBadge ? `${roleBadge}\n\n` : '') +
    'Tap a button below to get started, or send /help for all commands:',

  'help.guide': ({ officerLines, ownerLines }) =>
    '📚 *AASTU Events Hub — Command Guide*\n\n' +
    '📌 *Student & Campus Commands:*\n' +
    '• `/today` — View events happening today on campus\n' +
    '• `/week` — View the 7-day schedule grouped by day\n' +
    '• `/online` — View upcoming online events\n' +
    '• `/deadlines` — View open deadlines (applications, registrations)\n' +
    '• `/opportunities` — Browse open opportunities & sign-ups\n' +
    '• `/announcements` — View latest campus announcements\n' +
    '• `/events` — Browse campus events by category\n' +
    '• `/cancel` — Cancel any active action and return to main menu\n' +
    '• `/help` — Show this command reference guide\n\n' +
    (officerLines ? `${officerLines}\n` : '') +
    (ownerLines ? `${ownerLines}\n` : '') +
    '💡 *Tip:* Use the touch-friendly buttons below for fast navigation.',

  'start.officer_command_line':
    '🏛️ *Organizer Representative Commands:*\n' +
    '• `/submit` — Submit an event, opportunity, or announcement\n',
  'start.owner_commands':
    '👑 *Administrative Commands:*\n' +
    '• `/add_club` — Register a new university organizer (club or office)\n' +
    '• `/add_club_admin` — Add a verified organizer representative\n' +
    '• `/remove_club_admin` — Remove an organizer representative\n' +
    '• `/officers` — View all verified organizer representatives\n' +
    '• `/add_admin` — Add an Admin Group moderator\n' +
    '• `/remove_admin` — Remove an Admin Group moderator\n' +
    '• `/admins` — View all active moderators\n' +
    '• `/seed` — Populate sample events, opportunities & deadlines for testing\n',

  // Buttons on Start Keyboard
  'btn.today': "☀️ Today's Events",
  'btn.week': '🗓️ This Week',
  'btn.online': '🌐 Online',
  'btn.deadlines': '⏰ Deadlines',
  'btn.opportunities': '🎓 Opportunities',
  'btn.announcements': '📢 Announcements',
  'btn.categories': '🏷️ Browse by Category',
  'btn.search': '🔍 Search',
  'btn.digest': '🔔 Notifications',
  'btn.submit': '📝 Submit Post',
  'btn.mysubmissions': '📋 My Submissions',
  'btn.add_club_admin': '➕ Add Representative',
  'btn.remove_club_admin': '➖ Remove Representative',
  'btn.register_club': '🏛️ Register New Organizer',
  'btn.add_admin': '🛡️ Add Moderator',
  'btn.remove_admin': '🗑️ Remove Moderator',
  'btn.seed_data': '🌱 Seed Sample Data',
  'btn.owner_panel': '⚙️ Owner Panel',
  'btn.view_officers': '👥 View Representatives',
  'btn.view_admins': '🛡️ View Moderators',
  'btn.view_pending': '⏳ Pending Queue',
  'btn.back_owner_panel': '⚙️ Owner Panel',
  'btn.manage_orgs': '🏛️ Manage Organizers',
  'btn.stats': '📊 Stats',
  'btn.send_digest': '📣 Send Digest',

  // Browsing Events (HTML)
  'events.today_empty': ({ dateLabel }) =>
    `📅 <b>Today · ${dateLabel}</b>\n\nNo events scheduled for today.\n💡 Try /week to see upcoming events or /events to browse by category.`,
  'events.today_header': ({ dateLabel, count }) =>
    `📅 <b>[${dateLabel}] Today's Events (${count})</b>\n<i>Tap any event below to jump to its post 👇</i>\n\n`,
  'events.week_empty':
    '🗓️ <b>This Week at AASTU</b>\n\nNo events scheduled for the next 7 days yet.\n💡 Check back soon or browse by /events!',
  'events.week_header': ({ rangeLabel, count }) =>
    `🗓️ <b>[${rangeLabel}] Upcoming Events (${count})</b>\n<i>Tap any event below to jump to its post 👇</i>\n\n`,
  'events.category_picker_prompt':
    '🏷️ *Browse Events by Category*\n\nSelect a category below to explore campus activities:',
  'events.category_empty': ({ categoryName, emoji }) =>
    `${emoji} <b>${categoryName} Events</b>\n\nNo upcoming ${categoryName} events currently scheduled.\n💡 Try another category with /events!`,
  'events.category_header': ({ categoryName, emoji, count }) =>
    `${emoji} <b>${categoryName} · ${count} event${count === 1 ? '' : 's'}</b>\n\n`,
  'events.status_live': '🔴 Live now',
  'events.status_ended': '✅ Ended',
  'events.status_starts_in': ({ time }) => `⏳ Starts in ${time}`,
  'events.read_more': 'Read more ›',
  'events.read_full_post_btn': '🔗 Read full post',
  'events.day_today': 'Today',
  'events.day_tomorrow': 'Tomorrow',
  'events.online_badge': '🌐 Online',
  'events.online_header': ({ count }) =>
    `🌐 <b>Upcoming Online Events · ${count} event${count === 1 ? '' : 's'}</b>\n\n`,
  'events.online_empty':
    '🌐 <b>Upcoming Online Events</b>\n\nNo upcoming online events scheduled right now.\n💡 Check /today or /week for in-person campus events!',
  'events.deadlines_header': ({ count }) =>
    `⏰ <b>Open Deadlines · ${count} item${count === 1 ? '' : 's'}</b>\n\n`,
  'events.deadlines_empty':
    '⏰ <b>Open Deadlines</b>\n\nNo open deadlines right now.\n💡 Check /opportunities or /week for upcoming activities!',
  'events.opportunities_header': ({ categoryName, count }) =>
    `🎓 <b>${categoryName ? `${categoryName} · ` : ''}Opportunities &amp; Sign-ups · ${count}</b>\n\n`,
  'events.opportunities_empty': ({ categoryName }) =>
    `🎓 <b>${categoryName ? `${categoryName} ` : ''}Opportunities &amp; Sign-ups</b>\n\nNo open opportunities right now.\n💡 Check back soon or browse /events!`,
  'events.announcements_header': ({ count }) =>
    `📢 <b>Campus Announcements · ${count}</b>\n\n`,
  'events.announcements_empty':
    '📢 <b>Campus Announcements</b>\n\nNo active announcements right now.\n💡 Check /today or /week for upcoming campus events!',
  'events.type_opportunity': '🎓 Opportunity',
  'events.type_announcement': '📢 Announcement',
  'events.register_by': ({ date }) => `📝 Register by ${date}`,
  'events.deadline_remaining': ({ time }) => `⏳ ${time} left`,
  'events.all_categories': '🌐 All Categories',

  // Idle Message Hints
  'idle.officer_forward_hint':
    '💡 *You forwarded or sent a media message!*\n\n' +
    'To submit an event to Addis Ababa Science and Technology University (AASTU) Events Hub, ' +
    'please tap the *📝 Submit Post* button below or use /submit.',
  'idle.regular_user_hint':
    '👋 *Welcome to Addis Ababa Science and Technology University (AASTU) Events Hub!*\n\n' +
    'Use /today, /week, or /events to browse upcoming events on campus.',

  // Configuration Safety
  'config.owner_not_configured':
    '⚠️ Bot OWNER_ID is not configured. Use /whoami in private chat with the bot to check your user ID, then configure OWNER_ID in tgcloud/lib/config.js.',
  'config.channel_not_configured':
    'Public channel ID (CHANNEL_ID) is not configured in tgcloud/lib/config.js.',
  'config.admin_group_not_configured':
    'Admin review group ID (ADMIN_GROUP_ID) is not configured in tgcloud/lib/config.js.',

  // Submission Wizard
  'submit.album_first_item_note':
    'ℹ️ *Album received:* We have accepted the first item for your event announcement.\n\n',
  'submit.access_restricted':
    '⚠️ *Access Restricted*\n\n' +
    'Only registered club representatives can submit events to Addis Ababa Science and Technology University (AASTU) Events Hub.\n\n' +
    'If you are a club officer, please contact the admin team to register your Telegram account as a verified representative.',
  'submit.intro':
    '📝 *Event Submission Wizard*\n\n' +
    'Forward an announcement post (with photo, video, or text) from your club channel, ' +
    'or send a photo/text directly to begin.\n\n' +
    'Or simply send a message with the event description now:',
  'submit.step_title':
    '✅ *Media & Announcement Captured!*\n\n' +
    '📝 *Step 1 of 5: Event Title*\n' +
    'Please enter a short Title for this event (e.g. _Robotics Workshop 2026_):',
  'submit.step_title_no_media':
    '📝 *Step 1 of 5: Title*\n' +
    'Please enter a short Title for this post (e.g. _Robotics Workshop 2026_):',
  'submit.intro_after_title': ({ title }) =>
    `✅ *Title:* ${title}\n\n` +
    '📝 *Step 2: Flyer / Description (Optional)*\n' +
    'Forward an announcement post (with photo, video, or text), send a flyer/description now, or tap *Skip*:',
  'submit.skip_content_btn': '⏭️ Skip (no description/media)',
  'submit.step_title_edit':
    '✏️ *Edit Title*\nPlease enter the updated event title:',
  'submit.title_required': 'Please enter a valid title:',
  'submit.step_club_picker':
    '🏛️ *Step 2 of 5: Host Club / Organization*\n' +
    'Select which of your verified clubs this event is for:',
  'submit.step_club_auto_selected': ({ clubName }) =>
    `🏛️ *Host Club:* ${clubName} _(Auto-selected as you are a verified officer)_\n\n` +
    '🏷️ *Step 3 of 5: Event Category*\n' +
    'Select an event category or choose ➕ Other:',
  'submit.step_custom_club_prompt':
    '🏛️ *Step 2 of 5: Custom Host Club / Organization*\n\n' +
    'Please type the name of your club or organization (max 50 characters):',
  'submit.custom_club_too_long': ({ length, max }) =>
    `❌ *Name is too long* (${length}/${max} characters).\n` +
    `Please keep custom club names under ${max} characters:\n\nType your club name again:`,
  'submit.step_category_prompt':
    '🏷️ *Step 3 of 5: Event Category*\n' +
    'Select an event category or choose ➕ Other:',
  'submit.step_custom_category_prompt':
    '🏷️ *Step 3 of 5: Custom Event Category*\n\n' +
    'Please type your custom category name (max 50 characters):',
  'submit.custom_category_too_long': ({ length, max }) =>
    `❌ *Category name too long* (${length}/${max} characters).\n` +
    `Please keep custom category names under ${max} characters:\n\nType your category name again:`,
  'submit.step_datetime_prompt':
    '📅 *Step 4 of 5: Event Date & Time*\n\n' +
    'Enter start date and time in `DD/MM/YYYY HH:MM` (24-hour clock):\n' +
    '_Example: 15/09/2026 14:30_',
  'submit.datetime_invalid':
    '❌ *Invalid format.* Please enter date and time exactly as `DD/MM/YYYY HH:MM` (24-hour clock):\n' +
    '_Example: 15/09/2026 14:30_',
  'submit.step_location_prompt':
    '📍 *Step: Event Venue / Location*\n' +
    'Tap a campus venue below, or choose *Other* to type it manually:',
  'submit.step_location_manual':
    '📍 *Enter Event Venue / Location*\n' +
    'Type the venue or hall name:\n' +
    '_Example: Block 52 Room 101 / Stadium_',
  'submit.location_other_btn': '✏️ Other (Type manually)',
  'submit.location_required': 'Please enter a valid venue / location:',
  'submit.preview_header': '🔍 *SUBMISSION PREVIEW*\n────────────────────────────',
  'submit.preview_direct_note': '\n⚡ *This will be published immediately to the channel (you are an admin/owner).*',
  'submit.preview_review_note': '\n_Check the details above. Tap any button below to edit a field, or Confirm to submit:_',
  'submit.confirm_button': '✅ Confirm & Submit',
  'submit.btn_edit_title': '✏️ Title',
  'submit.btn_edit_club': '🏛️ Club',
  'submit.btn_edit_category': '🏷️ Category',
  'submit.btn_edit_datetime': '📅 Date & Time',
  'submit.btn_edit_location': '📍 Location',
  'submit.btn_edit_where': '🌐 Where / Online',
  'submit.btn_edit_deadline': '⏰ Deadline',
  'submit.btn_edit_link': '🔗 Link',
  'submit.btn_cancel': '❌ Cancel Submission',
  'submit.other_custom_club': '➕ Other (Type Custom Organizer)',
  'submit.other_custom_category': '➕ Other (Type Custom Category)',

  // Program Types, Where, Links & Deadlines
  'ptype.prompt':
    '📋 *What are you posting?*\n\nChoose the type of post below:',
  'ptype.event': '📅 Event',
  'ptype.opportunity': '🎓 Opportunity / Sign-up',
  'ptype.announcement': '📢 Announcement',
  'where.prompt':
    '📍 *Where will this event take place?*\n\nChoose one below:',
  'where.physical': '🏫 Physical (In-person)',
  'where.online': '🌐 Online',
  'where.both': '🏫🌐 Both (Hybrid)',
  'link.prompt':
    '🔗 *Enter the Link URL*\n\nSend a valid `http://` or `https://` link:',
  'link.edit_prompt':
    '🔗 *Edit Link*\n\nSend a new `http://` or `https://` URL, or choose an option below:',
  'link.change_kind_btn': '🏷️ Change link label',
  'link.remove_btn': '🗑️ Remove link',
  'link.back_preview_btn': '🔙 Back to Preview',
  'link.invalid':
    '❌ *Invalid link.* Please enter a valid URL starting with `http://` or `https://` and a host (e.g. `https://forms.gle/example`):',
  'link.kind_prompt':
    '🏷️ *What is this link for?*\n\nSelect the button label to show:',
  'link.kind.join': '🔗 Join online',
  'link.kind.register': '📝 Register',
  'link.kind.apply': '🎓 Apply',
  'link.kind.info': 'ℹ️ More info',
  'link.btn.join': '🔗 Join online',
  'link.btn.register': '📝 Register',
  'link.btn.apply': '🎓 Apply',
  'link.btn.info': 'ℹ️ More info',
  'reg.prompt':
    '📝 *Needs registration?*\n\nDoes this event require prior registration?',
  'reg.yes': '✅ Yes, add registration link',
  'reg.no': '⏭️ No registration needed',
  'reg.link_prompt':
    '📝 *Registration Link*\n\nSend the registration `http://` or `https://` URL:',
  'reg.deadline_prompt':
    '⏰ *Registration Deadline (Optional)*\n\nWould you like to set a registration deadline?',
  'reg.deadline_pick': '📅 Set registration deadline',
  'reg.deadline_skip': '⏭️ Skip deadline',
  'opp.deadline_prompt':
    '⏰ *Application / Sign-up Deadline (Required)*\n\nChoose the deadline date (use *End of day* if time does not matter):',
  'opp.deadline_past':
    '❌ Deadline cannot be in the past. Please pick a future date and time:',
  'opp.opens_prompt':
    '📅 *Opens On Date (Optional)*\n\nDoes this opportunity have a specific opening date?',
  'opp.opens_yes': '📅 Pick opens-on date',
  'opp.opens_skip': '⏭️ Skip (open now)',
  'ann.date_prompt':
    '📅 *Relevant Date (Optional)*\n\nDoes this announcement have a relevant date?',
  'ann.date_pick': '📅 Pick relevant date',
  'ann.date_skip': '⏭️ Skip date',
  'ann.link_prompt':
    '🔗 *Link (Optional)*\n\nWould you like to attach a link to this announcement?',
  'ann.link_add': '🔗 Add a link',
  'ann.link_skip': '⏭️ Skip link',
  'submit.submitted_success': ({ title }) =>
    '🎉 *Event Submitted Successfully!*\n\n' +
    `Your event *${title}* has been submitted to the admin approval queue.\n` +
    'You will be notified once reviewed by the moderation team.',
  'submit.direct_published_success': ({ title }) =>
    '⚡ *Event Published Directly!*\n\n' +
    `Your event *${title}* has been published immediately to the public channel.`,
  'submit.admin_log_direct': ({ title, author }) =>
    `📢 Event *${title}* posted directly by ${author}.`,
  'submit.session_timeout':
    '⏳ *Submission Session Timed Out*\n\n' +
    'Your previous submission session expired after 1 hour of inactivity.\n' +
    'Use /submit to begin a new event submission.',
  'submit.already_submitting': '⏳ Your submission is already being processed. Please wait.',
  'submit.submit_failed_retry':
    '⚠️ Could not save your submission right now. Your draft has been kept — please tap *✅ Confirm & Submit* again.',

  // Admin Review & Approval
  'admin.new_pending_header': '🔔 *NEW EVENT PENDING APPROVAL*\n────────────────────────────',
  'admin.approve_btn': '✅ Approve',
  'admin.reject_btn': '❌ Reject',
  'admin.edit_btn': '✏️ Edit Fields',
  'admin.approved_card': ({ adminName, channelInfo, title, club, time, location }) =>
    `✅ *APPROVED by ${adminName}*${channelInfo}\n\n` +
    `📌 *Event:* ${title}\n` +
    `🏛️ *Club:* ${club}\n` +
    `📅 *Time:* ${time}\n` +
    `📍 *Venue:* ${location}`,
  'admin.rejected_card': ({ adminName, title, club }) =>
    `❌ *REJECTED by ${adminName}*\n\n` +
    `📌 *Event:* ${title}\n` +
    `🏛️ *Club:* ${club}`,
  'admin.already_processed': 'ℹ️ This submission has already been reviewed.',
  'admin.submitter_approved_dm': ({ title }) =>
    '🎉 *Great News! Your Event is Approved!* 📢\n\n' +
    `Your event *${title}* has been approved and published to the university channel.`,
  'admin.submitter_rejected_dm': ({ title }) =>
    '⚠️ *Event Submission Update*\n\n' +
    `Your submission for *${title}* was not approved by the moderation team.`,
  'admin.submitter_rejected_with_reason_dm': ({ title, reason }) =>
    '⚠️ *Event Submission Update*\n\n' +
    `Your submission for *${title}* was not approved.\n\n💬 *Reason:* ${reason}`,
  'admin.reject_reason_prompt': ({ title }) =>
    `❌ Rejecting *${title}*.\n\nType a short reason to send to the submitter, or tap *Skip Reason* to reject immediately:`,
  'admin.reject_skip_btn': '⏭️ Skip Reason & Reject',
  'events.unpublish_btn': '🗑️ Unpublish / Cancel',
  'events.notify_me_btn': '🔔 Notify Me',
  'events.notify_set_btn': '🔕 Reminder Set (Tap to Cancel)',
  'events.notify_added': '🔔 Reminder set! We will notify you before it starts (and if anything changes).',
  'events.notify_added_imminent': '🔔 Reminder set! Since this starts very soon, your reminder will arrive shortly.',
  'events.notify_removed': '🔕 Reminder removed.',
  'broadcast.album_actions': '👇 Quick actions &amp; reminders:',
  'digest.settings_text': ({ dailyOn, weeklyOn }) =>
    `🔔 *Notification & Digest Settings*\n\n` +
    `• *Daily Today's Events (2:00 LT / 8:00 AM):* ${dailyOn ? '✅ ON' : '❌ OFF'}\n` +
    `• *Weekly Schedule (Sunday 2:00 LT / 8:00 PM):* ${weeklyOn ? '✅ ON' : '❌ OFF'}\n\n` +
    `Tap a button below to toggle:`,
  'digest.owner_menu': '📣 *Manual Digest & Reminder Runner*\n\nChoose what to broadcast or run now:',
  'events.unpublish_confirm': ({ title }) =>
    `⚠️ <b>Unpublish &amp; Cancel "${title}"?</b>\n\nThis will remove it from all bot lists and delete the channel post if possible.`,
  'events.unpublish_confirm_btn': '✅ Yes, Unpublish',
  'events.unpublished_success': ({ title }) =>
    `🚫 <b>"${title}"</b> has been cancelled and unpublished.`,
  'mysubmissions.header': ({ count }) => `📋 <b>My Submissions · ${count}</b>\n\n`,
  'mysubmissions.empty': '📋 <b>My Submissions</b>\n\nYou have not submitted any posts yet.',
  'rep.edit_btn': '✏️ Request Edit',
  'rep.edit_menu_title': ({ title }) =>
    `✏️ *Request Edit for:* ${title}\n\nChoose the field that changed (edits go to Admin Group for approval):`,
  'rep.edit_input_prompt': ({ fieldName }) => `✏️ Enter the new *${fieldName}*:`,
  'rep.edit_submitted_dm': ({ title }) =>
    `⏳ Your edit request for *${title}* has been sent to the Admin Group for approval.\n\nThe current post remains live until approved.`,
  'rep.edit_approved_dm': ({ title }) =>
    `✅ Your edit for *${title}* was approved and updated!`,
  'rep.edit_rejected_dm': ({ title }) =>
    `❌ Your edit request for *${title}* was not approved. The original post remains unchanged.`,
  'search.prompt': '🔍 *Search Events & Opportunities*\n\nType a keyword (e.g. `AI`, `hackathon`, `football`, `scholarship`):',
  'search.header': ({ query, count }) =>
    `🔍 <b>Search: "${query}" · ${count} result${count === 1 ? '' : 's'}</b>\n\n`,
  'search.empty': ({ query }) =>
    `🔍 <b>Search: "${query}"</b>\n\nNo upcoming events or open opportunities matched your search.`,
  'owner.manage_orgs_prompt': '🏛️ *Manage Organizers*\n\nSelect a club or office to rename or delete:',
  'owner.org_detail_prompt': ({ name, type, count }) =>
    `🏛️ *${name}*\nType: _${type}_\nVerified Reps: *${count}*\n\nChoose an action:`,
  'owner.org_rename_prompt': ({ name }) => `✏️ Enter the new name for *${name}*:`,
  'owner.org_renamed_success': ({ name }) => `✅ Organizer renamed to *${name}*.`,
  'owner.org_delete_confirm': ({ name }) =>
    `⚠️ *Delete "${name}"?*\n\nThis removes the organizer and unlinks its representatives. Existing published events remain.`,
  'owner.org_deleted_success': ({ name }) => `🗑️ Organizer *${name}* has been deleted.`,
  'owner.stats_report': ({ upcomingEvents, openOpps, pendingCount, clubsCount, repsCount, adminsCount }) =>
    `📊 *AASTU Events Hub — Live Stats*\n\n` +
    `📅 Upcoming Events: *${upcomingEvents}*\n` +
    `🎓 Open Opportunities: *${openOpps}*\n` +
    `⏳ Pending Approval: *${pendingCount}*\n` +
    `🏛️ Registered Organizers: *${clubsCount}*\n` +
    `👥 Verified Representatives: *${repsCount}*\n` +
    `🛡️ Active Moderators: *${adminsCount}*`,
  'admin.rep_edit_card': ({ repName, title, club, changes }) =>
    `✏️ *REP EDITED — APPROVAL NEEDED*\n\n` +
    `📌 *Event:* ${title}\n` +
    `🏛️ *Organizer:* ${club}\n` +
    `👤 *Edited by:* ${repName}\n\n` +
    `*Proposed Changes:*\n${changes}`,
  'admin.rep_edit_approve_btn': '✅ Approve Edit',
  'admin.rep_edit_reject_btn': '❌ Reject Edit',
  'admin.rep_edit_approved_card': ({ adminName, title }) =>
    `✅ *REP EDIT APPROVED by ${adminName}*\n\n📌 *Event:* ${title}\nUpdated in database and channel.`,
  'admin.rep_edit_rejected_card': ({ adminName, title }) =>
    `❌ *REP EDIT REJECTED by ${adminName}*\n\n📌 *Event:* ${title}\nOriginal post kept unchanged.`,
  'admin.broadcast_failed_dm': ({ title }) =>
    `⚠️ Your event *${title}* was approved, but an issue occurred while broadcasting it to the channel. ` +
    'The admin team has been alerted to retry posting.',
  'admin.broadcast_failed_alert': ({ title, error }) =>
    `🚨 *Channel Broadcast Failed!* 🚨\n\nEvent: *${title}*\nError: \`${error}\`\nPlease check that the bot is an Administrator in the channel. Tap Retry once resolved:`,
  'admin.retry_broadcast_btn': '🔄 Retry Channel Broadcast',
  'admin.retry_success': '✅ Successfully broadcasted to the public channel!',
  'admin.retry_failed': ({ error }) => `❌ Retry failed: ${error}`,
  'admin.retry_failed_generic': '❌ Retry failed. Please check bot permissions in the channel and try again.',

  // Admin Edit In-Place
  'admin.edit_menu_title': '✏️ *Admin Edit Fields*\nChoose a field to update:',
  'admin.edit_field_title_btn': '✏️ Edit Title',
  'admin.edit_field_date_btn': '📅 Edit Date/Time',
  'admin.edit_field_loc_btn': '📍 Edit Location',
  'admin.edit_field_cat_btn': '🏷️ Edit Category',
  'admin.edit_field_club_btn': '🏛️ Edit Organizer',
  'admin.edit_field_link_btn': '🔗 Edit Link',
  'admin.edit_field_deadline_btn': '⏰ Edit Deadline',
  'admin.edit_field_done_btn': '🔙 Done / Back',
  'admin.edit_input_prompt': ({ fieldName }) =>
    `✏️ Enter new value for *${fieldName}* (or send /cancel):`,
  'admin.edit_updated_success': ({ fieldName }) =>
    `✅ Updated *${fieldName}* successfully!`,

  // Owner Officer & Club Management
  'owner.add_admin_step1':
    '👑 *Owner Portal — Add Club Admin*\n\n' +
    '🏛️ *Step 1:* Select the club you want to add a verified representative for:',
  'owner.add_admin_step2': ({ clubName }) =>
    `🏛️ *Selected Club:* **${clubName}**\n\n` +
    '👤 *Step 2: Add Representative*\n' +
    'Please provide the representative\'s Telegram account:\n\n' +
    '1️⃣ *Forward a message* from that person to this chat _(Recommended & Easiest)_, or\n' +
    '2️⃣ *Type their numeric Telegram ID* directly (e.g. `123456789`).\n\n' +
    '_Send /cancel anytime to exit._',
  'owner.unidentifiable_forward':
    '⚠️ This forward doesn\'t include the sender\'s account info (it may be from a channel, ' +
    'or the sender has forward privacy on). Please ask them to send you a direct message ' +
    'you can forward instead, or type their numeric Telegram ID manually.',
  'owner.officer_added_success': ({ clubName, officerId, officerDisplay, count, officersList }) =>
    '✅ *Verified Club Representative Added!*\n\n' +
    `🏛️ *Club:* ${clubName}\n` +
    `👤 *New Officer:* \`${officerId}\` (${officerDisplay})\n` +
    `👥 *All Verified Officers (${count}):* ${officersList}\n\n` +
    'This user can now submit events for this club via `/submit` or by forwarding posts to the bot.',
  'owner.remove_admin_step1':
    '👑 *Owner Portal — Remove Club Admin*\n\n' +
    '🏛️ *Step 1:* Select the club you want to remove a representative from:',
  'owner.remove_admin_no_officers': ({ clubName }) =>
    `ℹ️ *${clubName}* currently has no registered verified representatives.`,
  'owner.remove_admin_list': ({ clubName, count }) =>
    `🏛️ *Selected Club:* **${clubName}**\n\n` +
    `👥 *Current Representatives (${count}):*\n` +
    'Tap a button below to remove an officer, or forward a message / type an ID:',
  'owner.officer_removed_success': ({ clubName, officerId, count, officersList }) =>
    '✅ *Verified Club Representative Removed!*\n\n' +
    `🏛️ *Club:* ${clubName}\n` +
    `👤 *Removed Officer ID:* \`${officerId}\`\n` +
    `👥 *Remaining Officers (${count}):* ${officersList}`,
  'owner.register_club_step1':
    '👑 *Owner Portal — Register New Organizer*\n\n' +
    '🏛️ *Step 1 of 3: Organizer Name*\n' +
    'Please type the official name of the club, society, or university office:\n\n' +
    '_Example: AASTU IEEE Student Branch / Office of Student Affairs_',
  'owner.register_org_type_step': ({ clubName }) =>
    `🏛️ *Organizer:* **${clubName}**\n\n` +
    '🏷️ *Step 2 of 3: Organizer Type*\n' +
    'Is this a student Club or a University Office?',
  'owner.org_type_club_btn': '🏛️ Student Club',
  'owner.org_type_office_btn': '🏢 University Office',
  'owner.club_name_too_long': '❌ Organizer name is too long (max 200 characters). Please type a shorter name:',
  'owner.register_club_step2': ({ clubName }) =>
    `🏛️ *Organizer Name:* **${clubName}**\n\n` +
    '🏷️ *Step 3 of 3: Genre / Category Type*\n' +
    'Select a genre below or type a custom genre (e.g. _Robotics, Student Services, Chess_):',
  'owner.club_registered_success': ({ clubName, genre, clubId }) =>
    '🎉 *New Organizer Successfully Registered!*\n\n' +
    `🏛️ *Organizer Name:* **${clubName}**\n` +
    `🏷️ *Type / Genre:* \`${genre}\`\n` +
    `🆔 *Organizer ID:* \`${clubId}\`\n\n` +
    '✨ This organizer is now listed in the system. You can assign verified representatives to it anytime using `➕ Add Representative`.',
  'owner.all_officers_title': '👥 *Registered Clubs & Verified Representatives:*',
  'owner.no_clubs': '⚠️ No registered clubs found in database.',
  'owner.add_admin_prompt':
    '🛡️ *Owner Portal — Add Admin Group Moderator*\n\n' +
    'Please provide the moderator\'s Telegram account:\n\n' +
    '1️⃣ *Forward a message* from that person to this chat _(Recommended)_, or\n' +
    '2️⃣ *Type their numeric Telegram ID* directly (e.g. `123456789`).\n\n' +
    '_Moderators can approve/reject pending posts in the Admin Group and publish directly._\n' +
    '_Send /cancel anytime to exit._',
  'owner.admin_added_success': ({ adminId, adminDisplay, count }) =>
    '✅ *Moderator Added!*\n\n' +
    `🛡️ *Moderator:* \`${adminId}\` (${adminDisplay})\n` +
    `👥 *Total Active Moderators:* ${count}\n\n` +
    'They can now approve/reject submissions in the Admin Group and publish directly.',
  'owner.remove_admin_prompt': ({ count }) =>
    `🗑️ *Owner Portal — Remove Moderator (${count} Active)*\n\n` +
    'Tap a moderator below to remove their admin permissions, or send their numeric Telegram ID:',
  'owner.no_admins':
    'ℹ️ No active moderators are currently registered (only the Bot Owner has admin access).',
  'owner.admin_removed_success': ({ adminId, count }) =>
    '✅ *Moderator Removed!*\n\n' +
    `👤 *Removed ID:* \`${adminId}\`\n` +
    `👥 *Remaining Active Moderators:* ${count}`,
  'owner.all_admins_title': '🛡️ *Active Admin Group Moderators:*',
  'owner.panel_title': '⚙️ *Owner Control Panel*\n\nManage organizers, representatives, moderators, and test data:',
  'owner.seed_confirm_prompt': '⚠️ *Seed Sample Data?*\n\nThis will insert sample categories, organizers, and approved sample events into the live database.\n\nProceed?',
  'owner.seed_confirm_btn': '✅ Yes, Seed Sample Data',

  // Date & Time Picker
  'dp.today_btn': ({ date }) => `Today (${date})`,
  'dp.tomorrow_btn': ({ date }) => `Tomorrow (${date})`,
  'dp.pick_another_date_btn': '📅 Pick another date',
  'dp.type_instead_btn': '⌨️ Type it instead',
  'dp.back_quick_pick_btn': '🔙 Quick pick',
  'dp.end_of_day_btn': '🌙 End of day (11:59 PM)',
  'dp.other_hours_btn': '🌙 Other hours (12 AM – 5 AM)',
  'dp.daytime_hours_btn': '☀️ Daytime hours (6 AM – 11 PM)',
  'dp.change_date_btn': '🔙 Change date',
  'dp.exact_minute_btn': '⌨️ Exact minute',
  'dp.change_hour_btn': '🔙 Change hour',
  'dp.dur_1h_btn': '⏱️ +1 hour',
  'dp.dur_2h_btn': '⏱️ +2 hours',
  'dp.dur_3h_btn': '⏱️ +3 hours',
  'dp.dur_eod_btn': '🌙 Until end of day',
  'dp.dur_pick_btn': '📅 Pick end time',
  'dp.dur_skip_btn': '⏭️ Skip',
  'dp.prompt_pick_start_date':
    '📅 *Step 4 of 5: Event Start Date*\n\n' +
    'Choose a date below or tap *📅 Pick another date*:',
  'dp.prompt_pick_end_date': ({ startConfirm }) =>
    `🏁 *Event End Date (Optional)*\nStart: _${startConfirm}_\n\nChoose an end date below:`,
  'dp.prompt_pick_calendar': ({ targetLabel }) =>
    `📅 *${targetLabel} — Select Date*\nTap a day on the calendar (Addis Ababa time):`,
  'dp.prompt_pick_hour': ({ dateLabel, targetLabel }) =>
    `⏰ *${targetLabel} — Pick Hour*\nDate: *${dateLabel}*\n\nSelect an hour (Addis Ababa time):`,
  'dp.prompt_pick_minute': ({ dateLabel, hourLabel, targetLabel }) =>
    `⏱️ *${targetLabel} — Pick Minute*\nDate: *${dateLabel}* · Hour: *${hourLabel}*\n\nSelect minutes or tap *Exact minute*:`,
  'dp.prompt_exact_minute': ({ dateLabel, hourLabel }) =>
    `⌨️ *Enter Exact Minute (0–59)*\nDate: *${dateLabel}* · Hour: *${hourLabel}*\n\nType a whole number between \`0\` and \`59\` (e.g. \`10\`, \`25\`, \`45\`):`,
  'dp.exact_minute_invalid':
    '❌ Please enter a whole number between `0` and `59` (e.g. `10`, `25`, `45`):',
  'dp.prompt_pick_end': ({ startConfirm }) =>
    `✅ *Start Time:* ${startConfirm}\n\n🏁 *Event End Time (Optional)*\nHow long will this event run?`,
  'dp.confirmed_start': ({ confirm }) => `✅ *Start Time:* ${confirm}`,
  'dp.confirmed_end': ({ confirm }) => `✅ *End Time:* ${confirm}`,
  'dp.past_date_alert': '⏳ That date has already passed.',
  'dp.past_hour_alert': '⏳ That hour has already passed today.',
  'dp.min_month_alert': '📅 Cannot navigate before the current month.',
  'dp.expired': '⏳ This picker has expired, please start again.',
  'dp.end_before_start': ({ startConfirm }) =>
    `❌ End time must be after the start time (${startConfirm}). Please pick a later time.`,
  'dp.target_start': 'Event Start',
  'dp.target_end': 'Event End',
};

