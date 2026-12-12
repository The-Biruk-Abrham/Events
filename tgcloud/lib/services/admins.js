// lib/services/admins.js
// Admin management service. Enforces owner authorization on mutations.

import { db } from 'sdk';
import { eq, and } from 'sdk/db';
import { admins } from '../../schema.js';
import { isOwner } from '../auth.js';
import { nowSec } from '../time.js';

function adminError(message) {
  const err = new Error(message);
  err.isUserFacing = true;
  return err;
}

export async function getActiveAdmins() {
  return await db.select()
    .from(admins)
    .where(eq(admins.isActive, true))
    .all();
}

export async function addAdmin(actorId, telegramId, name = '', permissionLevel = 'moderator') {
  if (!isOwner(actorId)) {
    throw adminError('Unauthorized: Only the bot owner can configure admins.');
  }

  const tid = Number(telegramId);
  if (!Number.isInteger(tid) || tid <= 0) {
    throw adminError('Invalid Telegram user ID.');
  }
  if (isOwner(tid)) {
    throw adminError('The Bot Owner already has full admin permissions.');
  }
  const existing = await db.select().from(admins).where(eq(admins.telegramId, tid)).get();
  const now = nowSec();

  if (existing) {
    await db.update(admins)
      .set({
        name: name || existing.name,
        permissionLevel,
        isActive: true,
      })
      .where(eq(admins.telegramId, tid))
      .run();
    return { ...existing, name: name || existing.name, isActive: true, permissionLevel };
  }

  const created = await db.insert(admins)
    .values({
      telegramId: tid,
      name,
      permissionLevel,
      isActive: true,
      createdAt: now,
    })
    .returning()
    .run();

  return created[0];
}

export async function removeAdmin(actorId, telegramId) {
  if (!isOwner(actorId)) {
    throw adminError('Unauthorized: Only the bot owner can remove admins.');
  }

  const tid = Number(telegramId);
  if (!Number.isInteger(tid) || tid <= 0) {
    throw adminError('Invalid Telegram user ID.');
  }

  const existing = await db.select()
    .from(admins)
    .where(and(eq(admins.telegramId, tid), eq(admins.isActive, true)))
    .get();

  if (!existing) {
    throw adminError('Moderator not found or already removed.');
  }

  await db.update(admins)
    .set({ isActive: false })
    .where(eq(admins.telegramId, tid))
    .run();

  return { ...existing, isActive: false };
}
