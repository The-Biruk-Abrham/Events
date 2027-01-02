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
import { resolveChannelLinkOpts, resolveBotUsername } from './links.js';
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

async function resolveDigestLinkOpts(api) {
  const [channelOpts, botUsername] = await Promise.all([
    resolveChannelLinkOpts(api),
    resolveBotUsername(api),
  ]);
  return { ...channelOpts, botUsername };
}

function appendDigestFooter(bodyHtml, remaining, moreLine, linkOpts) {
  const parts = [bodyHtml];
  if (remaining > 0) {
    parts.push(`<i>${moreLine}</i>`);
  }
  if (linkOpts?.channelUsername) {
    const clean = String(linkOpts.channelUsername).trim().replace(/^@/, '');
    if (clean) parts.push(`@${escapeHtml(clean)}`);
  }
  return parts.join('\n\n');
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

  const linkOpts = await resolveDigestLinkOpts(api);
  const { text: rawBodyHtml, pageEvents, startIdx, totalCount } = formatTodayEvents(todayEvents, 1, 25, 'en', referenceSec, linkOpts);
  const remaining = totalCount - pageEvents.length;
  const bodyHtml = appendDigestFooter(
    rawBodyHtml,
    remaining,
    `…plus ${remaining} more — open /today in the bot to see all.`,
    linkOpts
  );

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
  const subRows = [];
  if (detailButtons.length > 0) subRows.push(detailButtons);
  if (remaining > 0) subRows.push([{ text: '☀️ View All Today', callback_data: 'btn:today' }]);
  subRows.push([{ text: t('common.main_menu', 'en'), callback_data: 'btn:main_menu' }]);
  const subKb = { inline_keyboard: subRows };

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

  const linkOpts = await resolveDigestLinkOpts(api);
  const { text: rawBodyHtml, pageEvents, startIdx, totalCount } = formatWeekEvents(weekEvents, 1, 30, 'en', referenceSec, linkOpts);
  const remaining = totalCount - pageEvents.length;
  const bodyHtml = appendDigestFooter(
    rawBodyHtml,
    remaining,
    `…plus ${remaining} more — open /week in the bot to see all.`,
    linkOpts
  );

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
  const subRows = [];
  if (detailButtons.length > 0) subRows.push(detailButtons);
  if (remaining > 0) subRows.push([{ text: '🗓️ View Full Week', callback_data: 'btn:week' }]);
  subRows.push([{ text: t('common.main_menu', 'en'), callback_data: 'btn:main_menu' }]);
  const subKb = { inline_keyboard: subRows };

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
 * Builds human-readable "changed from X to Y" lines comparing previousEvent and event.
 */
function buildEventDiffLines(prev, next) {
  if (!prev || !next) return [];
  const diffs = [];

  const prevTitle = (prev.title || '').trim();
  const nextTitle = (next.title || '').trim();
  if (prevTitle !== nextTitle && nextTitle) {
    diffs.push(`• <b>Title:</b> changed from <i>${escapeHtml(prevTitle || 'None')}</i> to <b>${escapeHtml(nextTitle)}</b>`);
  }

  const prevLoc = (prev.location || '').trim();
  const nextLoc = (next.location || '').trim();
  if (prevLoc !== nextLoc) {
    diffs.push(`• <b>Location:</b> changed from <i>${escapeHtml(prevLoc || 'None')}</i> to <b>${escapeHtml(nextLoc || 'None')}</b>`);
  }

  const prevStart = prev.startDatetime ?? prev.start_datetime ?? null;
  const nextStart = next.startDatetime ?? next.start_datetime ?? null;
  if (prevStart !== nextStart && nextStart) {
    const fromStr = prevStart ? formatPreviewDateTime(prevStart) : 'TBD';
    const toStr = formatPreviewDateTime(nextStart);
    diffs.push(`• <b>Date/Time:</b> changed from <i>${escapeHtml(fromStr)}</i> to <b>${escapeHtml(toStr)}</b>`);
  }

  const prevDl = prev.deadlineDatetime ?? prev.deadline_datetime ?? null;
  const nextDl = next.deadlineDatetime ?? next.deadline_datetime ?? null;
  if (prevDl !== nextDl) {
    const fromStr = prevDl ? formatPreviewDateTime(prevDl) : 'None';
    const toStr = nextDl ? formatPreviewDateTime(nextDl) : 'Removed';
    diffs.push(`• <b>Deadline:</b> changed from <i>${escapeHtml(fromStr)}</i> to <b>${escapeHtml(toStr)}</b>`);
  }

  const prevLink = (prev.linkUrl ?? prev.link_url ?? '').trim();
  const nextLink = (next.linkUrl ?? next.link_url ?? '').trim();
  if (prevLink !== nextLink) {
    diffs.push(`• <b>Link:</b> changed from <i>${escapeHtml(prevLink || 'None')}</i> to <b>${escapeHtml(nextLink || 'Removed')}</b>`);
  }

  const prevCat = (prev.category_name || prev.categoryName || '').trim();
  const nextCat = (next.category_name || next.categoryName || '').trim();
  if (prevCat && nextCat && prevCat !== nextCat) {
    diffs.push(`• <b>Category:</b> changed from <i>${escapeHtml(prevCat)}</i> to <b>${escapeHtml(nextCat)}</b>`);
  }

  const prevClub = (prev.club_name || prev.clubName || '').trim();
  const nextClub = (next.club_name || next.clubName || '').trim();
  if (prevClub && nextClub && prevClub !== nextClub) {
    diffs.push(`• <b>Organizer:</b> changed from <i>${escapeHtml(prevClub)}</i> to <b>${escapeHtml(nextClub)}</b>`);
  }

  return diffs;
}

/**
 * Immediately alerts users who clicked Notify Me if an event is updated or cancelled.
 */
export async function notifyEventWatchers({ api, event, previousEvent = null, kind = 'updated' }) {
  if (!event || !event.id) return 0;
  const userIds = await getReminderUserIdsForEvent(event.id);
  if (userIds.length === 0) return 0;

  const titleEsc = escapeHtml(event.title || 'Event');
  let text;
  if (kind === 'cancelled') {
    text = `🚫 <b>Event Cancelled: ${titleEsc}</b>\n\nAn event you set a reminder for has been cancelled/unpublished.`;
  } else {
    const diffLines = buildEventDiffLines(previousEvent, event);
    const changesBlock = diffLines.length > 0
      ? `\n\n<b>What changed:</b>\n${diffLines.join('\n')}`
      : '\n\nDetails for an event you\'re watching were updated. Tap below to check the latest time/venue:';
    text = `✏️ <b>Event Updated: ${titleEsc}</b>${changesBlock}`;
  }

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
