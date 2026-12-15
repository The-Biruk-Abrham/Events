// lib/services/clubs.js
// Club data service. Enforces permissions on mutations.

import { db } from 'sdk';
import { eq, asc } from 'sdk/db';
import { clubs, clubOfficers } from '../../schema.js';
import { isOwner } from '../auth.js';
import { nowSec } from '../time.js';

export async function getClubs() {
  const allClubs = await db.select().from(clubs).orderBy(asc(clubs.name)).all();
  const allOfficers = await db.select().from(clubOfficers).all();

  const countMap = new Map();
  for (const off of allOfficers) {
    countMap.set(off.clubId, (countMap.get(off.clubId) || 0) + 1);
  }

  return allClubs.map((c) => ({
    ...c,
    officersCount: countMap.get(c.id) || 0,
  }));
}

export async function getClubById(clubId) {
  if (!clubId) return null;
  return await db.select().from(clubs).where(eq(clubs.id, Number(clubId))).get();
}

export async function createClub(actorId, { name, categoryType = '', contactInfo = '' }) {
  if (!isOwner(actorId)) {
    const err = new Error('Unauthorized: Only the bot owner is permitted to register new organizers.');
    err.isUserFacing = true;
    throw err;
  }

  const cleanName = (name || '').trim();
  if (!cleanName) {
    const err = new Error('Organizer name cannot be blank.');
    err.isUserFacing = true;
    throw err;
  }
  if (cleanName.length > 200) {
    const err = new Error('Organizer name is too long (maximum 200 characters).');
    err.isUserFacing = true;
    throw err;
  }

  const now = nowSec();
  const created = await db.insert(clubs)
    .values({
      name: cleanName,
      categoryType: (categoryType || '').trim(),
      contactInfo: (contactInfo || '').trim(),
      createdAt: now,
      updatedAt: now,
    })
    .returning()
    .run();

  return created[0];
}

export async function renameClub(actorId, clubId, newName) {
  if (!isOwner(actorId)) {
    const err = new Error('Unauthorized: Only the bot owner can rename organizers.');
    err.isUserFacing = true;
    throw err;
  }
  const cleanName = (newName || '').trim();
  if (!cleanName || cleanName.length > 200) {
    const err = new Error('Please enter a valid organizer name (1–200 characters).');
    err.isUserFacing = true;
    throw err;
  }
  const numericId = Number(clubId);
  await db.update(clubs)
    .set({ name: cleanName, updatedAt: nowSec() })
    .where(eq(clubs.id, numericId))
    .run();
  return await getClubById(numericId);
}

export async function deleteClub(actorId, clubId) {
  if (!isOwner(actorId)) {
    const err = new Error('Unauthorized: Only the bot owner can delete organizers.');
    err.isUserFacing = true;
    throw err;
  }
  const numericId = Number(clubId);
  const existing = await getClubById(numericId);
  if (!existing) {
    const err = new Error('Organizer not found.');
    err.isUserFacing = true;
    throw err;
  }
  // Delete child officer rows first (no foreign keys in runtime)
  await db.delete(clubOfficers).where(eq(clubOfficers.clubId, numericId)).run();
  await db.delete(clubs).where(eq(clubs.id, numericId)).run();
  return existing;
}
