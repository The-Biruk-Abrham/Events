// lib/keyboards.js
// Inline keyboard builders for Telegram Bot.
// Designed with compact callback_data (< 64 bytes).

import { t } from './i18n.js';
import { getCategoryEmoji } from './formatters.js';

/**
 * Builds quick action keyboard for /start.
 */
export function buildStartKeyboard({ isOwner = false, isAdmin = false, isOfficer = false, lang = 'en' } = {}) {
  const keyboard = [
    [
      { text: t('btn.today', lang), callback_data: 'btn:today' },
      { text: t('btn.week', lang), callback_data: 'btn:week' },
    ],
    [
      { text: t('btn.online', lang), callback_data: 'btn:online' },
      { text: t('btn.deadlines', lang), callback_data: 'btn:deadlines' },
    ],
    [
      { text: t('btn.opportunities', lang), callback_data: 'btn:opportunities' },
      { text: t('btn.announcements', lang), callback_data: 'btn:announcements' },
    ],
    [
      { text: t('btn.categories', lang), callback_data: 'btn:categories' },
      { text: t('btn.search', lang), callback_data: 'btn:search' },
    ],
    [
      { text: t('btn.digest', lang), callback_data: 'btn:digest' },
    ],
  ];

  if (isOwner || isAdmin || isOfficer) {
    keyboard.push([
      { text: t('btn.submit', lang), callback_data: 'btn:submit' },
      { text: t('btn.mysubmissions', lang), callback_data: 'btn:mysubmissions' },
    ]);
  }

  if (isAdmin && !isOwner) {
    keyboard.push([
      { text: t('btn.view_pending', lang), callback_data: 'adm:pending' },
    ]);
  }

  if (isOwner) {
    keyboard.push([
      { text: t('btn.owner_panel', lang), callback_data: 'own:panel' },
    ]);
  }

  return { inline_keyboard: keyboard };
}

/**
 * Builds pagination keyboard [◀️ Prev] [Page X/Y] [Next ▶️] with optional Back / Main Menu.
 */
export function buildPaginationKeyboard({
  currentPage,
  totalPages,
  prefix,
  backCallback = null,
  showMainMenu = false,
  lang = 'en',
  events = [],
  startIdx = 0,
}) {
  const keyboard = [];

  if (events && events.length > 0) {
    const eventRow = [];
    events.forEach((ev, idx) => {
      const num = startIdx + idx + 1;
      eventRow.push({
        text: `🔍 #${num}`,
        callback_data: `ev:v:${ev.id}`,
      });
    });
    keyboard.push(eventRow);
  }

  if (totalPages > 1) {
    const pageRow = [];
    if (currentPage > 1) {
      pageRow.push({ text: t('common.prev', lang), callback_data: `${prefix}:${currentPage - 1}` });
    } else {
      pageRow.push({ text: '⏹️', callback_data: 'noop' });
    }

    pageRow.push({ text: t('common.page_info', lang, { current: currentPage, total: totalPages }), callback_data: 'noop' });

    if (currentPage < totalPages) {
      pageRow.push({ text: t('common.next', lang), callback_data: `${prefix}:${currentPage + 1}` });
    } else {
      pageRow.push({ text: '⏹️', callback_data: 'noop' });
    }

    keyboard.push(pageRow);
  }

  const navRow = [];
  if (backCallback) {
    const label = backCallback === 'btn:categories' ? t('common.categories', lang) : t('common.back', lang);
    navRow.push({ text: label, callback_data: backCallback });
  }
  if (showMainMenu) {
    navRow.push({ text: t('common.main_menu', lang), callback_data: 'btn:main_menu' });
  }
  if (navRow.length > 0) {
    keyboard.push(navRow);
  }

  return keyboard.length > 0 ? { inline_keyboard: keyboard } : null;
}

/**
 * Builds 2-column grid of categories with Back to Main Menu button.
 */
export function buildCategoriesKeyboard(categories, lang = 'en') {
  const keyboard = [];
  let row = [];

  const sorted = [...categories].sort((a, b) => {
    const aOther = (a.name || '').toLowerCase().includes('other');
    const bOther = (b.name || '').toLowerCase().includes('other');
    if (aOther && !bOther) return 1;
    if (!aOther && bOther) return -1;
    return (a.name || '').localeCompare(b.name || '');
  });

  for (const cat of sorted) {
    const emoji = getCategoryEmoji(cat.name);
    row.push({ text: `${emoji} ${cat.name}`, callback_data: `cat:sel:${cat.id}` });
    if (row.length === 2) {
      keyboard.push(row);
      row = [];
    }
  }

  if (row.length > 0) {
    keyboard.push(row);
  }

  keyboard.push([
    { text: t('common.main_menu', lang), callback_data: 'btn:main_menu' },
  ]);

  return { inline_keyboard: keyboard };
}

/**
 * Builds submission preview confirmation keyboard with edit buttons.
 */
export function buildSubmissionConfirmKeyboard(programType = 'event', lang = 'en') {
  const rows = [
    [{ text: t('submit.confirm_button', lang), callback_data: 'sub:c' }],
    [
      { text: t('submit.btn_edit_title', lang), callback_data: 'sub:e:title' },
      { text: t('submit.btn_edit_club', lang), callback_data: 'sub:e:club' },
      { text: t('submit.btn_edit_category', lang), callback_data: 'sub:e:cat' },
    ],
  ];

  if (programType === 'event') {
    rows.push([
      { text: t('submit.btn_edit_datetime', lang), callback_data: 'sub:e:dt' },
      { text: t('submit.btn_edit_where', lang), callback_data: 'sub:e:wh' },
      { text: t('submit.btn_edit_location', lang), callback_data: 'sub:e:loc' },
    ]);
    rows.push([
      { text: t('submit.btn_edit_link', lang), callback_data: 'sub:e:lnk' },
      { text: t('submit.btn_edit_deadline', lang), callback_data: 'sub:e:dl' },
    ]);
  } else if (programType === 'opportunity') {
    rows.push([
      { text: t('submit.btn_edit_deadline', lang), callback_data: 'sub:e:dl' },
      { text: t('submit.btn_edit_datetime', lang), callback_data: 'sub:e:dt' },
      { text: t('submit.btn_edit_link', lang), callback_data: 'sub:e:lnk' },
    ]);
  } else {
    rows.push([
      { text: t('submit.btn_edit_datetime', lang), callback_data: 'sub:e:dt' },
      { text: t('submit.btn_edit_link', lang), callback_data: 'sub:e:lnk' },
    ]);
  }

  rows.push([{ text: t('submit.btn_cancel', lang), callback_data: 'sub:x' }]);
  return { inline_keyboard: rows };
}

export function buildProgramTypeKeyboard(lang = 'en') {
  return {
    inline_keyboard: [
      [{ text: t('ptype.event', lang), callback_data: 'sub:pt:event' }],
      [{ text: t('ptype.opportunity', lang), callback_data: 'sub:pt:opportunity' }],
      [{ text: t('ptype.announcement', lang), callback_data: 'sub:pt:announcement' }],
      [{ text: t('submit.btn_cancel', lang), callback_data: 'sub:x' }],
    ],
  };
}

export function buildWhereKeyboard(lang = 'en') {
  return {
    inline_keyboard: [
      [{ text: t('where.physical', lang), callback_data: 'sub:wh:physical' }],
      [{ text: t('where.online', lang), callback_data: 'sub:wh:online' }],
      [{ text: t('where.both', lang), callback_data: 'sub:wh:both' }],
      [{ text: t('submit.btn_cancel', lang), callback_data: 'sub:x' }],
    ],
  };
}

export function buildLinkKindKeyboard(lang = 'en') {
  return {
    inline_keyboard: [
      [
        { text: t('link.kind.join', lang), callback_data: 'sub:lk:join' },
        { text: t('link.kind.register', lang), callback_data: 'sub:lk:register' },
      ],
      [
        { text: t('link.kind.apply', lang), callback_data: 'sub:lk:apply' },
        { text: t('link.kind.info', lang), callback_data: 'sub:lk:info' },
      ],
      [{ text: t('submit.btn_cancel', lang), callback_data: 'sub:x' }],
    ],
  };
}

export function buildYesSkipKeyboard(yesText, yesCb, skipText, skipCb, lang = 'en') {
  return {
    inline_keyboard: [
      [{ text: yesText, callback_data: yesCb }],
      [{ text: skipText, callback_data: skipCb }],
      [{ text: t('submit.btn_cancel', lang), callback_data: 'sub:x' }],
    ],
  };
}

export function buildOrgTypeKeyboard(lang = 'en') {
  return {
    inline_keyboard: [
      [
        { text: t('owner.org_type_club_btn', lang), callback_data: 'own:ot:club' },
        { text: t('owner.org_type_office_btn', lang), callback_data: 'own:ot:office' },
      ],
      [{ text: t('common.cancel', lang), callback_data: 'own:x' }],
    ],
  };
}

export const PRESET_LOCATIONS = [
  'Old Graduation Hall (OGH)',
  'Blue Carpet (Block 50)',
  'Red Carpet',
  'Auditorium (New Graduation Hall)',
  'LT 47',
  'LT 48',
  'Amphitheatre',
];

/**
 * Builds campus venue preset keyboard with an "Other" manual-entry option.
 */
export function buildLocationPickerKeyboard(lang = 'en', { prefix = 'sub:loc', cancelCb = 'sub:x' } = {}) {
  return {
    inline_keyboard: [
      [{ text: `🏛️ ${PRESET_LOCATIONS[0]}`, callback_data: `${prefix}:0` }],
      [{ text: `🟦 ${PRESET_LOCATIONS[1]}`, callback_data: `${prefix}:1` }],
      [{ text: `🟥 ${PRESET_LOCATIONS[2]}`, callback_data: `${prefix}:2` }],
      [{ text: `🎓 ${PRESET_LOCATIONS[3]}`, callback_data: `${prefix}:3` }],
      [
        { text: `🏫 ${PRESET_LOCATIONS[4]}`, callback_data: `${prefix}:4` },
        { text: `🏫 ${PRESET_LOCATIONS[5]}`, callback_data: `${prefix}:5` },
      ],
      [{ text: `🎭 ${PRESET_LOCATIONS[6]}`, callback_data: `${prefix}:6` }],
      [{ text: t('submit.location_other_btn', lang), callback_data: `${prefix}:other` }],
      [{ text: t('common.cancel', lang), callback_data: cancelCb }],
    ],
  };
}

export function buildOpportunityCategoryKeyboard(categories, lang = 'en') {
  const keyboard = [
    [{ text: t('events.all_categories', lang), callback_data: 'opp:cat:all' }],
  ];
  let row = [];
  for (const cat of categories) {
    const emoji = getCategoryEmoji(cat.name);
    row.push({ text: `${emoji} ${cat.name}`, callback_data: `opp:cat:${cat.id}` });
    if (row.length === 2) {
      keyboard.push(row);
      row = [];
    }
  }
  if (row.length > 0) keyboard.push(row);
  keyboard.push([{ text: t('common.main_menu', lang), callback_data: 'btn:main_menu' }]);
  return { inline_keyboard: keyboard };
}

/**
 * Builds club picker during submission.
 */
export function buildClubPickerKeyboard(clubs, includeOther = true, lang = 'en') {
  const keyboard = [];
  for (const club of clubs) {
    keyboard.push([
      { text: `🏛️ ${club.name}`, callback_data: `sub:clb:${club.id}` },
    ]);
  }
  if (includeOther) {
    keyboard.push([
      { text: t('submit.other_custom_club', lang), callback_data: 'sub:clb:oth' },
    ]);
  }
  keyboard.push([
    { text: t('submit.btn_cancel', lang), callback_data: 'sub:x' },
  ]);
  return { inline_keyboard: keyboard };
}

/**
 * Builds category picker during submission.
 */
export function buildSubmissionCategoryKeyboard(categories, lang = 'en') {
  const keyboard = [];
  let row = [];

  for (const cat of categories) {
    const emoji = getCategoryEmoji(cat.name);
    row.push({ text: `${emoji} ${cat.name}`, callback_data: `sub:cat:${cat.id}` });
    if (row.length === 2) {
      keyboard.push(row);
      row = [];
    }
  }

  if (row.length > 0) {
    keyboard.push(row);
  }

  keyboard.push([
    { text: t('submit.other_custom_category', lang), callback_data: 'sub:cat:oth' },
  ]);
  keyboard.push([
    { text: t('submit.btn_cancel', lang), callback_data: 'sub:x' },
  ]);

  return { inline_keyboard: keyboard };
}

/**
 * Builds approval keyboard shown on the Admin Group card.
 */
export function buildAdminApprovalKeyboard(eventId, lang = 'en') {
  return {
    inline_keyboard: [
      [
        { text: t('admin.approve_btn', lang), callback_data: `adm:app:${eventId}` },
        { text: t('admin.reject_btn', lang), callback_data: `adm:rej:${eventId}` },
      ],
      [
        { text: t('admin.edit_btn', lang), callback_data: `adm:edt:${eventId}` },
      ],
    ],
  };
}

/**
 * Builds field selection keyboard for in-place admin edits.
 */
export function buildAdminEditFieldKeyboard(eventId, lang = 'en') {
  return {
    inline_keyboard: [
      [
        { text: t('admin.edit_field_title_btn', lang), callback_data: `adm:ef:t:${eventId}` },
        { text: t('admin.edit_field_date_btn', lang), callback_data: `adm:ef:d:${eventId}` },
      ],
      [
        { text: t('admin.edit_field_loc_btn', lang), callback_data: `adm:ef:l:${eventId}` },
        { text: t('admin.edit_field_cat_btn', lang), callback_data: `adm:ef:c:${eventId}` },
      ],
      [
        { text: t('admin.edit_field_club_btn', lang), callback_data: `adm:ef:cl:${eventId}` },
        { text: t('admin.edit_field_link_btn', lang), callback_data: `adm:ef:lk:${eventId}` },
      ],
      [
        { text: t('admin.edit_field_deadline_btn', lang), callback_data: `adm:ef:dl:${eventId}` },
        { text: t('admin.edit_field_done_btn', lang), callback_data: `adm:ef:dn:${eventId}` },
      ],
    ],
  };
}

/**
 * Builds field selection keyboard for Rep-requested edits (sent for Admin approval).
 */
export function buildRepEditFieldKeyboard(eventId, lang = 'en') {
  return {
    inline_keyboard: [
      [
        { text: t('admin.edit_field_title_btn', lang), callback_data: `rep:ef:t:${eventId}` },
        { text: t('admin.edit_field_date_btn', lang), callback_data: `rep:ef:d:${eventId}` },
      ],
      [
        { text: t('admin.edit_field_loc_btn', lang), callback_data: `rep:ef:l:${eventId}` },
        { text: t('admin.edit_field_link_btn', lang), callback_data: `rep:ef:lk:${eventId}` },
      ],
      [
        { text: t('admin.edit_field_deadline_btn', lang), callback_data: `rep:ef:dl:${eventId}` },
        { text: t('common.cancel', lang), callback_data: `rep:ef:x:${eventId}` },
      ],
    ],
  };
}

/**
 * Builds Admin Group approval keyboard for a Rep-edited event.
 */
export function buildAdminRepEditApprovalKeyboard(eventId, lang = 'en') {
  return {
    inline_keyboard: [
      [
        { text: t('admin.rep_edit_approve_btn', lang), callback_data: `adm:eapp:${eventId}` },
        { text: t('admin.rep_edit_reject_btn', lang), callback_data: `adm:erej:${eventId}` },
      ],
    ],
  };
}

/**
 * Builds club selection keyboard for owner to add or remove officers.
 */
export function buildOwnerClubPickerKeyboard(clubs, action = 'add', lang = 'en') {
  const keyboard = [];
  const prefix = action === 'add' ? 'own:ca' : 'own:cr';

  for (const club of clubs) {
    const count = club.officersCount || 0;
    const countLabel = action === 'add' ? '' : ` (${count} reps)`;
    const icon = club.categoryType === 'office' ? '🏢' : '🏛️';
    keyboard.push([
      { text: `${icon} ${club.name}${countLabel}`, callback_data: `${prefix}:${club.id}` },
    ]);
  }

  keyboard.push([
    { text: t('common.cancel', lang), callback_data: 'own:x' },
  ]);

  return { inline_keyboard: keyboard };
}

/**
 * Builds list of officers with one-tap removal buttons.
 */
export function buildOwnerOfficersListKeyboard(clubId, officers, lang = 'en') {
  const keyboard = [];
  for (const off of officers) {
    keyboard.push([
      { text: `🗑️ Remove ID: ${off}`, callback_data: `own:rmo:${clubId}:${off}` },
    ]);
  }
  keyboard.push([
    { text: t('common.cancel', lang), callback_data: 'own:x' },
  ]);
  return { inline_keyboard: keyboard };
}

/**
 * Builds list of active moderators with one-tap removal buttons.
 */
export function buildOwnerAdminsListKeyboard(adminsList, lang = 'en') {
  const keyboard = [];
  for (const adm of adminsList) {
    const label = adm.name ? `${adm.name} (${adm.telegramId})` : `ID: ${adm.telegramId}`;
    keyboard.push([
      { text: `🗑️ ${label}`, callback_data: `own:rma:${adm.telegramId}` },
    ]);
  }
  keyboard.push([
    { text: t('common.cancel', lang), callback_data: 'own:x' },
  ]);
  return { inline_keyboard: keyboard };
}

/**
 * Builds the dedicated Owner Control Panel keyboard.
 */
export function buildOwnerPanelKeyboard(lang = 'en') {
  return {
    inline_keyboard: [
      [
        { text: t('btn.add_club_admin', lang), callback_data: 'own:add_adm' },
        { text: t('btn.remove_club_admin', lang), callback_data: 'own:rm_adm' },
      ],
      [
        { text: t('btn.add_admin', lang), callback_data: 'own:add_mod' },
        { text: t('btn.remove_admin', lang), callback_data: 'own:rm_mod' },
      ],
      [
        { text: t('btn.register_club', lang), callback_data: 'own:cre_clb' },
        { text: t('btn.view_pending', lang), callback_data: 'own:pending' },
      ],
      [
        { text: t('btn.view_officers', lang), callback_data: 'own:officers' },
        { text: t('btn.view_admins', lang), callback_data: 'own:admins' },
      ],
      [
        { text: t('btn.manage_orgs', lang), callback_data: 'own:orgs' },
        { text: t('btn.stats', lang), callback_data: 'own:stats' },
      ],
      [
        { text: t('btn.send_digest', lang), callback_data: 'own:digest' },
        { text: t('btn.seed_data', lang), callback_data: 'own:seed_ask' },
      ],
      [
        { text: t('common.main_menu', lang), callback_data: 'btn:main_menu' },
      ],
    ],
  };
}

/**
 * Builds Cancel button keyboard for Owner input prompts.
 */
export function buildOwnerCancelKeyboard(lang = 'en') {
  return {
    inline_keyboard: [[{ text: t('common.cancel', lang), callback_data: 'own:x' }]],
  };
}

/**
 * Builds navigation keyboard after completing an Owner action or hitting an empty state.
 */
export function buildOwnerDoneKeyboard(lang = 'en') {
  return {
    inline_keyboard: [
      [
        { text: t('btn.back_owner_panel', lang), callback_data: 'own:panel' },
        { text: t('common.main_menu', lang), callback_data: 'btn:main_menu' },
      ],
    ],
  };
}

/**
 * Builds confirmation keyboard before seeding sample data.
 */
export function buildOwnerSeedConfirmKeyboard(lang = 'en') {
  return {
    inline_keyboard: [
      [{ text: t('owner.seed_confirm_btn', lang), callback_data: 'own:seed' }],
      [{ text: t('common.cancel', lang), callback_data: 'own:panel' }],
    ],
  };
}

export function buildDigestSettingsKeyboard({ dailyDigest = false, weeklyDigest = false }, lang = 'en') {
  return {
    inline_keyboard: [
      [{ text: `${dailyDigest ? '✅' : '⬜'} Daily Digest (2:00 LT / 8 AM)`, callback_data: 'dig:tog:daily' }],
      [{ text: `${weeklyDigest ? '✅' : '⬜'} Weekly Digest (Sun 2:00 LT / 8 PM)`, callback_data: 'dig:tog:weekly' }],
      [{ text: t('common.main_menu', lang), callback_data: 'btn:main_menu' }],
    ],
  };
}

export function buildOwnerDigestKeyboard(lang = 'en') {
  return {
    inline_keyboard: [
      [{ text: "☀️ Send Today's Digest Now", callback_data: 'own:dig:daily' }],
      [{ text: '🗓️ Send Weekly Digest Now', callback_data: 'own:dig:weekly' }],
      [{ text: '⏰ Process Due Reminders Now', callback_data: 'own:dig:rem' }],
      [{ text: t('btn.back_owner_panel', lang), callback_data: 'own:panel' }],
    ],
  };
}

/**
 * Builds genre selection keyboard for registering a new club.
 */
export function buildClubGenreKeyboard(lang = 'en') {
  return {
    inline_keyboard: [
      [
        { text: '💻 Technology', callback_data: 'own:g:Technology' },
        { text: '🎓 Academic', callback_data: 'own:g:Academic' },
      ],
      [
        { text: '⚽ Sports', callback_data: 'own:g:Sports' },
        { text: '🎭 Arts & Culture', callback_data: 'own:g:Arts & Culture' },
      ],
      [
        { text: '🤝 Social & Community', callback_data: 'own:g:Social & Community' },
        { text: '📌 General', callback_data: 'own:g:General' },
      ],
      [
        { text: t('common.cancel', lang), callback_data: 'own:x' },
      ],
    ],
  };
}

/**
 * Retry button keyboard when channel broadcast fails.
 */
export function buildRetryBroadcastKeyboard(eventId, lang = 'en') {
  return {
    inline_keyboard: [
      [
        { text: t('admin.retry_broadcast_btn', lang), callback_data: `adm:retry:${eventId}` },
      ],
    ],
  };
}
