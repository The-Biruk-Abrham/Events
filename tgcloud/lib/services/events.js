// lib/services/events.js
// Event lifecycle and queries service.
// Enforces permissions on mutations and uses atomic updates for race-condition safety.

import { db } from 'sdk';
import { eq, and, asc, gte, lt, isNull, sql } from 'sdk/db';
import { events, categories, clubs } from '../../schema.js';
import { canSubmit, canPublishDirectly, isVerifiedRep } from '../auth.js';
import { getTodayRange, getWeekRange, nowSec } from '../time.js';
import { MAX_CUSTOM_NAME_LENGTH } from '../config.js';

function userError(message, code = null) {
  const err = new Error(message);
  err.isUserFacing = true;
  if (code) err.code = code;
  return err;
}

export async function getCategories() {
  return await db.select().from(categories).orderBy(asc(categories.name)).all();
}

export async function getCategoryById(categoryId) {
  if (!categoryId) return null;
  return await db.select().from(categories).where(eq(categories.id, Number(categoryId))).get();
}

/**
 * Hydrates an event row with club_name and category_name.
 */
async function hydrateEvent(ev) {
  if (!ev) return null;
  let clubName = ev.customClub || '';
  if (ev.clubId) {
    const c = await db.select().from(clubs).where(eq(clubs.id, ev.clubId)).get();
    if (c) clubName = c.name;
  }

  let categoryName = ev.customCategory || '';
  if (ev.categoryId) {
    const cat = await db.select().from(categories).where(eq(categories.id, ev.categoryId)).get();
    if (cat) categoryName = cat.name;
  }

  return {
    ...ev,
    club_name: clubName || 'University Club',
    clubName: clubName || 'University Club',
    category_name: categoryName || 'General',
    categoryName: categoryName || 'General',
  };
}

/**
 * Queries events. Public views strictly filter by status='approved'.
 */
export async function getEvents({
  status = 'approved',
  range = null,
  programType = null,
  categoryId = null,
  categoryName = null,
  referenceSec = nowSec(),
} = {}) {
  const baseQuery = status
    ? db.select().from(events).where(eq(events.status, status)).orderBy(asc(events.startDatetime))
    : db.select().from(events).orderBy(asc(events.startDatetime));
  const allEvents = await baseQuery.all();
  const allClubs = await db.select().from(clubs).all();
  const allCategories = await db.select().from(categories).all();

  const clubMap = new Map(allClubs.map((c) => [c.id, c.name]));
  const catMap = new Map(allCategories.map((c) => [c.id, c.name]));

  let filtered = allEvents.filter((ev) => {
    if (status && ev.status !== status) return false;
    if (programType && (ev.programType || 'event') !== programType) return false;
    return true;
  });

  if (range === 'today') {
    const { start, end } = getTodayRange(referenceSec);
    filtered = filtered.filter(
      (ev) => (ev.programType || 'event') === 'event' && ev.startDatetime >= start && ev.startDatetime < end
    );
  } else if (range === 'week') {
    const { start, end } = getWeekRange(referenceSec);
    filtered = filtered.filter(
      (ev) => (ev.programType || 'event') === 'event' && ev.startDatetime >= start && ev.startDatetime < end
    );
  } else if (range === 'online') {
    const { start } = getTodayRange(referenceSec);
    filtered = filtered.filter(
      (ev) => (ev.programType || 'event') === 'event' && Boolean(ev.isOnline) && ev.startDatetime >= start
    );
  } else if (range === 'deadlines') {
    filtered = filtered
      .filter((ev) => ev.deadlineDatetime !== null && ev.deadlineDatetime !== undefined && ev.deadlineDatetime > referenceSec)
      .sort((a, b) => a.deadlineDatetime - b.deadlineDatetime);
  } else if (range === 'opportunities') {
    filtered = filtered
      .filter(
        (ev) =>
          (ev.programType || 'event') === 'opportunity' &&
          (ev.deadlineDatetime === null || ev.deadlineDatetime === undefined || ev.deadlineDatetime > referenceSec)
      )
      .sort((a, b) => (a.deadlineDatetime ?? a.startDatetime) - (b.deadlineDatetime ?? b.startDatetime));
  } else if (range === 'announcements') {
    const fifteenDaysAgo = referenceSec - 15 * 86400;
    filtered = filtered
      .filter(
        (ev) =>
          (ev.programType || 'event') === 'announcement' &&
          (ev.deadlineDatetime !== null && ev.deadlineDatetime !== undefined
            ? ev.deadlineDatetime > referenceSec
            : ev.startDatetime >= fifteenDaysAgo)
      )
      .sort((a, b) => b.startDatetime - a.startDatetime);
  }

  if (categoryId) {
    filtered = filtered.filter((ev) => Number(ev.categoryId) === Number(categoryId));
  } else if (categoryName) {
    const target = String(categoryName).toLowerCase().trim();
    filtered = filtered.filter((ev) => {
      const cName = (ev.categoryId ? catMap.get(ev.categoryId) : ev.customCategory) || '';
      return cName.toLowerCase().trim() === target;
    });
  }

  // For category browsing (/events without an explicit range), hide past events and expired items
  if (!range && (categoryId || categoryName)) {
    const { start: todayStart } = getTodayRange(referenceSec);
    filtered = filtered.filter((ev) => {
      const pType = ev.programType || 'event';
      if (pType === 'event') {
        return ev.startDatetime >= todayStart || (ev.endDatetime !== null && ev.endDatetime !== undefined && ev.endDatetime >= referenceSec);
      }
      if (ev.deadlineDatetime !== null && ev.deadlineDatetime !== undefined) {
        return ev.deadlineDatetime > referenceSec;
      }
      return true;
    });
  }

  return filtered.map((ev) => {
    const cName = (ev.clubId ? clubMap.get(ev.clubId) : ev.customClub) || 'University Club';
    const catName = (ev.categoryId ? catMap.get(ev.categoryId) : ev.customCategory) || 'General';
    return {
      ...ev,
      club_name: cName,
      clubName: cName,
      category_name: catName,
      categoryName: catName,
    };
  });
}

export async function getEventById(eventId) {
  if (!eventId) return null;
  const ev = await db.select().from(events).where(eq(events.id, Number(eventId))).get();
  return await hydrateEvent(ev);
}

/**
 * Creates an event submission.
 * Enforces permissions: only verified officers, admins, or owner can submit.
 * Automatically marks as approved if submitted by admin/owner (direct publish).
 */
export async function createEvent(actorId, {
  title,
  programType = 'event',
  clubId = null,
  customClub = '',
  categoryId = null,
  customCategory = '',
  startDatetime,
  endDatetime = null,
  deadlineDatetime = null,
  isOnline = false,
  linkUrl = null,
  linkKind = null,
  location = '',
  rawContent = {},
  recurring = false,
  recurrencePattern = null,
}) {
  const allowed = await canSubmit(actorId);
  if (!allowed) {
    throw userError('Unauthorized: You are not registered as a verified organizer representative or administrator.', 'UNAUTHORIZED');
  }

  const cleanTitle = (title || '').trim();
  if (!cleanTitle) {
    throw userError('Event title is required.', 'VALIDATION');
  }

  if (!startDatetime || typeof startDatetime !== 'number') {
    throw userError('Valid startDatetime (unix timestamp integer) is required.', 'VALIDATION');
  }

  if (customClub && customClub.length > MAX_CUSTOM_NAME_LENGTH) {
    throw userError(`Custom organizer name exceeds ${MAX_CUSTOM_NAME_LENGTH} characters.`, 'VALIDATION');
  }

  if (customCategory && customCategory.length > MAX_CUSTOM_NAME_LENGTH) {
    throw userError(`Custom category name exceeds ${MAX_CUSTOM_NAME_LENGTH} characters.`, 'VALIDATION');
  }

  const now = nowSec();
  const directPublish = await canPublishDirectly(actorId);

  if (clubId !== null && clubId !== undefined && clubId !== '' && !directPublish) {
    const repForClub = await isVerifiedRep(actorId, Number(clubId));
    if (!repForClub) {
      throw userError('Unauthorized: You are not a verified representative for the selected organizer.', 'CLUB_FORBIDDEN');
    }
  }

  const status = directPublish ? 'approved' : 'pending';
  const approvedAt = directPublish ? now : null;
  const approvedBy = directPublish ? String(actorId) : null;

  const insertValues = {
    title: cleanTitle,
    programType: ['event', 'opportunity', 'announcement'].includes(programType) ? programType : 'event',
    clubId: clubId ? Number(clubId) : null,
    customClub: (customClub || '').trim(),
    categoryId: categoryId ? Number(categoryId) : null,
    customCategory: (customCategory || '').trim(),
    startDatetime,
    endDatetime: endDatetime ? Number(endDatetime) : null,
    deadlineDatetime: deadlineDatetime ? Number(deadlineDatetime) : null,
    isOnline: Boolean(isOnline),
    linkUrl: linkUrl ? String(linkUrl).trim() : null,
    linkKind: linkKind ? String(linkKind).trim() : null,
    location: (location || '').trim(),
    rawContent: rawContent || {},
    status,
    recurring: Boolean(recurring),
    recurrencePattern: recurrencePattern ? String(recurrencePattern).trim() : null,
    submittedAt: now,
    approvedAt,
    approvedBy,
  };

  const created = await db.insert(events).values(insertValues).returning().run();
  return await hydrateEvent(created[0]);
}

/**
 * Approves a pending event atomically.
 * Prevents double-tapped approvals from publishing or updating twice.
 */
export async function approveEvent(actorId, eventId, channelMessageId = null) {
  const allowed = await canPublishDirectly(actorId);
  if (!allowed) {
    throw new Error('Unauthorized: Only administrators are authorized to approve events.');
  }

  const numericId = Number(eventId);
  const now = nowSec();

  // Atomic update: only update if current status is 'pending'
  const updateData = {
    status: 'approved',
    approvedAt: now,
    approvedBy: String(actorId),
  };
  if (channelMessageId) {
    updateData.channelMessageId = Number(channelMessageId);
  }

  const result = await db.update(events)
    .set(updateData)
    .where(and(eq(events.id, numericId), eq(events.status, 'pending')))
    .run();

  if (result.rowsAffected === 0) {
    const current = await getEventById(numericId);
    if (!current) {
      throw new Error(`Event #${numericId} not found.`);
    }
    if (current.status === 'approved') {
      const err = new Error('ALREADY_APPROVED');
      err.code = 'ALREADY_APPROVED';
      err.event = current;
      throw err;
    }
    if (current.status === 'rejected') {
      const err = new Error('ALREADY_REJECTED');
      err.code = 'ALREADY_REJECTED';
      err.event = current;
      throw err;
    }
    throw new Error(`Event cannot be approved from current status: ${current.status}`);
  }

  return await getEventById(numericId);
}

/**
 * Rejects a pending event atomically.
 */
export async function rejectEvent(actorId, eventId) {
  const allowed = await canPublishDirectly(actorId);
  if (!allowed) {
    throw new Error('Unauthorized: Only administrators are authorized to reject events.');
  }

  const numericId = Number(eventId);
  const result = await db.update(events)
    .set({
      status: 'rejected',
      approvedBy: String(actorId),
    })
    .where(and(eq(events.id, numericId), eq(events.status, 'pending')))
    .run();

  if (result.rowsAffected === 0) {
    const current = await getEventById(numericId);
    if (!current) throw new Error(`Event #${numericId} not found.`);
    if (current.status === 'approved') {
      const err = new Error('ALREADY_APPROVED');
      err.code = 'ALREADY_APPROVED';
      err.event = current;
      throw err;
    }
    if (current.status === 'rejected') {
      const err = new Error('ALREADY_REJECTED');
      err.code = 'ALREADY_REJECTED';
      err.event = current;
      throw err;
    }
    throw new Error(`Event cannot be rejected from status: ${current.status}`);
  }

  return await getEventById(numericId);
}

/**
 * Updates structured fields of an event (used by admin in-place edit).
 */
export async function updateEventFields(actorId, eventId, fields = {}) {
  const allowed = await canPublishDirectly(actorId);
  if (!allowed) {
    throw new Error('Unauthorized: Only administrators can edit events.');
  }

  const numericId = Number(eventId);
  const existing = await getEventById(numericId);
  const allowedFields = {};

  if (fields.title !== undefined) allowedFields.title = String(fields.title).trim();
  if (fields.programType !== undefined) allowedFields.programType = String(fields.programType).trim();
  if (fields.location !== undefined) allowedFields.location = String(fields.location).trim();
  if (fields.startDatetime !== undefined) {
    const newStart = Number(fields.startDatetime);
    allowedFields.startDatetime = newStart;
    if (fields.endDatetime === undefined && existing && existing.endDatetime) {
      const prevStart = existing.startDatetime ?? existing.start_datetime;
      const prevEnd = existing.endDatetime ?? existing.end_datetime;
      if (prevStart && prevEnd > prevStart) {
        allowedFields.endDatetime = newStart + (prevEnd - prevStart);
      } else if (prevEnd <= newStart) {
        allowedFields.endDatetime = null;
      }
    }
  }
  if (fields.endDatetime !== undefined) allowedFields.endDatetime = fields.endDatetime ? Number(fields.endDatetime) : null;
  if (fields.deadlineDatetime !== undefined) allowedFields.deadlineDatetime = fields.deadlineDatetime ? Number(fields.deadlineDatetime) : null;
  if (fields.isOnline !== undefined) allowedFields.isOnline = Boolean(fields.isOnline);
  if (fields.linkUrl !== undefined) allowedFields.linkUrl = fields.linkUrl ? String(fields.linkUrl).trim() : null;
  if (fields.linkKind !== undefined) allowedFields.linkKind = fields.linkKind ? String(fields.linkKind).trim() : null;
  if (fields.clubId !== undefined) allowedFields.clubId = fields.clubId ? Number(fields.clubId) : null;
  if (fields.customClub !== undefined) allowedFields.customClub = String(fields.customClub).trim();
  if (fields.categoryId !== undefined) allowedFields.categoryId = fields.categoryId ? Number(fields.categoryId) : null;
  if (fields.customCategory !== undefined) allowedFields.customCategory = String(fields.customCategory).trim();
  if (fields.rawContent !== undefined) allowedFields.rawContent = fields.rawContent;
  if (fields.channelMessageId !== undefined) allowedFields.channelMessageId = fields.channelMessageId ? Number(fields.channelMessageId) : null;

  await db.update(events)
    .set(allowedFields)
    .where(eq(events.id, numericId))
    .run();

  return await getEventById(numericId);
}

/**
 * Updates channel message ID and optional extra message ID.
 */
export async function setChannelMessageIds(actorId, eventId, channelMessageId, extraMessageId = null) {
  const allowed = await canPublishDirectly(actorId);
  if (!allowed) {
    throw new Error('Unauthorized: Only administrators can update channel message IDs.');
  }

  const ev = await getEventById(eventId);
  if (!ev) return null;

  const raw = { ...(ev.rawContent || ev.raw_content || {}) };
  if (extraMessageId) {
    raw.channel_extra_message_id = extraMessageId;
  }

  await db.update(events)
    .set({
      channelMessageId: Number(channelMessageId),
      rawContent: raw,
    })
    .where(eq(events.id, Number(eventId)))
    .run();

  return await getEventById(eventId);
}

/**
 * Reverts an event back to pending status (e.g. when channel broadcast fails).
 */
export async function revertEventToPending(actorId, eventId) {
  const allowed = await canPublishDirectly(actorId);
  if (!allowed) {
    throw userError('Unauthorized: Only administrators can revert events.', 'UNAUTHORIZED');
  }
  await db.update(events)
    .set({ status: 'pending', approvedAt: null, approvedBy: null })
    .where(eq(events.id, Number(eventId)))
    .run();
  return await getEventById(eventId);
}

/**
 * Atomically claims a pending, unposted event for broadcast retry.
 * Throws ALREADY_HANDLED if already approved, rejected, or claimed, or NOT_FOUND if missing.
 */
export async function claimPendingBroadcastRetry(actorId, eventId) {
  const allowed = await canPublishDirectly(actorId);
  if (!allowed) {
    throw userError('Unauthorized: Only administrators can retry broadcasts.', 'UNAUTHORIZED');
  }

  const numericId = Number(eventId);
  const res = await db.update(events)
    .set({ status: 'retrying', approvedBy: String(actorId) })
    .where(and(eq(events.id, numericId), eq(events.status, 'pending'), isNull(events.channelMessageId)))
    .run();

  if (!res || res.rowsAffected === 0) {
    const current = await getEventById(numericId);
    if (!current) {
      throw userError('Event not found.', 'NOT_FOUND');
    }
    throw userError('This submission has already been handled.', 'ALREADY_HANDLED');
  }

  return await getEventById(numericId);
}

/**
 * Finalizes a successful broadcast retry by marking approved and persisting channel message IDs.
 * If saving fails after channel post succeeded, retries saving once and logs without reverting to pending.
 */
export async function finalizeBroadcastRetry(actorId, eventId, channelMessageId, extraMessageId = null) {
  const allowed = await canPublishDirectly(actorId);
  if (!allowed) {
    throw userError('Unauthorized: Only administrators can finalize broadcast retries.', 'UNAUTHORIZED');
  }

  const numericId = Number(eventId);
  const now = nowSec();

  async function save() {
    const ev = await getEventById(numericId);
    const raw = { ...(ev?.rawContent || ev?.raw_content || {}) };
    if (extraMessageId) {
      raw.channel_extra_message_id = extraMessageId;
    }
    await db.update(events)
      .set({
        status: 'approved',
        approvedAt: now,
        approvedBy: String(actorId),
        channelMessageId: Number(channelMessageId),
        rawContent: raw,
      })
      .where(eq(events.id, numericId))
      .run();
  }

  try {
    await save();
  } catch (err) {
    console.error('[events] First attempt to save channelMessageId after retry broadcast failed, retrying once:', err);
    try {
      await save();
    } catch (retryErr) {
      console.error('[events] Failed to persist channelMessageId after broadcast succeeded (NOT reverting to pending):', retryErr);
      return null;
    }
  }

  return await getEventById(numericId);
}

/**
 * Cancels/unpublishes an event so it no longer appears in public lists.
 * Only admins or the owner can cancel/unpublish.
 */
export async function cancelOrDeleteEvent(actorId, eventId) {
  const adminAllowed = await canPublishDirectly(actorId);
  if (!adminAllowed) {
    throw userError('Permission denied: Only Admins and the Owner can unpublish events.', 'PERMISSION_DENIED');
  }
  const numericId = Number(eventId);
  const existing = await getEventById(numericId);
  if (!existing) {
    throw userError('Event not found.', 'NOT_FOUND');
  }
  await db.update(events)
    .set({ status: 'cancelled' })
    .where(eq(events.id, numericId))
    .run();

  return await getEventById(numericId);
}

/**
 * Returns recent submissions created by a specific Telegram user, newest first.
 */
export async function getEventsBySubmitter(userId, limit = 15) {
  if (!userId) return [];
  const uid = Number(userId);
  const all = await db.select().from(events).all();
  const mine = all.filter((ev) => {
    const raw = ev.rawContent || ev.raw_content || {};
    return Number(raw.submitter_telegram_id) === uid;
  });
  mine.sort((a, b) => (b.createdAt ?? b.created_at ?? b.id ?? 0) - (a.createdAt ?? a.created_at ?? a.id ?? 0));
  const hydrated = await Promise.all(mine.slice(0, limit).map(hydrateEvent));
  return hydrated;
}

function canRepEditEvent(actorId, ev) {
  const raw = ev.rawContent || ev.raw_content || {};
  return Number(raw.submitter_telegram_id) === Number(actorId);
}

/**
 * Stores a rep's proposed edit in raw_content.pending_edit for Admin Group approval.
 */
export async function requestRepEdit(actorId, eventId, fields = {}) {
  const numericId = Number(eventId);
  const existing = await getEventById(numericId);
  if (!existing) {
    throw userError('Event not found.', 'NOT_FOUND');
  }
  const isSubmitter = canRepEditEvent(actorId, existing);
  const isClubRep = existing.clubId ? await isVerifiedRep(actorId, existing.clubId) : false;
  const isAdminActor = await canPublishDirectly(actorId);
  if (!isSubmitter && !isClubRep && !isAdminActor) {
    throw userError('Permission denied: You can only edit your own club submissions.', 'PERMISSION_DENIED');
  }
  if (!['approved', 'pending'].includes(existing.status)) {
    throw userError('Only pending or approved posts can be edited.', 'INVALID_STATUS');
  }

  const proposed = {};
  if (fields.title !== undefined) proposed.title = String(fields.title).trim();
  if (fields.location !== undefined) proposed.location = String(fields.location).trim();
  if (fields.startDatetime !== undefined) proposed.startDatetime = Number(fields.startDatetime);
  if (fields.deadlineDatetime !== undefined) proposed.deadlineDatetime = fields.deadlineDatetime ? Number(fields.deadlineDatetime) : null;
  if (fields.linkUrl !== undefined) proposed.linkUrl = fields.linkUrl ? String(fields.linkUrl).trim() : null;
  if (fields.linkKind !== undefined) proposed.linkKind = fields.linkKind || null;

  const raw = { ...(existing.rawContent || existing.raw_content || {}) };
  raw.pending_edit = {
    fields: proposed,
    requested_by: Number(actorId),
    requested_at: nowSec(),
  };

  await db.update(events)
    .set({ rawContent: raw })
    .where(eq(events.id, numericId))
    .run();

  return await getEventById(numericId);
}

/**
 * Applies a pending rep edit after Admin/Owner approval.
 */
export async function approveRepEdit(actorId, eventId) {
  const allowed = await canPublishDirectly(actorId);
  if (!allowed) {
    throw userError('Permission denied: Only Admins and the Owner can approve edits.', 'PERMISSION_DENIED');
  }
  const numericId = Number(eventId);
  const existing = await getEventById(numericId);
  if (!existing) {
    throw userError('Event not found.', 'NOT_FOUND');
  }
  const raw = { ...(existing.rawContent || existing.raw_content || {}) };
  const pendingEdit = raw.pending_edit;
  if (!pendingEdit || !pendingEdit.fields) {
    throw userError('This edit request has already been processed.', 'ALREADY_PROCESSED');
  }

  const updates = { ...pendingEdit.fields };
  if (updates.startDatetime !== undefined && updates.endDatetime === undefined && existing.endDatetime) {
    const prevStart = existing.startDatetime ?? existing.start_datetime;
    const prevEnd = existing.endDatetime ?? existing.end_datetime;
    if (prevStart && prevEnd > prevStart) {
      updates.endDatetime = Number(updates.startDatetime) + (prevEnd - prevStart);
    } else if (prevEnd <= Number(updates.startDatetime)) {
      updates.endDatetime = null;
    }
  }
  delete raw.pending_edit;
  updates.rawContent = raw;

  await db.update(events)
    .set(updates)
    .where(eq(events.id, numericId))
    .run();

  const updated = await getEventById(numericId);
  return { updated, requestedBy: pendingEdit.requested_by };
}

/**
 * Rejects a pending rep edit without altering the live approved event.
 */
export async function rejectRepEdit(actorId, eventId) {
  const allowed = await canPublishDirectly(actorId);
  if (!allowed) {
    throw userError('Permission denied: Only Admins and the Owner can reject edits.', 'PERMISSION_DENIED');
  }
  const numericId = Number(eventId);
  const existing = await getEventById(numericId);
  if (!existing) {
    throw userError('Event not found.', 'NOT_FOUND');
  }
  const raw = { ...(existing.rawContent || existing.raw_content || {}) };
  const pendingEdit = raw.pending_edit;
  if (!pendingEdit) {
    throw userError('This edit request has already been processed.', 'ALREADY_PROCESSED');
  }
  delete raw.pending_edit;

  await db.update(events)
    .set({ rawContent: raw })
    .where(eq(events.id, numericId))
    .run();

  return { event: await getEventById(numericId), requestedBy: pendingEdit.requested_by };
}

/**
 * Keyword search across approved upcoming/open items (title, organizer, category, location, caption).
 */
export async function searchEvents(queryText, referenceSec = nowSec()) {
  const q = String(queryText || '').trim().toLowerCase();
  if (!q) return [];
  const approved = await getEvents({ status: 'approved', referenceSec });
  const { start: todayStart } = getTodayRange(referenceSec);
  return approved.filter((ev) => {
    const pType = ev.programType || ev.program_type || 'event';
    const isActive = pType === 'event'
      ? (ev.startDatetime >= todayStart || (ev.endDatetime && ev.endDatetime >= referenceSec))
      : (!ev.deadlineDatetime || ev.deadlineDatetime > referenceSec);
    if (!isActive) return false;
    const raw = ev.rawContent || ev.raw_content || {};
    const haystack = [
      ev.title,
      ev.club_name,
      ev.category_name,
      ev.location,
      raw.caption,
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    return haystack.includes(q);
  });
}

/**
 * Automatically purges stale historical rows from the events table:
 * - rejected / cancelled posts older than 30 days
 * - approved events / opportunities / announcements expired more than 60 days ago
 * Never deletes pending submissions.
 */
export async function cleanupOldEvents(referenceSec = nowSec()) {
  const rejectedCutoff = referenceSec - 30 * 86400;
  const expiredCutoff = referenceSec - 60 * 86400;

  const all = await db.select().from(events).all();
  const idsToDelete = [];

  for (const ev of all) {
    if (ev.status === 'pending') continue;

    if (ev.status === 'rejected' || ev.status === 'cancelled') {
      const refTime = ev.submittedAt ?? ev.submitted_at ?? ev.startDatetime ?? ev.start_datetime ?? 0;
      if (refTime < rejectedCutoff) {
        idsToDelete.push(ev.id);
      }
      continue;
    }

    if (ev.status === 'approved') {
      const pType = ev.programType || ev.program_type || 'event';
      let relevantEnd = 0;
      if (pType === 'event') {
        relevantEnd = ev.endDatetime ?? ev.end_datetime ?? ev.startDatetime ?? ev.start_datetime ?? 0;
      } else {
        relevantEnd = ev.deadlineDatetime ?? ev.deadline_datetime ?? ev.startDatetime ?? ev.start_datetime ?? 0;
      }
      if (relevantEnd > 0 && relevantEnd < expiredCutoff) {
        idsToDelete.push(ev.id);
      }
    }
  }

  for (const id of idsToDelete) {
    await db.delete(events).where(eq(events.id, id)).run();
  }
  return idsToDelete.length;
}
