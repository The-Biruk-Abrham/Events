// lib/router.js
// Central router for Telegram messages and callback queries.
// Implements session-based conversation flows, permission enforcement, and atomic state updates.

import { db, api } from 'sdk';
import { eq } from 'sdk/db';
import { events } from '../schema.js';
import {
  OWNER_ID,
  ADMIN_GROUP_ID,
  CHANNEL_ID,
  UNIVERSITY_NAME,
  isConfigured,
} from './config.js';
import { t } from './i18n.js';
import { isOwner, isAdmin, isVerifiedRep, canSubmit, canPublishDirectly } from './auth.js';
import {
  formatSingleEvent,
  formatTodayEvents,
  formatWeekEvents,
  formatOnlineEvents,
  formatDeadlineEvents,
  formatOpportunityEvents,
  formatAnnouncementEvents,
  formatCategoryEvents,
  formatSearchEvents,
  formatAdminPendingCard,
  escapeHtml,
  safeEscape,
} from './formatters.js';
import {
  buildStartKeyboard,
  buildPaginationKeyboard,
  buildCategoriesKeyboard,
  buildClubPickerKeyboard,
  buildSubmissionCategoryKeyboard,
  buildSubmissionConfirmKeyboard,
  buildProgramTypeKeyboard,
  buildWhereKeyboard,
  buildLinkKindKeyboard,
  buildYesSkipKeyboard,
  buildLocationPickerKeyboard,
  PRESET_LOCATIONS,
  buildOrgTypeKeyboard,
  buildOpportunityCategoryKeyboard,
  buildAdminApprovalKeyboard,
  buildAdminEditFieldKeyboard,
  buildRepEditFieldKeyboard,
  buildAdminRepEditApprovalKeyboard,
  buildOwnerClubPickerKeyboard,
  buildOwnerOfficersListKeyboard,
  buildOwnerAdminsListKeyboard,
  buildOwnerPanelKeyboard,
  buildOwnerCancelKeyboard,
  buildOwnerDoneKeyboard,
  buildOwnerSeedConfirmKeyboard,
  buildDigestSettingsKeyboard,
  buildOwnerDigestKeyboard,
  buildClubGenreKeyboard,
  buildRetryBroadcastKeyboard,
} from './keyboards.js';
import {
  getEvents,
  getEventById,
  getCategories,
  getCategoryById,
  createEvent,
  approveEvent,
  rejectEvent,
  updateEventFields,
  setChannelMessageIds,
  revertEventToPending,
  claimPendingBroadcastRetry,
  finalizeBroadcastRetry,
  cancelOrDeleteEvent,
  getEventsBySubmitter,
  requestRepEdit,
  approveRepEdit,
  rejectRepEdit,
  searchEvents,
  cleanupOldEvents,
} from './services/events.js';
import {
  getSubscriber,
  toggleSubscriber,
  hasEventReminder,
  toggleEventReminder,
  rescheduleRemindersForEvent,
} from './services/notifications.js';
import {
  runDailyDigest,
  runWeeklyDigest,
  processDueReminders,
  notifyEventWatchers,
} from './digest.js';
import { getClubs, getClubById, createClub, renameClub, deleteClub } from './services/clubs.js';
import {
  getOfficersForClub,
  getClubsForOfficer,
  addOfficer,
  removeOfficer,
} from './services/officers.js';
import { getActiveAdmins, addAdmin, removeAdmin } from './services/admins.js';
import { syncDefaultCommands, syncUserCommands } from './commands.js';
import { getSession, setSession, clearSession, transitionSession, cleanupExpiredSessions } from './session.js';
import {
  SUBMISSION_STATES,
  OWNER_STATES,
  ADMIN_STATES,
  REP_STATES,
  USER_STATES,
  extractRawContent,
  extractTelegramIdFromMessage,
  renderSubmissionPreview,
  processTitleInput,
  advanceAfterContent,
  processCustomClubInput,
  processCustomCategoryInput,
  processDateTimeInput,
  processExactMinuteInput,
  finalizePickedDateTime,
  applyEndDuration,
  applyWhereChoice,
  processLinkInput,
  applyLinkKind,
  processLocationInput,
  validateHttpUrl,
} from './state_machine.js';
import {
  generatePickerNonce,
  parseDateStr,
  parseMonthStr,
  formatShortDateLabel,
  formatHour12,
  formatPickerConfirmation,
  buildQuickPickKeyboard,
  buildCalendarKeyboard,
  buildHourKeyboard,
  buildMinuteKeyboard,
  buildEndTimeKeyboard,
  validatePickerSession,
} from './datepicker.js';
import {
  broadcastEventToChannel,
  updateChannelMessageInPlace,
  deleteChannelMessages,
} from './broadcast.js';
import { buildChannelPostUrl, resolveChannelLinkOpts, resolveBotUsername } from './links.js';

async function resolveCompactLinkOpts(apiClient) {
  const [channelOpts, botUsername] = await Promise.all([
    resolveChannelLinkOpts(apiClient),
    resolveBotUsername(apiClient),
  ]);
  return { ...channelOpts, botUsername };
}
import { runSeed } from './seed.js';
import {
  nowSec,
  formatPreviewDateTime,
  parseEventDateTimeInput,
  addisToUnixSec,
  getAddisComponents,
} from './time.js';

/**
 * Syncs the '/' command menu for a user based on their current DB roles.
 */
async function syncCommandsForUserId(targetUserId) {
  if (!targetUserId) return;
  const ownerFlag = isOwner(targetUserId);
  const adminFlag = await isAdmin(targetUserId);
  const officerFlag = await isVerifiedRep(targetUserId);
  await syncUserCommands({
    api,
    userId: targetUserId,
    isOwner: ownerFlag,
    isAdmin: adminFlag,
    isOfficer: officerFlag,
  });
}

/**
 * Logs full error details and returns a safe, user-facing message without leaking internals.
 */
function formatUserError(err, fallbackKey = 'common.error_occurred') {
  console.error('[router] Error:', err);
  if (err?.isUserFacing && err.message) {
    return `⚠️ ${safeEscape(err.message)}`;
  }
  return t(fallbackKey, 'en');
}

/**
 * Renders and sends/edits the submission preview screen.
 */
const MAIN_MENU_KB = {
  inline_keyboard: [[{ text: t('common.main_menu', 'en'), callback_data: 'btn:main_menu' }]],
};

const SUB_CANCEL_KB = {
  inline_keyboard: [[{ text: t('common.cancel', 'en'), callback_data: 'sub:x' }]],
};

async function showSubmissionPreview(draft, { editQuery = null, chatId = null } = {}) {
  const preview = renderSubmissionPreview(draft, draft.is_direct_publish);
  const kb = buildSubmissionConfirmKeyboard(draft.program_type || 'event');
  if (editQuery) {
    await safeEditQueryMessage(editQuery, preview, kb, 'Markdown', { disableLinkPreview: true });
  } else if (chatId) {
    await api.sendMessage({
      chat_id: chatId,
      text: preview,
      parse_mode: 'Markdown',
      link_preview_options: { is_disabled: true },
      reply_markup: kb,
    });
  }
}

/**
 * Opens or re-opens the inline date & time picker for start, end, deadline, or opens_on.
 */
async function openDatePicker(userId, draft, { target = 'start', editQuery = null, chatId = null } = {}) {
  const nonce = generatePickerNonce();
  const updatedDraft = {
    ...draft,
    picker_target: target,
    picker_nonce: nonce,
  };
  delete updatedDraft.picker_date;
  delete updatedDraft.picker_hour;

  await setSession(userId, SUBMISSION_STATES.PICK_DATE, updatedDraft);
  const allowEndOfDay = target === 'deadline' || target === 'opens_on';
  const kb = buildQuickPickKeyboard({ nonce, allowEndOfDay });

  let prompt = t('dp.prompt_pick_start_date', 'en');
  if (target === 'end') {
    prompt = t('dp.prompt_pick_end_date', 'en', {
      startConfirm: safeEscape(formatPickerConfirmation(draft.start_datetime)),
    });
  } else if (target === 'deadline') {
    prompt = t('opp.deadline_prompt', 'en');
  }

  if (editQuery) {
    await safeEditQueryMessage(editQuery, prompt, kb);
  } else if (chatId) {
    await api.sendMessage({ chat_id: chatId, text: prompt, parse_mode: 'Markdown', reply_markup: kb });
  }
}

async function submitRepEditUpdates(userId, user, eventId, updates, changeSummary, { editQuery = null, chatId = null } = {}) {
  try {
    const updatedEv = await requestRepEdit(userId, eventId, updates);
    await clearSession(userId);

    if (isConfigured(ADMIN_GROUP_ID)) {
      const repName = user?.first_name || user?.username || `ID ${userId}`;
      const cardText = t('admin.rep_edit_card', 'en', {
        repName: safeEscape(repName),
        title: safeEscape(updatedEv.title),
        club: safeEscape(updatedEv.club_name || updatedEv.custom_club || 'Organizer'),
        changes: changeSummary,
      });
      await api.sendMessage({
        chat_id: ADMIN_GROUP_ID,
        text: cardText,
        parse_mode: 'Markdown',
        reply_markup: buildAdminRepEditApprovalKeyboard(updatedEv.id),
      });
    }

    const doneText = t('rep.edit_submitted_dm', 'en', { title: safeEscape(updatedEv.title) });
    if (editQuery) {
      await safeEditQueryMessage(editQuery, doneText, MAIN_MENU_KB);
    } else if (chatId) {
      await api.sendMessage({ chat_id: chatId, text: doneText, parse_mode: 'Markdown', reply_markup: MAIN_MENU_KB });
    }
  } catch (err) {
    await clearSession(userId);
    const errText = formatUserError(err);
    if (editQuery) {
      await safeEditQueryMessage(editQuery, errText, MAIN_MENU_KB);
    } else if (chatId) {
      await api.sendMessage({ chat_id: chatId, text: errText, reply_markup: MAIN_MENU_KB });
    }
  }
}

async function submitAdminEditUpdates(userId, eventId, fieldName, updates, { editQuery = null, chatId = null } = {}) {
  try {
    const prevEvent = await getEventById(eventId);
    const updatedEvent = await updateEventFields(userId, eventId, updates);
    await clearSession(userId);

    if (updatedEvent.channelMessageId && CHANNEL_ID) {
      const raw = updatedEvent.raw_content || updatedEvent.rawContent || {};
      await updateChannelMessageInPlace({
        api,
        event: updatedEvent,
        channelId: CHANNEL_ID,
        messageId: updatedEvent.channelMessageId,
        extraMessageId: raw.channel_extra_message_id,
      });
    }
    if (updates.startDatetime !== undefined || updates.deadlineDatetime !== undefined) {
      try { await rescheduleRemindersForEvent(updatedEvent); } catch (e) {}
    }
    try { await notifyEventWatchers({ api, event: updatedEvent, previousEvent: prevEvent, kind: 'updated' }); } catch (e) {}

    const doneText = t('admin.edit_updated_success', 'en', { fieldName });
    if (editQuery) {
      await safeEditQueryMessage(editQuery, doneText, MAIN_MENU_KB);
    } else if (chatId) {
      await api.sendMessage({ chat_id: chatId, text: doneText, parse_mode: 'Markdown', reply_markup: MAIN_MENU_KB });
    }
  } catch (err) {
    await clearSession(userId);
    const errText = formatUserError(err);
    if (editQuery) {
      await safeEditQueryMessage(editQuery, errText, MAIN_MENU_KB);
    } else if (chatId) {
      await api.sendMessage({ chat_id: chatId, text: errText, reply_markup: MAIN_MENU_KB });
    }
  }
}

/**
 * Transitions session and UI after a date/time or end duration is finalized.
 */
async function handleFinalizedDateTime(userId, res, originalDraft, { editQuery = null, chatId = null, user = null } = {}) {
  if (res.error === 'end_before_start') {
    const errText = t('dp.end_before_start', 'en', {
      startConfirm: safeEscape(formatPickerConfirmation(originalDraft.start_datetime)),
    });
    if (editQuery) {
      await safeEditQueryMessage(editQuery, errText);
    } else if (chatId) {
      await api.sendMessage({ chat_id: chatId, text: errText, parse_mode: 'Markdown' });
    }
    await openDatePicker(userId, originalDraft, { target: 'end', chatId });
    return;
  }

  if (res.error === 'deadline_in_past') {
    const errText = t('opp.deadline_past', 'en');
    if (editQuery) {
      await safeEditQueryMessage(editQuery, errText);
    } else if (chatId) {
      await api.sendMessage({ chat_id: chatId, text: errText, parse_mode: 'Markdown' });
    }
    await openDatePicker(userId, originalDraft, { target: 'deadline', chatId });
    return;
  }

  if (res.draft?.edit_target === 'rep') {
    const isDl = res.draft.edit_field === 'deadline';
    const pickedSec = isDl ? res.draft.deadline_datetime : res.draft.start_datetime;
    const updates = isDl ? { deadlineDatetime: pickedSec } : { startDatetime: pickedSec };
    const label = isDl ? 'Deadline' : 'Date/Time';
    const changeSummary = `• *${label}:* ${formatPreviewDateTime(pickedSec)}`;
    await submitRepEditUpdates(userId, user || { id: userId }, res.draft.edit_event_id, updates, changeSummary, { editQuery, chatId });
    return;
  }

  if (res.draft?.edit_target === 'adm') {
    const isDl = res.draft.edit_field === 'deadline';
    const pickedSec = isDl ? res.draft.deadline_datetime : res.draft.start_datetime;
    const updates = isDl ? { deadlineDatetime: pickedSec } : { startDatetime: pickedSec };
    await submitAdminEditUpdates(userId, res.draft.edit_event_id, res.draft.edit_field, updates, { editQuery, chatId });
    return;
  }

  if (res.nextState === SUBMISSION_STATES.PICK_END) {
    const nonce = generatePickerNonce();
    const endDraft = { ...res.draft, picker_nonce: nonce };
    await setSession(userId, SUBMISSION_STATES.PICK_END, endDraft);
    const startConfirm = formatPickerConfirmation(endDraft.start_datetime);
    const kb = buildEndTimeKeyboard({ startUnixSec: endDraft.start_datetime, nonce });
    const prompt = t('dp.prompt_pick_end', 'en', { startConfirm: safeEscape(startConfirm) });
    if (editQuery) {
      await safeEditQueryMessage(editQuery, prompt, kb);
    } else if (chatId) {
      await api.sendMessage({ chat_id: chatId, text: prompt, parse_mode: 'Markdown', reply_markup: kb });
    }
    return;
  }

  await setSession(userId, res.nextState, res.draft);

  if (res.nextState === SUBMISSION_STATES.CONFIRM) {
    await showSubmissionPreview(res.draft, { editQuery, chatId });
    return;
  }

  if (res.nextState === SUBMISSION_STATES.WHERE) {
    const kb = buildWhereKeyboard();
    const prompt = t('where.prompt', 'en');
    if (editQuery) {
      await safeEditQueryMessage(editQuery, prompt, kb);
    } else if (chatId) {
      await api.sendMessage({ chat_id: chatId, text: prompt, parse_mode: 'Markdown', reply_markup: kb });
    }
    return;
  }

  if (res.nextState === SUBMISSION_STATES.OPENS_ON_PROMPT) {
    const kb = buildYesSkipKeyboard(t('opp.opens_yes', 'en'), 'sub:op:yes', t('opp.opens_skip', 'en'), 'sub:op:skip');
    const prompt = t('opp.opens_prompt', 'en');
    if (editQuery) {
      await safeEditQueryMessage(editQuery, prompt, kb);
    } else if (chatId) {
      await api.sendMessage({ chat_id: chatId, text: prompt, parse_mode: 'Markdown', reply_markup: kb });
    }
    return;
  }

  if (res.nextState === SUBMISSION_STATES.LINK_URL) {
    const prompt = t('link.prompt', 'en');
    if (editQuery) {
      await safeEditQueryMessage(editQuery, prompt);
    } else if (chatId) {
      await api.sendMessage({ chat_id: chatId, text: prompt, parse_mode: 'Markdown' });
    }
    return;
  }

  if (res.nextState === SUBMISSION_STATES.ANN_LINK_PROMPT) {
    const kb = buildYesSkipKeyboard(t('ann.link_add', 'en'), 'sub:al:yes', t('ann.link_skip', 'en'), 'sub:al:skip');
    const prompt = t('ann.link_prompt', 'en');
    if (editQuery) {
      await safeEditQueryMessage(editQuery, prompt, kb);
    } else if (chatId) {
      await api.sendMessage({ chat_id: chatId, text: prompt, parse_mode: 'Markdown', reply_markup: kb });
    }
    return;
  }

  if (res.nextState === SUBMISSION_STATES.LOCATION) {
    const locPrompt = t('submit.step_location_prompt', 'en');
    const confirmPrefix = res.draft.end_datetime
      ? `${t('dp.confirmed_end', 'en', { confirm: safeEscape(formatPickerConfirmation(res.draft.end_datetime)) })}\n\n`
      : '';
    const fullText = `${confirmPrefix}${locPrompt}`;
    const locKb = buildLocationPickerKeyboard();
    if (editQuery) {
      await safeEditQueryMessage(editQuery, fullText, locKb);
    } else if (chatId) {
      await api.sendMessage({ chat_id: chatId, text: fullText, parse_mode: 'Markdown', reply_markup: locKb });
    }
  }
}

async function advanceAfterLocationStep(userId, res, { editQuery = null, chatId = null } = {}) {
  await setSession(userId, res.nextState, res.draft);
  if (res.nextState === SUBMISSION_STATES.CONFIRM) {
    await showSubmissionPreview(res.draft, { editQuery, chatId });
  } else if (res.nextState === SUBMISSION_STATES.LINK_URL) {
    if (editQuery) {
      await safeEditQueryMessage(editQuery, t('link.prompt', 'en'), SUB_CANCEL_KB);
    } else {
      await api.sendMessage({ chat_id: chatId, text: t('link.prompt', 'en'), parse_mode: 'Markdown', reply_markup: SUB_CANCEL_KB });
    }
  } else if (res.nextState === SUBMISSION_STATES.NEEDS_REG) {
    const regKb = buildYesSkipKeyboard(t('reg.yes', 'en'), 'sub:reg:yes', t('reg.no', 'en'), 'sub:reg:no');
    if (editQuery) {
      await safeEditQueryMessage(editQuery, t('reg.prompt', 'en'), regKb);
    } else {
      await api.sendMessage({
        chat_id: chatId,
        text: t('reg.prompt', 'en'),
        parse_mode: 'Markdown',
        reply_markup: regKb,
      });
    }
  }
}

/**
 * Safely edits a callback query's message (caption for media messages, text for text messages).
 */
export async function safeEditQueryMessage(
  query,
  text,
  replyMarkup = null,
  parseMode = 'Markdown',
  { disableLinkPreview = false } = {}
) {
  const msg = query.message;
  const isMedia = Boolean(msg && (msg.photo || msg.video || msg.animation || msg.document || msg.caption));
  const chatId = msg?.chat?.id;
  const messageId = msg?.message_id;
  const linkPreviewOpts = disableLinkPreview ? { is_disabled: true } : undefined;

  async function execute(pm) {
    const plainText = pm
      ? text
      : (parseMode === 'HTML' ? text.replace(/<\/?[^>]+>/g, '') : text.replace(/[\\*_[\]`]/g, ''));
    if (isMedia) {
      try {
        await api.editMessageCaption({
          chat_id: chatId,
          message_id: messageId,
          caption: plainText,
          parse_mode: pm,
          reply_markup: replyMarkup || undefined,
        });
      } catch (err) {
        const desc = (err.description || '').toLowerCase();
        if (desc.includes('message is not modified')) return;
        if (desc.includes('no text in the message') || desc.includes('there is no caption')) {
          await api.editMessageText({
            chat_id: chatId,
            message_id: messageId,
            text: plainText,
            parse_mode: pm,
            reply_markup: replyMarkup || undefined,
            link_preview_options: linkPreviewOpts,
          });
        } else {
          throw err;
        }
      }
    } else {
      try {
        await api.editMessageText({
          chat_id: chatId,
          message_id: messageId,
          text: plainText,
          parse_mode: pm,
          reply_markup: replyMarkup || undefined,
          link_preview_options: linkPreviewOpts,
        });
      } catch (err) {
        const desc = (err.description || '').toLowerCase();
        if (desc.includes('message is not modified')) return;
        if (desc.includes('no text in the message')) {
          await api.editMessageCaption({
            chat_id: chatId,
            message_id: messageId,
            caption: plainText,
            parse_mode: pm,
            reply_markup: replyMarkup || undefined,
          });
        } else {
          throw err;
        }
      }
    }
  }

  try {
    await execute(parseMode);
  } catch (err) {
    const desc = (err.description || '').toLowerCase();
    if (desc.includes('message is not modified')) return;
    if (desc.includes("can't parse entities") || desc.includes('entity')) {
      await execute(undefined);
    } else {
      console.warn('[router] safeEditQueryMessage error:', err);
    }
  }
}

/**
 * Sends notification card for pending event to the Admin Group.
 */
async function sendAdminPendingNotification(event) {
  if (!isConfigured(ADMIN_GROUP_ID)) {
    console.warn('[router] ADMIN_GROUP_ID is not configured; pending notification card could not be sent to admin group.');
    return null;
  }

  const raw = event.raw_content || event.rawContent || {};
  const mediaType = raw.media_type;
  const fileIds = raw.file_ids || [];
  const cardCaption = formatAdminPendingCard(event);
  const kb = buildAdminApprovalKeyboard(event.id);

  async function trySend(useMarkdown) {
    const parseMode = useMarkdown ? 'Markdown' : undefined;
    const textToSend = useMarkdown ? cardCaption : cardCaption.replace(/[\\*_[\]`]/g, '');

    if (['photo', 'video', 'document', 'animation'].includes(mediaType) && fileIds.length > 0) {
      const base = {
        chat_id: ADMIN_GROUP_ID,
        caption: textToSend.slice(0, 1024),
        parse_mode: parseMode,
        reply_markup: kb,
      };
      if (mediaType === 'photo') return await api.sendPhoto({ ...base, photo: fileIds[0] });
      if (mediaType === 'video') return await api.sendVideo({ ...base, video: fileIds[0] });
      if (mediaType === 'document') return await api.sendDocument({ ...base, document: fileIds[0] });
      if (mediaType === 'animation') return await api.sendAnimation({ ...base, animation: fileIds[0] });
    }

    return await api.sendMessage({
      chat_id: ADMIN_GROUP_ID,
      text: textToSend.slice(0, 4096),
      parse_mode: parseMode,
      reply_markup: kb,
    });
  }

  try {
    return await trySend(true);
  } catch (err) {
    console.warn('[router] Admin pending notification markdown failed, retrying plain text:', err);
    try {
      return await trySend(false);
    } catch (e) {
      console.error('[router] Failed to send admin pending notification:', e);
      return null;
    }
  }
}

async function advanceAfterContentStep(userId, updatedDraft, { isAlbum = false, editQuery = null, chatId = null } = {}) {
  const verifiedClubs = updatedDraft.verified_clubs || (await getClubsForOfficer(userId));
  const res = advanceAfterContent(updatedDraft, verifiedClubs);
  if (isAlbum) {
    // Atomic transition ensures only the first item of concurrent album messages transitions state
    const transitioned = await transitionSession(userId, SUBMISSION_STATES.CONTENT, res.nextState, res.draft);
    if (!transitioned) {
      // Another concurrent update from the same album already transitioned the session
      return;
    }
  } else {
    await setSession(userId, res.nextState, res.draft);
  }

  const albumNotice = isAlbum ? t('submit.album_first_item_note', 'en') : '';
  let promptText;
  let kb;
  if (res.nextState === SUBMISSION_STATES.ANN_DATE_PROMPT) {
    promptText = albumNotice + t('ann.date_prompt', 'en');
    kb = buildYesSkipKeyboard(t('ann.date_pick', 'en'), 'sub:ad:yes', t('ann.date_skip', 'en'), 'sub:ad:skip');
  } else if (res.nextState === SUBMISSION_STATES.CATEGORY) {
    const cats = await getCategories();
    kb = buildSubmissionCategoryKeyboard(cats);
    promptText = albumNotice + t('submit.step_club_auto_selected', 'en', { clubName: safeEscape(res.autoSelectedClub.name) });
  } else {
    kb = buildClubPickerKeyboard(verifiedClubs, isOwner(userId));
    promptText = albumNotice + t('submit.step_club_picker', 'en');
  }

  if (editQuery) {
    await safeEditQueryMessage(editQuery, promptText, kb);
  } else {
    await api.sendMessage({ chat_id: chatId, text: promptText, parse_mode: 'Markdown', reply_markup: kb });
  }
}

async function buildSingleEventKeyboard(ev, userId, postUrl) {
  const inlineRows = [];
  if (postUrl) {
    inlineRows.push([{ text: t('events.read_full_post_btn', 'en'), url: postUrl }]);
  }
  if (ev.status === 'approved') {
    const hasRem = await hasEventReminder(userId, ev.id);
    inlineRows.push([{
      text: t(hasRem ? 'events.notify_set_btn' : 'events.notify_me_btn', 'en'),
      callback_data: `rem:t:${ev.id}`,
    }]);
  }
  const rawEv = ev.raw_content || ev.rawContent || {};
  const isSubmitter = Number(rawEv.submitter_telegram_id) === Number(userId);
  if ((ev.status === 'approved' || ev.status === 'pending') && isSubmitter) {
    inlineRows.push([{ text: t('rep.edit_btn', 'en'), callback_data: `rep:edt:${ev.id}` }]);
  }
  if (ev.status === 'approved' && (await canPublishDirectly(userId))) {
    inlineRows.push([{ text: t('events.unpublish_btn', 'en'), callback_data: `adm:del_ask:${ev.id}` }]);
  }
  inlineRows.push([
    { text: t('btn.today', 'en'), callback_data: 'btn:today' },
    { text: t('common.main_menu', 'en'), callback_data: 'btn:main_menu' },
  ]);
  return { inline_keyboard: inlineRows };
}

async function getRoleMenuState(userId) {
  const userIsOwner = isOwner(userId);
  const userIsAdmin = await isAdmin(userId);
  const userIsOfficer = (await isVerifiedRep(userId)) || userIsOwner || userIsAdmin;

  let roleBadge = '';
  if (userIsOwner) {
    roleBadge = '👑 _Logged in as Bot Owner (Full Access)_';
  } else if (userIsAdmin) {
    roleBadge = '🛡️ _Logged in as Admin Moderator_';
  } else if (userIsOfficer) {
    roleBadge = '🏛️ _Logged in as Verified Organizer Representative_';
  }

  const kb = buildStartKeyboard({
    isOwner: userIsOwner,
    isAdmin: userIsAdmin,
    isOfficer: userIsOfficer,
  });

  return { userIsOwner, userIsAdmin, userIsOfficer, roleBadge, kb };
}

async function sendPendingQueue(chatId, { editQuery = null, doneKeyboard = null } = {}) {
  try {
    await cleanupExpiredSessions();
    await cleanupOldEvents();
  } catch (e) {}
  const pendingEvents = await getEvents({ status: 'pending' });
  if (pendingEvents.length === 0) {
    if (editQuery) {
      await safeEditQueryMessage(editQuery, '✅ No events currently pending approval.', doneKeyboard || MAIN_MENU_KB);
    } else {
      await api.sendMessage({ chat_id: chatId, text: '✅ No events currently pending approval.', reply_markup: MAIN_MENU_KB });
    }
    return;
  }
  const headerText = `📋 *Pending Approvals (${pendingEvents.length} events):*`;
  if (editQuery) {
    await safeEditQueryMessage(editQuery, headerText, doneKeyboard);
  } else {
    await api.sendMessage({ chat_id: chatId, text: headerText, parse_mode: 'Markdown' });
  }
  for (const ev of pendingEvents) {
    const card = formatSingleEvent(ev);
    const kb = buildAdminApprovalKeyboard(ev.id);
    await api.sendMessage({
      chat_id: chatId,
      text: card,
      parse_mode: 'HTML',
      link_preview_options: { is_disabled: true },
      reply_markup: kb,
    });
  }
}

function formatMySubmissionsText(mine) {
  if (!mine || mine.length === 0) {
    return t('mysubmissions.empty', 'en');
  }
  const statusMap = {
    pending: '⏳ Pending',
    approved: '✅ Approved',
    rejected: '❌ Rejected',
    cancelled: '🚫 Cancelled',
  };
  const lines = [t('mysubmissions.header', 'en', { count: mine.length })];
  mine.forEach((ev, idx) => {
    const badge = statusMap[ev.status] || escapeHtml(String(ev.status || ''));
    lines.push(`<b>#${idx + 1}</b> · ${escapeHtml(ev.title || 'Untitled')} — ${badge}`);
  });
  return lines.join('\n');
}

function buildMySubmissionsKeyboard(mine) {
  const rows = [];
  const editable = (mine || [])
    .map((ev, idx) => ({ ev, num: idx + 1 }))
    .filter(({ ev }) => ev.status === 'approved' || ev.status === 'pending')
    .slice(0, 8);

  for (let i = 0; i < editable.length; i += 4) {
    rows.push(
      editable.slice(i, i + 4).map(({ ev, num }) => ({
        text: `✏️ Edit #${num}`,
        callback_data: `rep:edt:${ev.id}`,
      }))
    );
  }
  rows.push([{ text: t('common.main_menu', 'en'), callback_data: 'btn:main_menu' }]);
  return { inline_keyboard: rows };
}

async function finalizeRejection(actorId, eventId, adminUser, reason = '', { cardChatId = null, cardMessageId = null, editQuery = null } = {}) {
  const rejected = await rejectEvent(actorId, eventId);
  const adminName = adminUser.first_name || adminUser.username || String(actorId);
  const summary = t('admin.rejected_card', 'en', {
    adminName: safeEscape(adminName),
    title: safeEscape(rejected.title),
    club: safeEscape(rejected.club_name || rejected.custom_club || 'Organizer'),
  });

  if (editQuery) {
    await safeEditQueryMessage(editQuery, summary);
  }
  if (cardChatId && cardMessageId) {
    try {
      await api.editMessageText({
        chat_id: cardChatId,
        message_id: cardMessageId,
        text: summary,
        parse_mode: 'Markdown',
      });
    } catch (e) {
      // Ignore if already edited or message unchanged
    }
  }

  const raw = rejected.raw_content || rejected.rawContent || {};
  if (raw.submitter_telegram_id) {
    try {
      const dmText = reason
        ? t('admin.submitter_rejected_with_reason_dm', 'en', { title: safeEscape(rejected.title), reason: safeEscape(reason) })
        : t('admin.submitter_rejected_dm', 'en', { title: safeEscape(rejected.title) });
      await api.sendMessage({
        chat_id: raw.submitter_telegram_id,
        text: dmText,
        parse_mode: 'Markdown',
      });
    } catch (e) {}
  }
  return rejected;
}

async function buildAdminsSummaryText() {
  const activeAdmins = await getActiveAdmins();
  const lines = [
    t('owner.all_admins_title', 'en'),
    `• 👑 Owner: \`${OWNER_ID}\``,
  ];
  if (activeAdmins.length === 0) {
    lines.push('\n_No additional moderators registered._');
  } else {
    for (const adm of activeAdmins) {
      const nameStr = adm.name ? ` (${safeEscape(adm.name)})` : '';
      lines.push(`• 🛡️ \`${adm.telegramId}\`${nameStr} — _${safeEscape(adm.permissionLevel || 'moderator')}_`);
    }
  }
  return lines.join('\n');
}

async function buildOfficersSummaryText() {
  const clubsList = await getClubs();
  const lines = [t('owner.all_officers_title', 'en'), '────────────────────────────'];
  for (const c of clubsList) {
    const officers = await getOfficersForClub(c.id);
    const offStr = officers.length > 0 ? officers.map((o) => `\`${o}\``).join(', ') : '_None_';
    const icon = c.categoryType === 'office' ? '🏢' : '🏛️';
    lines.push(`${icon} *${safeEscape(c.name)}* (ID: \`${c.id}\`)`);
    lines.push(`   Officers (${officers.length}): ${offStr}`);
  }
  return lines.join('\n');
}

// ---------------------------------------------------------------------------
// MESSAGE UPDATE ROUTER
// ---------------------------------------------------------------------------

export async function handleMessageUpdate(message, ctx) {
  if (!message) return;
  const chatId = message.chat.id;
  const user = message.from;
  const userId = user?.id;
  const text = (message.text || '').trim();

  // 1. Diagnostic / Identity Commands
  if (text === '/whoami') {
    const userIsOwner = isOwner(userId);
    const userIsAdmin = isAdmin(userId);
    const repClubs = await getClubsForOfficer(userId);
    const isRep = repClubs && repClubs.length > 0;

    let role = '👤 Student / Campus Member';
    let permissions = 'Browse events (/today, /week, /events)';
    let clubsStr = '';

    if (userIsOwner) {
      role = '👑 Bot Owner (Full Access)';
      permissions = 'Full system control, direct publishing & officer management';
    } else if (userIsAdmin) {
      role = '🛡️ Review Admin';
      permissions = 'Event approval, editing & broadcast publishing';
    } else if (isRep) {
      role = '🏛️ Verified Club Representative';
      const canDirect = await canPublishDirectly(userId);
      permissions = canDirect ? 'Direct event publishing (approved club)' : 'Submit events for admin approval';
      clubsStr = repClubs.map(c => c.name).join(', ');
    }

    const reply = t('command.whoami', 'en', {
      userId: userId || 'unknown',
      username: user?.username || '',
      role,
      permissions,
      clubs: clubsStr,
    });
    await api.sendMessage({ chat_id: chatId, text: reply, parse_mode: 'Markdown' });
    return;
  }

  if (text === '/chatid') {
    const reply = t('command.chatid', 'en', {
      chatId,
      chatType: message.chat.type,
      chatTitle: message.chat.title || '',
    });
    await api.sendMessage({ chat_id: chatId, text: reply, parse_mode: 'Markdown' });
    return;
  }

  // 2. Cancel Command (Works from ANY state)
  if (text === '/cancel') {
    await clearSession(userId);
    const { kb } = await getRoleMenuState(userId);
    await api.sendMessage({
      chat_id: chatId,
      text: t('common.cancelled', 'en'),
      reply_markup: kb,
    });
    return;
  }

  // 3. Setup Command (Owner only)
  if (text === '/setup') {
    if (!isConfigured(OWNER_ID)) {
      await api.sendMessage({ chat_id: chatId, text: t('config.owner_not_configured', 'en') });
      return;
    }
    if (!isOwner(userId)) {
      await api.sendMessage({ chat_id: chatId, text: t('common.access_denied', 'en') });
      return;
    }

    await syncDefaultCommands(api, isConfigured(ADMIN_GROUP_ID) ? ADMIN_GROUP_ID : null);
    await syncCommandsForUserId(OWNER_ID);

    const activeAdmins = await getActiveAdmins();
    const seenIds = new Set([Number(OWNER_ID)]);
    for (const adm of activeAdmins) {
      if (!seenIds.has(Number(adm.telegramId))) {
        seenIds.add(Number(adm.telegramId));
        await syncCommandsForUserId(adm.telegramId);
      }
    }
    const allClubs = await getClubs();
    for (const c of allClubs) {
      const offs = await getOfficersForClub(c.id);
      for (const offId of offs) {
        if (!seenIds.has(Number(offId))) {
          seenIds.add(Number(offId));
          await syncCommandsForUserId(offId);
        }
      }
    }

    await api.sendMessage({ chat_id: chatId, text: t('command.setup_success', 'en'), reply_markup: MAIN_MENU_KB });
    return;
  }

  // 4. Seed Command (Owner only)
  if (text === '/seed') {
    if (!isConfigured(OWNER_ID)) {
      await api.sendMessage({ chat_id: chatId, text: t('config.owner_not_configured', 'en') });
      return;
    }
    if (!isOwner(userId)) {
      await api.sendMessage({ chat_id: chatId, text: t('common.access_denied', 'en') });
      return;
    }

    const logs = await runSeed(userId);
    const logText = logs.length > 0 ? logs.join('\n') : 'All categories, clubs, and events already exist.';
    await api.sendMessage({
      chat_id: chatId,
      text: `🌱 *Development Seed Data Completed:*\n\n\`\`\`\n${logText}\n\`\`\``,
      parse_mode: 'Markdown',
      reply_markup: buildOwnerDoneKeyboard(),
    });
    return;
  }

  // 5. Start & Help Commands
  if (text === '/help') {
    const { userIsOwner, userIsOfficer, kb } = await getRoleMenuState(userId);
    const officerLines = userIsOfficer ? t('start.officer_command_line', 'en') : '';
    const ownerLines = userIsOwner ? t('start.owner_commands', 'en') : '';
    const guideText = t('help.guide', 'en', { officerLines, ownerLines });
    await api.sendMessage({ chat_id: chatId, text: guideText, parse_mode: 'Markdown', reply_markup: kb });
    return;
  }

  if (text.startsWith('/start')) {
    await clearSession(userId);
    const startParts = text.split(/\s+/);
    if (startParts[1] && (startParts[1].startsWith('rem_') || startParts[1].startsWith('ev_'))) {
      const targetEvId = parseInt(startParts[1].replace(/^(rem_|ev_)/, ''), 10);
      if (targetEvId) {
        const ev = await getEventById(targetEvId);
        if (ev && ev.status === 'approved') {
          const card = formatSingleEvent(ev);
          const linkOpts = await resolveChannelLinkOpts(api);
          const postUrl = buildChannelPostUrl(ev, linkOpts);
          const kb = await buildSingleEventKeyboard(ev, userId, postUrl);
          await api.sendMessage({
            chat_id: chatId,
            text: card,
            parse_mode: 'HTML',
            link_preview_options: { is_disabled: true },
            reply_markup: kb,
          });
          return;
        }
      }
    }

    const { roleBadge, kb } = await getRoleMenuState(userId);

    if (message.chat?.type === 'private') {
      await syncCommandsForUserId(userId);
    }

    const welcome = t('start.welcome', 'en', {
      name: user?.first_name || 'Student',
      roleBadge,
    });
    await api.sendMessage({ chat_id: chatId, text: welcome, parse_mode: 'Markdown', reply_markup: kb });
    return;
  }

  if (text === '/digest') {
    const sub = await getSubscriber(userId);
    const settingsText = t('digest.settings_text', 'en', {
      dailyOn: Boolean(sub?.dailyDigest),
      weeklyOn: Boolean(sub?.weeklyDigest),
    });
    await api.sendMessage({
      chat_id: chatId,
      text: settingsText,
      parse_mode: 'Markdown',
      reply_markup: buildDigestSettingsKeyboard(sub || {}),
    });
    return;
  }

  // 6. Today Command
  if (text === '/today') {
    const todayEvents = await getEvents({ status: 'approved', range: 'today' });
    const linkOpts = await resolveCompactLinkOpts(api);
    const { text: formatted, totalPages, pageEvents, startIdx } = formatTodayEvents(todayEvents, 1, 20, 'en', nowSec(), linkOpts);
    const kb = buildPaginationKeyboard({
      currentPage: 1,
      totalPages,
      prefix: 'p:today',
      showMainMenu: true,
      events: pageEvents,
      startIdx,
    });
    await api.sendMessage({
      chat_id: chatId,
      text: formatted,
      parse_mode: 'HTML',
      link_preview_options: { is_disabled: true },
      reply_markup: kb || undefined,
    });
    return;
  }

  // 7. Week Command
  if (text === '/week') {
    const weekEvents = await getEvents({ status: 'approved', range: 'week' });
    const linkOpts = await resolveCompactLinkOpts(api);
    const { text: formatted, totalPages, pageEvents, startIdx } = formatWeekEvents(weekEvents, 1, 25, 'en', nowSec(), linkOpts);
    const kb = buildPaginationKeyboard({
      currentPage: 1,
      totalPages,
      prefix: 'p:week',
      showMainMenu: true,
      events: pageEvents,
      startIdx,
    });
    await api.sendMessage({
      chat_id: chatId,
      text: formatted,
      parse_mode: 'HTML',
      link_preview_options: { is_disabled: true },
      reply_markup: kb || undefined,
    });
    return;
  }

  // 7b. Online Events Command
  if (text === '/online') {
    const onlineEvents = await getEvents({ status: 'approved', range: 'online' });
    const linkOpts = await resolveChannelLinkOpts(api);
    const { text: formatted, totalPages, pageEvents, startIdx } = formatOnlineEvents(onlineEvents, 1, 5, 'en', nowSec(), linkOpts);
    const kb = buildPaginationKeyboard({
      currentPage: 1,
      totalPages,
      prefix: 'p:online',
      showMainMenu: true,
      events: pageEvents,
      startIdx,
    });
    await api.sendMessage({
      chat_id: chatId,
      text: formatted,
      parse_mode: 'HTML',
      link_preview_options: { is_disabled: true },
      reply_markup: kb || undefined,
    });
    return;
  }

  // 7c. Deadlines Command
  if (text === '/deadlines') {
    const deadlineEvents = await getEvents({ status: 'approved', range: 'deadlines' });
    const linkOpts = await resolveChannelLinkOpts(api);
    const { text: formatted, totalPages, pageEvents, startIdx } = formatDeadlineEvents(deadlineEvents, 1, 5, 'en', nowSec(), linkOpts);
    const kb = buildPaginationKeyboard({
      currentPage: 1,
      totalPages,
      prefix: 'p:deadlines',
      showMainMenu: true,
      events: pageEvents,
      startIdx,
    });
    await api.sendMessage({
      chat_id: chatId,
      text: formatted,
      parse_mode: 'HTML',
      link_preview_options: { is_disabled: true },
      reply_markup: kb || undefined,
    });
    return;
  }

  // 7d. Opportunities Command
  if (text === '/opportunities') {
    const categoriesList = await getCategories();
    const kb = buildOpportunityCategoryKeyboard(categoriesList);
    const oppEvents = await getEvents({ status: 'approved', range: 'opportunities' });
    const linkOpts = await resolveChannelLinkOpts(api);
    const { text: formatted } = formatOpportunityEvents('', oppEvents, 1, 5, 'en', nowSec(), linkOpts);
    await api.sendMessage({
      chat_id: chatId,
      text: formatted,
      parse_mode: 'HTML',
      link_preview_options: { is_disabled: true },
      reply_markup: kb,
    });
    return;
  }

  // 7e. Announcements Command
  if (text === '/announcements') {
    const annEvents = await getEvents({ status: 'approved', range: 'announcements' });
    const linkOpts = await resolveChannelLinkOpts(api);
    const { text: formatted, totalPages, pageEvents, startIdx } = formatAnnouncementEvents(annEvents, 1, 5, 'en', nowSec(), linkOpts);
    const kb = buildPaginationKeyboard({
      currentPage: 1,
      totalPages,
      prefix: 'p:ann',
      showMainMenu: true,
      events: pageEvents,
      startIdx,
    });
    await api.sendMessage({
      chat_id: chatId,
      text: formatted,
      parse_mode: 'HTML',
      link_preview_options: { is_disabled: true },
      reply_markup: kb || undefined,
    });
    return;
  }

  // 8. Events Command (/events or /events <category>) & Search
  if (text === '/search' || text.startsWith('/search ')) {
    const qText = text.slice(7).trim();
    if (!qText) {
      await setSession(userId, USER_STATES.SEARCH_INPUT, {});
      await api.sendMessage({
        chat_id: chatId,
        text: t('search.prompt', 'en'),
        parse_mode: 'Markdown',
        reply_markup: MAIN_MENU_KB,
      });
      return;
    }
    const results = await searchEvents(qText);
    const linkOpts = await resolveChannelLinkOpts(api);
    const { text: formatted, totalPages, pageEvents, startIdx } = formatSearchEvents(qText, results, 1, 5, 'en', nowSec(), linkOpts);
    const kb = buildPaginationKeyboard({
      currentPage: 1,
      totalPages,
      prefix: `p:srch:${encodeURIComponent(qText).slice(0, 40)}`,
      showMainMenu: true,
      events: pageEvents,
      startIdx,
    });
    await api.sendMessage({
      chat_id: chatId,
      text: formatted,
      parse_mode: 'HTML',
      link_preview_options: { is_disabled: true },
      reply_markup: kb || MAIN_MENU_KB,
    });
    return;
  }

  if (text.startsWith('/events')) {
    const parts = text.split(/\s+/);
    if (parts.length > 1) {
      const catQuery = parts.slice(1).join(' ');
      const catEvents = await getEvents({ status: 'approved', categoryName: catQuery });
      const linkOpts = await resolveChannelLinkOpts(api);
      const { text: formatted, totalPages, pageEvents, startIdx } = formatCategoryEvents(catQuery, catEvents, 1, 5, 'en', nowSec(), linkOpts);
      const kb = buildPaginationKeyboard({
        currentPage: 1,
        totalPages,
        prefix: `p:cat:${catQuery}`,
        backCallback: 'btn:categories',
        showMainMenu: true,
        events: pageEvents,
        startIdx,
      });
      await api.sendMessage({
        chat_id: chatId,
        text: formatted,
        parse_mode: 'HTML',
        link_preview_options: { is_disabled: true },
        reply_markup: kb || undefined,
      });
      return;
    }

    const categoriesList = await getCategories();
    const kb = buildCategoriesKeyboard(categoriesList);
    await api.sendMessage({
      chat_id: chatId,
      text: t('events.category_picker_prompt', 'en'),
      parse_mode: 'Markdown',
      reply_markup: kb,
    });
    return;
  }

  // 9. Submit Command
  if (text === '/mysubmissions') {
    const allowed = await canSubmit(userId);
    if (!allowed) {
      await api.sendMessage({ chat_id: chatId, text: t('submit.access_restricted', 'en'), reply_markup: MAIN_MENU_KB });
      return;
    }
    const mine = await getEventsBySubmitter(userId);
    await api.sendMessage({
      chat_id: chatId,
      text: formatMySubmissionsText(mine),
      parse_mode: 'HTML',
      reply_markup: buildMySubmissionsKeyboard(mine),
    });
    return;
  }

  if (text === '/submit') {
    const allowed = await canSubmit(userId);
    if (!allowed) {
      await api.sendMessage({
        chat_id: chatId,
        text: t('submit.access_restricted', 'en'),
        parse_mode: 'Markdown',
        reply_markup: MAIN_MENU_KB,
      });
      return;
    }

    const verifiedClubs = await getClubsForOfficer(userId);
    const directPublish = await canPublishDirectly(userId);

    await setSession(userId, SUBMISSION_STATES.PROGRAM_TYPE, {
      verified_clubs: verifiedClubs,
      is_direct_publish: directPublish,
    });

    await api.sendMessage({
      chat_id: chatId,
      text: t('ptype.prompt', 'en'),
      parse_mode: 'Markdown',
      reply_markup: buildProgramTypeKeyboard(),
    });
    return;
  }

  // 10. Owner Direct Commands
  if (text === '/owner') {
    if (!isConfigured(OWNER_ID)) {
      await api.sendMessage({ chat_id: chatId, text: t('config.owner_not_configured', 'en') });
      return;
    }
    if (!isOwner(userId)) {
      await api.sendMessage({ chat_id: chatId, text: t('common.access_denied', 'en') });
      return;
    }
    await api.sendMessage({
      chat_id: chatId,
      text: t('owner.panel_title', 'en'),
      parse_mode: 'Markdown',
      reply_markup: buildOwnerPanelKeyboard(),
    });
    return;
  }

  if (text === '/add_admin') {
    if (!isConfigured(OWNER_ID)) {
      await api.sendMessage({ chat_id: chatId, text: t('config.owner_not_configured', 'en') });
      return;
    }
    if (!isOwner(userId)) {
      await api.sendMessage({ chat_id: chatId, text: t('common.access_denied', 'en') });
      return;
    }
    await setSession(userId, OWNER_STATES.ADD_ADMIN_INPUT, {});
    await api.sendMessage({
      chat_id: chatId,
      text: t('owner.add_admin_prompt', 'en'),
      parse_mode: 'Markdown',
      reply_markup: buildOwnerCancelKeyboard(),
    });
    return;
  }

  if (text === '/remove_admin') {
    if (!isConfigured(OWNER_ID)) {
      await api.sendMessage({ chat_id: chatId, text: t('config.owner_not_configured', 'en') });
      return;
    }
    if (!isOwner(userId)) {
      await api.sendMessage({ chat_id: chatId, text: t('common.access_denied', 'en') });
      return;
    }
    const activeAdmins = await getActiveAdmins();
    if (activeAdmins.length === 0) {
      await api.sendMessage({ chat_id: chatId, text: t('owner.no_admins', 'en') });
      return;
    }
    await setSession(userId, OWNER_STATES.RM_ADMIN_INPUT, {});
    const kb = buildOwnerAdminsListKeyboard(activeAdmins);
    await api.sendMessage({
      chat_id: chatId,
      text: t('owner.remove_admin_prompt', 'en', { count: activeAdmins.length }),
      parse_mode: 'Markdown',
      reply_markup: kb,
    });
    return;
  }

  if (text === '/admins') {
    if (!isConfigured(OWNER_ID)) {
      await api.sendMessage({ chat_id: chatId, text: t('config.owner_not_configured', 'en') });
      return;
    }
    if (!isOwner(userId)) {
      await api.sendMessage({ chat_id: chatId, text: t('common.access_denied', 'en') });
      return;
    }
    const summaryText = await buildAdminsSummaryText();
    await api.sendMessage({ chat_id: chatId, text: summaryText, parse_mode: 'Markdown', reply_markup: buildOwnerDoneKeyboard() });
    return;
  }

  if (text === '/add_club_admin') {
    if (!isConfigured(OWNER_ID)) {
      await api.sendMessage({ chat_id: chatId, text: t('config.owner_not_configured', 'en') });
      return;
    }
    if (!isOwner(userId)) {
      await api.sendMessage({ chat_id: chatId, text: t('common.access_denied', 'en') });
      return;
    }
    const clubsList = await getClubs();
    if (clubsList.length === 0) {
      await api.sendMessage({ chat_id: chatId, text: t('owner.no_clubs', 'en') });
      return;
    }
    const kb = buildOwnerClubPickerKeyboard(clubsList, 'add');
    await api.sendMessage({
      chat_id: chatId,
      text: t('owner.add_admin_step1', 'en'),
      parse_mode: 'Markdown',
      reply_markup: kb,
    });
    return;
  }

  if (text === '/remove_club_admin') {
    if (!isConfigured(OWNER_ID)) {
      await api.sendMessage({ chat_id: chatId, text: t('config.owner_not_configured', 'en') });
      return;
    }
    if (!isOwner(userId)) {
      await api.sendMessage({ chat_id: chatId, text: t('common.access_denied', 'en') });
      return;
    }
    const clubsList = await getClubs();
    if (clubsList.length === 0) {
      await api.sendMessage({ chat_id: chatId, text: t('owner.no_clubs', 'en') });
      return;
    }
    const kb = buildOwnerClubPickerKeyboard(clubsList, 'rm');
    await api.sendMessage({
      chat_id: chatId,
      text: t('owner.remove_admin_step1', 'en'),
      parse_mode: 'Markdown',
      reply_markup: kb,
    });
    return;
  }

  if (text === '/add_club') {
    if (!isConfigured(OWNER_ID)) {
      await api.sendMessage({ chat_id: chatId, text: t('config.owner_not_configured', 'en') });
      return;
    }
    if (!isOwner(userId)) {
      await api.sendMessage({ chat_id: chatId, text: t('common.access_denied', 'en') });
      return;
    }
    await setSession(userId, OWNER_STATES.CREATE_CLUB_NAME, {});
    await api.sendMessage({
      chat_id: chatId,
      text: t('owner.register_club_step1', 'en'),
      parse_mode: 'Markdown',
      reply_markup: buildOwnerCancelKeyboard(),
    });
    return;
  }

  if (text === '/officers') {
    if (!isConfigured(OWNER_ID)) {
      await api.sendMessage({ chat_id: chatId, text: t('config.owner_not_configured', 'en') });
      return;
    }
    if (!isOwner(userId)) {
      await api.sendMessage({ chat_id: chatId, text: t('common.access_denied', 'en') });
      return;
    }
    const summaryText = await buildOfficersSummaryText();
    await api.sendMessage({
      chat_id: chatId,
      text: summaryText,
      parse_mode: 'Markdown',
    });
    return;
  }

  if (text === '/pending') {
    const adminAllowed = await canPublishDirectly(userId);
    if (!adminAllowed) {
      await api.sendMessage({ chat_id: chatId, text: t('common.access_denied', 'en') });
      return;
    }
    await sendPendingQueue(chatId);
    return;
  }

  // 11. Check Active Session State
  const isPrivateChat = message.chat?.type === 'private';
  const session = await getSession(userId);

  if (session && (isPrivateChat || session.state === ADMIN_STATES.EDIT_INPUT || session.state === ADMIN_STATES.REJECT_REASON)) {
    const state = session.state;
    const data = session.data || {};

    // Collect subsequent items of a multi-photo/video album arriving concurrently after item #1
    if (
      message.media_group_id &&
      data.media_group_id &&
      String(message.media_group_id) === String(data.media_group_id) &&
      state !== SUBMISSION_STATES.CONTENT
    ) {
      const extraRaw = extractRawContent(message, user);
      const existingIds = data.raw_content?.file_ids || [];
      const newIds = (extraRaw.file_ids || []).filter((id) => !existingIds.includes(id));
      if (newIds.length > 0 && existingIds.length < 10) {
        const mergedDraft = {
          ...data,
          raw_content: {
            ...(data.raw_content || {}),
            file_ids: [...existingIds, ...newIds].slice(0, 10),
          },
        };
        await setSession(userId, state, mergedDraft);
      }
      return;
    }

    // Album deduplication: If incoming message has a media_group_id matching an already captured media_group_id in this session,
    // ignore it safely so subsequent photos of an album do not corrupt session or fail title input.
    if (message.media_group_id && data.media_group_id && String(message.media_group_id) === String(data.media_group_id)) {
      return;
    }

    if (state === USER_STATES.SEARCH_INPUT) {
      const qText = (message.text || '').trim();
      await clearSession(userId);
      if (!qText) {
        await api.sendMessage({ chat_id: chatId, text: t('search.prompt', 'en'), parse_mode: 'Markdown', reply_markup: MAIN_MENU_KB });
        return;
      }
      const results = await searchEvents(qText);
      const linkOpts = await resolveChannelLinkOpts(api);
      const { text: formatted, totalPages, pageEvents, startIdx } = formatSearchEvents(qText, results, 1, 5, 'en', nowSec(), linkOpts);
      const kb = buildPaginationKeyboard({
        currentPage: 1,
        totalPages,
        prefix: `p:srch:${encodeURIComponent(qText).slice(0, 40)}`,
        showMainMenu: true,
        events: pageEvents,
        startIdx,
      });
      await api.sendMessage({
        chat_id: chatId,
        text: formatted,
        parse_mode: 'HTML',
        link_preview_options: { is_disabled: true },
        reply_markup: kb || MAIN_MENU_KB,
      });
      return;
    }

    if (state === OWNER_STATES.RENAME_CLUB_INPUT) {
      const newName = (message.text || '').trim();
      try {
        const updated = await renameClub(userId, data.club_id, newName);
        await clearSession(userId);
        await api.sendMessage({
          chat_id: chatId,
          text: t('owner.org_renamed_success', 'en', { name: safeEscape(updated.name) }),
          parse_mode: 'Markdown',
          reply_markup: buildOwnerDoneKeyboard(),
        });
      } catch (err) {
        await api.sendMessage({ chat_id: chatId, text: formatUserError(err), reply_markup: buildOwnerCancelKeyboard() });
      }
      return;
    }

    // OWNER FLOWS
    if (state === OWNER_STATES.ADD_OFFICER_INPUT) {
      const { id: targetId, name: targetName, error } = extractTelegramIdFromMessage(message);
      if (error) {
        await api.sendMessage({ chat_id: chatId, text: error, parse_mode: 'Markdown' });
        return;
      }
      try {
        const { club, officers } = await addOfficer(userId, data.club_id, targetId);
        await clearSession(userId);
        await syncCommandsForUserId(targetId);
        const officersListStr = officers.map((o) => `\`${o}\``).join(', ');
        const reply = t('owner.officer_added_success', 'en', {
          clubName: safeEscape(club.name),
          officerId: targetId,
          officerDisplay: safeEscape(targetName),
          count: officers.length,
          officersList: officersListStr,
        });
        await api.sendMessage({ chat_id: chatId, text: reply, parse_mode: 'Markdown', reply_markup: buildOwnerDoneKeyboard() });
      } catch (err) {
        await api.sendMessage({ chat_id: chatId, text: formatUserError(err) });
      }
      return;
    }

    if (state === OWNER_STATES.RM_OFFICER_INPUT) {
      const { id: targetId, error } = extractTelegramIdFromMessage(message);
      if (error) {
        await api.sendMessage({ chat_id: chatId, text: error, parse_mode: 'Markdown' });
        return;
      }
      try {
        const { club, officers } = await removeOfficer(userId, data.club_id, targetId);
        await clearSession(userId);
        await syncCommandsForUserId(targetId);
        const officersListStr = officers.length > 0 ? officers.map((o) => `\`${o}\``).join(', ') : '_None_';
        const reply = t('owner.officer_removed_success', 'en', {
          clubName: safeEscape(club.name),
          officerId: targetId,
          count: officers.length,
          officersList: officersListStr,
        });
        await api.sendMessage({ chat_id: chatId, text: reply, parse_mode: 'Markdown', reply_markup: buildOwnerDoneKeyboard() });
      } catch (err) {
        await api.sendMessage({ chat_id: chatId, text: formatUserError(err) });
      }
      return;
    }

    if (state === OWNER_STATES.ADD_ADMIN_INPUT) {
      const { id: targetId, name: targetName, error } = extractTelegramIdFromMessage(message);
      if (error) {
        await api.sendMessage({ chat_id: chatId, text: error, parse_mode: 'Markdown' });
        return;
      }
      try {
        const cleanName = targetName && !targetName.startsWith('ID `') ? targetName : '';
        await addAdmin(userId, targetId, cleanName, 'moderator');
        await clearSession(userId);
        await syncCommandsForUserId(targetId);
        const activeAdmins = await getActiveAdmins();
        const reply = t('owner.admin_added_success', 'en', {
          adminId: targetId,
          adminDisplay: safeEscape(targetName || String(targetId)),
          count: activeAdmins.length,
        });
        await api.sendMessage({ chat_id: chatId, text: reply, parse_mode: 'Markdown', reply_markup: buildOwnerDoneKeyboard() });
      } catch (err) {
        await api.sendMessage({ chat_id: chatId, text: formatUserError(err) });
      }
      return;
    }

    if (state === OWNER_STATES.RM_ADMIN_INPUT) {
      const { id: targetId, error } = extractTelegramIdFromMessage(message);
      if (error) {
        await api.sendMessage({ chat_id: chatId, text: error, parse_mode: 'Markdown' });
        return;
      }
      try {
        await removeAdmin(userId, targetId);
        await clearSession(userId);
        await syncCommandsForUserId(targetId);
        const activeAdmins = await getActiveAdmins();
        const reply = t('owner.admin_removed_success', 'en', {
          adminId: targetId,
          count: activeAdmins.length,
        });
        await api.sendMessage({ chat_id: chatId, text: reply, parse_mode: 'Markdown', reply_markup: buildOwnerDoneKeyboard() });
      } catch (err) {
        await api.sendMessage({ chat_id: chatId, text: formatUserError(err) });
      }
      return;
    }

    if (state === OWNER_STATES.CREATE_CLUB_NAME) {
      const clubName = (message.text || '').trim();
      if (!clubName) {
        await api.sendMessage({ chat_id: chatId, text: 'Please enter a valid organizer name:' });
        return;
      }
      if (clubName.length > 200) {
        await api.sendMessage({ chat_id: chatId, text: t('owner.club_name_too_long', 'en') });
        return;
      }
      await setSession(userId, OWNER_STATES.CREATE_ORG_TYPE, { name: clubName });
      await api.sendMessage({
        chat_id: chatId,
        text: t('owner.register_org_type_step', 'en', { clubName: safeEscape(clubName) }),
        parse_mode: 'Markdown',
        reply_markup: buildOrgTypeKeyboard(),
      });
      return;
    }

    if (state === OWNER_STATES.CREATE_CLUB_GENRE) {
      const genre = (message.text || 'General').trim();
      const finalCategoryType = data.orgType === 'office' ? 'office' : genre;
      try {
        const created = await createClub(userId, { name: data.name, categoryType: finalCategoryType });
        await clearSession(userId);
        const reply = t('owner.club_registered_success', 'en', {
          clubName: safeEscape(created.name),
          genre: safeEscape(created.categoryType),
          clubId: created.id,
        });
        await api.sendMessage({ chat_id: chatId, text: reply, parse_mode: 'Markdown', reply_markup: buildOwnerDoneKeyboard() });
      } catch (err) {
        await api.sendMessage({ chat_id: chatId, text: formatUserError(err) });
      }
      return;
    }

    if (state === ADMIN_STATES.REJECT_REASON) {
      const reason = (message.text || '').trim();
      try {
        await finalizeRejection(userId, data.event_id, user, reason, {
          cardChatId: data.card_chat_id,
          cardMessageId: data.card_message_id,
        });
        await clearSession(userId);
        await api.sendMessage({ chat_id: chatId, text: '❌ Submission rejected and submitter notified.' });
      } catch (err) {
        await clearSession(userId);
        await api.sendMessage({ chat_id: chatId, text: formatUserError(err) });
      }
      return;
    }

    // REP EDIT REQUEST FLOW (sends to Admin Group for approval)
    if (state === REP_STATES.EDIT_INPUT) {
      const field = data.field;
      const eventId = data.event_id;
      const inputVal = (message.text || '').trim();
      const updates = {};
      let changeSummary = '';

      const repCancelKb = { inline_keyboard: [[{ text: t('common.cancel', 'en'), callback_data: `rep:ef:x:${eventId}` }]] };

      if (field === 'title') {
        if (!inputVal || inputVal.length > 100) {
          await api.sendMessage({ chat_id: chatId, text: t('submit.title_too_long', 'en'), reply_markup: repCancelKb });
          return;
        }
        updates.title = inputVal;
        changeSummary = `• *Title:* ${safeEscape(inputVal)}`;
      } else if (field === 'location') {
        if (!inputVal) {
          await api.sendMessage({ chat_id: chatId, text: t('submit.location_empty', 'en'), reply_markup: repCancelKb });
          return;
        }
        updates.location = inputVal;
        changeSummary = `• *Location:* ${safeEscape(inputVal)}`;
      } else if (field === 'date') {
        try {
          updates.startDatetime = parseEventDateTimeInput(inputVal);
          changeSummary = `• *Date/Time:* ${formatPreviewDateTime(updates.startDatetime)}`;
        } catch (e) {
          await api.sendMessage({ chat_id: chatId, text: t('submit.datetime_invalid', 'en'), parse_mode: 'Markdown', reply_markup: repCancelKb });
          return;
        }
      } else if (field === 'link') {
        if (inputVal.toLowerCase() === 'none' || inputVal.toLowerCase() === 'remove') {
          updates.linkUrl = null;
          updates.linkKind = null;
          changeSummary = '• *Link:* _Removed_';
        } else {
          const check = validateHttpUrl(inputVal);
          if (!check.valid) {
            await api.sendMessage({ chat_id: chatId, text: t('link.invalid', 'en'), parse_mode: 'Markdown', reply_markup: repCancelKb });
            return;
          }
          updates.linkUrl = check.url;
          changeSummary = `• *Link:* ${check.url}`;
        }
      } else if (field === 'deadline') {
        if (inputVal.toLowerCase() === 'none' || inputVal.toLowerCase() === 'remove') {
          updates.deadlineDatetime = null;
          changeSummary = '• *Deadline:* _Removed_';
        } else {
          try {
            updates.deadlineDatetime = parseEventDateTimeInput(inputVal);
            changeSummary = `• *Deadline:* ${formatPreviewDateTime(updates.deadlineDatetime)}`;
          } catch (e) {
            await api.sendMessage({ chat_id: chatId, text: t('submit.datetime_invalid', 'en'), parse_mode: 'Markdown', reply_markup: repCancelKb });
            return;
          }
        }
      }

      try {
        const updatedEv = await requestRepEdit(userId, eventId, updates);
        await clearSession(userId);

        if (isConfigured(ADMIN_GROUP_ID)) {
          const repName = user?.first_name || user?.username || `ID ${userId}`;
          const cardText = t('admin.rep_edit_card', 'en', {
            repName: safeEscape(repName),
            title: safeEscape(updatedEv.title),
            club: safeEscape(updatedEv.club_name || updatedEv.custom_club || 'Organizer'),
            changes: changeSummary,
          });
          await api.sendMessage({
            chat_id: ADMIN_GROUP_ID,
            text: cardText,
            parse_mode: 'Markdown',
            reply_markup: buildAdminRepEditApprovalKeyboard(updatedEv.id),
          });
        }

        await api.sendMessage({
          chat_id: chatId,
          text: t('rep.edit_submitted_dm', 'en', { title: safeEscape(updatedEv.title) }),
          parse_mode: 'Markdown',
          reply_markup: MAIN_MENU_KB,
        });
      } catch (err) {
        await clearSession(userId);
        await api.sendMessage({ chat_id: chatId, text: formatUserError(err), reply_markup: MAIN_MENU_KB });
      }
      return;
    }

    // ADMIN EDIT IN-PLACE FLOW
    if (state === ADMIN_STATES.EDIT_INPUT) {
      const field = data.field;
      const eventId = data.event_id;
      const inputVal = (message.text || '').trim();
      const updates = {};

      const admCancelKb = { inline_keyboard: [[{ text: t('common.cancel', 'en'), callback_data: `adm:ef:x:${eventId}` }]] };

      if (field === 'title') updates.title = inputVal;
      else if (field === 'location') updates.location = inputVal;
      else if (field === 'category') {
        if (!inputVal || inputVal.length > 50) {
          await api.sendMessage({ chat_id: chatId, text: t('submit.custom_category_too_long', 'en'), reply_markup: admCancelKb });
          return;
        }
        updates.customCategory = inputVal;
        updates.categoryId = null;
        updates.isCustomCategory = true;
      } else if (field === 'club') {
        if (!inputVal || inputVal.length > 50) {
          await api.sendMessage({ chat_id: chatId, text: t('submit.custom_club_too_long', 'en'), reply_markup: admCancelKb });
          return;
        }
        updates.customClub = inputVal;
        updates.clubId = null;
        updates.isCustomClub = true;
      } else if (field === 'link') {
        if (inputVal.toLowerCase() === 'none' || inputVal.toLowerCase() === 'remove') {
          updates.linkUrl = null;
          updates.linkKind = null;
        } else {
          const check = validateHttpUrl(inputVal);
          if (!check.valid) {
            await api.sendMessage({ chat_id: chatId, text: t('link.invalid', 'en'), parse_mode: 'Markdown', reply_markup: admCancelKb });
            return;
          }
          updates.linkUrl = check.url;
        }
      } else if (field === 'deadline') {
        if (inputVal.toLowerCase() === 'none' || inputVal.toLowerCase() === 'remove') {
          updates.deadlineDatetime = null;
        } else {
          try {
            updates.deadlineDatetime = parseEventDateTimeInput(inputVal);
          } catch (e) {
            await api.sendMessage({ chat_id: chatId, text: t('submit.datetime_invalid', 'en'), parse_mode: 'Markdown', reply_markup: admCancelKb });
            return;
          }
        }
      } else if (field === 'date') {
        try {
          updates.startDatetime = parseEventDateTimeInput(inputVal);
        } catch (e) {
          await api.sendMessage({ chat_id: chatId, text: t('submit.datetime_invalid', 'en'), parse_mode: 'Markdown', reply_markup: admCancelKb });
          return;
        }
      }

      try {
        const updatedEvent = await updateEventFields(userId, eventId, updates);
        await clearSession(userId);

        // Edit channel message in place if already published
        if (updatedEvent.channelMessageId && CHANNEL_ID) {
          const raw = updatedEvent.raw_content || updatedEvent.rawContent || {};
          await updateChannelMessageInPlace({
            api,
            event: updatedEvent,
            channelId: CHANNEL_ID,
            messageId: updatedEvent.channelMessageId,
            extraMessageId: raw.channel_extra_message_id,
          });
        }
        try { await notifyEventWatchers({ api, event: updatedEvent, kind: 'updated' }); } catch (e) {}

        await api.sendMessage({
          chat_id: chatId,
          text: t('admin.edit_updated_success', 'en', { fieldName: field }),
          parse_mode: 'Markdown',
          reply_markup: MAIN_MENU_KB,
        });
      } catch (err) {
        await api.sendMessage({ chat_id: chatId, text: formatUserError(err), reply_markup: MAIN_MENU_KB });
      }
      return;
    }

    // SUBMISSION FLOWS
    if (state === SUBMISSION_STATES.CONTENT) {
      const raw = extractRawContent(message, user);
      const isAlbum = Boolean(message.media_group_id);
      const updatedDraft = {
        ...data,
        raw_content: raw,
        media_group_id: isAlbum ? String(message.media_group_id) : null,
      };
      await advanceAfterContentStep(userId, updatedDraft, { isAlbum, chatId });
      return;
    }

    if (state === SUBMISSION_STATES.TITLE) {
      const res = processTitleInput(data, message.text);
      if (res.error) {
        await api.sendMessage({ chat_id: chatId, text: res.error });
        return;
      }
      await setSession(userId, res.nextState, res.draft);

      if (res.nextState === SUBMISSION_STATES.CONFIRM) {
        await showSubmissionPreview(res.draft, { chatId });
      } else {
        const skipCancelKb = {
          inline_keyboard: [
            [{ text: t('submit.skip_content_btn', 'en'), callback_data: 'sub:skipc' }],
            [{ text: t('common.cancel', 'en'), callback_data: 'sub:x' }],
          ],
        };
        await api.sendMessage({
          chat_id: chatId,
          text: t('submit.intro_after_title', 'en', { title: safeEscape(res.draft.title) }),
          parse_mode: 'Markdown',
          reply_markup: skipCancelKb,
        });
      }
      return;
    }

    if (state === SUBMISSION_STATES.CUSTOM_CLUB) {
      const res = processCustomClubInput(data, message.text);
      if (res.error) {
        await api.sendMessage({ chat_id: chatId, text: res.error, parse_mode: 'Markdown' });
        return;
      }
      await setSession(userId, res.nextState, res.draft);

      if (res.nextState === SUBMISSION_STATES.CONFIRM) {
        await showSubmissionPreview(res.draft, { chatId });
      } else if ((res.draft.program_type || 'event') === 'announcement') {
        await setSession(userId, SUBMISSION_STATES.ANN_DATE_PROMPT, res.draft);
        await api.sendMessage({
          chat_id: chatId,
          text: t('ann.date_prompt', 'en'),
          parse_mode: 'Markdown',
          reply_markup: buildYesSkipKeyboard(t('ann.date_pick', 'en'), 'sub:ad:yes', t('ann.date_skip', 'en'), 'sub:ad:skip'),
        });
      } else {
        const cats = await getCategories();
        const kb = buildSubmissionCategoryKeyboard(cats);
        await api.sendMessage({
          chat_id: chatId,
          text: t('submit.step_category_prompt', 'en'),
          parse_mode: 'Markdown',
          reply_markup: kb,
        });
      }
      return;
    }

    if (state === SUBMISSION_STATES.CUSTOM_CATEGORY) {
      const res = processCustomCategoryInput(data, message.text);
      if (res.error) {
        await api.sendMessage({ chat_id: chatId, text: res.error, parse_mode: 'Markdown' });
        return;
      }
      await setSession(userId, res.nextState, res.draft);

      if (res.nextState === SUBMISSION_STATES.CONFIRM) {
        await showSubmissionPreview(res.draft, { chatId });
      } else {
        const target = (res.draft.program_type || 'event') === 'opportunity' ? 'deadline' : 'start';
        await openDatePicker(userId, res.draft, { target, chatId });
      }
      return;
    }

    if (state === SUBMISSION_STATES.PICK_EXACT_MINUTE) {
      const res = processExactMinuteInput(data, message.text);
      if (res.error === 'invalid_minute') {
        await api.sendMessage({ chat_id: chatId, text: t('dp.exact_minute_invalid', 'en'), parse_mode: 'Markdown' });
        return;
      }
      if (res.error === 'expired') {
        await clearSession(userId);
        await api.sendMessage({ chat_id: chatId, text: t('dp.expired', 'en'), parse_mode: 'Markdown' });
        return;
      }
      await handleFinalizedDateTime(userId, res, data, { chatId, user });
      return;
    }

    if (state === SUBMISSION_STATES.DATETIME) {
      const res = processDateTimeInput(data, message.text);
      if (res.error) {
        await api.sendMessage({ chat_id: chatId, text: res.error, parse_mode: 'Markdown' });
        return;
      }
      await setSession(userId, res.nextState, res.draft);

      if (res.nextState === SUBMISSION_STATES.CONFIRM) {
        const preview = renderSubmissionPreview(res.draft, res.draft.is_direct_publish);
        const kb = buildSubmissionConfirmKeyboard();
        await api.sendMessage({ chat_id: chatId, text: preview, parse_mode: 'Markdown', reply_markup: kb });
      } else {
        await api.sendMessage({
          chat_id: chatId,
          text: t('submit.step_location_prompt', 'en'),
          parse_mode: 'Markdown',
          reply_markup: buildLocationPickerKeyboard(),
        });
      }
      return;
    }

    if (state === SUBMISSION_STATES.LOCATION) {
      const res = processLocationInput(data, message.text);
      if (res.error) {
        await api.sendMessage({ chat_id: chatId, text: res.error });
        return;
      }
      await advanceAfterLocationStep(userId, res, { chatId });
      return;
    }

    if (state === SUBMISSION_STATES.LINK_URL || state === SUBMISSION_STATES.REG_LINK) {
      const res = processLinkInput(data, message.text);
      if (res.error === 'invalid_url') {
        await api.sendMessage({ chat_id: chatId, text: t('link.invalid', 'en'), parse_mode: 'Markdown' });
        return;
      }
      await setSession(userId, res.nextState, res.draft);
      if (res.nextState === SUBMISSION_STATES.CONFIRM) {
        await showSubmissionPreview(res.draft, { chatId });
      } else if (res.nextState === SUBMISSION_STATES.REG_DEADLINE_PROMPT) {
        await api.sendMessage({
          chat_id: chatId,
          text: t('reg.deadline_prompt', 'en'),
          parse_mode: 'Markdown',
          reply_markup: buildYesSkipKeyboard(t('reg.deadline_pick', 'en'), 'sub:rd:yes', t('reg.deadline_skip', 'en'), 'sub:rd:skip'),
        });
      } else if (res.nextState === SUBMISSION_STATES.LINK_KIND) {
        await api.sendMessage({
          chat_id: chatId,
          text: t('link.kind_prompt', 'en'),
          parse_mode: 'Markdown',
          reply_markup: buildLinkKindKeyboard(),
        });
      }
      return;
    }

    if (state === SUBMISSION_STATES.EDIT_FIELD) {
      const field = data.editing_field;
      if (field === 'title') {
        const res = processTitleInput(data, message.text, data.verified_clubs || []);
        if (res.error) {
          await api.sendMessage({ chat_id: chatId, text: res.error });
          return;
        }
        await setSession(userId, SUBMISSION_STATES.CONFIRM, res.draft);
        const preview = renderSubmissionPreview(res.draft, res.draft.is_direct_publish);
        const kb = buildSubmissionConfirmKeyboard();
        await api.sendMessage({ chat_id: chatId, text: preview, parse_mode: 'Markdown', reply_markup: kb });
        return;
      }
      if (field === 'dt') {
        const res = processDateTimeInput(data, message.text);
        if (res.error) {
          await api.sendMessage({ chat_id: chatId, text: res.error, parse_mode: 'Markdown' });
          return;
        }
        await setSession(userId, SUBMISSION_STATES.CONFIRM, res.draft);
        const preview = renderSubmissionPreview(res.draft, res.draft.is_direct_publish);
        const kb = buildSubmissionConfirmKeyboard();
        await api.sendMessage({ chat_id: chatId, text: preview, parse_mode: 'Markdown', reply_markup: kb });
        return;
      }
      if (field === 'loc') {
        const res = processLocationInput(data, message.text);
        if (res.error) {
          await api.sendMessage({ chat_id: chatId, text: res.error });
          return;
        }
        await setSession(userId, SUBMISSION_STATES.CONFIRM, res.draft);
        await showSubmissionPreview(res.draft, { chatId });
        return;
      }
      if (field === 'lnk') {
        const res = processLinkInput(data, message.text);
        if (res.error === 'invalid_url') {
          await api.sendMessage({ chat_id: chatId, text: t('link.invalid', 'en'), parse_mode: 'Markdown' });
          return;
        }
        await setSession(userId, res.nextState, res.draft);
        if (res.nextState === SUBMISSION_STATES.CONFIRM) {
          await showSubmissionPreview(res.draft, { chatId });
        } else {
          await api.sendMessage({
            chat_id: chatId,
            text: t('link.kind_prompt', 'en'),
            parse_mode: 'Markdown',
            reply_markup: buildLinkKindKeyboard(),
          });
        }
        return;
      }
    }
  }

  // 12. Idle Message Handling (outside any conversation)
  const isForwarded = Boolean(
    message.forward_origin ||
    message.forward_from ||
    message.forward_from_chat ||
    message.forward_date
  );

  const isMedia = Boolean(
    (message.photo && message.photo.length > 0) ||
    message.video ||
    message.animation ||
    message.document ||
    message.audio ||
    message.voice
  );

  const isOfficer = await isVerifiedRep(userId);
  const userIsOwner = isOwner(userId);

  // Group chats (e.g. Admin Group): never reply with idle hints to normal group conversation
  if (!isPrivateChat) {
    return;
  }

  if (isForwarded || isMedia) {
    if (message.media_group_id) {
      const existingSession = await getSession(userId);
      if (existingSession?.data?.idle_media_group_id === String(message.media_group_id)) {
        return;
      }
      await setSession(userId, 'idle', { idle_media_group_id: String(message.media_group_id) });
    }

    if (isOfficer || userIsOwner) {
      await api.sendMessage({
        chat_id: chatId,
        text: t('idle.officer_forward_hint', 'en'),
        parse_mode: 'Markdown',
        reply_markup: buildStartKeyboard({ isOwner: userIsOwner, isOfficer: true }),
      });
    } else {
      await api.sendMessage({
        chat_id: chatId,
        text: t('idle.regular_user_hint', 'en'),
        parse_mode: 'Markdown',
        reply_markup: buildStartKeyboard({ isOwner: false, isOfficer: false }),
      });
    }
    return;
  }

  // Regular idle text fallback
  await api.sendMessage({
    chat_id: chatId,
    text: t('idle.regular_user_hint', 'en'),
    parse_mode: 'Markdown',
    reply_markup: buildStartKeyboard({ isOwner: userIsOwner, isOfficer }),
  });
}

// ---------------------------------------------------------------------------
// CALLBACK QUERY ROUTER
// ---------------------------------------------------------------------------

export async function handleCallbackQueryUpdate(query, ctx) {
  if (!query) return;
  const queryId = query.id;
  const user = query.from;
  const userId = user?.id;
  const data = query.data || '';
  const chatId = query.message?.chat?.id;

  async function ack(text = undefined, showAlert = false) {
    try {
      await api.answerCallbackQuery({
        callback_query_id: queryId,
        text,
        show_alert: showAlert,
      });
    } catch (e) {
      // Ignore stale query answers
    }
  }

  if (data === 'noop') {
    await ack();
    return;
  }

  // 1. Navigation callbacks
  if (data === 'btn:main_menu') {
    await ack();
    await clearSession(userId);
    const { roleBadge, kb } = await getRoleMenuState(userId);
    const welcome = t('start.welcome', 'en', {
      name: user?.first_name || 'Student',
      roleBadge,
    });
    await safeEditQueryMessage(query, welcome, kb);
    return;
  }

  if (data === 'btn:today') {
    await ack();
    const todayEvents = await getEvents({ status: 'approved', range: 'today' });
    const linkOpts = await resolveCompactLinkOpts(api);
    const { text: formatted, totalPages, pageEvents, startIdx } = formatTodayEvents(todayEvents, 1, 20, 'en', nowSec(), linkOpts);
    const kb = buildPaginationKeyboard({
      currentPage: 1,
      totalPages,
      prefix: 'p:today',
      showMainMenu: true,
      events: pageEvents,
      startIdx,
    });
    await safeEditQueryMessage(query, formatted, kb, 'HTML', { disableLinkPreview: true });
    return;
  }

  if (data.startsWith('p:today:')) {
    await ack();
    const targetPage = parseInt(data.split(':')[2], 10) || 1;
    const todayEvents = await getEvents({ status: 'approved', range: 'today' });
    const linkOpts = await resolveCompactLinkOpts(api);
    const { text: formatted, totalPages, pageEvents, startIdx } = formatTodayEvents(todayEvents, targetPage, 20, 'en', nowSec(), linkOpts);
    const kb = buildPaginationKeyboard({
      currentPage: targetPage,
      totalPages,
      prefix: 'p:today',
      showMainMenu: true,
      events: pageEvents,
      startIdx,
    });
    await safeEditQueryMessage(query, formatted, kb, 'HTML', { disableLinkPreview: true });
    return;
  }

  if (data === 'btn:week') {
    await ack();
    const weekEvents = await getEvents({ status: 'approved', range: 'week' });
    const linkOpts = await resolveCompactLinkOpts(api);
    const { text: formatted, totalPages, pageEvents, startIdx } = formatWeekEvents(weekEvents, 1, 25, 'en', nowSec(), linkOpts);
    const kb = buildPaginationKeyboard({
      currentPage: 1,
      totalPages,
      prefix: 'p:week',
      showMainMenu: true,
      events: pageEvents,
      startIdx,
    });
    await safeEditQueryMessage(query, formatted, kb, 'HTML', { disableLinkPreview: true });
    return;
  }

  if (data.startsWith('p:week:')) {
    await ack();
    const targetPage = parseInt(data.split(':')[2], 10) || 1;
    const weekEvents = await getEvents({ status: 'approved', range: 'week' });
    const linkOpts = await resolveCompactLinkOpts(api);
    const { text: formatted, totalPages, pageEvents, startIdx } = formatWeekEvents(weekEvents, targetPage, 25, 'en', nowSec(), linkOpts);
    const kb = buildPaginationKeyboard({
      currentPage: targetPage,
      totalPages,
      prefix: 'p:week',
      showMainMenu: true,
      events: pageEvents,
      startIdx,
    });
    await safeEditQueryMessage(query, formatted, kb, 'HTML', { disableLinkPreview: true });
    return;
  }

  if (data === 'btn:online') {
    await ack();
    const onlineEvents = await getEvents({ status: 'approved', range: 'online' });
    const linkOpts = await resolveChannelLinkOpts(api);
    const { text: formatted, totalPages, pageEvents, startIdx } = formatOnlineEvents(onlineEvents, 1, 5, 'en', nowSec(), linkOpts);
    const kb = buildPaginationKeyboard({
      currentPage: 1,
      totalPages,
      prefix: 'p:online',
      showMainMenu: true,
      events: pageEvents,
      startIdx,
    });
    await safeEditQueryMessage(query, formatted, kb, 'HTML', { disableLinkPreview: true });
    return;
  }

  if (data.startsWith('p:online:')) {
    await ack();
    const targetPage = parseInt(data.split(':')[2], 10) || 1;
    const onlineEvents = await getEvents({ status: 'approved', range: 'online' });
    const linkOpts = await resolveChannelLinkOpts(api);
    const { text: formatted, totalPages, pageEvents, startIdx } = formatOnlineEvents(onlineEvents, targetPage, 5, 'en', nowSec(), linkOpts);
    const kb = buildPaginationKeyboard({
      currentPage: targetPage,
      totalPages,
      prefix: 'p:online',
      showMainMenu: true,
      events: pageEvents,
      startIdx,
    });
    await safeEditQueryMessage(query, formatted, kb, 'HTML', { disableLinkPreview: true });
    return;
  }

  if (data === 'btn:deadlines') {
    await ack();
    const deadlineEvents = await getEvents({ status: 'approved', range: 'deadlines' });
    const linkOpts = await resolveChannelLinkOpts(api);
    const { text: formatted, totalPages, pageEvents, startIdx } = formatDeadlineEvents(deadlineEvents, 1, 5, 'en', nowSec(), linkOpts);
    const kb = buildPaginationKeyboard({
      currentPage: 1,
      totalPages,
      prefix: 'p:deadlines',
      showMainMenu: true,
      events: pageEvents,
      startIdx,
    });
    await safeEditQueryMessage(query, formatted, kb, 'HTML', { disableLinkPreview: true });
    return;
  }

  if (data.startsWith('p:deadlines:')) {
    await ack();
    const targetPage = parseInt(data.split(':')[2], 10) || 1;
    const deadlineEvents = await getEvents({ status: 'approved', range: 'deadlines' });
    const linkOpts = await resolveChannelLinkOpts(api);
    const { text: formatted, totalPages, pageEvents, startIdx } = formatDeadlineEvents(deadlineEvents, targetPage, 5, 'en', nowSec(), linkOpts);
    const kb = buildPaginationKeyboard({
      currentPage: targetPage,
      totalPages,
      prefix: 'p:deadlines',
      showMainMenu: true,
      events: pageEvents,
      startIdx,
    });
    await safeEditQueryMessage(query, formatted, kb, 'HTML', { disableLinkPreview: true });
    return;
  }

  if (data === 'btn:opportunities') {
    await ack();
    const categoriesList = await getCategories();
    const kb = buildOpportunityCategoryKeyboard(categoriesList);
    const oppEvents = await getEvents({ status: 'approved', range: 'opportunities' });
    const linkOpts = await resolveChannelLinkOpts(api);
    const { text: formatted } = formatOpportunityEvents('', oppEvents, 1, 5, 'en', nowSec(), linkOpts);
    await safeEditQueryMessage(query, formatted, kb, 'HTML', { disableLinkPreview: true });
    return;
  }

  if (data.startsWith('opp:cat:')) {
    await ack();
    const catParam = data.split(':')[2];
    const isAll = catParam === 'all';
    const catId = isAll ? null : parseInt(catParam, 10);
    const cat = catId ? await getCategoryById(catId) : null;
    const catName = cat?.name || '';
    const oppEvents = await getEvents({ status: 'approved', range: 'opportunities', categoryId: catId });
    const linkOpts = await resolveChannelLinkOpts(api);
    const { text: formatted, totalPages, pageEvents, startIdx } = formatOpportunityEvents(catName, oppEvents, 1, 5, 'en', nowSec(), linkOpts);
    const kb = buildPaginationKeyboard({
      currentPage: 1,
      totalPages,
      prefix: `p:opp:${catParam}`,
      backCallback: 'btn:opportunities',
      showMainMenu: true,
      events: pageEvents,
      startIdx,
    });
    await safeEditQueryMessage(query, formatted, kb, 'HTML', { disableLinkPreview: true });
    return;
  }

  if (data.startsWith('p:opp:')) {
    await ack();
    const parts = data.split(':');
    const catParam = parts[2];
    const targetPage = parseInt(parts[3], 10) || 1;
    const catId = catParam === 'all' ? null : parseInt(catParam, 10);
    const cat = catId ? await getCategoryById(catId) : null;
    const catName = cat?.name || '';
    const oppEvents = await getEvents({ status: 'approved', range: 'opportunities', categoryId: catId });
    const linkOpts = await resolveChannelLinkOpts(api);
    const { text: formatted, totalPages, pageEvents, startIdx } = formatOpportunityEvents(catName, oppEvents, targetPage, 5, 'en', nowSec(), linkOpts);
    const kb = buildPaginationKeyboard({
      currentPage: targetPage,
      totalPages,
      prefix: `p:opp:${catParam}`,
      backCallback: 'btn:opportunities',
      showMainMenu: true,
      events: pageEvents,
      startIdx,
    });
    await safeEditQueryMessage(query, formatted, kb, 'HTML', { disableLinkPreview: true });
    return;
  }

  if (data === 'btn:announcements') {
    await ack();
    const annEvents = await getEvents({ status: 'approved', range: 'announcements' });
    const linkOpts = await resolveChannelLinkOpts(api);
    const { text: formatted, totalPages, pageEvents, startIdx } = formatAnnouncementEvents(annEvents, 1, 5, 'en', nowSec(), linkOpts);
    const kb = buildPaginationKeyboard({
      currentPage: 1,
      totalPages,
      prefix: 'p:ann',
      showMainMenu: true,
      events: pageEvents,
      startIdx,
    });
    await safeEditQueryMessage(query, formatted, kb, 'HTML', { disableLinkPreview: true });
    return;
  }

  if (data.startsWith('p:ann:')) {
    await ack();
    const targetPage = parseInt(data.split(':')[2], 10) || 1;
    const annEvents = await getEvents({ status: 'approved', range: 'announcements' });
    const linkOpts = await resolveChannelLinkOpts(api);
    const { text: formatted, totalPages, pageEvents, startIdx } = formatAnnouncementEvents(annEvents, targetPage, 5, 'en', nowSec(), linkOpts);
    const kb = buildPaginationKeyboard({
      currentPage: targetPage,
      totalPages,
      prefix: 'p:ann',
      showMainMenu: true,
      events: pageEvents,
      startIdx,
    });
    await safeEditQueryMessage(query, formatted, kb, 'HTML', { disableLinkPreview: true });
    return;
  }

  if (data === 'btn:digest') {
    await ack();
    const sub = await getSubscriber(userId);
    const settingsText = t('digest.settings_text', 'en', {
      dailyOn: Boolean(sub?.dailyDigest),
      weeklyOn: Boolean(sub?.weeklyDigest),
    });
    await safeEditQueryMessage(query, settingsText, buildDigestSettingsKeyboard(sub || {}));
    return;
  }

  if (data.startsWith('dig:tog:')) {
    await ack();
    const which = data.split(':')[2] === 'weekly' ? 'weeklyDigest' : 'dailyDigest';
    const sub = await toggleSubscriber(userId, which);
    const settingsText = t('digest.settings_text', 'en', {
      dailyOn: Boolean(sub?.dailyDigest),
      weeklyOn: Boolean(sub?.weeklyDigest),
    });
    await safeEditQueryMessage(query, settingsText, buildDigestSettingsKeyboard(sub || {}));
    return;
  }

  if (data === 'btn:search') {
    await ack();
    await setSession(userId, USER_STATES.SEARCH_INPUT, {});
    await safeEditQueryMessage(query, t('search.prompt', 'en'), MAIN_MENU_KB);
    return;
  }

  if (data.startsWith('p:srch:')) {
    await ack();
    const parts = data.split(':');
    const qEncoded = parts[2] || '';
    const targetPage = parseInt(parts[3], 10) || 1;
    let qText = qEncoded;
    try { qText = decodeURIComponent(qEncoded); } catch (e) {}
    const results = await searchEvents(qText);
    const linkOpts = await resolveChannelLinkOpts(api);
    const { text: formatted, totalPages, pageEvents, startIdx } = formatSearchEvents(qText, results, targetPage, 5, 'en', nowSec(), linkOpts);
    const kb = buildPaginationKeyboard({
      currentPage: targetPage,
      totalPages,
      prefix: `p:srch:${qEncoded}`,
      showMainMenu: true,
      events: pageEvents,
      startIdx,
    });
    await safeEditQueryMessage(query, formatted, kb || MAIN_MENU_KB, 'HTML', { disableLinkPreview: true });
    return;
  }

  if (data === 'btn:categories') {
    await ack();
    const categoriesList = await getCategories();
    const kb = buildCategoriesKeyboard(categoriesList);
    await safeEditQueryMessage(query, t('events.category_picker_prompt', 'en'), kb);
    return;
  }

  if (data.startsWith('cat:sel:')) {
    await ack();
    const catId = parseInt(data.split(':')[2], 10);
    const cat = await getCategoryById(catId);
    const catName = cat?.name || 'Category';
    const catEvents = await getEvents({ status: 'approved', categoryId: catId });
    const linkOpts = await resolveChannelLinkOpts(api);
    const { text: formatted, totalPages, pageEvents, startIdx } = formatCategoryEvents(catName, catEvents, 1, 5, 'en', nowSec(), linkOpts);
    const kb = buildPaginationKeyboard({
      currentPage: 1,
      totalPages,
      prefix: `p:cat:${catId}`,
      backCallback: 'btn:categories',
      showMainMenu: true,
      events: pageEvents,
      startIdx,
    });
    await safeEditQueryMessage(query, formatted, kb, 'HTML', { disableLinkPreview: true });
    return;
  }

  if (data.startsWith('p:cat:')) {
    await ack();
    const parts = data.split(':');
    const catId = parseInt(parts[2], 10);
    const targetPage = parseInt(parts[3], 10) || 1;
    const cat = await getCategoryById(catId);
    const catName = cat?.name || 'Category';
    const catEvents = await getEvents({ status: 'approved', categoryId: catId });
    const linkOpts = await resolveChannelLinkOpts(api);
    const { text: formatted, totalPages, pageEvents, startIdx } = formatCategoryEvents(catName, catEvents, targetPage, 5, 'en', nowSec(), linkOpts);
    const kb = buildPaginationKeyboard({
      currentPage: targetPage,
      totalPages,
      prefix: `p:cat:${catId}`,
      backCallback: 'btn:categories',
      showMainMenu: true,
      events: pageEvents,
      startIdx,
    });
    await safeEditQueryMessage(query, formatted, kb, 'HTML', { disableLinkPreview: true });
    return;
  }

  // 2. Submission button start
  if (data === 'btn:mysubmissions') {
    await ack();
    const allowed = await canSubmit(userId);
    if (!allowed) {
      await safeEditQueryMessage(query, t('submit.access_restricted', 'en'), MAIN_MENU_KB);
      return;
    }
    const mine = await getEventsBySubmitter(userId);
    await safeEditQueryMessage(query, formatMySubmissionsText(mine), buildMySubmissionsKeyboard(mine), 'HTML');
    return;
  }

  if (data === 'btn:submit') {
    await ack();
    const allowed = await canSubmit(userId);
    if (!allowed) {
      await safeEditQueryMessage(query, t('submit.access_restricted', 'en'), MAIN_MENU_KB);
      return;
    }

    const verifiedClubs = await getClubsForOfficer(userId);
    const directPublish = await canPublishDirectly(userId);

    await setSession(userId, SUBMISSION_STATES.PROGRAM_TYPE, {
      verified_clubs: verifiedClubs,
      is_direct_publish: directPublish,
    });

    await safeEditQueryMessage(query, t('ptype.prompt', 'en'), buildProgramTypeKeyboard());
    return;
  }

  // Event Single View Callback
  if (data.startsWith('ev:v:')) {
    await ack();
    const eventId = parseInt(data.split(':')[2], 10);
    const ev = await getEventById(eventId);
    if (!ev) {
      await safeEditQueryMessage(query, t('common.not_found', 'en'), MAIN_MENU_KB);
      return;
    }
    const rawEvCheck = ev.raw_content || ev.rawContent || {};
    const isAdminOrOwner = await canPublishDirectly(userId);
    const isEvSubmitter = Number(rawEvCheck.submitter_telegram_id) === Number(userId);
    if (ev.status !== 'approved' && !isAdminOrOwner && !isEvSubmitter) {
      await safeEditQueryMessage(query, t('common.not_found', 'en'), MAIN_MENU_KB);
      return;
    }
    const card = formatSingleEvent(ev);
    const linkOpts = await resolveChannelLinkOpts(api);
    const postUrl = buildChannelPostUrl(ev, linkOpts);
    const kb = await buildSingleEventKeyboard(ev, userId, postUrl);
    await safeEditQueryMessage(query, card, kb, 'HTML', { disableLinkPreview: true });
    return;
  }

  if (data.startsWith('rem:t:')) {
    const eventId = parseInt(data.split(':')[2], 10);
    try {
      const res = await toggleEventReminder(userId, eventId);
      const notifyKey = !res.active
        ? 'events.notify_removed'
        : (res.isImminent ? 'events.notify_added_imminent' : 'events.notify_added');
      await ack(t(notifyKey, 'en'), true);
      const ev = await getEventById(eventId);
      if (ev) {
        const card = formatSingleEvent(ev);
        const linkOpts = await resolveChannelLinkOpts(api);
        const postUrl = buildChannelPostUrl(ev, linkOpts);
        const kb = await buildSingleEventKeyboard(ev, userId, postUrl);
        await safeEditQueryMessage(query, card, kb, 'HTML', { disableLinkPreview: true });
      }
    } catch (err) {
      await ack(formatUserError(err), true);
    }
    return;
  }

  // 3. Submission in-wizard callbacks
  if (data.startsWith('sub:')) {
    const session = await getSession(userId);
    const draft = session?.data || {};

    const failStaleSub = async () => {
      await ack(t('dp.expired', 'en'), true);
      await safeEditQueryMessage(query, t('dp.expired', 'en'), MAIN_MENU_KB);
    };

    if (data === 'sub:x') {
      await ack();
      await clearSession(userId);
      const { kb } = await getRoleMenuState(userId);
      await safeEditQueryMessage(query, t('common.cancelled', 'en'), kb);
      return;
    }

    if (data.startsWith('sub:pt:')) {
      if (!session || session.state !== SUBMISSION_STATES.PROGRAM_TYPE) {
        return await failStaleSub();
      }
      await ack();
      const pType = data.split(':')[2];
      const validType = ['event', 'opportunity', 'announcement'].includes(pType) ? pType : 'event';
      const updatedDraft = { ...draft, program_type: validType };
      await setSession(userId, SUBMISSION_STATES.TITLE, updatedDraft);
      const cancelKb = {
        inline_keyboard: [
          [{ text: t('common.cancel', 'en'), callback_data: 'sub:x' }],
        ],
      };
      await safeEditQueryMessage(query, t('submit.step_title_no_media', 'en'), cancelKb);
      return;
    }

    if (data === 'sub:skipc') {
      if (!session || session.state !== SUBMISSION_STATES.CONTENT) {
        return await failStaleSub();
      }
      await ack();
      const updatedDraft = {
        ...draft,
        raw_content: {
          media_type: 'text',
          file_ids: [],
          caption: '',
          is_forwarded: false,
          submitter_telegram_id: userId ? Number(userId) : null,
          submitter_username: user?.username ? String(user.username) : null,
          forward_info: {},
        },
        media_group_id: null,
      };
      await advanceAfterContentStep(userId, updatedDraft, { editQuery: query });
      return;
    }

    if (data === 'sub:c') {
      if (!session) {
        return await failStaleSub();
      }
      let claimed = false;
      if (session.state === SUBMISSION_STATES.SUBMITTING) {
        const ageSec = nowSec() - (session.updatedAt || 0);
        if (ageSec <= 15) {
          await ack(t('submit.already_submitting', 'en'), true);
          return;
        }
        // Previous attempt stalled (>15s); atomically reclaim and retry
        claimed = await transitionSession(userId, SUBMISSION_STATES.SUBMITTING, SUBMISSION_STATES.SUBMITTING, draft);
      } else if (session.state !== SUBMISSION_STATES.CONFIRM) {
        return await failStaleSub();
      }

      const pType = draft.program_type || 'event';
      const startDt = draft.start_datetime || (pType !== 'event' ? nowSec() : null);
      if (!draft.title || !startDt) {
        await ack(t('dp.expired', 'en'), true);
        await safeEditQueryMessage(query, t('dp.expired', 'en'), MAIN_MENU_KB);
        await clearSession(userId);
        return;
      }

      if (!claimed) {
        claimed = await transitionSession(userId, SUBMISSION_STATES.CONFIRM, SUBMISSION_STATES.SUBMITTING, draft);
      }
      if (!claimed) {
        await ack(t('submit.already_submitting', 'en'), true);
        return;
      }
      await ack();

      let created;
      try {
        created = await createEvent(userId, {
          title: draft.title,
          programType: pType,
          clubId: draft.club,
          customClub: draft.custom_club,
          categoryId: draft.category,
          customCategory: draft.custom_category,
          startDatetime: startDt,
          endDatetime: draft.end_datetime || null,
          deadlineDatetime: draft.deadline_datetime || null,
          isOnline: Boolean(draft.is_online),
          linkUrl: draft.link_url || null,
          linkKind: draft.link_kind || null,
          location: draft.location || '',
          rawContent: draft.raw_content || {},
        });
      } catch (err) {
        console.error('[router] Event submission error:', err);
        await setSession(userId, SUBMISSION_STATES.CONFIRM, draft);
        const msg = formatUserError(err, 'submit.submit_failed_retry');
        await safeEditQueryMessage(query, msg, buildSubmissionConfirmKeyboard(pType), 'Markdown', { disableLinkPreview: true });
        return;
      }

      await clearSession(userId);

      if (created.status === 'approved') {
        // Direct publish flow
        let broadcastRes = null;
        let broadcastError = null;

        if (!isConfigured(CHANNEL_ID)) {
          broadcastError = new Error('Public channel ID (CHANNEL_ID) is not configured.');
        } else {
          try {
            broadcastRes = await broadcastEventToChannel({
              api,
              event: created,
              channelId: CHANNEL_ID,
            });
          } catch (bErr) {
            broadcastError = bErr;
            console.error('[router] Direct publish broadcast error:', bErr);
          }
        }

        if (!broadcastError && broadcastRes?.channelMessageId) {
          await finalizeBroadcastRetry(userId, created.id, broadcastRes.channelMessageId, broadcastRes.channelExtraMessageId);
        }

        if (broadcastError) {
          await revertEventToPending(userId, created.id);

          if (isConfigured(ADMIN_GROUP_ID)) {
            try {
              const retryKb = buildRetryBroadcastKeyboard(created.id);
              await api.sendMessage({
                chat_id: ADMIN_GROUP_ID,
                text: t('admin.broadcast_failed_alert', 'en', {
                  title: safeEscape(created.title),
                  error: 'Broadcast failed (check bot channel permissions)',
                }),
                parse_mode: 'Markdown',
                reply_markup: retryKb,
              });
            } catch (e) {
              console.warn('[router] Failed to alert admin group of direct publish broadcast failure:', e);
            }
          } else {
            console.warn('[router] ADMIN_GROUP_ID is not configured, cannot send failure alert.');
          }

          await safeEditQueryMessage(query, t('admin.broadcast_failed_dm', 'en', { title: safeEscape(created.title) }), MAIN_MENU_KB);
          return;
        }

        if (isConfigured(ADMIN_GROUP_ID)) {
          try {
            const actorDisplay = user.first_name || user.username || String(userId);
            const logMsg = t('submit.admin_log_direct', 'en', {
              title: safeEscape(created.title),
              author: safeEscape(isOwner(userId) ? `${actorDisplay} (Owner)` : `${actorDisplay} (Admin)`),
            });
            await api.sendMessage({ chat_id: ADMIN_GROUP_ID, text: logMsg, parse_mode: 'Markdown' });
          } catch (e) {
            console.warn('[router] Failed to log direct publish to admin group:', e);
          }
        }

        await safeEditQueryMessage(query, t('submit.direct_published_success', 'en', { title: safeEscape(created.title) }), MAIN_MENU_KB);
      } else {
        await safeEditQueryMessage(query, t('submit.submitted_success', 'en', { title: safeEscape(created.title) }), MAIN_MENU_KB);
        await sendAdminPendingNotification(created);
      }
      return;
    }

    if (data.startsWith('sub:clb:')) {
      if (!session || session.state !== SUBMISSION_STATES.CLUB) {
        return await failStaleSub();
      }
      const clubParam = data.split(':')[2];
      if (clubParam === 'oth') {
        await ack();
        await setSession(userId, SUBMISSION_STATES.CUSTOM_CLUB, draft);
        await safeEditQueryMessage(query, t('submit.step_custom_club_prompt', 'en'));
        return;
      }

      const clubId = parseInt(clubParam, 10);
      const allowedClub = (await canPublishDirectly(userId)) || (await isVerifiedRep(userId, clubId));
      if (!allowedClub) {
        await ack(t('common.access_denied', 'en'), true);
        return;
      }
      await ack();
      const club = await getClubById(clubId);
      const updatedDraft = {
        ...draft,
        club: clubId,
        custom_club: '',
        club_name: club?.name || `Club #${clubId}`,
        is_custom_club: false,
      };

      if (updatedDraft.editing_from_preview) {
        delete updatedDraft.editing_from_preview;
        await setSession(userId, SUBMISSION_STATES.CONFIRM, updatedDraft);
        await showSubmissionPreview(updatedDraft, { editQuery: query });
        return;
      }

      if ((updatedDraft.program_type || 'event') === 'announcement') {
        await setSession(userId, SUBMISSION_STATES.ANN_DATE_PROMPT, updatedDraft);
        await safeEditQueryMessage(
          query,
          t('ann.date_prompt', 'en'),
          buildYesSkipKeyboard(t('ann.date_pick', 'en'), 'sub:ad:yes', t('ann.date_skip', 'en'), 'sub:ad:skip')
        );
        return;
      }

      await setSession(userId, SUBMISSION_STATES.CATEGORY, updatedDraft);
      const cats = await getCategories();
      const kb = buildSubmissionCategoryKeyboard(cats);
      await safeEditQueryMessage(query, t('submit.step_category_prompt', 'en'), kb);
      return;
    }

    if (data.startsWith('sub:cat:')) {
      if (!session || session.state !== SUBMISSION_STATES.CATEGORY) {
        return await failStaleSub();
      }
      await ack();
      const catParam = data.split(':')[2];
      if (catParam === 'oth') {
        await setSession(userId, SUBMISSION_STATES.CUSTOM_CATEGORY, draft);
        await safeEditQueryMessage(query, t('submit.step_custom_category_prompt', 'en'));
        return;
      }

      const catId = parseInt(catParam, 10);
      const cat = await getCategoryById(catId);
      const updatedDraft = {
        ...draft,
        category: catId,
        custom_category: '',
        category_name: cat?.name || `Category #${catId}`,
        is_custom_category: false,
      };

      if (updatedDraft.editing_from_preview) {
        delete updatedDraft.editing_from_preview;
        await setSession(userId, SUBMISSION_STATES.CONFIRM, updatedDraft);
        await showSubmissionPreview(updatedDraft, { editQuery: query });
        return;
      }

      const target = (updatedDraft.program_type || 'event') === 'opportunity' ? 'deadline' : 'start';
      await openDatePicker(userId, updatedDraft, { target, editQuery: query });
      return;
    }

    if (data.startsWith('sub:wh:')) {
      if (!session || session.state !== SUBMISSION_STATES.WHERE) {
        return await failStaleSub();
      }
      await ack();
      const choice = data.split(':')[2];
      const res = applyWhereChoice(draft, choice);
      await setSession(userId, res.nextState, res.draft);
      if (res.nextState === SUBMISSION_STATES.LOCATION) {
        await safeEditQueryMessage(query, t('submit.step_location_prompt', 'en'), buildLocationPickerKeyboard());
      } else {
        await safeEditQueryMessage(query, t('link.prompt', 'en'));
      }
      return;
    }

    if (data.startsWith('sub:loc:')) {
      if (!session || session.state !== SUBMISSION_STATES.LOCATION) {
        return await failStaleSub();
      }
      await ack();
      const choice = data.split(':')[2];
      if (choice === 'other') {
        await safeEditQueryMessage(
          query,
          t('submit.step_location_manual', 'en'),
          { inline_keyboard: [[{ text: t('common.cancel', 'en'), callback_data: 'sub:x' }]] }
        );
        return;
      }
      const idx = parseInt(choice, 10);
      const preset = PRESET_LOCATIONS[idx];
      if (!preset) {
        return await failStaleSub();
      }
      const res = processLocationInput(draft, preset);
      await advanceAfterLocationStep(userId, res, { editQuery: query });
      return;
    }

    if (data.startsWith('sub:lk:')) {
      if (!session || session.state !== SUBMISSION_STATES.LINK_KIND) {
        return await failStaleSub();
      }
      await ack();
      const kind = data.split(':')[2];
      const res = applyLinkKind(draft, kind);
      await setSession(userId, res.nextState, res.draft);
      if (res.nextState === SUBMISSION_STATES.CONFIRM) {
        await showSubmissionPreview(res.draft, { editQuery: query });
      } else if (res.nextState === SUBMISSION_STATES.REG_DEADLINE_PROMPT) {
        await safeEditQueryMessage(
          query,
          t('reg.deadline_prompt', 'en'),
          buildYesSkipKeyboard(t('reg.deadline_pick', 'en'), 'sub:rd:yes', t('reg.deadline_skip', 'en'), 'sub:rd:skip')
        );
      } else if (res.nextState === SUBMISSION_STATES.NEEDS_REG) {
        await safeEditQueryMessage(
          query,
          t('reg.prompt', 'en'),
          buildYesSkipKeyboard(t('reg.yes', 'en'), 'sub:reg:yes', t('reg.no', 'en'), 'sub:reg:no')
        );
      }
      return;
    }

    if (data.startsWith('sub:reg:')) {
      if (!session || session.state !== SUBMISSION_STATES.NEEDS_REG) {
        return await failStaleSub();
      }
      await ack();
      const ans = data.split(':')[2];
      if (ans === 'yes') {
        await setSession(userId, SUBMISSION_STATES.REG_LINK, { ...draft, is_reg_link: true });
        await safeEditQueryMessage(query, t('reg.link_prompt', 'en'));
      } else {
        await setSession(userId, SUBMISSION_STATES.CONFIRM, draft);
        await showSubmissionPreview(draft, { editQuery: query });
      }
      return;
    }

    if (data.startsWith('sub:rd:')) {
      if (!session || session.state !== SUBMISSION_STATES.REG_DEADLINE_PROMPT) {
        return await failStaleSub();
      }
      await ack();
      const ans = data.split(':')[2];
      if (ans === 'yes') {
        await openDatePicker(userId, draft, { target: 'deadline', editQuery: query });
      } else {
        await setSession(userId, SUBMISSION_STATES.CONFIRM, { ...draft, deadline_datetime: null });
        await showSubmissionPreview({ ...draft, deadline_datetime: null }, { editQuery: query });
      }
      return;
    }

    if (data.startsWith('sub:op:')) {
      if (!session || session.state !== SUBMISSION_STATES.OPENS_ON_PROMPT) {
        return await failStaleSub();
      }
      await ack();
      const ans = data.split(':')[2];
      if (ans === 'yes') {
        await openDatePicker(userId, draft, { target: 'opens_on', editQuery: query });
      } else {
        const updated = { ...draft, start_datetime: draft.start_datetime || nowSec() };
        await setSession(userId, SUBMISSION_STATES.LINK_URL, updated);
        await safeEditQueryMessage(query, t('link.prompt', 'en'));
      }
      return;
    }

    if (data.startsWith('sub:ad:')) {
      if (!session || session.state !== SUBMISSION_STATES.ANN_DATE_PROMPT) {
        return await failStaleSub();
      }
      await ack();
      const ans = data.split(':')[2];
      if (ans === 'yes') {
        await openDatePicker(userId, draft, { target: 'start', editQuery: query });
      } else {
        const updated = { ...draft, start_datetime: draft.start_datetime || nowSec() };
        await setSession(userId, SUBMISSION_STATES.ANN_LINK_PROMPT, updated);
        await safeEditQueryMessage(
          query,
          t('ann.link_prompt', 'en'),
          buildYesSkipKeyboard(t('ann.link_add', 'en'), 'sub:al:yes', t('ann.link_skip', 'en'), 'sub:al:skip')
        );
      }
      return;
    }

    if (data.startsWith('sub:al:')) {
      if (!session || session.state !== SUBMISSION_STATES.ANN_LINK_PROMPT) {
        return await failStaleSub();
      }
      await ack();
      const ans = data.split(':')[2];
      if (ans === 'yes') {
        await setSession(userId, SUBMISSION_STATES.LINK_URL, draft);
        await safeEditQueryMessage(query, t('link.prompt', 'en'));
      } else {
        await setSession(userId, SUBMISSION_STATES.CONFIRM, draft);
        await showSubmissionPreview(draft, { editQuery: query });
      }
      return;
    }

    if (data.startsWith('sub:e:')) {
      if (!session || session.state !== SUBMISSION_STATES.CONFIRM) {
        return await failStaleSub();
      }
      await ack();
      const field = data.split(':')[2];
      const updatedDraft = { ...draft, editing_from_preview: true, editing_field: field };

      if (field === 'title') {
        await setSession(userId, SUBMISSION_STATES.EDIT_FIELD, updatedDraft);
        await safeEditQueryMessage(query, t('submit.step_title_edit', 'en'));
      } else if (field === 'club') {
        const verifiedClubs = updatedDraft.verified_clubs || (await getClubsForOfficer(userId));
        if (verifiedClubs.length === 1) {
          delete updatedDraft.editing_from_preview;
          await setSession(userId, SUBMISSION_STATES.CONFIRM, updatedDraft);
          await showSubmissionPreview(updatedDraft, { editQuery: query });
        } else {
          await setSession(userId, SUBMISSION_STATES.CLUB, updatedDraft);
          const kb = buildClubPickerKeyboard(verifiedClubs, isOwner(userId));
          await safeEditQueryMessage(query, t('submit.step_club_picker', 'en'), kb);
        }
      } else if (field === 'cat') {
        await setSession(userId, SUBMISSION_STATES.CATEGORY, updatedDraft);
        const cats = await getCategories();
        const kb = buildSubmissionCategoryKeyboard(cats);
        await safeEditQueryMessage(query, t('submit.step_category_prompt', 'en'), kb);
      } else if (field === 'dt') {
        const target = (updatedDraft.program_type || 'event') === 'opportunity' ? 'opens_on' : 'start';
        await openDatePicker(userId, updatedDraft, { target, editQuery: query });
      } else if (field === 'dl') {
        await openDatePicker(userId, updatedDraft, { target: 'deadline', editQuery: query });
      } else if (field === 'wh') {
        await setSession(userId, SUBMISSION_STATES.WHERE, updatedDraft);
        await safeEditQueryMessage(query, t('where.prompt', 'en'), buildWhereKeyboard());
      } else if (field === 'lnk') {
        await setSession(userId, SUBMISSION_STATES.EDIT_FIELD, updatedDraft);
        const pType = updatedDraft.program_type || 'event';
        const isOptionalLink = pType === 'announcement' || (pType === 'event' && !updatedDraft.is_online);
        const rows = [];
        if (updatedDraft.link_url) {
          rows.push([{ text: t('link.change_kind_btn', 'en'), callback_data: 'sub:el:kind' }]);
        }
        if (isOptionalLink && updatedDraft.link_url) {
          rows.push([{ text: t('link.remove_btn', 'en'), callback_data: 'sub:el:rm' }]);
        }
        rows.push([{ text: t('link.back_preview_btn', 'en'), callback_data: 'sub:el:back' }]);
        await safeEditQueryMessage(query, t('link.edit_prompt', 'en'), { inline_keyboard: rows });
      } else if (field === 'loc') {
        await setSession(userId, SUBMISSION_STATES.LOCATION, updatedDraft);
        await safeEditQueryMessage(query, t('submit.step_location_prompt', 'en'), buildLocationPickerKeyboard());
      }
      return;
    }

    if (data.startsWith('sub:el:')) {
      if (!session || session.state !== SUBMISSION_STATES.EDIT_FIELD || draft.editing_field !== 'lnk') {
        return await failStaleSub();
      }
      await ack();
      const act = data.split(':')[2];
      if (act === 'kind' && draft.link_url) {
        await setSession(userId, SUBMISSION_STATES.LINK_KIND, draft);
        await safeEditQueryMessage(query, t('link.kind_prompt', 'en'), buildLinkKindKeyboard());
        return;
      }
      if (act === 'rm') {
        const cleaned = { ...draft, link_url: null, link_kind: null };
        delete cleaned.editing_from_preview;
        delete cleaned.editing_field;
        await setSession(userId, SUBMISSION_STATES.CONFIRM, cleaned);
        await showSubmissionPreview(cleaned, { editQuery: query });
        return;
      }
      // back
      const restored = { ...draft };
      delete restored.editing_from_preview;
      delete restored.editing_field;
      await setSession(userId, SUBMISSION_STATES.CONFIRM, restored);
      await showSubmissionPreview(restored, { editQuery: query });
      return;
    }
  }

  // 3b. Date & Time Picker callbacks
  if (data.startsWith('dp:')) {
    const parts = data.split(':');
    const action = parts[1];

    if (action === 'noop') {
      await ack();
      return;
    }
    if (action === 'past') {
      const session = await getSession(userId);
      const isHourOrMin = session?.state === SUBMISSION_STATES.PICK_HOUR || session?.state === SUBMISSION_STATES.PICK_MINUTE;
      await ack(t(isHourOrMin ? 'dp.past_hour_alert' : 'dp.past_date_alert', 'en'), true);
      return;
    }
    if (action === 'minm') {
      await ack(t('dp.min_month_alert', 'en'), true);
      return;
    }

    const session = await getSession(userId);
    const draft = session?.data || {};
    const targetLabel = draft.picker_target === 'end' ? t('dp.target_end', 'en') : t('dp.target_start', 'en');

    const failExpired = async () => {
      await ack(t('dp.expired', 'en'), true);
      await safeEditQueryMessage(query, t('dp.expired', 'en'));
    };

    if (action === 'qp') {
      const nonce = parts[2] || null;
      const v = validatePickerSession(
        session,
        [SUBMISSION_STATES.PICK_DATE, SUBMISSION_STATES.PICK_HOUR, SUBMISSION_STATES.PICK_MINUTE, SUBMISSION_STATES.PICK_EXACT_MINUTE],
        [],
        nonce
      );
      if (!v.valid) return await failExpired();
      await ack();
      await openDatePicker(userId, draft, { target: draft.picker_target || 'start', editQuery: query });
      return;
    }

    if (action === 'cal') {
      const nonce = parts[2] || null;
      const v = validatePickerSession(session, [SUBMISSION_STATES.PICK_DATE], [], nonce);
      if (!v.valid) return await failExpired();
      await ack();
      const nowC = getAddisComponents(nowSec());
      const kb = buildCalendarKeyboard({ year: nowC.year, month: nowC.month, nonce: draft.picker_nonce || '' });
      await safeEditQueryMessage(query, t('dp.prompt_pick_calendar', 'en', { targetLabel }), kb);
      return;
    }

    if (action === 'm') {
      const monthStr = parts[2];
      const nonce = parts[3] || null;
      const v = validatePickerSession(session, [SUBMISSION_STATES.PICK_DATE], [], nonce);
      if (!v.valid) return await failExpired();
      const parsedM = parseMonthStr(monthStr);
      if (!parsedM) return await failExpired();
      await ack();
      const kb = buildCalendarKeyboard({ year: parsedM.year, month: parsedM.month, nonce: draft.picker_nonce || '' });
      await safeEditQueryMessage(query, t('dp.prompt_pick_calendar', 'en', { targetLabel }), kb);
      return;
    }

    if (action === 'type') {
      const nonce = parts[2] || null;
      const v = validatePickerSession(
        session,
        [SUBMISSION_STATES.PICK_DATE, SUBMISSION_STATES.PICK_HOUR, SUBMISSION_STATES.PICK_MINUTE],
        [],
        nonce
      );
      if (!v.valid) return await failExpired();
      await ack();
      await setSession(userId, SUBMISSION_STATES.DATETIME, draft);
      await safeEditQueryMessage(query, t('submit.step_datetime_prompt', 'en'));
      return;
    }

    if (action === 'eod') {
      const nonce = parts[2] || null;
      const v = validatePickerSession(session, [SUBMISSION_STATES.PICK_DATE, SUBMISSION_STATES.PICK_HOUR], [], nonce);
      if (!v.valid) return await failExpired();
      await ack();
      const parsedD = parseDateStr(draft.picker_date) || getAddisComponents(nowSec());
      const eodSec = addisToUnixSec(parsedD.year, parsedD.month, parsedD.date, 23, 59);
      const res = finalizePickedDateTime(draft, eodSec);
      await handleFinalizedDateTime(userId, res, draft, { editQuery: query, user });
      return;
    }

    if (action === 'd') {
      const dateStr = parts[2];
      const nonce = parts[3] || null;
      const v = validatePickerSession(session, [SUBMISSION_STATES.PICK_DATE], [], nonce);
      if (!v.valid) return await failExpired();
      const parsedD = parseDateStr(dateStr);
      if (!parsedD) return await failExpired();
      await ack();
      const updatedDraft = { ...draft, picker_date: dateStr };
      delete updatedDraft.picker_hour;
      await setSession(userId, SUBMISSION_STATES.PICK_HOUR, updatedDraft);
      const dateLabel = formatShortDateLabel(parsedD.year, parsedD.month, parsedD.date);
      const kb = buildHourKeyboard({ dateStr, showOtherHours: false, nonce: updatedDraft.picker_nonce || '' });
      await safeEditQueryMessage(query, t('dp.prompt_pick_hour', 'en', { dateLabel, targetLabel }), kb);
      return;
    }

    if (action === 'oh' || action === 'bh') {
      const nonce = parts[2] || null;
      const v = validatePickerSession(
        session,
        [SUBMISSION_STATES.PICK_HOUR, SUBMISSION_STATES.PICK_MINUTE, SUBMISSION_STATES.PICK_EXACT_MINUTE],
        ['picker_date'],
        nonce
      );
      if (!v.valid) return await failExpired();
      const parsedD = parseDateStr(draft.picker_date);
      if (!parsedD) return await failExpired();
      await ack();
      await setSession(userId, SUBMISSION_STATES.PICK_HOUR, draft);
      const dateLabel = formatShortDateLabel(parsedD.year, parsedD.month, parsedD.date);
      const kb = buildHourKeyboard({
        dateStr: draft.picker_date,
        showOtherHours: action === 'oh',
        nonce: draft.picker_nonce || '',
      });
      await safeEditQueryMessage(query, t('dp.prompt_pick_hour', 'en', { dateLabel, targetLabel }), kb);
      return;
    }

    if (action === 'h') {
      const hourStr = parts[2];
      const nonce = parts[3] || null;
      const v = validatePickerSession(session, [SUBMISSION_STATES.PICK_HOUR], ['picker_date'], nonce);
      if (!v.valid) return await failExpired();
      const hour = parseInt(hourStr, 10);
      if (Number.isNaN(hour) || hour < 0 || hour > 23) return await failExpired();
      const parsedD = parseDateStr(draft.picker_date);
      if (!parsedD) return await failExpired();
      await ack();
      const updatedDraft = { ...draft, picker_hour: hour };
      await setSession(userId, SUBMISSION_STATES.PICK_MINUTE, updatedDraft);
      const dateLabel = formatShortDateLabel(parsedD.year, parsedD.month, parsedD.date);
      const hourLabel = formatHour12(hour);
      const kb = buildMinuteKeyboard({
        dateStr: draft.picker_date,
        hour,
        nonce: updatedDraft.picker_nonce || '',
      });
      await safeEditQueryMessage(query, t('dp.prompt_pick_minute', 'en', { dateLabel, hourLabel, targetLabel }), kb);
      return;
    }

    if (action === 'xm') {
      const nonce = parts[2] || null;
      const v = validatePickerSession(session, [SUBMISSION_STATES.PICK_MINUTE], ['picker_date', 'picker_hour'], nonce);
      if (!v.valid) return await failExpired();
      const parsedD = parseDateStr(draft.picker_date);
      if (!parsedD) return await failExpired();
      await ack();
      await setSession(userId, SUBMISSION_STATES.PICK_EXACT_MINUTE, draft);
      const dateLabel = formatShortDateLabel(parsedD.year, parsedD.month, parsedD.date);
      const hourLabel = formatHour12(draft.picker_hour);
      await safeEditQueryMessage(query, t('dp.prompt_exact_minute', 'en', { dateLabel, hourLabel }));
      return;
    }

    if (action === 'min') {
      const minStr = parts[2];
      const nonce = parts[3] || null;
      const v = validatePickerSession(session, [SUBMISSION_STATES.PICK_MINUTE], ['picker_date', 'picker_hour'], nonce);
      if (!v.valid) return await failExpired();
      const minute = parseInt(minStr, 10);
      const parsedD = parseDateStr(draft.picker_date);
      const hour = Number(draft.picker_hour);
      if (!parsedD || Number.isNaN(minute) || minute < 0 || minute > 59) return await failExpired();
      await ack();
      const unixSec = addisToUnixSec(parsedD.year, parsedD.month, parsedD.date, hour, minute);
      const res = finalizePickedDateTime(draft, unixSec);
      await handleFinalizedDateTime(userId, res, draft, { editQuery: query, user });
      return;
    }

    if (action === 'dur') {
      const durVal = parts[2];
      const nonce = parts[3] || null;
      const v = validatePickerSession(session, [SUBMISSION_STATES.PICK_END], ['start_datetime'], nonce);
      if (!v.valid) return await failExpired();
      await ack();
      if (durVal === 'pick') {
        await openDatePicker(userId, draft, { target: 'end', editQuery: query });
        return;
      }
      const res = applyEndDuration(draft, durVal);
      await handleFinalizedDateTime(userId, res, draft, { editQuery: query, user });
      return;
    }

    await failExpired();
    return;
  }

  // 3b. Rep edit request callbacks
  if (data.startsWith('rep:')) {
    await ack();
    if (data.startsWith('rep:edt:')) {
      const eventId = parseInt(data.split(':')[2], 10);
      const ev = await getEventById(eventId);
      if (!ev) {
        await safeEditQueryMessage(query, t('common.not_found', 'en'), MAIN_MENU_KB);
        return;
      }
      await safeEditQueryMessage(
        query,
        t('rep.edit_menu_title', 'en', { title: safeEscape(ev.title || 'Event') }),
        buildRepEditFieldKeyboard(eventId)
      );
      return;
    }

    if (data.startsWith('rep:ef:')) {
      const parts = data.split(':');
      const fieldCode = parts[2];
      const eventId = parseInt(parts[3], 10);
      if (fieldCode === 'x') {
        await clearSession(userId);
        await safeEditQueryMessage(query, t('common.cancelled', 'en'), MAIN_MENU_KB);
        return;
      }
      const fieldMap = { t: 'title', d: 'date', l: 'location', lk: 'link', dl: 'deadline' };
      const fieldName = fieldMap[fieldCode] || 'title';

      if (fieldCode === 'l') {
        await setSession(userId, REP_STATES.EDIT_INPUT, { event_id: eventId, field: 'location' });
        await safeEditQueryMessage(
          query,
          t('submit.step_location_prompt', 'en'),
          buildLocationPickerKeyboard('en', { prefix: 'rep:loc', cancelCb: `rep:ef:x:${eventId}` })
        );
        return;
      }

      if (fieldCode === 'd' || fieldCode === 'dl') {
        await openDatePicker(
          userId,
          { edit_target: 'rep', edit_event_id: eventId, edit_field: fieldName },
          { target: fieldCode === 'dl' ? 'deadline' : 'start', editQuery: query }
        );
        return;
      }

      await setSession(userId, REP_STATES.EDIT_INPUT, { event_id: eventId, field: fieldName });
      const hint = fieldName === 'link'
        ? '\n_(Send an http/https URL, or "none" to remove)_'
        : '';
      await safeEditQueryMessage(
        query,
        t('rep.edit_input_prompt', 'en', { fieldName }) + hint,
        { inline_keyboard: [[{ text: t('common.cancel', 'en'), callback_data: `rep:ef:x:${eventId}` }]] }
      );
      return;
    }

    if (data.startsWith('rep:loc:')) {
      const session = await getSession(userId);
      if (!session || session.state !== REP_STATES.EDIT_INPUT || session.data?.field !== 'location') {
        await safeEditQueryMessage(query, t('dp.expired', 'en'), MAIN_MENU_KB);
        return;
      }
      const eventId = session.data.event_id;
      const choice = data.split(':')[2];
      if (choice === 'other') {
        await safeEditQueryMessage(
          query,
          t('submit.step_location_manual', 'en'),
          { inline_keyboard: [[{ text: t('common.cancel', 'en'), callback_data: `rep:ef:x:${eventId}` }]] }
        );
        return;
      }
      const preset = PRESET_LOCATIONS[parseInt(choice, 10)];
      if (!preset) {
        await safeEditQueryMessage(query, t('dp.expired', 'en'), MAIN_MENU_KB);
        return;
      }
      await submitRepEditUpdates(userId, user, eventId, { location: preset }, `• *Location:* ${safeEscape(preset)}`, { editQuery: query });
      return;
    }
  }

  // 4. Admin moderation callbacks
  if (data.startsWith('adm:')) {
    const adminAllowed = await canPublishDirectly(userId);
    if (!adminAllowed) {
      await ack(t('common.access_denied', 'en'), true);
      return;
    }

    if (data === 'adm:pending') {
      await ack();
      const { kb: menuKb } = await getRoleMenuState(userId);
      await sendPendingQueue(query.message.chat.id, { editQuery: query, doneKeyboard: menuKb });
      return;
    }

    if (data.startsWith('adm:eapp:')) {
      const eventId = parseInt(data.split(':')[2], 10);
      try {
        const prevEvent = await getEventById(eventId);
        const { updated, requestedBy } = await approveRepEdit(userId, eventId);
        await ack();
        if (updated.channelMessageId && CHANNEL_ID) {
          const rawUp = updated.raw_content || updated.rawContent || {};
          await updateChannelMessageInPlace({
            api,
            event: updated,
            channelId: CHANNEL_ID,
            messageId: updated.channelMessageId,
            extraMessageId: rawUp.channel_extra_message_id,
          });
        }
        try { await rescheduleRemindersForEvent(updated); } catch (e) {}
        try { await notifyEventWatchers({ api, event: updated, previousEvent: prevEvent, kind: 'updated' }); } catch (e) {}
        const adminName = user.first_name || user.username || String(userId);
        await safeEditQueryMessage(
          query,
          t('admin.rep_edit_approved_card', 'en', { adminName: safeEscape(adminName), title: safeEscape(updated.title) })
        );
        if (requestedBy) {
          try {
            await api.sendMessage({
              chat_id: requestedBy,
              text: t('rep.edit_approved_dm', 'en', { title: safeEscape(updated.title) }),
              parse_mode: 'Markdown',
              reply_markup: MAIN_MENU_KB,
            });
          } catch (e) {}
        }
      } catch (err) {
        await ack(formatUserError(err), true);
      }
      return;
    }

    if (data.startsWith('adm:erej:')) {
      const eventId = parseInt(data.split(':')[2], 10);
      try {
        const { event: ev, requestedBy } = await rejectRepEdit(userId, eventId);
        await ack();
        const adminName = user.first_name || user.username || String(userId);
        await safeEditQueryMessage(
          query,
          t('admin.rep_edit_rejected_card', 'en', { adminName: safeEscape(adminName), title: safeEscape(ev.title) })
        );
        if (requestedBy) {
          try {
            await api.sendMessage({
              chat_id: requestedBy,
              text: t('rep.edit_rejected_dm', 'en', { title: safeEscape(ev.title) }),
              parse_mode: 'Markdown',
              reply_markup: MAIN_MENU_KB,
            });
          } catch (e) {}
        }
      } catch (err) {
        await ack(formatUserError(err), true);
      }
      return;
    }

    if (data.startsWith('adm:app:')) {
      const eventId = parseInt(data.split(':')[2], 10);
      let approved = null;
      try {
        approved = await approveEvent(userId, eventId);
      } catch (err) {
        if (err.code === 'ALREADY_APPROVED' || err.code === 'ALREADY_REJECTED') {
          await ack(t('admin.already_processed', 'en'), true);
          return;
        }
        await ack(formatUserError(err), true);
        return;
      }

      await ack();

      // 1. Broadcast to Public Channel
      let broadcastRes = null;
      let broadcastError = null;

      if (!isConfigured(CHANNEL_ID)) {
        broadcastError = new Error('Public channel ID (CHANNEL_ID) is not configured.');
      } else {
        try {
          broadcastRes = await broadcastEventToChannel({
            api,
            event: approved,
            channelId: CHANNEL_ID,
          });
        } catch (bErr) {
          broadcastError = bErr;
          console.error('[router] Channel broadcast error on approval:', bErr);
        }
      }

      if (broadcastError) {
        // Failed broadcast before posting: revert status to pending
        await revertEventToPending(userId, approved.id);

        // 2. Alert the admin group with retry button (sanitized error)
        if (isConfigured(ADMIN_GROUP_ID)) {
          try {
            const retryKb = buildRetryBroadcastKeyboard(approved.id);
            const safeErrText = broadcastError instanceof BotApiError
              ? (broadcastError.description || 'Telegram API error')
              : 'Channel broadcast failed. Please retry.';
            await api.sendMessage({
              chat_id: ADMIN_GROUP_ID,
              text: t('admin.broadcast_failed_alert', 'en', {
                title: safeEscape(approved.title),
                error: safeEscape(safeErrText),
              }),
              parse_mode: 'Markdown',
              reply_markup: retryKb,
            });
          } catch (e) {
            console.warn('[router] Failed to alert admin group of broadcast failure:', e);
          }
        }

        // 3. Inform the submitter
        const raw = approved.raw_content || approved.rawContent || {};
        if (raw.submitter_telegram_id) {
          try {
            await api.sendMessage({
              chat_id: raw.submitter_telegram_id,
              text: t('admin.broadcast_failed_dm', 'en', { title: safeEscape(approved.title) }),
              parse_mode: 'Markdown',
            });
          } catch (e) {}
        }

        return;
      }

      // Broadcast succeeded: persist channel message IDs (never revert to pending if DB save fails)
      if (broadcastRes?.channelMessageId) {
        await finalizeBroadcastRetry(userId, approved.id, broadcastRes.channelMessageId, broadcastRes.channelExtraMessageId);
      }

      // 2. Update Admin Group card in place
      const channelInfo = broadcastRes?.channelMessageId ? ` (Channel Post #${broadcastRes.channelMessageId})` : '';
      const adminName = user.first_name || user.username || String(userId);
      const cardSummary = t('admin.approved_card', 'en', {
        adminName: safeEscape(adminName),
        channelInfo,
        title: safeEscape(approved.title),
        club: safeEscape(approved.club_name || approved.custom_club || 'Organizer'),
        time: approved.startDatetime ? formatPreviewDateTime(approved.startDatetime) : 'TBD',
        location: safeEscape(approved.location || (approved.isOnline ? '🌐 Online' : 'N/A')),
      });
      await safeEditQueryMessage(query, cardSummary);

      // 3. Notify submitter if channel broadcast was successful
      if (broadcastRes?.channelMessageId) {
        const raw = approved.raw_content || approved.rawContent || {};
        if (raw.submitter_telegram_id) {
          try {
            await api.sendMessage({
              chat_id: raw.submitter_telegram_id,
              text: t('admin.submitter_approved_dm', 'en', { title: safeEscape(approved.title) }),
              parse_mode: 'Markdown',
            });
          } catch (e) {}
        }
      }
      return;
    }

    if (data.startsWith('adm:rej:')) {
      const eventId = parseInt(data.split(':')[2], 10);
      const ev = await getEventById(eventId);
      if (!ev || ev.status !== 'pending') {
        await ack(t('admin.already_processed', 'en'), true);
        return;
      }
      await ack();
      await setSession(userId, ADMIN_STATES.REJECT_REASON, {
        event_id: eventId,
        card_chat_id: query.message?.chat?.id || null,
        card_message_id: query.message?.message_id || null,
      });
      await api.sendMessage({
        chat_id: query.message.chat.id,
        text: t('admin.reject_reason_prompt', 'en', { title: safeEscape(ev.title) }),
        parse_mode: 'Markdown',
        reply_markup: {
          inline_keyboard: [
            [{ text: t('admin.reject_skip_btn', 'en'), callback_data: `adm:rejskip:${eventId}` }],
            [{ text: t('common.cancel', 'en'), callback_data: `adm:rejx:${eventId}` }],
          ],
        },
      });
      return;
    }

    if (data.startsWith('adm:rejskip:')) {
      const eventId = parseInt(data.split(':')[2], 10);
      const session = await getSession(userId);
      const sData = session?.state === ADMIN_STATES.REJECT_REASON ? session.data : {};
      try {
        await finalizeRejection(userId, eventId, user, '', {
          cardChatId: sData.card_chat_id,
          cardMessageId: sData.card_message_id,
          editQuery: sData.card_chat_id ? null : query,
        });
        await ack();
        await clearSession(userId);
        if (sData.card_chat_id) {
          await safeEditQueryMessage(query, '❌ Submission rejected.');
        }
      } catch (err) {
        if (err.code === 'ALREADY_APPROVED' || err.code === 'ALREADY_REJECTED') {
          await ack(t('admin.already_processed', 'en'), true);
          return;
        }
        await ack(formatUserError(err), true);
      }
      return;
    }

    if (data.startsWith('adm:rejx:')) {
      await ack();
      await clearSession(userId);
      await safeEditQueryMessage(query, t('common.cancelled', 'en'));
      return;
    }

    if (data.startsWith('adm:del_ask:')) {
      await ack();
      const eventId = parseInt(data.split(':')[2], 10);
      const ev = await getEventById(eventId);
      if (!ev) {
        await safeEditQueryMessage(query, t('common.not_found', 'en'), MAIN_MENU_KB);
        return;
      }
      await safeEditQueryMessage(
        query,
        t('events.unpublish_confirm', 'en', { title: escapeHtml(ev.title || 'Event') }),
        {
          inline_keyboard: [
            [{ text: t('events.unpublish_confirm_btn', 'en'), callback_data: `adm:del:${ev.id}` }],
            [{ text: t('common.cancel', 'en'), callback_data: `ev:v:${ev.id}` }],
          ],
        },
        'HTML'
      );
      return;
    }

    if (data.startsWith('adm:del:')) {
      await ack();
      const eventId = parseInt(data.split(':')[2], 10);
      try {
        const cancelled = await cancelOrDeleteEvent(userId, eventId);
        const raw = cancelled.raw_content || cancelled.rawContent || {};
        if (cancelled.channelMessageId && CHANNEL_ID) {
          await deleteChannelMessages({
            api,
            channelId: CHANNEL_ID,
            messageId: cancelled.channelMessageId,
            extraMessageId: raw.channel_extra_message_id,
          });
        }
        try { await notifyEventWatchers({ api, event: cancelled, kind: 'cancelled' }); } catch (e) {}
        const { kb } = await getRoleMenuState(userId);
        await safeEditQueryMessage(
          query,
          t('events.unpublished_success', 'en', { title: escapeHtml(cancelled.title || 'Event') }),
          kb,
          'HTML'
        );
      } catch (err) {
        await safeEditQueryMessage(query, formatUserError(err), MAIN_MENU_KB);
      }
      return;
    }

    if (data.startsWith('adm:edt:')) {
      await ack();
      const eventId = parseInt(data.split(':')[2], 10);
      const kb = buildAdminEditFieldKeyboard(eventId);
      await safeEditQueryMessage(query, t('admin.edit_menu_title', 'en'), kb);
      return;
    }

    if (data.startsWith('adm:ef:')) {
      await ack();
      const parts = data.split(':');
      const fieldCode = parts[2];
      const eventId = parseInt(parts[3], 10);

      if (fieldCode === 'dn') {
        // Done: return to approval card
        const ev = await getEventById(eventId);
        const card = formatAdminPendingCard(ev);
        const kb = buildAdminApprovalKeyboard(eventId);
        await safeEditQueryMessage(query, card, kb);
        return;
      }

      if (fieldCode === 'x') {
        await clearSession(userId);
        await safeEditQueryMessage(query, t('common.cancelled', 'en'), MAIN_MENU_KB);
        return;
      }

      const fieldMap = {
        t: 'title',
        d: 'date',
        l: 'location',
        c: 'category',
        cl: 'club',
        lk: 'link',
        dl: 'deadline',
      };
      const fieldName = fieldMap[fieldCode] || 'title';

      if (fieldCode === 'l') {
        await setSession(userId, ADMIN_STATES.EDIT_INPUT, { event_id: eventId, field: 'location' });
        await safeEditQueryMessage(
          query,
          t('submit.step_location_prompt', 'en'),
          buildLocationPickerKeyboard('en', { prefix: 'adm:loc', cancelCb: `adm:ef:x:${eventId}` })
        );
        return;
      }

      if (fieldCode === 'd' || fieldCode === 'dl') {
        await openDatePicker(
          userId,
          { edit_target: 'adm', edit_event_id: eventId, edit_field: fieldName },
          { target: fieldCode === 'dl' ? 'deadline' : 'start', editQuery: query }
        );
        return;
      }

      await setSession(userId, ADMIN_STATES.EDIT_INPUT, {
        event_id: eventId,
        field: fieldName,
      });

      const hint = fieldName === 'link'
        ? '\n_(Send an http/https URL, or "none" to remove)_'
        : '';
      await api.sendMessage({
        chat_id: chatId,
        text: t('admin.edit_input_prompt', 'en', { fieldName }) + hint,
        parse_mode: 'Markdown',
        reply_markup: {
          inline_keyboard: [[{ text: t('common.cancel', 'en'), callback_data: `adm:ef:x:${eventId}` }]],
        },
      });
      return;
    }

    if (data.startsWith('adm:loc:')) {
      await ack();
      const session = await getSession(userId);
      if (!session || session.state !== ADMIN_STATES.EDIT_INPUT || session.data?.field !== 'location') {
        await safeEditQueryMessage(query, t('dp.expired', 'en'), MAIN_MENU_KB);
        return;
      }
      const eventId = session.data.event_id;
      const choice = data.split(':')[2];
      if (choice === 'other') {
        await safeEditQueryMessage(
          query,
          t('submit.step_location_manual', 'en'),
          { inline_keyboard: [[{ text: t('common.cancel', 'en'), callback_data: `adm:ef:x:${eventId}` }]] }
        );
        return;
      }
      const preset = PRESET_LOCATIONS[parseInt(choice, 10)];
      if (!preset) {
        await safeEditQueryMessage(query, t('dp.expired', 'en'), MAIN_MENU_KB);
        return;
      }
      await submitAdminEditUpdates(userId, eventId, 'location', { location: preset }, { editQuery: query });
      return;
    }

    if (data.startsWith('adm:retry:')) {
      const eventId = parseInt(data.split(':')[2], 10);
      if (!isConfigured(CHANNEL_ID)) {
        await ack(t('config.channel_not_configured', 'en'), true);
        return;
      }

      let claimedEv;
      try {
        claimedEv = await claimPendingBroadcastRetry(userId, eventId);
      } catch (err) {
        if (err.code === 'NOT_FOUND') {
          await ack(t('common.not_found', 'en'), true);
          return;
        }
        if (err.code === 'ALREADY_HANDLED') {
          await ack(t('admin.already_processed', 'en'), true);
          return;
        }
        console.error('[router] Retry claim error:', err);
        await ack(t('common.error_occurred', 'en'), true);
        return;
      }

      await ack();

      let res;
      try {
        res = await broadcastEventToChannel({
          api,
          event: claimedEv,
          channelId: CHANNEL_ID,
        });
      } catch (err) {
        console.error('[router] Retry broadcast failed:', err);
        try {
          await revertEventToPending(userId, eventId);
        } catch (revErr) {
          console.error('[router] Failed to revert event to pending after failed retry:', revErr);
        }
        await safeEditQueryMessage(query, t('admin.retry_failed_generic', 'en'), buildRetryBroadcastKeyboard(eventId));
        return;
      }

      await finalizeBroadcastRetry(userId, claimedEv.id, res.channelMessageId, res.channelExtraMessageId);

      const raw = claimedEv.raw_content || claimedEv.rawContent || {};
      if (raw.submitter_telegram_id) {
        try {
          await api.sendMessage({
            chat_id: raw.submitter_telegram_id,
            text: t('admin.submitter_approved_dm', 'en', { title: safeEscape(claimedEv.title) }),
            parse_mode: 'Markdown',
          });
        } catch (e) {}
      }

      await safeEditQueryMessage(query, t('admin.retry_success', 'en'));
      return;
    }
  }

  // 5. Owner management callbacks
  if (data.startsWith('own:')) {
    if (!isConfigured(OWNER_ID)) {
      await ack(t('config.owner_not_configured', 'en'), true);
      return;
    }
    if (!isOwner(userId)) {
      await ack(t('common.access_denied', 'en'), true);
      return;
    }

    if (data === 'own:panel') {
      await ack();
      await clearSession(userId);
      await safeEditQueryMessage(query, t('owner.panel_title', 'en'), buildOwnerPanelKeyboard());
      return;
    }

    if (data === 'own:x') {
      await ack();
      await clearSession(userId);
      await safeEditQueryMessage(query, t('common.cancelled', 'en'), buildOwnerDoneKeyboard());
      return;
    }

    if (data === 'own:add_adm') {
      await ack();
      const clubsList = await getClubs();
      if (clubsList.length === 0) {
        await safeEditQueryMessage(query, t('owner.no_clubs', 'en'), buildOwnerDoneKeyboard());
        return;
      }
      const kb = buildOwnerClubPickerKeyboard(clubsList, 'add');
      await safeEditQueryMessage(query, t('owner.add_admin_step1', 'en'), kb);
      return;
    }

    if (data === 'own:rm_adm') {
      await ack();
      const clubsList = await getClubs();
      if (clubsList.length === 0) {
        await safeEditQueryMessage(query, t('owner.no_clubs', 'en'), buildOwnerDoneKeyboard());
        return;
      }
      const kb = buildOwnerClubPickerKeyboard(clubsList, 'rm');
      await safeEditQueryMessage(query, t('owner.remove_admin_step1', 'en'), kb);
      return;
    }

    if (data === 'own:cre_clb') {
      await ack();
      await setSession(userId, OWNER_STATES.CREATE_CLUB_NAME, {});
      await safeEditQueryMessage(query, t('owner.register_club_step1', 'en'), buildOwnerCancelKeyboard());
      return;
    }

    if (data === 'own:seed_ask') {
      await ack();
      await safeEditQueryMessage(query, t('owner.seed_confirm_prompt', 'en'), buildOwnerSeedConfirmKeyboard());
      return;
    }

    if (data === 'own:seed') {
      await ack();
      try {
        await cleanupExpiredSessions();
        await cleanupOldEvents();
      } catch (e) {}
      const logs = await runSeed(userId);
      const logText = logs.length > 0 ? logs.join('\n') : 'All sample categories, organizers, and events already exist.';
      await safeEditQueryMessage(query, `🌱 *Sample Data Seeded:*\n\n\`\`\`\n${logText}\n\`\`\``, buildOwnerDoneKeyboard());
      return;
    }

    if (data === 'own:officers') {
      await ack();
      const summaryText = await buildOfficersSummaryText();
      await safeEditQueryMessage(query, summaryText, buildOwnerDoneKeyboard());
      return;
    }

    if (data === 'own:admins') {
      await ack();
      const summaryText = await buildAdminsSummaryText();
      await safeEditQueryMessage(query, summaryText, buildOwnerDoneKeyboard());
      return;
    }

    if (data === 'own:digest') {
      await ack();
      await safeEditQueryMessage(query, t('digest.owner_menu', 'en'), buildOwnerDigestKeyboard());
      return;
    }

    if (data.startsWith('own:dig:')) {
      await ack();
      const action = data.split(':')[2];
      let summary = '';
      if (action === 'daily') {
        const res = await runDailyDigest({ api, channelId: CHANNEL_ID, force: true });
        summary = res.skipped
          ? 'ℹ️ No approved events scheduled for today.'
          : `✅ *Daily Digest Sent!*\n• Events: *${res.eventsCount}*\n• Channel: ${res.channelSent ? '✅' : '❌'}\n• Bot Subscribers DMed: *${res.dmSent}*`;
      } else if (action === 'weekly') {
        const res = await runWeeklyDigest({ api, channelId: CHANNEL_ID, force: true });
        summary = res.skipped
          ? 'ℹ️ No approved events scheduled for this week.'
          : `✅ *Weekly Digest Sent!*\n• Events: *${res.eventsCount}*\n• Channel: ${res.channelSent ? '✅' : '❌'}\n• Bot Subscribers DMed: *${res.dmSent}*`;
      } else if (action === 'rem') {
        const res = await processDueReminders({ api });
        summary = `⏰ *Reminders Processed:* Checked *${res.checked}*, Sent *${res.sentCount}*.`;
      }
      await safeEditQueryMessage(query, summary, buildOwnerDoneKeyboard());
      return;
    }

    if (data === 'own:stats') {
      await ack();
      const now = nowSec();
      const [approvedEvs, approvedOpps, pendingEvs, clubsList, activeAdmins] = await Promise.all([
        getEvents({ status: 'approved', programType: 'event', referenceSec: now }),
        getEvents({ status: 'approved', range: 'opportunities', referenceSec: now }),
        getEvents({ status: 'pending', referenceSec: now }),
        getClubs(),
        getActiveAdmins(),
      ]);
      const upcomingEvents = approvedEvs.filter((e) => e.startDatetime >= now - 86400).length;
      const repsCount = clubsList.reduce((acc, c) => acc + (c.officersCount || 0), 0);
      const statsText = t('owner.stats_report', 'en', {
        upcomingEvents,
        openOpps: approvedOpps.length,
        pendingCount: pendingEvs.length,
        clubsCount: clubsList.length,
        repsCount,
        adminsCount: activeAdmins.length,
      });
      await safeEditQueryMessage(query, statsText, buildOwnerDoneKeyboard());
      return;
    }

    if (data === 'own:orgs') {
      await ack();
      const clubsList = await getClubs();
      if (clubsList.length === 0) {
        await safeEditQueryMessage(query, t('owner.no_clubs', 'en'), buildOwnerDoneKeyboard());
        return;
      }
      const rows = clubsList.map((c) => {
        const icon = c.categoryType === 'office' ? '🏢' : '🏛️';
        return [{ text: `${icon} ${c.name} (${c.officersCount || 0} reps)`, callback_data: `own:org:${c.id}` }];
      });
      rows.push([{ text: t('btn.back_owner_panel', 'en'), callback_data: 'own:panel' }]);
      await safeEditQueryMessage(query, t('owner.manage_orgs_prompt', 'en'), { inline_keyboard: rows });
      return;
    }

    if (data.startsWith('own:org:')) {
      await ack();
      const clubId = parseInt(data.split(':')[2], 10);
      const club = await getClubById(clubId);
      if (!club) {
        await safeEditQueryMessage(query, t('owner.no_clubs', 'en'), buildOwnerDoneKeyboard());
        return;
      }
      const officers = await getOfficersForClub(clubId);
      const text = t('owner.org_detail_prompt', 'en', {
        name: safeEscape(club.name),
        type: safeEscape(club.categoryType || 'club'),
        count: officers.length,
      });
      await safeEditQueryMessage(query, text, {
        inline_keyboard: [
          [
            { text: '✏️ Rename', callback_data: `own:org_ren:${clubId}` },
            { text: '🗑️ Delete', callback_data: `own:org_del_ask:${clubId}` },
          ],
          [{ text: t('btn.back_owner_panel', 'en'), callback_data: 'own:panel' }],
        ],
      });
      return;
    }

    if (data.startsWith('own:org_ren:')) {
      await ack();
      const clubId = parseInt(data.split(':')[2], 10);
      const club = await getClubById(clubId);
      if (!club) {
        await safeEditQueryMessage(query, t('owner.no_clubs', 'en'), buildOwnerDoneKeyboard());
        return;
      }
      await setSession(userId, OWNER_STATES.RENAME_CLUB_INPUT, { club_id: clubId });
      await safeEditQueryMessage(
        query,
        t('owner.org_rename_prompt', 'en', { name: safeEscape(club.name) }),
        buildOwnerCancelKeyboard()
      );
      return;
    }

    if (data.startsWith('own:org_del_ask:')) {
      await ack();
      const clubId = parseInt(data.split(':')[2], 10);
      const club = await getClubById(clubId);
      if (!club) {
        await safeEditQueryMessage(query, t('owner.no_clubs', 'en'), buildOwnerDoneKeyboard());
        return;
      }
      await safeEditQueryMessage(query, t('owner.org_delete_confirm', 'en', { name: safeEscape(club.name) }), {
        inline_keyboard: [
          [{ text: '✅ Yes, Delete Organizer', callback_data: `own:org_del:${clubId}` }],
          [{ text: t('common.cancel', 'en'), callback_data: 'own:orgs' }],
        ],
      });
      return;
    }

    if (data.startsWith('own:org_del:')) {
      await ack();
      const clubId = parseInt(data.split(':')[2], 10);
      try {
        const deleted = await deleteClub(userId, clubId);
        await safeEditQueryMessage(
          query,
          t('owner.org_deleted_success', 'en', { name: safeEscape(deleted.name) }),
          buildOwnerDoneKeyboard()
        );
      } catch (err) {
        await safeEditQueryMessage(query, formatUserError(err), buildOwnerDoneKeyboard());
      }
      return;
    }

    if (data === 'own:pending') {
      await ack();
      await sendPendingQueue(query.message.chat.id, { editQuery: query, doneKeyboard: buildOwnerDoneKeyboard() });
      return;
    }

    if (data === 'own:add_mod') {
      await ack();
      await setSession(userId, OWNER_STATES.ADD_ADMIN_INPUT, {});
      await safeEditQueryMessage(query, t('owner.add_admin_prompt', 'en'), buildOwnerCancelKeyboard());
      return;
    }

    if (data === 'own:rm_mod') {
      await ack();
      const activeAdmins = await getActiveAdmins();
      if (activeAdmins.length === 0) {
        await safeEditQueryMessage(query, t('owner.no_admins', 'en'), buildOwnerDoneKeyboard());
        return;
      }
      await setSession(userId, OWNER_STATES.RM_ADMIN_INPUT, {});
      const kb = buildOwnerAdminsListKeyboard(activeAdmins);
      await safeEditQueryMessage(query, t('owner.remove_admin_prompt', 'en', { count: activeAdmins.length }), kb);
      return;
    }

    if (data.startsWith('own:rma:')) {
      await ack();
      const targetId = parseInt(data.split(':')[2], 10);
      try {
        await removeAdmin(userId, targetId);
        await clearSession(userId);
        await syncCommandsForUserId(targetId);
        const activeAdmins = await getActiveAdmins();
        const reply = t('owner.admin_removed_success', 'en', {
          adminId: targetId,
          count: activeAdmins.length,
        });
        await safeEditQueryMessage(query, reply, buildOwnerDoneKeyboard());
      } catch (err) {
        await safeEditQueryMessage(query, formatUserError(err), buildOwnerDoneKeyboard());
      }
      return;
    }

    if (data.startsWith('own:ca:')) {
      await ack();
      const clubId = parseInt(data.split(':')[2], 10);
      const club = await getClubById(clubId);
      await setSession(userId, OWNER_STATES.ADD_OFFICER_INPUT, { club_id: clubId });
      const prompt = t('owner.add_admin_step2', 'en', { clubName: safeEscape(club?.name || `Club #${clubId}`) });
      await safeEditQueryMessage(query, prompt, buildOwnerCancelKeyboard());
      return;
    }

    if (data.startsWith('own:cr:')) {
      await ack();
      const clubId = parseInt(data.split(':')[2], 10);
      const club = await getClubById(clubId);
      const officers = await getOfficersForClub(clubId);
      if (officers.length === 0) {
        await safeEditQueryMessage(
          query,
          t('owner.remove_admin_no_officers', 'en', { clubName: safeEscape(club?.name || `Club #${clubId}`) }),
          buildOwnerDoneKeyboard()
        );
        return;
      }
      await setSession(userId, OWNER_STATES.RM_OFFICER_INPUT, { club_id: clubId });
      const kb = buildOwnerOfficersListKeyboard(clubId, officers);
      const prompt = t('owner.remove_admin_list', 'en', {
        clubName: safeEscape(club?.name || `Club #${clubId}`),
        count: officers.length,
      });
      await safeEditQueryMessage(query, prompt, kb);
      return;
    }

    if (data.startsWith('own:rmo:')) {
      await ack();
      const parts = data.split(':');
      const clubId = parseInt(parts[2], 10);
      const officerId = parseInt(parts[3], 10);
      try {
        const { club, officers } = await removeOfficer(userId, clubId, officerId);
        await clearSession(userId);
        await syncCommandsForUserId(officerId);
        const officersListStr = officers.length > 0 ? officers.map((o) => `\`${o}\``).join(', ') : '_None_';
        const reply = t('owner.officer_removed_success', 'en', {
          clubName: safeEscape(club.name),
          officerId,
          count: officers.length,
          officersList: officersListStr,
        });
        await safeEditQueryMessage(query, reply, buildOwnerDoneKeyboard());
      } catch (err) {
        await safeEditQueryMessage(query, formatUserError(err), buildOwnerDoneKeyboard());
      }
      return;
    }

    if (data.startsWith('own:ot:')) {
      await ack();
      const orgType = data.split(':')[2] === 'office' ? 'office' : 'club';
      const session = await getSession(userId);
      const clubName = session?.data?.name;
      if (!clubName) {
        await safeEditQueryMessage(query, '⚠️ Session expired. Please start again with /add_club.', buildOwnerDoneKeyboard());
        await clearSession(userId);
        return;
      }
      await setSession(userId, OWNER_STATES.CREATE_CLUB_GENRE, { name: clubName, orgType });
      if (orgType === 'office') {
        try {
          const created = await createClub(userId, { name: clubName, categoryType: 'office' });
          await clearSession(userId);
          const reply = t('owner.club_registered_success', 'en', {
            clubName: safeEscape(created.name),
            genre: safeEscape(created.categoryType),
            clubId: created.id,
          });
          await safeEditQueryMessage(query, reply, buildOwnerDoneKeyboard());
        } catch (err) {
          await safeEditQueryMessage(query, formatUserError(err), buildOwnerDoneKeyboard());
        }
        return;
      }
      await safeEditQueryMessage(
        query,
        t('owner.register_club_step2', 'en', { clubName: safeEscape(clubName) }),
        buildClubGenreKeyboard()
      );
      return;
    }

    if (data.startsWith('own:g:')) {
      await ack();
      const genre = data.split(':')[2];
      const session = await getSession(userId);
      const clubName = session?.data?.name;
      const orgType = session?.data?.orgType || 'club';
      if (!clubName) {
        await safeEditQueryMessage(query, '⚠️ Session expired. Please start again with /add_club.', buildOwnerDoneKeyboard());
        await clearSession(userId);
        return;
      }
      try {
        const created = await createClub(userId, {
          name: clubName,
          categoryType: orgType === 'office' ? 'office' : genre,
        });
        await clearSession(userId);
        const reply = t('owner.club_registered_success', 'en', {
          clubName: safeEscape(created.name),
          genre: safeEscape(created.categoryType),
          clubId: created.id,
        });
        await safeEditQueryMessage(query, reply, buildOwnerDoneKeyboard());
      } catch (err) {
        await safeEditQueryMessage(query, formatUserError(err), buildOwnerDoneKeyboard());
      }
      return;
    }
  }

  await ack();
}

