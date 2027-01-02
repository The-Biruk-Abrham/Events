// lib/services/notifications.js
// Manages opt-in digest subscriptions, per-event Notify Me reminders, and digest idempotency logs.

import { db } from 'sdk';
import { eq, and, isNull, lte } from 'sdk/db';
import { subscribers, eventReminders, digestLogs } from '../../schema.js';
import { nowSec } from '../time.js';
import { getEventById } from './events.js';

export async function getSubscriber(userId) {
  if (!userId) return null;
  const row = await db.select().from(subscribers).where(eq(subscribers.userId, Number(userId))).get();
  if (!row) {
    return { userId: Number(userId), dailyDigest: false, weeklyDigest: false, exists: false };
  }
  return { ...row, exists: true };
}

export async function toggleSubscriber(userId, field = 'dailyDigest') {
  if (!userId) return null;
  const uid = Number(userId);
  const now = nowSec();
  const existing = await db.select().from(subscribers).where(eq(subscribers.userId, uid)).get();

  const currentDaily = existing ? Boolean(existing.dailyDigest) : false;
  const currentWeekly = existing ? Boolean(existing.weeklyDigest) : false;

  const nextDaily = field === 'dailyDigest' ? !currentDaily : currentDaily;
  const nextWeekly = field === 'weeklyDigest' ? !currentWeekly : currentWeekly;

  if (!existing) {
    await db.insert(subscribers)
      .values({
        userId: uid,
        dailyDigest: nextDaily,
        weeklyDigest: nextWeekly,
        createdAt: now,
        updatedAt: now,
      })
      .run();
  } else {
    await db.update(subscribers)
      .set({
        dailyDigest: nextDaily,
        weeklyDigest: nextWeekly,
        updatedAt: now,
      })
      .where(eq(subscribers.userId, uid))
      .run();
  }

  return { userId: uid, dailyDigest: nextDaily, weeklyDigest: nextWeekly, exists: true };
}

export async function unsubscribeAll(userId) {
  if (!userId) return;
  const uid = Number(userId);
  await db.update(subscribers)
    .set({ dailyDigest: false, weeklyDigest: false, updatedAt: nowSec() })
    .where(eq(subscribers.userId, uid))
    .run();
}

export async function getActiveSubscribers(field = 'dailyDigest') {
  const all = await db.select().from(subscribers).all();
  return all.filter((s) => Boolean(field === 'weeklyDigest' ? s.weeklyDigest : s.dailyDigest));
}

/**
 * Computes when a reminder should fire for an event/opportunity:
 * - Events: 1 hour before startDatetime (or immediately if <1h away and still not ended)
 * - Opportunities/Deadlines: 24 hours before deadlineDatetime
 */
export function computeReminderTime(ev, referenceSec = nowSec()) {
  if (!ev) return null;
  const pType = ev.programType || ev.program_type || 'event';
  const startSec = ev.startDatetime ?? ev.start_datetime;
  const endSec = ev.endDatetime ?? ev.end_datetime;
  const deadlineSec = ev.deadlineDatetime ?? ev.deadline_datetime;

  if (pType === 'event') {
    if (!startSec) return null;
    const effectiveEnd = endSec || startSec;
    if (effectiveEnd <= referenceSec) return null; // Already ended/started without end
    if (startSec <= referenceSec) return null; // Already started
    const oneHourBefore = startSec - 3600;
    return oneHourBefore > referenceSec ? oneHourBefore : referenceSec;
  }

  if (deadlineSec) {
    if (deadlineSec <= referenceSec) return null;
    const oneDayBefore = deadlineSec - 86400;
    return oneDayBefore > referenceSec ? oneDayBefore : referenceSec;
  }

  return null;
}

export async function hasEventReminder(userId, eventId) {
  if (!userId || !eventId) return false;
  const row = await db.select()
    .from(eventReminders)
    .where(and(eq(eventReminders.userId, Number(userId)), eq(eventReminders.eventId, Number(eventId))))
    .get();
  return Boolean(row);
}

export async function toggleEventReminder(userId, eventId, referenceSec = nowSec()) {
  const uid = Number(userId);
  const eid = Number(eventId);
  const existing = await db.select()
    .from(eventReminders)
    .where(and(eq(eventReminders.userId, uid), eq(eventReminders.eventId, eid)))
    .get();

  if (existing) {
    await db.delete(eventReminders).where(eq(eventReminders.id, existing.id)).run();
    return { active: false, remindAt: null };
  }

  const ev = await getEventById(eid);
  if (!ev || ev.status !== 'approved') {
    const err = new Error('Event is not available for reminders.');
    err.isUserFacing = true;
    throw err;
  }

  const remindAt = computeReminderTime(ev, referenceSec);
  if (!remindAt) {
    const err = new Error('This event has already started or expired.');
    err.isUserFacing = true;
    throw err;
  }

  await db.insert(eventReminders)
    .values({
      eventId: eid,
      userId: uid,
      remindAt,
      sentAt: null,
      createdAt: referenceSec,
    })
    .run();

  return { active: true, remindAt, isImminent: remindAt <= referenceSec };
}

export async function getDueReminders(referenceSec = nowSec()) {
  return await db.select()
    .from(eventReminders)
    .where(and(isNull(eventReminders.sentAt), lte(eventReminders.remindAt, referenceSec)))
    .all();
}

export async function markReminderSent(reminderId, referenceSec = nowSec()) {
  await db.update(eventReminders)
    .set({ sentAt: referenceSec })
    .where(eq(eventReminders.id, Number(reminderId)))
    .run();
}

export async function getReminderUserIdsForEvent(eventId) {
  const rows = await db.select()
    .from(eventReminders)
    .where(eq(eventReminders.eventId, Number(eventId)))
    .all();
  return [...new Set(rows.map((r) => Number(r.userId)))];
}

export async function hasDigestBeenSent(digestKey) {
  const row = await db.select().from(digestLogs).where(eq(digestLogs.digestKey, String(digestKey))).get();
  return Boolean(row);
}

export async function markDigestSent(digestKey, referenceSec = nowSec()) {
  await db.insert(digestLogs)
    .values({ digestKey: String(digestKey), sentAt: referenceSec })
    .onConflictDoUpdate({
      target: digestLogs.digestKey,
      set: { sentAt: referenceSec },
    })
    .run();
}

/**
 * Recalculates remind_at for all unsent reminders of an event when its time or deadline changes.
 */
export async function rescheduleRemindersForEvent(ev, referenceSec = nowSec()) {
  if (!ev || !ev.id) return 0;
  const newRemindAt = computeReminderTime(ev, referenceSec);
  if (!newRemindAt) return 0;

  const rows = await db.select()
    .from(eventReminders)
    .where(and(eq(eventReminders.eventId, Number(ev.id)), isNull(eventReminders.sentAt)))
    .all();

  for (const r of rows) {
    await db.update(eventReminders)
      .set({ remindAt: newRemindAt })
      .where(eq(eventReminders.id, r.id))
      .run();
  }
  return rows.length;
}
