// lib/datepicker.js
// Pure inline-button date & time picker for Telegram Bot.
// All dates are Gregorian in Addis Ababa time (+03:00) via lib/time.js (no Intl).
// All callback_data strings are compact (< 64 bytes) and validated against session state.

import {
  DAYS_SHORT,
  MONTHS,
  MONTHS_SHORT,
  nowSec,
  getAddisComponents,
  getDaysInMonth,
  addisToUnixSec,
  formatTime12,
} from './time.js';
import { t } from './i18n.js';

/**
 * Generates a compact 4-character base36 nonce to bind picker keyboards to a session.
 */
export function generatePickerNonce(seed = Date.now()) {
  const rand = Math.floor(Math.random() * 46656);
  const n = (Number(seed) + rand) % 1679616;
  return Math.abs(n).toString(36).padStart(4, '0');
}

function makeCb(prefix, value = '', nonce = '') {
  const parts = [prefix];
  if (value !== '' && value !== null && value !== undefined) parts.push(String(value));
  if (nonce) parts.push(String(nonce));
  return parts.join(':');
}

/**
 * Formats YYYY-MM-DD from numeric components.
 */
export function formatDateStr(year, month, date) {
  return `${year}-${String(month).padStart(2, '0')}-${String(date).padStart(2, '0')}`;
}

/**
 * Parses YYYY-MM-DD into { year, month, date } or null if invalid.
 */
export function parseDateStr(dateStr) {
  if (!dateStr || typeof dateStr !== 'string') return null;
  const m = dateStr.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const year = parseInt(m[1], 10);
  const month = parseInt(m[2], 10);
  const date = parseInt(m[3], 10);
  if (month < 1 || month > 12) return null;
  const maxDays = getDaysInMonth(year, month);
  if (date < 1 || date > maxDays) return null;
  return { year, month, date };
}

/**
 * Parses YYYY-MM into { year, month } or null if invalid.
 */
export function parseMonthStr(monthStr) {
  if (!monthStr || typeof monthStr !== 'string') return null;
  const m = monthStr.trim().match(/^(\d{4})-(\d{2})$/);
  if (!m) return null;
  const year = parseInt(m[1], 10);
  const month = parseInt(m[2], 10);
  if (month < 1 || month > 12) return null;
  return { year, month };
}

/**
 * Formats short weekday + date label, e.g. "Sat 7 Dec".
 */
export function formatShortDateLabel(year, month, date) {
  const unixSec = addisToUnixSec(year, month, date, 12, 0);
  const c = getAddisComponents(unixSec);
  return `${DAYS_SHORT[c.dayOfWeek]} ${c.date} ${MONTHS_SHORT[c.month - 1]}`;
}

/**
 * Formats 24-hour number (0-23) in 12-hour form, e.g. "6 AM", "12 PM", "11 PM".
 */
export function formatHour12(hour24) {
  const h = Number(hour24);
  const ampm = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12} ${ampm}`;
}

/**
 * Formats confirmation line showing both 12-hour and 24-hour forms:
 * e.g. "Sat 7 Dec 2026, 2:30 PM (14:30)"
 */
export function formatPickerConfirmation(unixSec) {
  if (!unixSec && unixSec !== 0) return 'TBD';
  const c = getAddisComponents(unixSec);
  const time12 = formatTime12(c.hours, c.minutes);
  const h24 = String(c.hours).padStart(2, '0');
  const m24 = String(c.minutes).padStart(2, '0');
  return `${DAYS_SHORT[c.dayOfWeek]} ${c.date} ${MONTHS_SHORT[c.month - 1]} ${c.year}, ${time12} (${h24}:${m24})`;
}

/**
 * Builds the quick-pick date keyboard:
 * Today, Tomorrow, and the next 5 weekdays by name and date (e.g. "Sat 7 Dec"),
 * plus "Pick another date", "Type it instead", optional "End of day", and Cancel.
 */
export function buildQuickPickKeyboard({
  referenceSec = nowSec(),
  allowEndOfDay = false,
  nonce = '',
  lang = 'en',
} = {}) {
  const todayComp = getAddisComponents(referenceSec);
  const todayNoonSec = addisToUnixSec(todayComp.year, todayComp.month, todayComp.date, 12, 0);

  const dayButtons = [];
  for (let offset = 0; offset < 7; offset++) {
    const c = getAddisComponents(todayNoonSec + offset * 86400);
    const dateStr = formatDateStr(c.year, c.month, c.date);
    const shortLabel = `${DAYS_SHORT[c.dayOfWeek]} ${c.date} ${MONTHS_SHORT[c.month - 1]}`;
    let text = shortLabel;
    if (offset === 0) text = t('dp.today_btn', lang, { date: shortLabel });
    else if (offset === 1) text = t('dp.tomorrow_btn', lang, { date: shortLabel });

    dayButtons.push({
      text,
      callback_data: makeCb('dp:d', dateStr, nonce),
    });
  }

  const keyboard = [];
  for (let i = 0; i < dayButtons.length; i += 2) {
    keyboard.push(dayButtons.slice(i, i + 2));
  }

  if (allowEndOfDay) {
    keyboard.push([
      { text: t('dp.end_of_day_btn', lang), callback_data: makeCb('dp:eod', '', nonce) },
    ]);
  }

  keyboard.push([
    { text: t('dp.pick_another_date_btn', lang), callback_data: makeCb('dp:cal', '', nonce) },
  ]);
  keyboard.push([
    { text: t('dp.type_instead_btn', lang), callback_data: makeCb('dp:type', '', nonce) },
  ]);
  keyboard.push([
    { text: t('submit.btn_cancel', lang), callback_data: 'sub:x' },
  ]);

  return { inline_keyboard: keyboard };
}

/**
 * Builds the monthly calendar grid keyboard (Mon-first).
 * Past days are marked inert with `dp:past`; today is highlighted `[D]`.
 * Navigation before the current month is prevented (`dp:minm`).
 */
export function buildCalendarKeyboard({
  year,
  month,
  referenceSec = nowSec(),
  allowEndOfDay = false,
  nonce = '',
  lang = 'en',
} = {}) {
  const now = getAddisComponents(referenceSec);
  let targetYear = Number(year) || now.year;
  let targetMonth = Number(month) || now.month;

  if (targetYear < now.year || (targetYear === now.year && targetMonth < now.month)) {
    targetYear = now.year;
    targetMonth = now.month;
  }

  const isCurrentMonth = targetYear === now.year && targetMonth === now.month;
  const prevMonth = targetMonth === 1 ? 12 : targetMonth - 1;
  const prevYear = targetMonth === 1 ? targetYear - 1 : targetYear;
  const nextMonth = targetMonth === 12 ? 1 : targetMonth + 1;
  const nextYear = targetMonth === 12 ? targetYear + 1 : targetYear;

  const prevMonthStr = `${prevYear}-${String(prevMonth).padStart(2, '0')}`;
  const nextMonthStr = `${nextYear}-${String(nextMonth).padStart(2, '0')}`;

  const keyboard = [];

  // Header row: ‹ Month Year ›
  keyboard.push([
    {
      text: isCurrentMonth ? '·' : '‹',
      callback_data: isCurrentMonth ? 'dp:minm' : makeCb('dp:m', prevMonthStr, nonce),
    },
    {
      text: `${MONTHS[targetMonth - 1]} ${targetYear}`,
      callback_data: 'dp:noop',
    },
    {
      text: '›',
      callback_data: makeCb('dp:m', nextMonthStr, nonce),
    },
  ]);

  // Weekday header row (Monday first)
  keyboard.push(
    ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'].map((d) => ({
      text: d,
      callback_data: 'dp:noop',
    }))
  );

  // Day grid
  const firstDow = new Date(Date.UTC(targetYear, targetMonth - 1, 1)).getUTCDay(); // 0=Sun..6=Sat
  const leadingEmpty = (firstDow + 6) % 7; // Mon=0 .. Sun=6
  const daysInMonth = getDaysInMonth(targetYear, targetMonth);

  const cells = [];
  for (let i = 0; i < leadingEmpty; i++) {
    cells.push({ text: ' ', callback_data: 'dp:noop' });
  }

  for (let day = 1; day <= daysInMonth; day++) {
    const isPast =
      targetYear < now.year ||
      (targetYear === now.year && targetMonth < now.month) ||
      (targetYear === now.year && targetMonth === now.month && day < now.date);
    const isToday = targetYear === now.year && targetMonth === now.month && day === now.date;

    if (isPast) {
      cells.push({
        text: `·${day}`,
        callback_data: 'dp:past',
      });
    } else {
      const dateStr = formatDateStr(targetYear, targetMonth, day);
      cells.push({
        text: isToday ? `[${day}]` : String(day),
        callback_data: makeCb('dp:d', dateStr, nonce),
      });
    }
  }

  while (cells.length % 7 !== 0) {
    cells.push({ text: ' ', callback_data: 'dp:noop' });
  }

  for (let i = 0; i < cells.length; i += 7) {
    keyboard.push(cells.slice(i, i + 7));
  }

  if (allowEndOfDay) {
    keyboard.push([
      { text: t('dp.end_of_day_btn', lang), callback_data: makeCb('dp:eod', '', nonce) },
    ]);
  }

  keyboard.push([
    { text: t('dp.back_quick_pick_btn', lang), callback_data: makeCb('dp:qp', '', nonce) },
    { text: t('dp.type_instead_btn', lang), callback_data: makeCb('dp:type', '', nonce) },
  ]);
  keyboard.push([
    { text: t('submit.btn_cancel', lang), callback_data: 'sub:x' },
  ]);

  return { inline_keyboard: keyboard };
}

/**
 * Builds the hour selection keyboard in 12-hour format ("6 AM" ... "11 PM", or "12 AM" ... "5 AM").
 * Hours already passed today are disabled (`dp:past`).
 */
export function buildHourKeyboard({
  dateStr,
  showOtherHours = false,
  referenceSec = nowSec(),
  allowEndOfDay = false,
  nonce = '',
  lang = 'en',
} = {}) {
  const now = getAddisComponents(referenceSec);
  const todayStr = formatDateStr(now.year, now.month, now.date);
  const isToday = dateStr === todayStr;

  const hours = showOtherHours
    ? [0, 1, 2, 3, 4, 5]
    : [6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23];

  const buttons = hours.map((h) => {
    const isPassed = isToday && h < now.hours;
    const label = formatHour12(h);
    return {
      text: isPassed ? `·${label}` : label,
      callback_data: isPassed ? 'dp:past' : makeCb('dp:h', String(h).padStart(2, '0'), nonce),
    };
  });

  const keyboard = [];
  for (let i = 0; i < buttons.length; i += 3) {
    keyboard.push(buttons.slice(i, i + 3));
  }

  keyboard.push([
    showOtherHours
      ? { text: t('dp.daytime_hours_btn', lang), callback_data: makeCb('dp:bh', '', nonce) }
      : { text: t('dp.other_hours_btn', lang), callback_data: makeCb('dp:oh', '', nonce) },
  ]);

  if (allowEndOfDay) {
    keyboard.push([
      { text: t('dp.end_of_day_btn', lang), callback_data: makeCb('dp:eod', '', nonce) },
    ]);
  }

  keyboard.push([
    { text: t('dp.change_date_btn', lang), callback_data: makeCb('dp:qp', '', nonce) },
    { text: t('submit.btn_cancel', lang), callback_data: 'sub:x' },
  ]);

  return { inline_keyboard: keyboard };
}

/**
 * Builds the minute selection keyboard (:00, :15, :30, :45 + Exact minute).
 */
export function buildMinuteKeyboard({
  dateStr,
  hour,
  referenceSec = nowSec(),
  nonce = '',
  lang = 'en',
} = {}) {
  const now = getAddisComponents(referenceSec);
  const todayStr = formatDateStr(now.year, now.month, now.date);
  const h = Number(hour);
  const isCurrentHourToday = dateStr === todayStr && h === now.hours;

  const mins = [0, 15, 30, 45];
  const buttons = mins.map((m) => {
    const isPassed = isCurrentHourToday && m < now.minutes;
    const label = formatTime12(h, m);
    return {
      text: isPassed ? `·${label}` : label,
      callback_data: isPassed ? 'dp:past' : makeCb('dp:min', String(m).padStart(2, '0'), nonce),
    };
  });

  const keyboard = [
    buttons.slice(0, 2),
    buttons.slice(2, 4),
    [{ text: t('dp.exact_minute_btn', lang), callback_data: makeCb('dp:xm', '', nonce) }],
    [
      { text: t('dp.change_hour_btn', lang), callback_data: makeCb('dp:bh', '', nonce) },
      { text: t('submit.btn_cancel', lang), callback_data: 'sub:x' },
    ],
  ];

  return { inline_keyboard: keyboard };
}

/**
 * Builds the optional end-time duration keyboard after start time is chosen.
 */
export function buildEndTimeKeyboard({
  startUnixSec,
  nonce = '',
  lang = 'en',
} = {}) {
  const s = getAddisComponents(startUnixSec);
  const eodSec = addisToUnixSec(s.year, s.month, s.date, 23, 59);

  const keyboard = [
    [
      { text: t('dp.dur_1h_btn', lang), callback_data: makeCb('dp:dur', '60', nonce) },
      { text: t('dp.dur_2h_btn', lang), callback_data: makeCb('dp:dur', '120', nonce) },
      { text: t('dp.dur_3h_btn', lang), callback_data: makeCb('dp:dur', '180', nonce) },
    ],
  ];

  const row2 = [];
  if (eodSec > startUnixSec) {
    row2.push({ text: t('dp.dur_eod_btn', lang), callback_data: makeCb('dp:dur', 'eod', nonce) });
  }
  row2.push({ text: t('dp.dur_pick_btn', lang), callback_data: makeCb('dp:dur', 'pick', nonce) });
  keyboard.push(row2);

  keyboard.push([
    { text: t('dp.dur_skip_btn', lang), callback_data: makeCb('dp:dur', 'skip', nonce) },
  ]);
  keyboard.push([
    { text: t('submit.btn_cancel', lang), callback_data: 'sub:x' },
  ]);

  return { inline_keyboard: keyboard };
}

/**
 * Validates that a picker callback matches the current session state, nonce, and required draft fields.
 * Returns { valid: true } or { valid: false, reason }.
 */
export function validatePickerSession(session, expectedStates = [], requiredDraftFields = [], callbackNonce = null) {
  if (!session || !session.state) {
    return { valid: false, reason: 'missing_session' };
  }
  if (expectedStates.length > 0 && !expectedStates.includes(session.state)) {
    return { valid: false, reason: 'wrong_state' };
  }
  const draft = session.data || {};
  if (callbackNonce && draft.picker_nonce && callbackNonce !== draft.picker_nonce) {
    return { valid: false, reason: 'nonce_mismatch' };
  }
  for (const field of requiredDraftFields) {
    if (draft[field] === undefined || draft[field] === null || draft[field] === '') {
      return { valid: false, reason: `missing_${field}` };
    }
  }
  return { valid: true };
}
