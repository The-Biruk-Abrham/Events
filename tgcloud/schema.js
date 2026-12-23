import { table, integer, text, boolean, json, index } from 'sdk/db';

export const categories = table('categories', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  name: text('name').notNull().unique(),
  description: text('description').default(''),
  createdAt: integer('created_at').notNull(),
});

export const clubs = table('clubs', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  name: text('name').notNull().unique(),
  categoryType: text('category_type').default(''),
  contactInfo: text('contact_info').default(''),
  createdAt: integer('created_at').notNull(),
  updatedAt: integer('updated_at').notNull(),
});

export const clubOfficers = table('club_officers', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  clubId: integer('club_id').notNull(),
  telegramId: integer('telegram_id').notNull(),
  createdAt: integer('created_at').notNull(),
}, (t) => ({
  clubIdx: index('idx_club_officers_club').on(t.clubId),
  telegramIdx: index('idx_club_officers_telegram').on(t.telegramId),
}));

export const events = table('events', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  clubId: integer('club_id'),
  customClub: text('custom_club').default(''),
  categoryId: integer('category_id'),
  customCategory: text('custom_category').default(''),
  title: text('title').notNull(),
  programType: text('program_type').notNull().default('event'),
  startDatetime: integer('start_datetime').notNull(),
  endDatetime: integer('end_datetime'),
  deadlineDatetime: integer('deadline_datetime'),
  isOnline: boolean('is_online').default(false),
  linkUrl: text('link_url'),
  linkKind: text('link_kind'),
  location: text('location').notNull().default(''),
  rawContent: json('raw_content'),
  status: text('status').notNull().default('pending'),
  recurring: boolean('recurring').default(false),
  recurrencePattern: text('recurrence_pattern'),
  channelMessageId: integer('channel_message_id'),
  submittedAt: integer('submitted_at').notNull(),
  approvedAt: integer('approved_at'),
  approvedBy: text('approved_by'),
}, (t) => ({
  statusStartIdx: index('idx_events_status_start').on(t.status, t.startDatetime),
  programStatusDeadlineIdx: index('idx_events_program_status_deadline').on(t.programType, t.status, t.deadlineDatetime),
}));

export const admins = table('admins', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  telegramId: integer('telegram_id').notNull().unique(),
  name: text('name').default(''),
  permissionLevel: text('permission_level').notNull().default('moderator'),
  isActive: boolean('is_active').default(true),
  createdAt: integer('created_at').notNull(),
});

export const sessions = table('sessions', {
  userId: integer('user_id').primaryKey(),
  state: text('state').notNull(),
  data: json('data'),
  updatedAt: integer('updated_at').notNull(),
});

export const subscribers = table('subscribers', {
  userId: integer('user_id').primaryKey(),
  dailyDigest: boolean('daily_digest').default(true),
  weeklyDigest: boolean('weekly_digest').default(true),
  createdAt: integer('created_at').notNull(),
  updatedAt: integer('updated_at').notNull(),
});

export const eventReminders = table('event_reminders', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  eventId: integer('event_id').notNull(),
  userId: integer('user_id').notNull(),
  remindAt: integer('remind_at').notNull(),
  sentAt: integer('sent_at'),
  createdAt: integer('created_at').notNull(),
}, (t) => ({
  dueIdx: index('idx_reminders_due').on(t.sentAt, t.remindAt),
  eventIdx: index('idx_reminders_event').on(t.eventId),
}));

export const digestLogs = table('digest_logs', {
  digestKey: text('digest_key').primaryKey(),
  sentAt: integer('sent_at').notNull(),
});
