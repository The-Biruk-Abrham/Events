// lib/seed.js
// Development seed data generator for AASTU Events Hub.
// Safe to run repeatedly (idempotent).

import { db } from 'sdk';
import { eq } from 'sdk/db';
import { categories, clubs, events, admins } from '../schema.js';
import { nowSec, getTodayRange } from './time.js';

export async function runSeed(actorId) {
  const now = nowSec();
  const logs = [];

  // 1. Categories
  const categoryDefs = [
    { name: 'Club Social', desc: 'Social gatherings, meetups, parties, and networking sessions.' },
    { name: 'Sports', desc: 'Tournaments, intramurals, fitness sessions, and outdoor activities.' },
    { name: 'Academic', desc: 'Lectures, seminars, research talks, and study sessions.' },
    { name: 'Entertainment', desc: 'Concerts, cultural nights, gaming, and performances.' },
    { name: 'Career/Workshop', desc: 'Skill-building bootcamps, resume reviews, hackathons, and career fairs.' },
    { name: 'Religious', desc: 'Fellowships, religious ceremonies, and faith-based community events.' },
    { name: 'Other', desc: 'Miscellaneous and interdisciplinary events.' },
  ];

  const catMap = new Map();
  for (const item of categoryDefs) {
    const existing = await db.select().from(categories).where(eq(categories.name, item.name)).get();
    if (!existing) {
      const created = await db.insert(categories).values({
        name: item.name,
        description: item.desc,
        createdAt: now,
      }).returning().run();
      catMap.set(item.name, created[0].id);
      logs.push(`+ Category: ${item.name}`);
    } else {
      catMap.set(item.name, existing.id);
    }
  }

  // 2. Clubs
  const clubDefs = [
    {
      name: 'AASTU Software Development Club',
      genre: 'Technology',
      contact: 'contact@aastucoding.org | TG: @aastu_devs',
    },
    {
      name: 'AASTU Robotics & AI Society',
      genre: 'Engineering',
      contact: 'robotics@aastu.edu.et | TG: @aastu_robotics',
    },
    {
      name: 'AASTU Athletics & Sports Guild',
      genre: 'Sports & Athletics',
      contact: 'sports@aastu.edu.et | TG: @aastu_sports',
    },
    {
      name: 'AASTU Career & Placement Office',
      genre: 'office',
      contact: 'careers@aastu.edu.et',
    },
  ];

  const clubMap = new Map();
  for (const item of clubDefs) {
    const existing = await db.select().from(clubs).where(eq(clubs.name, item.name)).get();
    if (!existing) {
      const created = await db.insert(clubs).values({
        name: item.name,
        categoryType: item.genre,
        contactInfo: item.contact,
        createdAt: now,
        updatedAt: now,
      }).returning().run();
      clubMap.set(item.name, created[0].id);
      logs.push(`+ Club: ${item.name}`);
    } else {
      clubMap.set(item.name, existing.id);
    }
  }

  // 3. Sample Events (Today + This Week, idempotent by title)
  const { start: todayStart } = getTodayRange(now);
  const eventDefs = [
    // --- Today's Events (covers Ended, Live now, Starts in, Online, and No-Link) ---
    {
      title: 'Morning Competitive Programming Warmup',
      clubName: 'AASTU Software Development Club',
      catName: 'Academic',
      startDatetime: Math.min(todayStart + 9 * 3600, now - 3 * 3600),
      endDatetime: Math.min(todayStart + 11 * 3600, now - 3600),
      location: 'ICT Lab 204',
      status: 'approved',
      channelMessageId: 1040,
      approvedBy: 'Alex Superadmin',
      caption: 'Sharpen your algorithms & data structures before the weekend contest. Bring your laptop and student ID.',
      mediaType: 'text',
      isForwarded: false,
    },
    {
      title: 'AASTU Tech & Innovation Showcase',
      clubName: 'AASTU Robotics & AI Society',
      catName: 'Career/Workshop',
      startDatetime: Math.max(todayStart, now - 30 * 60),
      endDatetime: Math.min(todayStart + 23 * 3600 + 1800, now + 90 * 60),
      location: 'Main Auditorium Hall',
      status: 'approved',
      channelMessageId: 1041,
      approvedBy: 'Alex Superadmin',
      caption: 'Live student project demos, hardware prototypes, and Q&A with senior engineering mentors across campus.',
      mediaType: 'text',
      isForwarded: false,
    },
    {
      title: 'Web3 & Smart Contracts Study Jam',
      clubName: 'AASTU Software Development Club',
      catName: 'Career/Workshop',
      startDatetime: Math.min(todayStart + 22 * 3600, now + 2 * 3600 + 15 * 60),
      endDatetime: Math.min(todayStart + 23 * 3600 + 1800, now + 4 * 3600),
      location: '',
      online: true,
      linkUrl: 'https://meet.google.com/aastu-web3-jam',
      linkKind: 'join',
      status: 'approved',
      channelMessageId: 1045,
      approvedBy: 'Alex Superadmin',
      caption: 'Hands-on virtual session covering Solidity basics, wallet security, and building your first dApp.',
      mediaType: 'text',
      isForwarded: false,
    },
    {
      title: 'Evening Chess & Board Games Meetup',
      clubName: 'AASTU Athletics & Sports Guild',
      catName: 'Club Social',
      startDatetime: Math.min(todayStart + 22 * 3600 + 1800, now + 4 * 3600),
      endDatetime: Math.min(todayStart + 23 * 3600 + 3000, now + 5 * 3600 + 1800),
      location: 'Student Lounge Block 12',
      status: 'approved',
      channelMessageId: null,
      approvedBy: 'Alex Superadmin',
      caption: 'Casual blitz chess, board games, and tea with fellow students. Beginners welcome!',
      mediaType: 'text',
      isForwarded: false,
    },
    // --- This Week's Events (Tomorrow + upcoming days) ---
    {
      title: 'Campus Basketball 3v3 Qualifiers',
      clubName: 'AASTU Athletics & Sports Guild',
      catName: 'Sports',
      startDatetime: todayStart + 1 * 86400 + 15 * 3600,
      endDatetime: todayStart + 1 * 86400 + 18 * 3600,
      location: 'Outdoor Basketball Court',
      status: 'approved',
      channelMessageId: 1046,
      approvedBy: 'Alex Superadmin',
      caption: 'Tip-off at 3:00 PM! Come support your department squad in the 3v3 knockout qualifiers.',
      mediaType: 'text',
      isForwarded: false,
    },
    {
      title: 'Annual AASTU Hackathon 2026 Opening Ceremony',
      clubName: 'AASTU Software Development Club',
      catName: 'Career/Workshop',
      startDatetime: todayStart + 2 * 86400 + 10 * 3600,
      endDatetime: todayStart + 2 * 86400 + 13 * 3600,
      deadlineDatetime: todayStart + 1 * 86400 + 23 * 3600 + 59 * 60,
      linkUrl: 'https://forms.gle/aastu-hackathon-2026',
      linkKind: 'register',
      location: 'ICT Center Block 508, Main Hall',
      status: 'approved',
      channelMessageId: 1042,
      approvedBy: 'Alex Superadmin',
      caption: '🚀 Get ready for AASTU Hackathon 2026! 24 hours of non-stop coding, mentorship, and epic prizes.',
      mediaType: 'text',
      isForwarded: false,
    },
    {
      title: 'Autonomous Drone Demo & Hands-on ROS2 Workshop',
      clubName: 'AASTU Robotics & AI Society',
      catName: 'Career/Workshop',
      startDatetime: todayStart + 2 * 86400 + 14 * 3600,
      endDatetime: todayStart + 2 * 86400 + 17 * 3600,
      location: 'Engineering Lab 3 & Main Stadium',
      status: 'approved',
      channelMessageId: 1043,
      approvedBy: 'Beth Moderating Admin',
      caption: '🤖 Join us for our live Autonomous Drone flight showcase and hands-on ROS2 workshop. Refreshments provided!',
      mediaType: 'text',
      isForwarded: false,
    },
    {
      title: 'Inter-Department Football Tournament Finals',
      clubName: 'AASTU Athletics & Sports Guild',
      catName: 'Sports',
      startDatetime: todayStart + 4 * 86400 + 16 * 3600,
      endDatetime: todayStart + 4 * 86400 + 18 * 3600,
      location: 'AASTU Central Sports Complex',
      status: 'approved',
      channelMessageId: 1044,
      approvedBy: 'Alex Superadmin',
      caption: '⚽ The climax of the semester sports calendar! Cheer on your department in the grand finals.',
      mediaType: 'text',
      isForwarded: false,
    },
    {
      title: 'Machine Learning for Embedded Systems Seminar',
      clubName: 'AASTU Software Development Club',
      catName: 'Academic',
      startDatetime: todayStart + 5 * 86400 + 14 * 3600,
      endDatetime: todayStart + 5 * 86400 + 16 * 3600,
      location: 'Auditorium Hall B',
      status: 'pending',
      channelMessageId: null,
      approvedBy: null,
      caption: 'Join international guest researchers exploring tinyML on microcontrollers.',
      mediaType: 'text',
      isForwarded: false,
    },
    // --- Opportunities & Announcements (for /opportunities and /deadlines) ---
    {
      title: 'Google Summer of Code & OSS Mentorship Call',
      programType: 'opportunity',
      clubName: 'AASTU Software Development Club',
      catName: 'Career/Workshop',
      startDatetime: now,
      endDatetime: null,
      deadlineDatetime: todayStart + 3 * 86400 + 23 * 3600 + 59 * 60,
      location: '',
      online: true,
      linkUrl: 'https://forms.gle/aastu-oss-mentorship',
      linkKind: 'apply',
      status: 'approved',
      channelMessageId: 1047,
      approvedBy: 'Alex Superadmin',
      caption: 'Apply for the 8-week open-source mentorship cohort paired with senior AASTU alumni engineers.',
      mediaType: 'text',
      isForwarded: false,
    },
    {
      title: 'AASTU Robotics Society 2026 Membership Drive',
      programType: 'opportunity',
      clubName: 'AASTU Robotics & AI Society',
      catName: 'Academic',
      startDatetime: now,
      endDatetime: null,
      deadlineDatetime: todayStart + 5 * 86400 + 23 * 3600 + 59 * 60,
      location: 'Engineering Lab 3',
      online: false,
      linkUrl: 'https://forms.gle/aastu-robotics-join',
      linkKind: 'register',
      status: 'approved',
      channelMessageId: 1048,
      approvedBy: 'Alex Superadmin',
      caption: 'Open to all 1st–4th year students interested in embedded systems, CAD, and autonomous robotics.',
      mediaType: 'text',
      isForwarded: false,
    },
    {
      title: 'Final Exam Schedule & Library Extended Hours',
      programType: 'announcement',
      clubName: 'AASTU Career & Placement Office',
      catName: 'Academic',
      startDatetime: now,
      endDatetime: null,
      deadlineDatetime: todayStart + 6 * 86400 + 23 * 3600 + 59 * 60,
      location: 'Central Library',
      online: false,
      linkUrl: 'https://aastu.edu.et/notices/library-hours',
      linkKind: 'info',
      status: 'approved',
      channelMessageId: 1049,
      approvedBy: 'Alex Superadmin',
      caption: 'The Central Library will remain open until midnight throughout the final examination period.',
      mediaType: 'text',
      isForwarded: false,
    },
  ];

  for (const ev of eventDefs) {
    const existing = await db.select().from(events).where(eq(events.title, ev.title)).get();
    if (!existing) {
      await db.insert(events).values({
        title: ev.title,
        programType: ev.programType || 'event',
        clubId: clubMap.get(ev.clubName) || null,
        categoryId: catMap.get(ev.catName) || null,
        startDatetime: ev.startDatetime,
        endDatetime: ev.endDatetime ?? null,
        deadlineDatetime: ev.deadlineDatetime ?? null,
        location: ev.location || '',
        isOnline: Boolean(ev.online),
        linkUrl: ev.linkUrl || null,
        linkKind: ev.linkKind || null,
        status: ev.status,
        channelMessageId: ev.channelMessageId,
        submittedAt: now,
        approvedAt: ev.status === 'approved' ? now : null,
        approvedBy: ev.approvedBy,
        recurring: false,
        rawContent: {
          media_type: ev.mediaType,
          file_ids: [],
          caption: ev.caption,
          is_forwarded: ev.isForwarded,
          online: Boolean(ev.online),
        },
      }).run();
      logs.push(`+ Event: ${ev.title} (${ev.status})`);
    } else if (existing.startDatetime < todayStart) {
      await db.update(events).set({
        programType: ev.programType || 'event',
        startDatetime: ev.startDatetime,
        endDatetime: ev.endDatetime ?? null,
        deadlineDatetime: ev.deadlineDatetime ?? null,
        isOnline: Boolean(ev.online),
        linkUrl: ev.linkUrl || null,
        linkKind: ev.linkKind || null,
        rawContent: {
          media_type: ev.mediaType,
          file_ids: [],
          caption: ev.caption,
          is_forwarded: ev.isForwarded,
          online: Boolean(ev.online),
        },
      }).where(eq(events.id, existing.id)).run();
      logs.push(`~ Refreshed dates: ${ev.title}`);
    }
  }

  return logs;
}
