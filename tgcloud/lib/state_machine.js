// lib/state_machine.js
// Pure state machine definitions, transitions, payload extraction, and validation rules.
// Free of SDK dependencies for comprehensive unit testing.

import { safeEscape } from './formatters.js';
import {
  formatPreviewDateTime,
  parseEventDateTimeInput,
  getAddisComponents,
  addisToUnixSec,
  nowSec,
} from './time.js';
import { formatPickerConfirmation, parseDateStr } from './datepicker.js';
import { MAX_CUSTOM_NAME_LENGTH } from './config.js';

export const SUBMISSION_STATES = {
  PROGRAM_TYPE: 'sub:ptype',
  CONTENT: 'sub:content',
  TITLE: 'sub:title',
  CLUB: 'sub:club',
  CUSTOM_CLUB: 'sub:custom_club',
  CATEGORY: 'sub:category',
  CUSTOM_CATEGORY: 'sub:custom_category',
  DATETIME: 'sub:datetime',
  PICK_DATE: 'sub:pick_date',
  PICK_HOUR: 'sub:pick_hour',
  PICK_MINUTE: 'sub:pick_minute',
  PICK_EXACT_MINUTE: 'sub:pick_exact_min',
  PICK_END: 'sub:pick_end',
  WHERE: 'sub:where',
  LOCATION: 'sub:location',
  LINK_URL: 'sub:link_url',
  LINK_KIND: 'sub:link_kind',
  NEEDS_REG: 'sub:needs_reg',
  REG_LINK: 'sub:reg_link',
  REG_DEADLINE_PROMPT: 'sub:reg_dl_prompt',
  OPENS_ON_PROMPT: 'sub:opens_prompt',
  ANN_DATE_PROMPT: 'sub:ann_date_prompt',
  ANN_LINK_PROMPT: 'sub:ann_link_prompt',
  CONFIRM: 'sub:confirm',
  SUBMITTING: 'sub:submitting',
  EDIT_FIELD: 'sub:edit_field',
};

export const OWNER_STATES = {
  ADD_OFFICER_INPUT: 'own:add_officer',
  RM_OFFICER_INPUT: 'own:rm_officer',
  ADD_ADMIN_INPUT: 'own:add_admin',
  RM_ADMIN_INPUT: 'own:rm_admin',
  CREATE_CLUB_NAME: 'own:club_name',
  CREATE_ORG_TYPE: 'own:org_type',
  CREATE_CLUB_GENRE: 'own:club_genre',
  RENAME_CLUB_INPUT: 'own:ren_club_input',
};

export const USER_STATES = {
  SEARCH_INPUT: 'usr:search_input',
};

export const ADMIN_STATES = {
  EDIT_INPUT: 'adm:edit_input',
  REJECT_REASON: 'adm:reject_reason',
};

export const REP_STATES = {
  EDIT_INPUT: 'rep:edit_input',
};

export const UNIDENTIFIABLE_FORWARD_ERROR =
  "⚠️ This forward doesn't include the sender's account info (it may be from a channel, " +
  "or the sender has forward privacy on). Please ask them to send you a direct message " +
  "you can forward instead, or type their numeric Telegram ID manually.";

/**
 * Extracts raw content from incoming message payload.
 */
export function extractRawContent(message, user) {
  if (!message) {
    return {
      media_type: 'text',
      file_ids: [],
      caption: '',
      is_forwarded: false,
      submitter_telegram_id: user?.id || null,
      submitter_username: user?.username || null,
      forward_info: {},
    };
  }

  let mediaType = 'text';
  let fileIds = [];
  let caption = '';

  if (message.photo && message.photo.length > 0) {
    mediaType = 'photo';
    // Telegram sends photos sorted by size; last is highest resolution
    fileIds = [message.photo[message.photo.length - 1].file_id];
    caption = message.caption || '';
  } else if (message.video) {
    mediaType = 'video';
    fileIds = [message.video.file_id];
    caption = message.caption || '';
  } else if (message.animation) {
    mediaType = 'animation';
    fileIds = [message.animation.file_id];
    caption = message.caption || '';
  } else if (message.document) {
    mediaType = 'document';
    fileIds = [message.document.file_id];
    caption = message.caption || '';
  } else if (message.audio) {
    mediaType = 'audio';
    fileIds = [message.audio.file_id];
    caption = message.caption || message.audio.title || '';
  } else if (message.voice) {
    mediaType = 'voice';
    fileIds = [message.voice.file_id];
    caption = message.caption || '';
  } else if (message.poll) {
    mediaType = 'poll';
    caption = `Poll: ${message.poll.question}`;
  } else if (message.text) {
    mediaType = 'text';
    caption = message.text;
  } else if (message.caption) {
    mediaType = 'media';
    caption = message.caption;
  }

  let isForwarded = false;
  const forwardInfo = {};

  if (message.forward_origin) {
    isForwarded = true;
    const origin = message.forward_origin;
    forwardInfo.origin_type = origin.type;
    if (origin.chat) {
      forwardInfo.chat_title = origin.chat.title;
      forwardInfo.chat_username = origin.chat.username;
    } else if (origin.sender_user) {
      forwardInfo.sender_name = origin.sender_user.full_name || origin.sender_user.first_name;
    }
  } else if (message.forward_from_chat) {
    isForwarded = true;
    forwardInfo.chat_title = message.forward_from_chat.title;
    forwardInfo.chat_username = message.forward_from_chat.username;
  } else if (message.forward_date || message.forward_from) {
    isForwarded = true;
  }

  return {
    media_type: mediaType,
    file_ids: fileIds,
    caption: caption.trim(),
    is_forwarded: isForwarded,
    media_group_id: message.media_group_id ? String(message.media_group_id) : null,
    submitter_telegram_id: user?.id ? Number(user.id) : null,
    submitter_username: user?.username ? String(user.username) : null,
    forward_info: forwardInfo,
  };
}

/**
 * Extracts a target Telegram ID from a message (typed numeric ID or forwarded message).
 * Returns { id, name, error }
 */
export function extractTelegramIdFromMessage(message) {
  if (!message) {
    return { id: null, name: null, error: 'No message received.' };
  }

  const isForward = Boolean(
    message.forward_origin ||
    message.forward_from ||
    message.forward_from_chat ||
    message.forward_sender_name ||
    message.forward_date
  );

  if (isForward) {
    if (message.forward_origin) {
      const origin = message.forward_origin;
      if (origin.type === 'user' && origin.sender_user) {
        const u = origin.sender_user;
        const display = u.full_name || (u.first_name ? `${u.first_name} ${u.last_name || ''}`.trim() : (u.username ? `@${u.username}` : String(u.id)));
        return { id: u.id, name: display, error: null };
      }
      return { id: null, name: null, error: UNIDENTIFIABLE_FORWARD_ERROR };
    }

    if (message.forward_from) {
      const u = message.forward_from;
      const display = u.full_name || (u.first_name ? `${u.first_name} ${u.last_name || ''}`.trim() : (u.username ? `@${u.username}` : String(u.id)));
      return { id: u.id, name: display, error: null };
    }

    return { id: null, name: null, error: UNIDENTIFIABLE_FORWARD_ERROR };
  }

  const text = (message.text || '').trim();
  if (/^\d+$/.test(text)) {
    return { id: parseInt(text, 10), name: `ID \`${text}\``, error: null };
  }

  return {
    id: null,
    name: null,
    error: '❌ Please either *forward a message* from the representative, or type their numeric Telegram ID (e.g. `123456789`).',
  };
}

export function validateHttpUrl(urlStr) {
  if (!urlStr || typeof urlStr !== 'string') {
    return { valid: false, url: null };
  }
  const trimmed = urlStr.replace(/^[\s\u200B-\u200D\uFEFF]+|[\s\u200B-\u200D\uFEFF]+$/g, '');
  if (!trimmed || trimmed.length > 2000 || /[\s\x00-\x1F\x7F]/.test(trimmed)) {
    return { valid: false, url: null };
  }

  const schemeMatch = trimmed.match(/^(https?):\/\/(.*)$/i);
  if (!schemeMatch) {
    return { valid: false, url: null };
  }

  const scheme = schemeMatch[1].toLowerCase();
  const rest = schemeMatch[2];
  if (!rest) {
    return { valid: false, url: null };
  }

  // Split authority from optional /path, ?query, #fragment
  const delimIdx = rest.search(/[/?#]/);
  const authority = delimIdx === -1 ? rest : rest.slice(0, delimIdx);
  const suffix = delimIdx === -1 ? '' : rest.slice(delimIdx);

  if (!authority) {
    return { valid: false, url: null };
  }

  // Optional :port
  const colonIdx = authority.indexOf(':');
  let host = authority;
  let portPart = '';
  if (colonIdx !== -1) {
    // Reject multiple colons
    if (authority.indexOf(':', colonIdx + 1) !== -1) {
      return { valid: false, url: null };
    }
    host = authority.slice(0, colonIdx);
    portPart = authority.slice(colonIdx + 1);
    if (!/^\d{1,5}$/.test(portPart)) {
      return { valid: false, url: null };
    }
    const portNum = parseInt(portPart, 10);
    if (portNum < 1 || portNum > 65535) {
      return { valid: false, url: null };
    }
  }

  // Host must contain at least one dot and valid labels
  if (!host || !host.includes('.') || host.startsWith('.') || host.endsWith('.') || host.includes('..')) {
    return { valid: false, url: null };
  }
  const labels = host.split('.');
  for (const label of labels) {
    if (!/^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?$/.test(label)) {
      return { valid: false, url: null };
    }
  }

  const normalized = `${scheme}://${authority}${suffix}`;
  return { valid: true, url: normalized };
}

/**
 * Builds full structured submission preview text.
 */
export function renderSubmissionPreview(sub, isDirectPublish = false) {
  const pType = sub.program_type || sub.programType || 'event';
  const typeLabel = pType === 'opportunity'
    ? '🎓 Opportunity / Sign-up'
    : (pType === 'announcement' ? '📢 Announcement' : '📅 Event');

  const titleEsc = safeEscape(sub.title || 'Untitled');
  let clubEsc = safeEscape(sub.club_name || sub.clubName || 'Not Selected');
  if (sub.is_custom_club || sub.isCustomClub) {
    clubEsc += ' _(Custom / Unverified)_';
  }

  let catEsc = safeEscape(sub.category_name || sub.categoryName || 'Not Selected');
  if (sub.is_custom_category || sub.isCustomCategory) {
    catEsc += ' _(Custom / Unlisted)_';
  }

  const dtDisplay = sub.start_datetime ? formatPickerConfirmation(sub.start_datetime) : null;
  const endDisplay = sub.end_datetime ? formatPickerConfirmation(sub.end_datetime) : null;
  const dlDisplay = sub.deadline_datetime ? formatPickerConfirmation(sub.deadline_datetime) : null;
  const isOnline = Boolean(sub.is_online || sub.isOnline);
  const locationEsc = safeEscape(sub.location || '');
  const linkUrl = (sub.link_url || sub.linkUrl || '').trim();
  const linkKind = sub.link_kind || sub.linkKind || 'info';

  const raw = sub.raw_content || sub.rawContent || {};
  const mediaType = (raw.media_type || raw.mediaType || 'None');
  const mediaDisplay = mediaType.charAt(0).toUpperCase() + mediaType.slice(1);

  const lines = [
    '🔍 *SUBMISSION PREVIEW*',
    '────────────────────────────',
    `📋 *Type:* ${typeLabel}`,
    `📌 *Title:* ${titleEsc}`,
    `🏛️ *Organizer:* ${clubEsc}`,
  ];
  if (pType !== 'announcement') {
    lines.push(`🏷️ *Category:* ${catEsc}`);
  }
  if (dtDisplay) {
    const dtLabel = pType === 'opportunity' ? 'Opens On' : (pType === 'announcement' ? 'Relevant Date' : 'Date & Time');
    lines.push(`📅 *${dtLabel}:* ${safeEscape(dtDisplay)}`);
  }
  if (endDisplay) {
    lines.push(`🏁 *End Time:* ${safeEscape(endDisplay)}`);
  }
  if (dlDisplay) {
    lines.push(`⏰ *Deadline:* ${safeEscape(dlDisplay)}`);
  }
  if (pType === 'event') {
    const modeLabel = isOnline ? (locationEsc ? '🏫🌐 Both (Physical & Online)' : '🌐 Online') : '🏫 Physical';
    lines.push(`📍 *Mode:* ${modeLabel}`);
  }
  if (locationEsc) {
    lines.push(`📍 *Venue:* ${locationEsc}`);
  }
  if (linkUrl) {
    lines.push(`🔗 *Link (${safeEscape(linkKind)}):* ${safeEscape(linkUrl)}`);
  }
  lines.push(`📷 *Media Attached:* ${mediaDisplay}`);

  const caption = (raw.caption || '').trim();
  if (caption) {
    const cleanCap = caption.length > 140 ? caption.slice(0, 140) + '...' : caption;
    lines.push(`📝 *Original Text:* _${safeEscape(cleanCap)}_`);
  }

  if (isDirectPublish || sub.is_direct_publish) {
    lines.push('\n⚡ *This will be published immediately to the channel (you are an admin/owner).*');
  } else {
    lines.push('\n_Check the details above. Tap any button below to edit a field, or Confirm to submit:_');
  }

  return lines.join('\n');
}

/**
 * State transition for Title received.
 * Advances to CONTENT (or CONFIRM when editing from preview).
 */
export function processTitleInput(draft, titleText) {
  const cleanTitle = (titleText || '').trim();
  if (!cleanTitle) {
    return { error: 'Please enter a valid title:' };
  }

  const updatedDraft = { ...draft, title: cleanTitle };

  if (updatedDraft.editing_from_preview) {
    delete updatedDraft.editing_from_preview;
    delete updatedDraft.editing_field;
    return {
      nextState: SUBMISSION_STATES.CONFIRM,
      draft: updatedDraft,
    };
  }

  return {
    nextState: SUBMISSION_STATES.CONTENT,
    draft: updatedDraft,
  };
}

/**
 * State transition after CONTENT (media/description or Skip) is received.
 * Auto-selects the organizer if user represents exactly 1 club.
 */
export function advanceAfterContent(draft, verifiedClubs = []) {
  const updatedDraft = { ...draft };
  if (verifiedClubs.length === 1) {
    const singleClub = verifiedClubs[0];
    updatedDraft.club = singleClub.id;
    updatedDraft.club_name = singleClub.name;
    updatedDraft.is_custom_club = false;
    const pType = updatedDraft.program_type || 'event';
    return {
      nextState: pType === 'announcement' ? SUBMISSION_STATES.ANN_DATE_PROMPT : SUBMISSION_STATES.CATEGORY,
      draft: updatedDraft,
      autoSelectedClub: singleClub,
    };
  }

  return {
    nextState: SUBMISSION_STATES.CLUB,
    draft: updatedDraft,
  };
}

/**
 * State transition for Custom Club input.
 */
export function processCustomClubInput(draft, clubNameText) {
  const clean = (clubNameText || '').trim();
  if (!clean) {
    return { error: 'Please type a valid club or organization name:' };
  }

  if (clean.length > MAX_CUSTOM_NAME_LENGTH) {
    return {
      error: `❌ *Name is too long* (${clean.length}/${MAX_CUSTOM_NAME_LENGTH} characters).\nPlease keep custom club names under ${MAX_CUSTOM_NAME_LENGTH} characters:\n\nType your club name again:`,
    };
  }

  const updatedDraft = {
    ...draft,
    club: null,
    custom_club: clean,
    club_name: clean,
    is_custom_club: true,
  };

  if (updatedDraft.editing_from_preview) {
    delete updatedDraft.editing_from_preview;
    return { nextState: SUBMISSION_STATES.CONFIRM, draft: updatedDraft };
  }

  return { nextState: SUBMISSION_STATES.CATEGORY, draft: updatedDraft };
}

/**
 * State transition for Custom Category input.
 */
export function processCustomCategoryInput(draft, catNameText) {
  const clean = (catNameText || '').trim();
  if (!clean) {
    return { error: 'Please type a valid category name:' };
  }

  if (clean.length > MAX_CUSTOM_NAME_LENGTH) {
    return {
      error: `❌ *Category name too long* (${clean.length}/${MAX_CUSTOM_NAME_LENGTH} characters).\nPlease keep custom category names under ${MAX_CUSTOM_NAME_LENGTH} characters:\n\nType your category name again:`,
    };
  }

  const updatedDraft = {
    ...draft,
    category: null,
    custom_category: clean,
    category_name: clean,
    is_custom_category: true,
  };

  if (updatedDraft.editing_from_preview) {
    delete updatedDraft.editing_from_preview;
    return { nextState: SUBMISSION_STATES.CONFIRM, draft: updatedDraft };
  }

  const pType = updatedDraft.program_type || 'event';
  if (pType === 'opportunity') {
    return { nextState: SUBMISSION_STATES.PICK_DATE, draft: { ...updatedDraft, picker_target: 'deadline' } };
  }
  return { nextState: SUBMISSION_STATES.PICK_DATE, draft: { ...updatedDraft, picker_target: 'start' } };
}

/**
 * Applies the Where choice (physical, online, both) for Event submissions.
 */
export function applyWhereChoice(draft, choice) {
  const updated = { ...draft, where_choice: choice };
  if (choice === 'physical') {
    updated.is_online = false;
    return { nextState: SUBMISSION_STATES.LOCATION, draft: updated };
  }
  if (choice === 'online') {
    updated.is_online = true;
    updated.location = '';
    return { nextState: SUBMISSION_STATES.LINK_URL, draft: updated };
  }
  // both
  updated.is_online = true;
  return { nextState: SUBMISSION_STATES.LOCATION, draft: updated };
}

/**
 * Validates and stores a link URL.
 */
export function processLinkInput(draft, urlText) {
  const { valid, url } = validateHttpUrl(urlText);
  if (!valid) {
    return { error: 'invalid_url' };
  }
  const updated = { ...draft, link_url: url };
  if (draft.is_reg_link) {
    delete updated.is_reg_link;
    updated.link_kind = 'register';
    return { nextState: SUBMISSION_STATES.REG_DEADLINE_PROMPT, draft: updated };
  }
  return { nextState: SUBMISSION_STATES.LINK_KIND, draft: updated };
}

/**
 * Stores the selected link kind and determines next state.
 */
export function applyLinkKind(draft, kind) {
  const updated = { ...draft, link_kind: kind };
  if (updated.editing_from_preview) {
    delete updated.editing_from_preview;
    delete updated.editing_field;
    return { nextState: SUBMISSION_STATES.CONFIRM, draft: updated };
  }
  const pType = updated.program_type || 'event';
  if (pType === 'event') {
    // Event already has a link (Online / Both): keep the link and ask only for optional registration deadline
    return { nextState: SUBMISSION_STATES.REG_DEADLINE_PROMPT, draft: updated };
  }
  return { nextState: SUBMISSION_STATES.CONFIRM, draft: updated };
}

/**
 * Clears transient picker fields from a draft.
 */
function clearPickerScratch(draft) {
  const cleaned = { ...draft };
  delete cleaned.picker_target;
  delete cleaned.picker_date;
  delete cleaned.picker_hour;
  delete cleaned.picker_nonce;
  return cleaned;
}

/**
 * Finalizes a picked unix timestamp for either start_datetime or end_datetime.
 */
export function finalizePickedDateTime(draft, unixSec, referenceSec = nowSec()) {
  const target = draft.picker_target || 'start';

  if (target === 'deadline') {
    if (unixSec <= referenceSec) {
      return { error: 'deadline_in_past' };
    }
    const updatedDraft = clearPickerScratch({
      ...draft,
      deadline_datetime: unixSec,
    });
    if (updatedDraft.editing_from_preview) {
      delete updatedDraft.editing_from_preview;
      delete updatedDraft.editing_field;
      return { nextState: SUBMISSION_STATES.CONFIRM, draft: updatedDraft };
    }
    const pType = updatedDraft.program_type || 'event';
    if (pType === 'opportunity') {
      return { nextState: SUBMISSION_STATES.OPENS_ON_PROMPT, draft: updatedDraft };
    }
    return { nextState: SUBMISSION_STATES.CONFIRM, draft: updatedDraft };
  }

  if (target === 'opens_on') {
    const updatedDraft = clearPickerScratch({
      ...draft,
      start_datetime: unixSec,
    });
    if (updatedDraft.editing_from_preview) {
      delete updatedDraft.editing_from_preview;
      delete updatedDraft.editing_field;
      return { nextState: SUBMISSION_STATES.CONFIRM, draft: updatedDraft };
    }
    return { nextState: SUBMISSION_STATES.LINK_URL, draft: updatedDraft };
  }

  if (target === 'end') {
    if (draft.start_datetime && unixSec <= draft.start_datetime) {
      return { error: 'end_before_start' };
    }
    const updatedDraft = clearPickerScratch({
      ...draft,
      end_datetime: unixSec,
    });
    if (updatedDraft.editing_from_preview) {
      delete updatedDraft.editing_from_preview;
      delete updatedDraft.editing_field;
      return { nextState: SUBMISSION_STATES.CONFIRM, draft: updatedDraft };
    }
    return { nextState: SUBMISSION_STATES.WHERE, draft: updatedDraft };
  }

  const updatedDraft = clearPickerScratch({
    ...draft,
    start_datetime: unixSec,
  });
  if (updatedDraft.end_datetime && updatedDraft.end_datetime <= unixSec) {
    updatedDraft.end_datetime = null;
  }

  if (updatedDraft.editing_from_preview) {
    delete updatedDraft.editing_from_preview;
    delete updatedDraft.editing_field;
    return { nextState: SUBMISSION_STATES.CONFIRM, draft: updatedDraft };
  }

  const pType = updatedDraft.program_type || 'event';
  if (pType === 'announcement') {
    return { nextState: SUBMISSION_STATES.ANN_LINK_PROMPT, draft: updatedDraft };
  }
  return { nextState: SUBMISSION_STATES.PICK_END, draft: updatedDraft };
}

/**
 * Processes typed exact minute (0-59) for PICK_EXACT_MINUTE.
 */
export function processExactMinuteInput(draft, minText) {
  const clean = (minText || '').trim();
  if (!/^\d{1,2}$/.test(clean)) {
    return { error: 'invalid_minute' };
  }
  const minute = parseInt(clean, 10);
  if (minute < 0 || minute > 59) {
    return { error: 'invalid_minute' };
  }
  const parsedDate = parseDateStr(draft.picker_date);
  const hour = Number(draft.picker_hour);
  if (!parsedDate || Number.isNaN(hour)) {
    return { error: 'expired' };
  }
  const unixSec = addisToUnixSec(parsedDate.year, parsedDate.month, parsedDate.date, hour, minute);
  return finalizePickedDateTime(draft, unixSec);
}

/**
 * Applies a quick duration or skip/eod selection for event end time.
 */
export function applyEndDuration(draft, durationKey) {
  const updatedDraft = clearPickerScratch(draft);
  if (durationKey === 'skip') {
    updatedDraft.end_datetime = null;
    return { nextState: SUBMISSION_STATES.WHERE, draft: updatedDraft };
  }
  const start = Number(draft.start_datetime);
  if (!start) {
    return { error: 'expired' };
  }
  if (durationKey === 'eod') {
    const s = getAddisComponents(start);
    const eodSec = addisToUnixSec(s.year, s.month, s.date, 23, 59);
    if (eodSec <= start) {
      return { error: 'end_before_start' };
    }
    updatedDraft.end_datetime = eodSec;
    return { nextState: SUBMISSION_STATES.WHERE, draft: updatedDraft };
  }
  const mins = parseInt(durationKey, 10);
  if (![60, 120, 180].includes(mins)) {
    return { error: 'invalid_duration' };
  }
  updatedDraft.end_datetime = start + mins * 60;
  return { nextState: SUBMISSION_STATES.WHERE, draft: updatedDraft };
}

/**
 * State transition for Datetime input (typed DD/MM/YYYY HH:MM fallback).
 */
export function processDateTimeInput(draft, dtText) {
  try {
    const unixSec = parseEventDateTimeInput(dtText);
    if (draft.picker_target === 'end') {
      if (draft.start_datetime && unixSec <= draft.start_datetime) {
        return {
          error: `❌ End time must be after the start time (${formatPickerConfirmation(draft.start_datetime)}). Please enter a later date & time:`,
        };
      }
      const updatedDraft = clearPickerScratch({
        ...draft,
        end_datetime: unixSec,
      });
      if (updatedDraft.editing_from_preview) {
        delete updatedDraft.editing_from_preview;
        delete updatedDraft.editing_field;
        return { nextState: SUBMISSION_STATES.CONFIRM, draft: updatedDraft };
      }
      return { nextState: SUBMISSION_STATES.LOCATION, draft: updatedDraft };
    }

    const updatedDraft = clearPickerScratch({
      ...draft,
      start_datetime: unixSec,
    });
    if (updatedDraft.end_datetime && updatedDraft.end_datetime <= unixSec) {
      updatedDraft.end_datetime = null;
    }

    if (updatedDraft.editing_from_preview) {
      delete updatedDraft.editing_from_preview;
      delete updatedDraft.editing_field;
      return { nextState: SUBMISSION_STATES.CONFIRM, draft: updatedDraft };
    }

    return { nextState: SUBMISSION_STATES.LOCATION, draft: updatedDraft };
  } catch (err) {
    return {
      error: '❌ *Invalid format.* Please enter date and time exactly as `DD/MM/YYYY HH:MM` (24-hour clock):\n_Example: 15/09/2026 14:30_',
    };
  }
}

/**
 * State transition for Location input.
 */
export function processLocationInput(draft, locText) {
  const clean = (locText || '').trim();
  if (!clean) {
    return { error: 'Please enter a valid venue / location:' };
  }

  const updatedDraft = {
    ...draft,
    location: clean,
  };

  if (updatedDraft.editing_from_preview) {
    delete updatedDraft.editing_from_preview;
    delete updatedDraft.editing_field;
    return { nextState: SUBMISSION_STATES.CONFIRM, draft: updatedDraft };
  }

  if (updatedDraft.where_choice === 'both') {
    return { nextState: SUBMISSION_STATES.LINK_URL, draft: updatedDraft };
  }

  if ((updatedDraft.program_type || 'event') === 'event') {
    return { nextState: SUBMISSION_STATES.NEEDS_REG, draft: updatedDraft };
  }

  return { nextState: SUBMISSION_STATES.CONFIRM, draft: updatedDraft };
}

