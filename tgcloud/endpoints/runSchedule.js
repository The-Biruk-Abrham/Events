// endpoints/runSchedule.js
// Runnable via `npx tgcloud run endpoints/runSchedule '{"mode":"reminders"}'`
// Modes: "reminders" | "daily" | "weekly" | "all"

import { api } from 'sdk';
import { CHANNEL_ID } from '../lib/config.js';
import { runDailyDigest, runWeeklyDigest, processDueReminders } from '../lib/digest.js';
import { cleanupExpiredSessions } from '../lib/session.js';
import { cleanupOldEvents } from '../lib/services/events.js';

export default async function (input = {}) {
  const mode = String(input?.mode || 'reminders');
  const force = Boolean(input?.force);
  const out = {};

  if (mode === 'reminders' || mode === 'all') {
    out.reminders = await processDueReminders({ api });
  }
  if (mode === 'daily' || mode === 'all') {
    out.daily = await runDailyDigest({ api, channelId: CHANNEL_ID, force });
  }
  if (mode === 'weekly' || mode === 'all') {
    out.weekly = await runWeeklyDigest({ api, channelId: CHANNEL_ID, force });
  }
  if (mode === 'cleanup' || mode === 'all') {
    await cleanupExpiredSessions();
    out.purgedEvents = await cleanupOldEvents();
  }

  return { ok: true, mode, out };
}
