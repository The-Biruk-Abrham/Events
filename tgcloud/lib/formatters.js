// lib/formatters.js
// Event formatting for Telegram messages and channel broadcasts.
// Pure functions, safe for testing outside tgcloud.

import {
  DAYS_SHORT,
  MONTHS_SHORT,
  nowSec,
  getAddisComponents,
  formatDateFull,
  formatTime12,
  formatTimeRange,
  getTodayRange,
  getWeekRange,
} from './time.js';
import { t } from './i18n.js';
import { buildChannelPostUrl } from './links.js';
import { formatPickerConfirmation } from './datepicker.js';

export const TELEGRAM_MAX_MESSAGE_LENGTH = 4096;
const CARD_DIVIDER = '┈┈┈┈┈┈┈┈┈┈┈┈┈┈';

export const CATEGORY_EMOJIS = {
  academic: '🎓',
  'career/workshop': '💼',
  sports: '⚽',
  entertainment: '🎭',
  'club social': '🎉',
  religious: '🕊️',
  other: '📌',
};

/**
 * Escapes characters for Telegram HTML parse mode (&, <, >).
 */
export function escapeHtml(text) {
  if (text === null || text === undefined) return '';
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/**
 * Escapes characters for Telegram Markdown V1 to prevent parsing errors.
 */
export function safeEscape(text) {
  if (text === null || text === undefined) return '';
  const s = String(text);
  return s.replace(/[\\*_[\]`]/g, (ch) => `\\${ch}`);
}

/**
 * Returns matching emoji for an event category.
 */
export function getCategoryEmoji(categoryName = '') {
  if (!categoryName) return '📌';
  const key = String(categoryName).toLowerCase().trim();
  return CATEGORY_EMOJIS[key] || '📌';
}

/**
 * Computes event status tag at view time:
 * - "🔴 Live now" if now is between start and end (first 2 hours if no end time)
 * - "⏳ Starts in Xh Ym" / "⏳ Starts in Xm" if starting within 24 hours
 * - "✅ Ended" afterwards
 */
export function getEventStatusTag(event, referenceSec = nowSec(), lang = 'en') {
  const start = event?.start_datetime ?? event?.startDatetime;
  if (start === null || start === undefined) return '';
  const end = event?.end_datetime ?? event?.endDatetime;
  const effectiveEnd = (end !== null && end !== undefined) ? end : (start + 2 * 3600);

  if (referenceSec >= start && referenceSec < effectiveEnd) {
    return t('events.status_live', lang);
  }
  if (referenceSec >= effectiveEnd) {
    return t('events.status_ended', lang);
  }

  const diffSec = start - referenceSec;
  if (diffSec < 86400) {
    const totalMins = Math.max(1, Math.ceil(diffSec / 60));
    const hours = Math.floor(totalMins / 60);
    const mins = totalMins % 60;
    let timeStr = '';
    if (hours > 0 && mins > 0) {
      timeStr = `${hours}h ${mins}m`;
    } else if (hours > 0) {
      timeStr = `${hours}h`;
    } else {
      timeStr = `${mins}m`;
    }
    return t('events.status_starts_in', lang, { time: timeStr });
  }

  return '';
}

/**
 * Extracts and truncates a clean plain-text snippet (~110 chars on word boundary)
 * from raw_content.caption or event.description.
 */
export function buildEventSnippet(event, maxLen = 110) {
  const raw = event?.raw_content || event?.rawContent || {};
  const source = (raw.caption || event?.description || '').trim();
  if (!source) return '';

  // Strip common markup characters and collapse newlines/whitespace
  const clean = source
    .replace(/[*_`~[\]\\]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (!clean) return '';
  if (clean.length <= maxLen) return clean;

  const sliced = clean.slice(0, maxLen);
  const lastSpace = sliced.lastIndexOf(' ');
  const cut = lastSpace > Math.floor(maxLen * 0.4) ? sliced.slice(0, lastSpace) : sliced;
  return `${cut.trimEnd()}…`;
}

/**
 * Formats remaining time until a deadline (e.g. "2d 5h", "3h 15m", "45m").
 */
export function formatDeadlineRemaining(deadlineSec, referenceSec = nowSec(), lang = 'en') {
  const diff = Number(deadlineSec) - Number(referenceSec);
  if (diff <= 0) return t('events.status_ended', lang);
  const totalMins = Math.max(1, Math.ceil(diff / 60));
  const days = Math.floor(totalMins / (60 * 24));
  const hours = Math.floor((totalMins % (60 * 24)) / 60);
  const mins = totalMins % 60;
  let str = '';
  if (days > 0) {
    str = hours > 0 ? `${days}d ${hours}h` : `${days}d`;
  } else if (hours > 0) {
    str = mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
  } else {
    str = `${mins}m`;
  }
  return t('events.deadline_remaining', lang, { time: str });
}

/**
 * Formats location line including "🌐 Online" if online flag is present.
 */
function formatLocationLine(event, lang = 'en') {
  const raw = event?.raw_content || event?.rawContent || {};
  const loc = (event?.location || '').trim();
  const isOnline = Boolean(
    event?.online ||
    event?.isOnline ||
    event?.is_online ||
    raw.online
  );
  const onlineBadge = t('events.online_badge', lang);

  if (loc && isOnline) {
    return `📍 ${escapeHtml(loc)} · ${onlineBadge}`;
  }
  if (loc) {
    return `📍 ${escapeHtml(loc)}`;
  }
  if (isOnline) {
    return `📍 ${onlineBadge}`;
  }
  return '';
}

/**
 * Formats a compact HTML event card for /today, /week, /online, /deadlines, /opportunities, and /events.
 */
export function formatEventCard(event, {
  referenceSec = nowSec(),
  showDate = false,
  showStatus = true,
  showDeadline = false,
  showTypeBadge = false,
  index = null,
  lang = 'en',
  linkOpts = undefined,
} = {}) {
  const startSec = event.start_datetime ?? event.startDatetime;
  const endSec = event.end_datetime ?? event.endDatetime;
  const deadlineSec = event.deadline_datetime ?? event.deadlineDatetime;
  const pType = event.program_type || event.programType || 'event';
  const timeStr = formatTimeRange(startSec, endSec);
  const catName = event.category_name || event.categoryName || event.custom_category || event.customCategory || 'General';
  const emoji = getCategoryEmoji(catName);
  const title = escapeHtml(event.title || 'Untitled Event');
  const rawClub = (event.club_name || event.clubName || event.custom_club || event.customClub || '').trim();
  const statusTag = (showStatus && pType === 'event') ? getEventStatusTag(event, referenceSec, lang) : '';

  const numPrefix = Number.isInteger(index) && index > 0 ? `<b>#${index}</b> · ` : '';
  const lines = [`${numPrefix}${emoji} <b>${title}</b>`];

  if (showTypeBadge && pType !== 'event') {
    const typeText = pType === 'opportunity' ? t('events.type_opportunity', lang) : t('events.type_announcement', lang);
    lines.push(`<i>${escapeHtml(typeText)}</i>`);
  }

  const useDeadlineLine = (showDeadline || (showTypeBadge && pType !== 'event')) && deadlineSec;
  if (useDeadlineLine) {
    const dlText = formatPickerConfirmation(deadlineSec);
    const rem = formatDeadlineRemaining(deadlineSec, referenceSec, lang);
    lines.push(`⏰ Deadline: ${escapeHtml(dlText)} (${escapeHtml(rem)})`);
  } else if (pType === 'event') {
    let timeLine = `🕑 ${timeStr}`;
    if (showDate && (startSec || startSec === 0)) {
      const c = getAddisComponents(startSec);
      const shortDate = `${DAYS_SHORT[c.dayOfWeek]} ${c.date} ${MONTHS_SHORT[c.month - 1]}`;
      timeLine = `🕑 ${shortDate} · ${timeStr}`;
    }
    if (statusTag) {
      timeLine += `   ${statusTag}`;
    }
    lines.push(timeLine);
  } else if (startSec || startSec === 0) {
    const c = getAddisComponents(startSec);
    const shortDate = `${DAYS_SHORT[c.dayOfWeek]} ${c.date} ${MONTHS_SHORT[c.month - 1]}`;
    lines.push(pType === 'opportunity' ? `📅 Opens: ${shortDate}` : `📅 ${shortDate}`);
  }

  if (!useDeadlineLine && pType === 'event' && deadlineSec && deadlineSec > referenceSec) {
    const dc = getAddisComponents(deadlineSec);
    const dlShort = `${DAYS_SHORT[dc.dayOfWeek]} ${dc.date} ${MONTHS_SHORT[dc.month - 1]}`;
    lines.push(t('events.register_by', lang, { date: escapeHtml(dlShort) }));
  }

  const locLine = formatLocationLine(event, lang);
  if (locLine) {
    lines.push(locLine);
  }

  if (rawClub) {
    lines.push(`🏛 ${escapeHtml(rawClub)}`);
  }

  const snippet = buildEventSnippet(event, 110);
  if (snippet) {
    lines.push(`<blockquote>${escapeHtml(snippet)}</blockquote>`);
  }

  const postUrl = buildChannelPostUrl(event, linkOpts);
  if (postUrl) {
    lines.push(`<a href="${escapeHtml(postUrl)}">${t('events.read_more', lang)}</a>`);
  }

  return lines.join('\n');
}

/**
 * Formats full detailed HTML view of a single event in Addis Ababa time.
 */
export function formatSingleEvent(event, {
  referenceSec = nowSec(),
  lang = 'en',
} = {}) {
  const startSec = event.start_datetime ?? event.startDatetime;
  const endSec = event.end_datetime ?? event.endDatetime;
  const deadlineSec = event.deadline_datetime ?? event.deadlineDatetime;
  const pType = event.program_type || event.programType || 'event';
  const linkUrl = (event.link_url ?? event.linkUrl ?? '').trim();
  const linkKind = event.link_kind ?? event.linkKind ?? 'info';
  const dateStr = formatDateFull(startSec);
  const timeStr = formatTimeRange(startSec, endSec);
  const statusTag = pType === 'event' ? getEventStatusTag(event, referenceSec, lang) : '';

  const catName = event.category_name || event.categoryName || event.custom_category || event.customCategory || 'General';
  const emoji = getCategoryEmoji(catName);
  const title = escapeHtml(event.title || 'Untitled Event');
  const rawClub = (event.club_name || event.clubName || event.custom_club || event.customClub || '').trim();
  const categoryEscaped = escapeHtml(catName);

  const isCustomClub = Boolean(event.is_custom_club || (!event.clubId && !event.club && (event.custom_club || event.customClub)));
  const isCustomCat = Boolean(event.is_custom_category || (!event.categoryId && !event.category && (event.custom_category || event.customCategory)));

  const lines = [
    `${emoji} <b>${title}</b>`,
    CARD_DIVIDER,
  ];

  if (pType !== 'event') {
    const typeText = pType === 'opportunity' ? t('events.type_opportunity', lang) : t('events.type_announcement', lang);
    lines.push(`<i>${escapeHtml(typeText)}</i>`);
  }

  if (rawClub) {
    const clubEsc = escapeHtml(rawClub);
    lines.push(
      isCustomClub
        ? `🏛 <b>Organizer:</b> ${clubEsc} <i>(CUSTOM / UNVERIFIED ENTRY)</i>`
        : `🏛 <b>Organizer:</b> ${clubEsc}`
    );
  }

  lines.push(
    isCustomCat
      ? `${emoji} <b>Category:</b> ${categoryEscaped} <i>(CUSTOM / UNLISTED)</i>`
      : `${emoji} <b>Category:</b> ${categoryEscaped}`
  );

  if (pType === 'event') {
    lines.push(`📅 <b>Date:</b> ${escapeHtml(dateStr)}`);
    lines.push(`🕑 <b>Time:</b> ${escapeHtml(timeStr)}${statusTag ? `   ${statusTag}` : ''}`);
  } else if (startSec || startSec === 0) {
    const dtLabel = pType === 'opportunity' ? 'Opens' : 'Date';
    lines.push(`📅 <b>${dtLabel}:</b> ${escapeHtml(dateStr)}`);
  }

  if (deadlineSec) {
    const rem = formatDeadlineRemaining(deadlineSec, referenceSec, lang);
    lines.push(`⏰ <b>Deadline:</b> ${escapeHtml(formatPickerConfirmation(deadlineSec))} (${escapeHtml(rem)})`);
  }

  const locLine = formatLocationLine(event, lang);
  if (locLine) {
    lines.push(locLine.replace(/^📍 /, '📍 <b>Location:</b> '));
  }

  if (linkUrl) {
    const kindKey = ['join', 'register', 'apply', 'info'].includes(linkKind) ? linkKind : 'info';
    const kindLabel = t(`link.btn.${kindKey}`, lang);
    lines.push(`<b>${escapeHtml(kindLabel)}:</b> <a href="${escapeHtml(linkUrl)}">${escapeHtml(linkUrl)}</a>`);
  }

  const recPattern = event.recurrence_pattern || event.recurrencePattern;
  if (event.recurring && recPattern) {
    lines.push(`🔄 <b>Recurrence:</b> ${escapeHtml(recPattern)}`);
  }

  const raw = event.raw_content || event.rawContent || {};
  const caption = (raw.caption || event.description || '').trim();
  if (caption) {
    lines.push('');
    lines.push('📝 <b>Details:</b>');
    lines.push(escapeHtml(caption));
  }

  return lines.join('\n');
}

/**
 * Dynamically paginates rendered items so every page stays strictly <= maxLen (4096).
 */
function paginateFormattedItems({
  header,
  items,
  itemStrings,
  separator,
  page = 1,
  pageSize = 5,
  lang = 'en',
  maxLen = TELEGRAM_MAX_MESSAGE_LENGTH,
}) {
  const totalCount = items.length;
  const maxFooterLen = t('common.page_footer_html', lang, { page: 999, total: 999 }).length + 4;

  const pages = [];
  let idx = 0;
  while (idx < itemStrings.length) {
    let end = Math.min(idx + pageSize, itemStrings.length);
    while (end > idx + 1) {
      const candidateBody = itemStrings.slice(idx, end).join(separator);
      if (header.length + candidateBody.length + maxFooterLen <= maxLen) {
        break;
      }
      end--;
    }
    let body = itemStrings.slice(idx, end).join(separator);
    const availableForBody = maxLen - header.length - maxFooterLen;
    if (body.length > availableForBody && availableForBody > 20) {
      body = body.slice(0, availableForBody - 1) + '…';
    }
    pages.push({
      startIdx: idx,
      endIdx: end,
      body,
    });
    idx = end;
  }

  const totalPages = Math.max(1, pages.length);
  const currentPage = Math.max(1, Math.min(page, totalPages));
  const chosen = pages[currentPage - 1];
  const footer = totalPages > 1
    ? t('common.page_footer_html', lang, { page: currentPage, total: totalPages })
    : '';

  return {
    text: header + chosen.body + footer,
    totalPages,
    totalCount,
    pageEvents: items.slice(chosen.startIdx, chosen.endIdx),
    startIdx: chosen.startIdx,
  };
}

/**
 * Formats a single compact clickable line for Today/Week lists and digests:
 * `- <a href="postUrl">Title</a> · 3:00 PM` (falls back to bot deep-link if no channel post).
 */
export function formatCompactEventLine(
  ev,
  { referenceSec = nowSec(), linkOpts = undefined } = {}
) {
  const title = escapeHtml(ev.title || 'Untitled Event');
  const channelMsgId = ev.channelMessageId || ev.channel_message_id;
  let postUrl = buildChannelPostUrl(channelMsgId, linkOpts);
  if (!postUrl && linkOpts?.botUsername && ev.id) {
    const cleanBot = String(linkOpts.botUsername).trim().replace(/^@/, '');
    if (cleanBot) {
      postUrl = `https://t.me/${cleanBot}?start=ev_${ev.id}`;
    }
  }

  const titleHtml = postUrl ? `<a href="${escapeHtml(postUrl)}">${title}</a>` : title;
  const startSec = ev.start_datetime ?? ev.startDatetime;
  const endSec = ev.end_datetime ?? ev.endDatetime;
  let timeHint = '';
  if (startSec) {
    const sc = getAddisComponents(startSec);
    const timeStr = formatTime12(sc.hours, sc.minutes);
    const isLive = startSec <= referenceSec && (endSec ? referenceSec < endSec : false);
    timeHint = isLive ? ` · ${escapeHtml(timeStr)} 🔴` : ` · ${escapeHtml(timeStr)}`;
  }
  const onlineHint = (ev.isOnline ?? ev.is_online) ? ' 🌐' : '';
  return `- ${titleHtml}${timeHint}${onlineHint}`;
}

/**
 * Formats today's events list in HTML with compact clickable lines and <= 4096 pagination.
 * Returns { text, totalPages, totalCount, pageEvents, startIdx }
 */
export function formatTodayEvents(
  events,
  page = 1,
  pageSize = 20,
  lang = 'en',
  referenceSec = nowSec(),
  linkOpts = undefined
) {
  const c = getAddisComponents(referenceSec);
  const dateLabel = `${DAYS_SHORT[c.dayOfWeek]} ${c.date} ${MONTHS_SHORT[c.month - 1]}`;
  const sorted = [...(events || [])].sort(
    (a, b) => (a.start_datetime ?? a.startDatetime ?? 0) - (b.start_datetime ?? b.startDatetime ?? 0)
  );
  const totalCount = sorted.length;

  if (totalCount === 0) {
    return {
      text: t('events.today_empty', lang, { dateLabel }),
      totalPages: 0,
      totalCount: 0,
      pageEvents: [],
      startIdx: 0,
    };
  }

  const header = t('events.today_header', lang, { dateLabel, count: totalCount });
  const lines = sorted.map((ev) =>
    formatCompactEventLine(ev, { referenceSec, lang, linkOpts })
  );

  return paginateFormattedItems({
    header,
    items: sorted,
    itemStrings: lines,
    separator: '\n',
    page,
    pageSize,
    lang,
  });
}

/**
 * Formats the 7-day upcoming events schedule grouped by underlined day headings in HTML.
 * Uses compact clickable lines and paginates automatically if > 4096 chars.
 * Returns { text, totalPages, totalCount, pageEvents, startIdx }
 */
export function formatWeekEvents(
  events,
  page = 1,
  pageSize = 25,
  lang = 'en',
  referenceSec = nowSec(),
  linkOpts = undefined
) {
  const sorted = [...(events || [])].sort(
    (a, b) => (a.start_datetime ?? a.startDatetime ?? 0) - (b.start_datetime ?? b.startDatetime ?? 0)
  );
  const totalCount = sorted.length;

  if (totalCount === 0) {
    return {
      text: t('events.week_empty', lang),
      totalPages: 0,
      totalCount: 0,
      pageEvents: [],
      startIdx: 0,
    };
  }

  const { start: weekStartSec, end: weekEndSec } = getWeekRange(referenceSec);
  const ws = getAddisComponents(weekStartSec);
  const we = getAddisComponents(weekEndSec - 1);
  const rangeLabel = `${ws.date} ${MONTHS_SHORT[ws.month - 1]} – ${we.date} ${MONTHS_SHORT[we.month - 1]}`;
  const header = t('events.week_header', lang, { rangeLabel, count: totalCount });

  const { start: todayStartSec } = getTodayRange(referenceSec);
  const tomorrowStartSec = todayStartSec + 86400;
  const dayAfterStartSec = todayStartSec + 2 * 86400;

  function getDayHeading(startSec) {
    if (startSec >= todayStartSec && startSec < tomorrowStartSec) {
      return t('events.day_today', lang);
    }
    if (startSec >= tomorrowStartSec && startSec < dayAfterStartSec) {
      return t('events.day_tomorrow', lang);
    }
    const c = getAddisComponents(startSec);
    return `${DAYS_SHORT[c.dayOfWeek]} ${c.date} ${MONTHS_SHORT[c.month - 1]}`;
  }

  function getDayKey(startSec) {
    const c = getAddisComponents(startSec);
    return `${c.year}-${c.month}-${c.date}`;
  }

  // Build per-event compact lines, attaching an underlined day header to the first event of each day
  // so pagination never splits a day's events awkwardly without a heading.
  const itemStrings = [];
  let lastDayKey = null;
  sorted.forEach((ev) => {
    const startSec = ev.start_datetime ?? ev.startDatetime ?? 0;
    const dayKey = getDayKey(startSec);
    const line = formatCompactEventLine(ev, { referenceSec, lang, linkOpts });
    if (dayKey !== lastDayKey) {
      const heading = `<u><b>${escapeHtml(getDayHeading(startSec))}</b></u>`;
      const prefix = itemStrings.length === 0 ? '' : '\n';
      itemStrings.push(`${prefix}${heading}\n${line}`);
      lastDayKey = dayKey;
    } else {
      itemStrings.push(line);
    }
  });

  return paginateFormattedItems({
    header,
    items: sorted,
    itemStrings,
    separator: '\n',
    page,
    pageSize,
    lang,
  });
}

/**
 * Formats category-filtered events in HTML with dynamic <= 4096 pagination.
 * Returns { text, totalPages, totalCount, pageEvents, startIdx }
 */
export function formatCategoryEvents(
  categoryName,
  events,
  page = 1,
  pageSize = 5,
  lang = 'en',
  referenceSec = nowSec(),
  linkOpts = undefined
) {
  const emoji = getCategoryEmoji(categoryName);
  const catEsc = escapeHtml(categoryName);
  const sorted = [...(events || [])].sort(
    (a, b) => (a.start_datetime ?? a.startDatetime ?? 0) - (b.start_datetime ?? b.startDatetime ?? 0)
  );
  const totalCount = sorted.length;

  if (totalCount === 0) {
    return {
      text: t('events.category_empty', lang, { categoryName: catEsc, emoji }),
      totalPages: 0,
      totalCount: 0,
      pageEvents: [],
      startIdx: 0,
    };
  }

  const header = t('events.category_header', lang, { categoryName: catEsc, emoji, count: totalCount });
  const cards = sorted.map((ev, idx) =>
    formatEventCard(ev, { referenceSec, showDate: true, showStatus: true, showTypeBadge: true, index: idx + 1, lang, linkOpts })
  );

  return paginateFormattedItems({
    header,
    items: sorted,
    itemStrings: cards,
    separator: `\n\n${CARD_DIVIDER}\n\n`,
    page,
    pageSize,
    lang,
  });
}

/**
 * Formats upcoming online events in HTML.
 */
export function formatOnlineEvents(
  events,
  page = 1,
  pageSize = 5,
  lang = 'en',
  referenceSec = nowSec(),
  linkOpts = undefined
) {
  const sorted = [...(events || [])].sort(
    (a, b) => (a.start_datetime ?? a.startDatetime ?? 0) - (b.start_datetime ?? b.startDatetime ?? 0)
  );
  const totalCount = sorted.length;
  if (totalCount === 0) {
    return { text: t('events.online_empty', lang), totalPages: 0, totalCount: 0, pageEvents: [], startIdx: 0 };
  }
  const header = t('events.online_header', lang, { count: totalCount });
  const cards = sorted.map((ev, idx) =>
    formatEventCard(ev, { referenceSec, showDate: true, showStatus: true, index: idx + 1, lang, linkOpts })
  );
  return paginateFormattedItems({
    header,
    items: sorted,
    itemStrings: cards,
    separator: `\n\n${CARD_DIVIDER}\n\n`,
    page,
    pageSize,
    lang,
  });
}

/**
 * Formats open items with a deadline in HTML.
 */
export function formatDeadlineEvents(
  events,
  page = 1,
  pageSize = 5,
  lang = 'en',
  referenceSec = nowSec(),
  linkOpts = undefined
) {
  const sorted = [...(events || [])].sort(
    (a, b) => (a.deadline_datetime ?? a.deadlineDatetime ?? 0) - (b.deadline_datetime ?? b.deadlineDatetime ?? 0)
  );
  const totalCount = sorted.length;
  if (totalCount === 0) {
    return { text: t('events.deadlines_empty', lang), totalPages: 0, totalCount: 0, pageEvents: [], startIdx: 0 };
  }
  const header = t('events.deadlines_header', lang, { count: totalCount });
  const cards = sorted.map((ev, idx) =>
    formatEventCard(ev, { referenceSec, showDate: false, showStatus: false, showDeadline: true, index: idx + 1, lang, linkOpts })
  );
  return paginateFormattedItems({
    header,
    items: sorted,
    itemStrings: cards,
    separator: `\n\n${CARD_DIVIDER}\n\n`,
    page,
    pageSize,
    lang,
  });
}

/**
 * Formats open opportunities and sign-ups in HTML.
 */
export function formatOpportunityEvents(
  categoryName,
  events,
  page = 1,
  pageSize = 5,
  lang = 'en',
  referenceSec = nowSec(),
  linkOpts = undefined
) {
  const sorted = [...(events || [])].sort(
    (a, b) => (a.deadline_datetime ?? a.deadlineDatetime ?? a.start_datetime ?? a.startDatetime ?? 0) -
      (b.deadline_datetime ?? b.deadlineDatetime ?? b.start_datetime ?? b.startDatetime ?? 0)
  );
  const totalCount = sorted.length;
  const catEsc = categoryName ? escapeHtml(categoryName) : '';
  if (totalCount === 0) {
    return {
      text: t('events.opportunities_empty', lang, { categoryName: catEsc }),
      totalPages: 0,
      totalCount: 0,
      pageEvents: [],
      startIdx: 0,
    };
  }
  const header = t('events.opportunities_header', lang, { categoryName: catEsc, count: totalCount });
  const cards = sorted.map((ev, idx) =>
    formatEventCard(ev, { referenceSec, showDate: false, showStatus: false, showDeadline: true, index: idx + 1, lang, linkOpts })
  );
  return paginateFormattedItems({
    header,
    items: sorted,
    itemStrings: cards,
    separator: `\n\n${CARD_DIVIDER}\n\n`,
    page,
    pageSize,
    lang,
  });
}

/**
 * Formats active campus announcements in HTML (newest first).
 */
export function formatAnnouncementEvents(
  events,
  page = 1,
  pageSize = 5,
  lang = 'en',
  referenceSec = nowSec(),
  linkOpts = undefined
) {
  const sorted = [...(events || [])].sort(
    (a, b) => (b.start_datetime ?? b.startDatetime ?? 0) - (a.start_datetime ?? a.startDatetime ?? 0)
  );
  const totalCount = sorted.length;
  if (totalCount === 0) {
    return { text: t('events.announcements_empty', lang), totalPages: 0, totalCount: 0, pageEvents: [], startIdx: 0 };
  }
  const header = t('events.announcements_header', lang, { count: totalCount });
  const cards = sorted.map((ev, idx) =>
    formatEventCard(ev, { referenceSec, showDate: true, showStatus: false, showDeadline: true, index: idx + 1, lang, linkOpts })
  );
  return paginateFormattedItems({
    header,
    items: sorted,
    itemStrings: cards,
    separator: `\n\n${CARD_DIVIDER}\n\n`,
    page,
    pageSize,
    lang,
  });
}

/**
 * Formats keyword search results in HTML.
 */
export function formatSearchEvents(
  queryText,
  events,
  page = 1,
  pageSize = 5,
  lang = 'en',
  referenceSec = nowSec(),
  linkOpts = undefined
) {
  const qEsc = escapeHtml(String(queryText || '').trim());
  const totalCount = (events || []).length;
  if (totalCount === 0) {
    return {
      text: t('search.empty', lang, { query: qEsc }),
      totalPages: 0,
      totalCount: 0,
      pageEvents: [],
      startIdx: 0,
    };
  }
  const header = t('search.header', lang, { query: qEsc, count: totalCount });
  const cards = events.map((ev, idx) =>
    formatEventCard(ev, { referenceSec, showDate: true, showStatus: true, showTypeBadge: true, index: idx + 1, lang, linkOpts })
  );
  return paginateFormattedItems({
    header,
    items: events,
    itemStrings: cards,
    separator: `\n\n${CARD_DIVIDER}\n\n`,
    page,
    pageSize,
    lang,
  });
}

/**
 * Dedicated channel post formatter.
 * 1. Forwarded submissions: returns original caption/text completely untouched.
 * 2. Manual submissions: builds full structured post from all fields.
 */
export function formatChannelPost(event) {
  const raw = event.raw_content || event.rawContent || {};
  const isForwarded = Boolean(raw.is_forwarded);
  const caption = (raw.caption || '').trim();

  // Forwarded post: preserves original content completely untouched
  if (isForwarded) {
    return caption || event.title || 'Upcoming Event';
  }

  // Manual submission: compose full formatted announcement
  const pType = event.program_type || event.programType || 'event';
  const startSec = event.start_datetime ?? event.startDatetime;
  const endSec = event.end_datetime ?? event.endDatetime;
  const deadlineSec = event.deadline_datetime ?? event.deadlineDatetime;
  const isOnline = Boolean(event.is_online || event.isOnline || raw.online);
  const linkUrl = (event.link_url ?? event.linkUrl ?? '').trim();
  const linkKind = event.link_kind ?? event.linkKind ?? 'info';
  const dateStr = formatDateFull(startSec);
  const timeStr = formatTimeRange(startSec, endSec);

  const catName = event.category_name || event.categoryName || event.custom_category || event.customCategory || 'General';
  const emoji = getCategoryEmoji(catName);
  const title = safeEscape(event.title || 'Untitled Event');
  const club = safeEscape(event.club_name || event.clubName || event.custom_club || event.customClub || 'University Club');
  const locationRaw = (event.location || '').trim();
  const locationEsc = safeEscape(locationRaw);
  const categoryEscaped = safeEscape(catName);

  const isCustomClub = Boolean(event.is_custom_club || (!event.clubId && !event.club && (event.custom_club || event.customClub)));
  const isCustomCat = Boolean(event.is_custom_category || (!event.categoryId && !event.category && (event.custom_category || event.customCategory)));

  const clubLine = isCustomClub ? `🏛️ *Organizer:* ${club} _(Custom)_` : `🏛️ *Organizer:* ${club}`;
  const catLine = isCustomCat ? `${emoji} *Category:* ${categoryEscaped} _(Custom)_` : `${emoji} *Category:* ${categoryEscaped}`;

  const typeHeader = pType === 'opportunity'
    ? '🎓 *NEW OPPORTUNITY*'
    : (pType === 'announcement' ? '📢 *NEW ANNOUNCEMENT*' : '📅 *NEW CAMPUS EVENT*');

  const lines = [
    typeHeader,
    '────────────────────────────',
    `✨ *${title}* ✨`,
    clubLine,
  ];

  if (pType !== 'announcement' || catName !== 'General') {
    lines.push(catLine);
  }

  if (pType === 'event') {
    lines.push(`📅 *Date:* ${dateStr}`);
    lines.push(`⏰ *Time:* ${timeStr}`);
  } else if (startSec) {
    const dtLabel = pType === 'opportunity' ? 'Opens' : 'Date';
    lines.push(`📅 *${dtLabel}:* ${dateStr}`);
  }

  if (deadlineSec) {
    lines.push(`⏰ *Deadline:* ${formatPickerConfirmation(deadlineSec)}`);
  }

  if (isOnline && locationEsc) {
    lines.push(`📍 *Location:* ${locationEsc} · 🌐 Online`);
  } else if (isOnline) {
    lines.push('📍 *Location:* 🌐 Online');
  } else if (locationEsc) {
    lines.push(`📍 *Location:* ${locationEsc}`);
  }

  if (linkUrl) {
    const kindKey = ['join', 'register', 'apply', 'info'].includes(linkKind) ? linkKind : 'info';
    const kindLabel = t(`link.btn.${kindKey}`, 'en');
    lines.push(`*${safeEscape(kindLabel)}:* ${linkUrl}`);
  }

  const recPattern = event.recurrence_pattern || event.recurrencePattern;
  if (event.recurring && recPattern) {
    lines.push(`🔄 *Recurrence:* ${safeEscape(recPattern)}`);
  }

  const basePost = lines.join('\n');
  if (caption) {
    return `${basePost}\n\n📝 *Description:*\n${safeEscape(caption)}`;
  }
  return basePost;
}

/**
 * Formats the admin review card sent to the Admin Group.
 */
export function formatAdminPendingCard(event, maxLen = 1000) {
  const pType = event.program_type || event.programType || 'event';
  const startSec = event.start_datetime ?? event.startDatetime;
  const endSec = event.end_datetime ?? event.endDatetime;
  const deadlineSec = event.deadline_datetime ?? event.deadlineDatetime;
  const isOnline = Boolean(event.is_online || event.isOnline);
  const linkUrl = (event.link_url ?? event.linkUrl ?? '').trim();
  const linkKind = event.link_kind ?? event.linkKind ?? 'info';
  const dateStr = formatDateFull(startSec);
  const timeStr = formatTimeRange(startSec, endSec);

  const catName = event.category_name || event.categoryName || event.custom_category || event.customCategory || 'General';
  const emoji = getCategoryEmoji(catName);
  const title = safeEscape(event.title || 'Untitled Event');
  const club = safeEscape(event.club_name || event.clubName || event.custom_club || event.customClub || 'University Club');
  const locationRaw = (event.location || '').trim();
  const locationEsc = safeEscape(locationRaw);
  const categoryEscaped = safeEscape(catName);

  const isCustomClub = Boolean(event.is_custom_club || (!event.clubId && !event.club && (event.custom_club || event.customClub)));
  const isCustomCat = Boolean(event.is_custom_category || (!event.categoryId && !event.category && (event.custom_category || event.customCategory)));

  const clubLine = isCustomClub
    ? `🏛️ *Organizer:* ${club} _(CUSTOM / UNVERIFIED ENTRY)_`
    : `🏛️ *Organizer:* ${club}`;

  const catLine = isCustomCat
    ? `${emoji} *Category:* ${categoryEscaped} _(CUSTOM / UNLISTED)_`
    : `${emoji} *Category:* ${categoryEscaped}`;

  const typeLabel = pType === 'opportunity'
    ? '🎓 Opportunity / Sign-up'
    : (pType === 'announcement' ? '📢 Announcement' : '📅 Event');

  const pendingHeader = pType === 'event'
    ? '🔔 *NEW EVENT PENDING APPROVAL*'
    : '🔔 *NEW POST PENDING APPROVAL*';

  const headerLines = [
    pendingHeader,
    '────────────────────────────',
    `📋 *Type:* ${typeLabel}`,
    `✨ *${title}* ✨`,
    clubLine,
    catLine,
    `📅 *Date:* ${dateStr}`,
    `⏰ *Time:* ${timeStr}`,
  ];

  if (deadlineSec) {
    headerLines.push(`⏰ *Deadline:* ${formatPickerConfirmation(deadlineSec)}`);
  }
  if (isOnline) {
    headerLines.push(`📍 *Location:* ${locationEsc ? `${locationEsc} · ` : ''}🌐 Online`);
  } else {
    headerLines.push(`📍 *Location:* ${locationEsc || 'Campus'}`);
  }
  if (linkUrl) {
    headerLines.push(`🔗 *Link (${safeEscape(linkKind)}):* ${safeEscape(linkUrl)}`);
  }

  const recPattern = event.recurrence_pattern || event.recurrencePattern;
  if (event.recurring && recPattern) {
    headerLines.push(`🔄 *Recurrence:* ${safeEscape(recPattern)}`);
  }

  const raw = event.raw_content || event.rawContent || {};
  const caption = (raw.caption || '').trim();
  const structuredText = headerLines.join('\n');

  if (caption) {
    const availableLen = maxLen - structuredText.length - 30;
    if (availableLen > 40) {
      let capEsc = safeEscape(caption);
      if (capEsc.length > availableLen) {
        capEsc = capEsc.slice(0, availableLen).trimEnd() + '...';
      }
      return `${structuredText}\n\n📝 *Original Announcement:*\n_${capEsc}_`;
    }
  }

  return structuredText;
}
