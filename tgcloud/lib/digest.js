// lib/digest.js
// Organized Daily (2 LT) and Weekly (Sunday 2 LT) digest broadcaster + Notify Me reminder runner.

import { getEvents, getEventById } from './services/events.js';
import {
  getActiveSubscribers,
  unsubscribeAll,
  getDueReminders,
  markReminderSent,
  getReminderUserIdsForEvent,
  hasDigestBeenSent,
  markDigestSent,
} from './services/notifications.js';
import { formatTodayEvents, formatWeekEvents, escapeHtml } from './formatters.js';
import { resolveChannelLinkOpts } from './links.js';
import { getAddisComponents, nowSec, formatPreviewDateTime } from './time.js';
import { isConfigured } from './config.js';
import { t } from './i18n.js';

function isBlockedError(err) {
  const code = err?.code || err?.error_code;
  const desc = String(err?.description || err?.message || '').toLowerCase();
  return code === 403 || desc.includes('blocked') || desc.includes('deactivated') || desc.includes('chat not found');
}

async function safeSendHtml(api, chatId, text, replyMarkup = undefined) {
  try {
    await api.sendMessage({
      chat_id: chatId,
      text,
      parse_mode: 'HTML',
      link_preview_options: { is_disabled: true },
      reply_markup: replyMarkup,
    });
    return { ok: true, blocked: false };
  } catch (err) {
    if (isBlockedError(err)) {
      return { ok: false, blocked: true };
    }
    console.warn(`[digest] Failed to send to ${chatId}:`, err);
    return { ok: false, blocked: false };
  }
}

export async function runDailyDigest({ api, channelId, force = false, referenceSec = nowSec() }) {
  const c = getAddisComponents(referenceSec);
  const digestKey = `daily:${c.year}-${String(c.month).padStart(2, '0')}-${String(c.date).padStart(2, '0')}`;

  if (!force && (await hasDigestBeenSent(digestKey))) {
    return { skipped: true, reason: 'already_sent', digestKey };
  }

  const todayEvents = await getEvents({ status: 'approved', range: 'today', referenceSec });
  if (todayEvents.length === 0) {
    return { skipped: true, reason: 'no_events', digestKey };
  }

  const linkOpts = await resolveChannelLinkOpts(api);
  const { text: bodyHtml, pageEvents, startIdx } = formatTodayEvents(todayEvents, 1, 8, 'en', referenceSec, linkOpts);

  let channelSent = false;
  if (isConfigured(channelId)) {
    const res = await safeSendHtml(api, channelId, bodyHtml);
    channelSent = res.ok;
  }

  const subs = await getActiveSubscribers('dailyDigest');
  const detailButtons = pageEvents.slice(0, 8).map((ev, idx) => ({
    text: `🔍 #${startIdx + idx + 1}`,
    callback_data: `ev:v:${ev.id}`,
  }));
  const subKb = detailButtons.length > 0
    ? { inline_keyboard: [detailButtons, [{ text: t('common.main_menu', 'en'), callback_data: 'btn:main_menu' }]] }
    : { inline_keyboard: [[{ text: t('common.main_menu', 'en'), callback_data: 'btn:main_menu' }]] };

  let dmSent = 0;
  for (const s of subs) {
    const r = await safeSendHtml(api, s.userId, bodyHtml, subKb);
    if (r.ok) dmSent++;
    else if (r.blocked) await unsubscribeAll(s.userId);
  }

  await markDigestSent(digestKey, referenceSec);
  return { skipped: false, digestKey, eventsCount: todayEvents.length, channelSent, dmSent };
}

export async function runWeeklyDigest({ api, channelId, force = false, referenceSec = nowSec() }) {
  const c = getAddisComponents(referenceSec);
  const digestKey = `weekly:${c.year}-${String(c.month).padStart(2, '0')}-${String(c.date).padStart(2, '0')}`;

  if (!force && (await hasDigestBeenSent(digestKey))) {
    return { skipped: true, reason: 'already_sent', digestKey };
  }

  const weekEvents = await getEvents({ status: 'approved', range: 'week', referenceSec });
  if (weekEvents.length === 0) {
    return { skipped: true, reason: 'no_events', digestKey };
  }

  const linkOpts = await resolveChannelLinkOpts(api);
  const { text: bodyHtml, pageEvents, startIdx } = formatWeekEvents(weekEvents, 1, 10, 'en', referenceSec, linkOpts);

  let channelSent = false;
  if (isConfigured(channelId)) {
    const res = await safeSendHtml(api, channelId, bodyHtml);
    channelSent = res.ok;
  }

  const subs = await getActiveSubscribers('weeklyDigest');
  const detailButtons = pageEvents.slice(0, 8).map((ev, idx) => ({
    text: `🔍 #${startIdx + idx + 1}`,
    callback_data: `ev:v:${ev.id}`,
  }));
  const subKb = detailButtons.length > 0
    ? { inline_keyboard: [detailButtons, [{ text: t('common.main_menu', 'en'), callback_data: 'btn:main_menu' }]] }
    : { inline_keyboard: [[{ text: t('common.main_menu', 'en'), callback_data: 'btn:main_menu' }]] };

  let dmSent = 0;
  for (const s of subs) {
    const r = await safeSendHtml(api, s.userId, bodyHtml, subKb);
    if (r.ok) dmSent++;
    else if (r.blocked) await unsubscribeAll(s.userId);
  }

  await markDigestSent(digestKey, referenceSec);
  return { skipped: false, digestKey, eventsCount: weekEvents.length, channelSent, dmSent };
}

export async function processDueReminders({ api, referenceSec = nowSec() }) {
  const due = await getDueReminders(referenceSec);
  let sentCount = 0;

  for (const rem of due) {
    const ev = await getEventById(rem.eventId);
    if (!ev || ev.status !== 'approved') {
      await markReminderSent(rem.id, referenceSec);
      continue;
    }

    const pType = ev.programType || ev.program_type || 'event';
    const timeText = pType === 'event'
      ? formatPreviewDateTime(ev.startDatetime)
      : (ev.deadlineDatetime ? `Deadline: ${formatPreviewDateTime(ev.deadlineDatetime)}` : '');

    const msg =
      `⏰ <b>Reminder: ${escapeHtml(ev.title || 'Event')}</b>\n\n` +
      (timeText ? `📅 ${escapeHtml(timeText)}\n` : '') +
      (ev.location ? `📍 ${escapeHtml(ev.location)}\n` : '') +
      (ev.isOnline ? `🌐 Online\n` : '') +
      `\nTap below to view full details:`;

    const kb = {
      inline_keyboard: [
        [{ text: '🔍 View Details', callback_data: `ev:v:${ev.id}` }],
        [{ text: t('common.main_menu', 'en'), callback_data: 'btn:main_menu' }],
      ],
    };

    const r = await safeSendHtml(api, rem.userId, msg, kb);
    if (r.ok) sentCount++;
    await markReminderSent(rem.id, referenceSec);
  }

  return { checked: due.length, sentCount };
}

/**
 * Immediately alerts users who clicked Notify Me if an event is updated or cancelled.
 */
export async function notifyEventWatchers({ api, event, kind = 'updated' }) {
  if (!event || !event.id) return 0;
  const userIds = await getReminderUserIdsForEvent(event.id);
  if (userIds.length === 0) return 0;

  const titleEsc = escapeHtml(event.title || 'Event');
  const text = kind === 'cancelled'
    ? `🚫 <b>Event Cancelled: ${titleEsc}</b>\n\nAn event you set a reminder for has been cancelled/unpublished.`
    : `✏️ <b>Event Updated: ${titleEsc}</b>\n\nDetails for an event you're watching were updated. Tap below to check the latest time/venue:`;

  const kb = kind === 'cancelled'
    ? { inline_keyboard: [[{ text: t('common.main_menu', 'en'), callback_data: 'btn:main_menu' }]] }
    : {
      inline_keyboard: [
        [{ text: '🔍 View Updated Details', callback_data: `ev:v:${event.id}` }],
        [{ text: t('common.main_menu', 'en'), callback_data: 'btn:main_menu' }],
      ],
    };

  let sent = 0;
  for (const uid of userIds) {
    const r = await safeSendHtml(api, uid, text, kb);
    if (r.ok) sent++;
  }
  return sent;
}
