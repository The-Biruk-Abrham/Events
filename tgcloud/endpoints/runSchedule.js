// endpoints/runSchedule.js
// Runnable via `npx tgcloud run endpoints/runSchedule '{"mode":"auto"}'`
// Modes: "auto" | "reminders" | "daily" | "weekly" | "cleanup" | "all"

import { api } from 'sdk';
import { CHANNEL_ID } from '../lib/config.js';
import { runDailyDigest, runWeeklyDigest, processDueReminders } from '../lib/digest.js';
import { cleanupExpiredSessions } from '../lib/session.js';
import { cleanupOldEvents } from '../lib/services/events.js';
import { getAddisComponents, nowSec } from '../lib/time.js';

export default async function (input = {}) {
  const mode = String(input?.mode || 'auto');
  const force = Boolean(input?.force);
  const referenceSec = input?.referenceSec ? Number(input.referenceSec) : nowSec();
  const out = {};

  if (mode === 'auto') {
    out.reminders = await processDueReminders({ api, referenceSec });
    const c = getAddisComponents(referenceSec);
    // Daily digest window: 8:00 AM - 11:59 AM EAT (2:00 - 5:59 LT)
    if (c.hours >= 8 && c.hours < 12) {
      out.daily = await runDailyDigest({ api, channelId: CHANNEL_ID, force, referenceSec });
    }
    // Weekly digest window: Sunday 8:00 PM - 11:59 PM EAT (2:00 - 5:59 LT night)
    if (c.dayOfWeek === 0 && c.hours >= 20) {
      out.weekly = await runWeeklyDigest({ api, channelId: CHANNEL_ID, force, referenceSec });
    }
    return { ok: true, mode, addisHour: c.hours, addisDay: c.dayOfWeek, out };
  }

  if (mode === 'reminders' || mode === 'all') {
    out.reminders = await processDueReminders({ api, referenceSec });
  }
  if (mode === 'daily' || mode === 'all') {
    out.daily = await runDailyDigest({ api, channelId: CHANNEL_ID, force, referenceSec });
  }
  if (mode === 'weekly' || mode === 'all') {
    out.weekly = await runWeeklyDigest({ api, channelId: CHANNEL_ID, force, referenceSec });
  }
  if (mode === 'cleanup' || mode === 'all') {
    await cleanupExpiredSessions();
    out.purgedEvents = await cleanupOldEvents(referenceSec);
  }

  return { ok: true, mode, out };
}
