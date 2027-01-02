import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

// Shared in-memory fake DB and Bot API state accessed via globalThis.__fakeTg
const state = {
  tables: {
    events: [],
    clubs: [],
    categories: [],
    club_officers: [],
    admins: [],
    sessions: [],
    subscribers: [],
    event_reminders: [],
    digest_logs: [],
  },
  nextId: { events: 1, clubs: 1, categories: 1, club_officers: 1, admins: 1, event_reminders: 1 },
  apiCalls: [],
  failNextInsertEvents: null,
  failNextUpdateEventsCount: 0,
  failNextChannelSend: null,
};
globalThis.__fakeTg = state;

function matchWhere(row, cond) {
  if (!cond) return true;
  if (cond.type === 'and') return cond.conds.every((c) => matchWhere(row, c));
  if (cond.type === 'eq') return row[cond.col] === cond.val;
  if (cond.type === 'isNull') return row[cond.col] === null || row[cond.col] === undefined;
  if (cond.type === 'lt') return Number(row[cond.col]) < Number(cond.val);
  if (cond.type === 'lte') return Number(row[cond.col]) <= Number(cond.val);
  return true;
}

const fakeSdkSource = `
const state = globalThis.__fakeTg;
function makeBuilder(op, table) {
  const ctx = { op, table, whereCond: null, valuesObj: null, setObj: null, conflictSet: null };
  const api = {
    from(t) { ctx.table = String(t); return api; },
    where(c) { ctx.whereCond = c; return api; },
    orderBy() { return api; },
    values(v) { ctx.valuesObj = v; return api; },
    set(s) { ctx.setObj = s; return api; },
    onConflictDoUpdate({ set }) { ctx.conflictSet = set; return api; },
    returning() { return api; },
    async all() {
      return state.tables[ctx.table].filter((r) => match(r, ctx.whereCond)).map((r) => ({ ...r }));
    },
    async get() {
      const found = state.tables[ctx.table].find((r) => match(r, ctx.whereCond));
      return found ? { ...found } : null;
    },
    async run() {
      const rows = state.tables[ctx.table];
      if (ctx.op === 'insert') {
        if (ctx.table === 'events' && state.failNextInsertEvents) {
          const err = state.failNextInsertEvents;
          state.failNextInsertEvents = null;
          throw err;
        }
        if (ctx.table === 'sessions' && ctx.conflictSet) {
          const idx = rows.findIndex((r) => r.userId === ctx.valuesObj.userId);
          if (idx !== -1) {
            rows[idx] = { ...rows[idx], ...ctx.conflictSet };
            return [{ ...rows[idx] }];
          }
        }
        const id = state.nextId[ctx.table] ? state.nextId[ctx.table]++ : undefined;
        const row = id !== undefined ? { id, ...ctx.valuesObj } : { ...ctx.valuesObj };
        rows.push(row);
        return [{ ...row }];
      }
      if (ctx.op === 'update') {
        if (ctx.table === 'events' && state.failNextUpdateEventsCount > 0) {
          state.failNextUpdateEventsCount--;
          throw new Error('SQLITE_BUSY: simulated update failure');
        }
        let affected = 0;
        for (let i = 0; i < rows.length; i++) {
          if (match(rows[i], ctx.whereCond)) {
            rows[i] = { ...rows[i], ...ctx.setObj };
            affected++;
          }
        }
        return { rowsAffected: affected };
      }
      if (ctx.op === 'delete') {
        let affected = 0;
        for (let i = rows.length - 1; i >= 0; i--) {
          if (match(rows[i], ctx.whereCond)) {
            rows.splice(i, 1);
            affected++;
          }
        }
        return { rowsAffected: affected };
      }
      return { rowsAffected: 0 };
    },
  };
  return api;
}
function match(row, cond) {
  if (!cond) return true;
  if (cond.type === 'and') return cond.conds.every((c) => match(row, c));
  if (cond.type === 'eq') return row[cond.col] === cond.val;
  if (cond.type === 'isNull') return row[cond.col] === null || row[cond.col] === undefined;
  if (cond.type === 'lt') return Number(row[cond.col]) < Number(cond.val);
  if (cond.type === 'lte') return Number(row[cond.col]) <= Number(cond.val);
  return true;
}
export const db = {
  select: () => makeBuilder('select', null),
  insert: (t) => makeBuilder('insert', String(t)),
  update: (t) => makeBuilder('update', String(t)),
  delete: (t) => makeBuilder('delete', String(t)),
};
export const api = new Proxy({}, {
  get(_, method) {
    return async (params) => {
      state.apiCalls.push({ method, params });
      if (method === 'sendMessage' && state.failNextChannelSend && String(params.chat_id).startsWith('-100')) {
        const err = state.failNextChannelSend;
        state.failNextChannelSend = null;
        throw err;
      }
      return { message_id: 900 + state.apiCalls.length };
    };
  },
});
`;

const fakeSdkDbSource = `
export function table(name, cols) {
  return name;
}
const colProxy = new Proxy({}, {
  get(_, prop) {
    const c = { primaryKey: () => c, autoIncrement: () => c, notNull: () => c, unique: () => c, default: () => c };
    return c;
  }
});
export const integer = () => colProxy;
export const text = () => colProxy;
export const boolean = () => colProxy;
export const json = () => colProxy;
export const index = () => ({ on: () => ({}) });
export const eq = (col, val) => ({ type: 'eq', col, val });
export const and = (...conds) => ({ type: 'and', conds });
export const isNull = (col) => ({ type: 'isNull', col });
export const asc = (col) => col;
export const gte = () => ({});
export const lt = (col, val) => ({ type: 'lt', col, val });
export const lte = (col, val) => ({ type: 'lte', col, val });
export const sql = () => ({});
`;

// Patch schema proxy keys so eq(events.id, ...) passes column JS key string
const fakeSchemaPatch = `
function makeTable(name, keys) {
  const obj = new String(name);
  for (const k of keys) obj[k] = k;
  return obj;
}
export const categories = makeTable('categories', ['id', 'name', 'description', 'createdAt']);
export const clubs = makeTable('clubs', ['id', 'name', 'categoryType', 'contactInfo', 'createdAt', 'updatedAt']);
export const clubOfficers = makeTable('club_officers', ['id', 'clubId', 'telegramId', 'createdAt']);
export const events = makeTable('events', [
  'id', 'clubId', 'customClub', 'categoryId', 'customCategory', 'title', 'programType',
  'startDatetime', 'endDatetime', 'deadlineDatetime', 'isOnline', 'linkUrl', 'linkKind',
  'location', 'rawContent', 'status', 'recurring', 'recurrencePattern', 'channelMessageId',
  'submittedAt', 'approvedAt', 'approvedBy',
]);
export const admins = makeTable('admins', ['id', 'telegramId', 'name', 'permissionLevel', 'isActive', 'createdAt']);
export const sessions = makeTable('sessions', ['userId', 'state', 'data', 'updatedAt']);
export const subscribers = makeTable('subscribers', ['userId', 'dailyDigest', 'weeklyDigest', 'createdAt', 'updatedAt']);
export const eventReminders = makeTable('event_reminders', ['id', 'eventId', 'userId', 'remindAt', 'sentAt', 'createdAt']);
export const digestLogs = makeTable('digest_logs', ['digestKey', 'sentAt']);
`;

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'sdk' || specifier === 'sdk/db' || specifier.endsWith('/tgcloud/schema.js') || specifier === '../schema.js' || specifier === '../../schema.js') {
      return { shortCircuit: true, url: `fake://${specifier}` };
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url === 'fake://sdk') {
      return { shortCircuit: true, format: 'module', source: fakeSdkSource };
    }
    if (url === 'fake://sdk/db') {
      return { shortCircuit: true, format: 'module', source: fakeSdkDbSource };
    }
    if (url.startsWith('fake://') && url.endsWith('schema.js')) {
      return { shortCircuit: true, format: 'module', source: fakeSchemaPatch };
    }
    return nextLoad(url, context);
  },
});

const { handleMessageUpdate, handleCallbackQueryUpdate } = await import('../tgcloud/lib/router.js');
const { createEvent, getEvents, finalizeBroadcastRetry } = await import('../tgcloud/lib/services/events.js');
const { addAdmin, removeAdmin, getActiveAdmins } = await import('../tgcloud/lib/services/admins.js');
const { getCommandsForRole } = await import('../tgcloud/lib/commands.js');
const { OWNER_ID } = await import('../tgcloud/lib/config.js');
const { SUBMISSION_STATES, OWNER_STATES } = await import('../tgcloud/lib/state_machine.js');

function resetDb() {
  state.tables = {
    events: [],
    clubs: [
      { id: 1, name: 'Allowed Club', categoryType: 'club', contactInfo: '', createdAt: 1, updatedAt: 1 },
      { id: 99, name: 'Other Club', categoryType: 'club', contactInfo: '', createdAt: 1, updatedAt: 1 },
    ],
    categories: [{ id: 1, name: 'Academic', description: '', createdAt: 1 }],
    club_officers: [{ id: 1, clubId: 1, telegramId: 5001, createdAt: 1 }],
    admins: [{ id: 1, telegramId: 6001, name: 'Mod', permissionLevel: 'admin', isActive: true, createdAt: 1 }],
    sessions: [],
    subscribers: [],
    event_reminders: [],
    digest_logs: [],
  };
  state.nextId = { events: 1, clubs: 3, categories: 2, club_officers: 2, admins: 2, event_reminders: 1 };
  state.apiCalls = [];
  state.failNextInsertEvents = null;
  state.failNextUpdateEventsCount = 0;
  state.failNextChannelSend = null;
}

function makeQuery(userId, data) {
  return {
    id: `q_${Math.random()}`,
    from: { id: userId, first_name: 'Tester', username: 'tester' },
    message: { message_id: 50, chat: { id: userId, type: 'private' }, text: 'msg' },
    data,
  };
}

describe('Router & Service Bug Fixes (Fake SDK)', () => {
  beforeEach(resetDb);

  it('1. Keeps draft in CONFIRM on createEvent failure, avoids leaking raw err.message, and prevents double-submit', async () => {
    const now = Math.floor(Date.now() / 1000);
    const draft = {
      program_type: 'event',
      title: 'Draft Safety Event',
      club: 1,
      club_name: 'Allowed Club',
      category: 1,
      category_name: 'Academic',
      start_datetime: now + 3600,
      location: 'Hall A',
      raw_content: { media_type: 'text', caption: 'Test' },
    };
    state.tables.sessions.push({ userId: 5001, state: SUBMISSION_STATES.CONFIRM, data: draft, updatedAt: now });

    // Simulate internal DB error on first Confirm tap
    state.failNextInsertEvents = new Error('SQLITE_ERROR: secret internal details');
    await handleCallbackQueryUpdate(makeQuery(5001, 'sub:c'), {});

    // Session must be restored to CONFIRM with draft intact
    const sessAfterFail = state.tables.sessions.find((s) => s.userId === 5001);
    assert.equal(sessAfterFail.state, SUBMISSION_STATES.CONFIRM);
    assert.equal(sessAfterFail.data.title, 'Draft Safety Event');
    assert.equal(state.tables.events.length, 0);

    // User-facing message must NOT contain raw SQLITE_ERROR
    const editCall = state.apiCalls.find((c) => c.method === 'editMessageText');
    assert.ok(editCall);
    assert.doesNotMatch(editCall.params.text, /SQLITE_ERROR|secret internal/);
    assert.match(editCall.params.text, /draft has been kept/i);

    // Retry Confirm tap succeeds and clears session
    await handleCallbackQueryUpdate(makeQuery(5001, 'sub:c'), {});
    assert.equal(state.tables.events.length, 1);
    assert.equal(state.tables.sessions.find((s) => s.userId === 5001), undefined);

    // Double-tap while SUBMITTING is blocked
    state.tables.sessions.push({ userId: 5001, state: SUBMISSION_STATES.SUBMITTING, data: draft, updatedAt: now });
    state.apiCalls = [];
    await handleCallbackQueryUpdate(makeQuery(5001, 'sub:c'), {});
    const ackCall = state.apiCalls.find((c) => c.method === 'answerCallbackQuery');
    assert.equal(ackCall.params.show_alert, true);
    assert.match(ackCall.params.text, /already being processed/i);
    assert.equal(state.tables.events.length, 1);
  });

  it('3. adm:retry:<id> claims atomically, rejects already-handled with single ack, and never reverts after post succeeds', async () => {
    const now = Math.floor(Date.now() / 1000);
    state.tables.events.push({
      id: 1,
      title: 'Pending Broadcast Event',
      programType: 'event',
      clubId: 1,
      categoryId: 1,
      startDatetime: now + 3600,
      location: 'Main Hall',
      status: 'pending',
      channelMessageId: null,
      submittedAt: now,
      rawContent: { media_type: 'text', caption: 'Hello' },
    });

    // Successful retry
    await handleCallbackQueryUpdate(makeQuery(6001, 'adm:retry:1'), {});
    const ackCalls = state.apiCalls.filter((c) => c.method === 'answerCallbackQuery');
    assert.equal(ackCalls.length, 1);
    assert.equal(state.tables.events[0].status, 'approved');
    assert.ok(state.tables.events[0].channelMessageId);

    // Second tap on already approved event -> alert, no second channel post
    const callsBefore = state.apiCalls.length;
    await handleCallbackQueryUpdate(makeQuery(6001, 'adm:retry:1'), {});
    const newCalls = state.apiCalls.slice(callsBefore);
    assert.equal(newCalls.filter((c) => c.method === 'answerCallbackQuery').length, 1);
    assert.equal(newCalls[0].params.show_alert, true);
    assert.match(newCalls[0].params.text, /already been reviewed/i);
    assert.equal(newCalls.filter((c) => c.method === 'sendMessage').length, 0);

    // If saving channelMessageId fails once after post succeeded, finalizeBroadcastRetry retries and does NOT revert to pending
    state.tables.events.push({
      id: 2,
      title: 'Save Retry Event',
      status: 'retrying',
      channelMessageId: null,
      rawContent: {},
    });
    state.failNextUpdateEventsCount = 1;
    const saved = await finalizeBroadcastRetry(6001, 2, 888, null);
    assert.equal(saved.status, 'approved');
    assert.equal(saved.channelMessageId, 888);

    // Even if both save attempts fail, status is NOT reverted to pending
    state.tables.events.push({
      id: 3,
      title: 'Save Fail Event',
      status: 'retrying',
      channelMessageId: null,
      rawContent: {},
    });
    state.failNextUpdateEventsCount = 5;
    const resNull = await finalizeBroadcastRetry(6001, 3, 999, null);
    assert.equal(resNull, null);
    assert.notEqual(state.tables.events.find((e) => e.id === 3).status, 'pending');
  });

  it('4. Enforces club ownership in createEvent and sub:clb, and rejects stale sub:* callbacks', async () => {
    const now = Math.floor(Date.now() / 1000);

    // Rep 5001 belongs to club 1, NOT club 99
    await assert.rejects(
      () => createEvent(5001, { title: 'Sneaky Event', clubId: 99, startDatetime: now + 3600 }),
      (err) => err.code === 'CLUB_FORBIDDEN' && err.isUserFacing === true
    );

    // Admin 6001 CAN submit for club 99
    const adminCreated = await createEvent(6001, { title: 'Admin Event', clubId: 99, startDatetime: now + 3600 });
    assert.equal(adminCreated.clubId, 99);

    // sub:clb:99 rejected for rep 5001
    state.tables.sessions.push({ userId: 5001, state: SUBMISSION_STATES.CLUB, data: {}, updatedAt: now });
    await handleCallbackQueryUpdate(makeQuery(5001, 'sub:clb:99'), {});
    const denyAck = state.apiCalls.find((c) => c.method === 'answerCallbackQuery');
    assert.equal(denyAck.params.show_alert, true);
    assert.match(denyAck.params.text, /Access Denied/i);

    // Stale sub:wh:online when session is in CONFIRM
    state.apiCalls = [];
    state.tables.sessions[0].state = SUBMISSION_STATES.CONFIRM;
    await handleCallbackQueryUpdate(makeQuery(5001, 'sub:wh:online'), {});
    const staleAck = state.apiCalls.find((c) => c.method === 'answerCallbackQuery');
    assert.equal(staleAck.params.show_alert, true);
    assert.match(staleAck.params.text, /expired/i);
  });

  it('5. Owner can add, list, and remove Admin Group moderators while non-owners are denied', async () => {
    // Non-owner cannot add or remove admins
    await assert.rejects(() => addAdmin(5001, 7777, 'Hana'), (err) => err.isUserFacing === true);
    await assert.rejects(() => removeAdmin(5001, 6001), (err) => err.isUserFacing === true);

    await handleMessageUpdate({
      from: { id: 5001, first_name: 'Rep' },
      chat: { id: 5001, type: 'private' },
      text: '/add_admin',
    }, {});
    assert.match(state.apiCalls[0].params.text, /Access Denied/);

    // Owner adds moderator via /add_admin + forwarded user message
    state.apiCalls = [];
    await handleMessageUpdate({
      from: { id: OWNER_ID, first_name: 'Owner' },
      chat: { id: OWNER_ID, type: 'private' },
      text: '/add_admin',
    }, {});
    assert.equal(state.tables.sessions.find((s) => s.userId === OWNER_ID).state, OWNER_STATES.ADD_ADMIN_INPUT);

    await handleMessageUpdate({
      from: { id: OWNER_ID, first_name: 'Owner' },
      chat: { id: OWNER_ID, type: 'private' },
      forward_origin: { type: 'user', sender_user: { id: 7777, first_name: 'Hana', last_name: 'T' } },
    }, {});
    const activeAfterAdd = await getActiveAdmins();
    assert.ok(activeAfterAdd.some((a) => a.telegramId === 7777 && a.name === 'Hana T'));

    // /admins lists active moderators
    state.apiCalls = [];
    await handleMessageUpdate({
      from: { id: OWNER_ID, first_name: 'Owner' },
      chat: { id: OWNER_ID, type: 'private' },
      text: '/admins',
    }, {});
    assert.match(state.apiCalls[0].params.text, /7777/);
    assert.match(state.apiCalls[0].params.text, /Hana T/);

    // Owner removes moderator via own:rma:7777 callback
    state.apiCalls = [];
    await handleCallbackQueryUpdate(makeQuery(OWNER_ID, 'own:rma:7777'), {});
    const activeAfterRm = await getActiveAdmins();
    assert.equal(activeAfterRm.some((a) => a.telegramId === 7777), false);
    assert.match(state.apiCalls.find((c) => c.method === 'editMessageText').params.text, /Moderator Removed/);
  });

  it('6. Syncs role-based / commands for regular users (no /submit), reps, admins, and owner', async () => {
    const pubCmds = getCommandsForRole({}).map((c) => c.command);
    assert.equal(pubCmds.includes('submit'), false);
    assert.equal(pubCmds.includes('whoami'), false);
    assert.equal(pubCmds.includes('pending'), false);
    assert.equal(pubCmds.includes('add_admin'), false);

    const repCmds = getCommandsForRole({ isOfficer: true }).map((c) => c.command);
    assert.equal(repCmds.includes('submit'), true);
    assert.equal(repCmds.includes('pending'), false);

    const admCmds = getCommandsForRole({ isAdmin: true }).map((c) => c.command);
    assert.equal(admCmds.includes('submit'), true);
    assert.equal(admCmds.includes('pending'), true);
    assert.equal(admCmds.includes('add_admin'), false);

    const ownCmds = getCommandsForRole({ isOwner: true }).map((c) => c.command);
    assert.equal(ownCmds.includes('submit'), true);
    assert.equal(ownCmds.includes('add_admin'), true);
    assert.equal(ownCmds.includes('seed'), true);

    // Regular user /start deletes per-chat override (falls back to default without /submit)
    state.apiCalls = [];
    await handleMessageUpdate({
      from: { id: 9999, first_name: 'Student' },
      chat: { id: 9999, type: 'private' },
      text: '/start',
    }, {});
    assert.ok(state.apiCalls.some((c) => c.method === 'deleteMyCommands' && c.params.scope.chat_id === 9999));

    // /setup sets default scope without /submit and per-chat scopes for owner/admin/rep
    state.apiCalls = [];
    await handleMessageUpdate({
      from: { id: OWNER_ID, first_name: 'Owner' },
      chat: { id: OWNER_ID, type: 'private' },
      text: '/setup',
    }, {});
    const defaultSet = state.apiCalls.find((c) => c.method === 'setMyCommands' && c.params.scope?.type === 'default');
    assert.ok(defaultSet);
    assert.equal(defaultSet.params.commands.some((c) => c.command === 'submit'), false);
    const ownerSet = state.apiCalls.find((c) => c.method === 'setMyCommands' && c.params.scope?.chat_id === OWNER_ID);
    assert.ok(ownerSet);
    assert.equal(ownerSet.params.commands.some((c) => c.command === 'add_admin'), true);
    assert.equal(pubCmds.includes('announcements'), true);
  });

  it('7. Hides past/expired items in Browse by Category and serves dedicated Announcements tab', async () => {
    const now = Math.floor(Date.now() / 1000);
    state.tables.events.push(
      {
        id: 10,
        title: 'Past Event',
        programType: 'event',
        categoryId: 1,
        startDatetime: now - 3 * 86400,
        endDatetime: now - 3 * 86400 + 3600,
        status: 'approved',
      },
      {
        id: 11,
        title: 'Expired Opportunity',
        programType: 'opportunity',
        categoryId: 1,
        startDatetime: now - 5 * 86400,
        deadlineDatetime: now - 60,
        status: 'approved',
      },
      {
        id: 12,
        title: 'Upcoming Event',
        programType: 'event',
        categoryId: 1,
        startDatetime: now + 86400,
        status: 'approved',
      },
      {
        id: 13,
        title: 'Campus Notice',
        programType: 'announcement',
        categoryId: 1,
        startDatetime: now - 3600,
        status: 'approved',
      }
    );

    const catItems = await getEvents({ status: 'approved', categoryId: 1, referenceSec: now });
    assert.deepEqual(catItems.map((e) => e.title), ['Upcoming Event', 'Campus Notice']);

    state.apiCalls = [];
    await handleCallbackQueryUpdate(makeQuery(9999, 'btn:announcements'), {});
    const editCall = state.apiCalls.find((c) => c.method === 'editMessageText');
    assert.match(editCall.params.text, /Campus Announcements · 1/);
    assert.match(editCall.params.text, /Campus Notice/);
  });

  it('8. Supports skipping CONTENT (sub:skipc) and editing/removing links from preview (sub:e:lnk -> sub:el:*)', async () => {
    const now = Math.floor(Date.now() / 1000);
    state.tables.sessions.push({
      userId: 5001,
      state: SUBMISSION_STATES.CONTENT,
      data: { program_type: 'event' },
      updatedAt: now,
    });

    await handleCallbackQueryUpdate(makeQuery(5001, 'sub:skipc'), {});
    const sessAfterSkip = state.tables.sessions.find((s) => s.userId === 5001);
    assert.equal(sessAfterSkip.state, SUBMISSION_STATES.CATEGORY);
    assert.equal(sessAfterSkip.data.club, 1);
    assert.equal(sessAfterSkip.data.raw_content.media_type, 'text');
    assert.equal(sessAfterSkip.data.raw_content.caption, '');

    // Edit link from preview -> change kind
    sessAfterSkip.state = SUBMISSION_STATES.CONFIRM;
    sessAfterSkip.data = {
      program_type: 'event',
      title: 'Test Event',
      is_online: false,
      link_url: 'https://forms.gle/test',
      link_kind: 'register',
      start_datetime: now + 3600,
    };
    await handleCallbackQueryUpdate(makeQuery(5001, 'sub:e:lnk'), {});
    assert.equal(state.tables.sessions.find((s) => s.userId === 5001).state, SUBMISSION_STATES.EDIT_FIELD);

    await handleCallbackQueryUpdate(makeQuery(5001, 'sub:el:kind'), {});
    assert.equal(state.tables.sessions.find((s) => s.userId === 5001).state, SUBMISSION_STATES.LINK_KIND);

    await handleCallbackQueryUpdate(makeQuery(5001, 'sub:lk:info'), {});
    const afterKind = state.tables.sessions.find((s) => s.userId === 5001);
    assert.equal(afterKind.state, SUBMISSION_STATES.CONFIRM);
    assert.equal(afterKind.data.link_kind, 'info');

    // Remove optional link
    await handleCallbackQueryUpdate(makeQuery(5001, 'sub:e:lnk'), {});
    await handleCallbackQueryUpdate(makeQuery(5001, 'sub:el:rm'), {});
    const afterRm = state.tables.sessions.find((s) => s.userId === 5001);
    assert.equal(afterRm.state, SUBMISSION_STATES.CONFIRM);
    assert.equal(afterRm.data.link_url, null);
    assert.equal(afterRm.data.link_kind, null);
  });

  it('9. Owner UI uses dedicated Owner Panel, Cancel buttons, Done navigation, seed confirmation, and office icons', async () => {
    state.tables.clubs.push({ id: 2, name: 'Registrar Office', categoryType: 'office', verified: true });

    // /start for owner shows single Owner Panel button instead of 6 raw owner buttons
    await handleMessageUpdate({ chat: { id: OWNER_ID, type: 'private' }, from: { id: OWNER_ID }, text: '/start' }, {});
    const startMsg = state.apiCalls.find((c) => c.method === 'sendMessage' && c.params.chat_id === OWNER_ID);
    const startCallbacks = startMsg.params.reply_markup.inline_keyboard.flat().map((b) => b.callback_data);
    assert.ok(startCallbacks.includes('own:panel'));
    assert.ok(!startCallbacks.includes('own:seed'));

    // own:panel opens Owner Control Panel with View Officers, View Admins, Pending, and Seed Ask
    state.apiCalls.length = 0;
    await handleCallbackQueryUpdate(makeQuery(OWNER_ID, 'own:panel'), {});
    const panelEdit = state.apiCalls.find((c) => c.method === 'editMessageText');
    const panelCallbacks = panelEdit.params.reply_markup.inline_keyboard.flat().map((b) => b.callback_data);
    assert.ok(panelCallbacks.includes('own:officers'));
    assert.ok(panelCallbacks.includes('own:admins'));
    assert.ok(panelCallbacks.includes('own:pending'));
    assert.ok(panelCallbacks.includes('own:seed_ask'));

    // own:cre_clb and own:add_mod include own:x Cancel button
    state.apiCalls.length = 0;
    await handleCallbackQueryUpdate(makeQuery(OWNER_ID, 'own:cre_clb'), {});
    const creEdit = state.apiCalls.find((c) => c.method === 'editMessageText');
    assert.equal(creEdit.params.reply_markup.inline_keyboard[0][0].callback_data, 'own:x');

    // own:add_adm distinguishes office (🏢) vs club (🏛️)
    state.apiCalls.length = 0;
    await handleCallbackQueryUpdate(makeQuery(OWNER_ID, 'own:add_adm'), {});
    const pickerEdit = state.apiCalls.find((c) => c.method === 'editMessageText');
    const pickerTexts = pickerEdit.params.reply_markup.inline_keyboard.flat().map((b) => b.text);
    assert.ok(pickerTexts.some((txt) => txt.startsWith('🏢 Registrar Office')));
    assert.ok(pickerTexts.some((txt) => txt.startsWith('🏛️ Allowed Club')));

    // own:seed_ask prompts confirmation before seeding
    state.apiCalls.length = 0;
    await handleCallbackQueryUpdate(makeQuery(OWNER_ID, 'own:seed_ask'), {});
    const seedAskEdit = state.apiCalls.find((c) => c.method === 'editMessageText');
    const seedAskCbs = seedAskEdit.params.reply_markup.inline_keyboard.flat().map((b) => b.callback_data);
    assert.ok(seedAskCbs.includes('own:seed'));
    assert.ok(seedAskCbs.includes('own:panel'));
  });

  it('10. Admin moderator (not a club rep) sees Submit Post and Pending Queue on /start and Main Menu', async () => {
    const ADMIN_ID = 8888;
    state.tables.admins.push({ telegramId: ADMIN_ID, name: 'Mod Alice', permissionLevel: 'moderator', isActive: true });

    await handleMessageUpdate({ chat: { id: ADMIN_ID, type: 'private' }, from: { id: ADMIN_ID, first_name: 'Alice' }, text: '/start' }, {});
    const startMsg = state.apiCalls.find((c) => c.method === 'sendMessage' && c.params.chat_id === ADMIN_ID);
    assert.match(startMsg.params.text, /Admin Moderator/);
    const startCbs = startMsg.params.reply_markup.inline_keyboard.flat().map((b) => b.callback_data);
    assert.ok(startCbs.includes('btn:submit'));
    assert.ok(startCbs.includes('adm:pending'));
    assert.ok(!startCbs.includes('own:panel'));

    state.apiCalls.length = 0;
    await handleCallbackQueryUpdate(makeQuery(ADMIN_ID, 'btn:main_menu'), {});
    const mainEdit = state.apiCalls.find((c) => c.method === 'editMessageText');
    assert.match(mainEdit.params.text, /Admin Moderator/);
    const mainCbs = mainEdit.params.reply_markup.inline_keyboard.flat().map((b) => b.callback_data);
    assert.ok(mainCbs.includes('btn:submit'));
    assert.ok(mainCbs.includes('adm:pending'));

    state.apiCalls.length = 0;
    await handleCallbackQueryUpdate(makeQuery(ADMIN_ID, 'adm:pending'), {});
    const pendingEdit = state.apiCalls.find((c) => c.method === 'editMessageText');
    assert.ok(pendingEdit);
  });

  it('11. Supports /mysubmissions, optional rejection reason, unpublish/cancel, multi-photo album broadcast, and session cleanup', async () => {
    const ADMIN_ID = 8888;
    state.tables.admins.push({ telegramId: ADMIN_ID, name: 'Mod Alice', permissionLevel: 'moderator', isActive: true });

    const now = Math.floor(Date.now() / 1000);
    state.tables.events.push(
      {
        id: 1,
        title: 'Pending Talk',
        status: 'pending',
        clubId: 1,
        startDatetime: now + 3600,
        rawContent: { submitter_telegram_id: 5001, media_type: 'text', caption: 'Details' },
        createdAt: now - 10,
      },
      {
        id: 2,
        title: 'Live Seminar',
        status: 'approved',
        clubId: 1,
        channelMessageId: 777,
        startDatetime: now + 7200,
        rawContent: { submitter_telegram_id: 5001, media_type: 'text', caption: 'Live' },
        createdAt: now - 5,
      }
    );

    // 1) /mysubmissions shows user's submissions with status badges
    state.apiCalls.length = 0;
    await handleMessageUpdate({ chat: { id: 5001, type: 'private' }, from: { id: 5001 }, text: '/mysubmissions' }, {});
    const myMsg = state.apiCalls.find((c) => c.method === 'sendMessage' && c.params.chat_id === 5001);
    assert.match(myMsg.params.text, /Pending Talk.*⏳ Pending/);
    assert.match(myMsg.params.text, /Live Seminar.*✅ Approved/);

    // 2) Optional rejection reason
    state.apiCalls.length = 0;
    await handleCallbackQueryUpdate(makeQuery(ADMIN_ID, 'adm:rej:1'), {});
    const rejSess = state.tables.sessions.find((s) => s.userId === ADMIN_ID);
    assert.equal(rejSess.data.event_id, 1);

    state.apiCalls.length = 0;
    await handleMessageUpdate({ chat: { id: ADMIN_ID, type: 'private' }, from: { id: ADMIN_ID, first_name: 'Alice' }, text: 'Missing venue details' }, {});
    assert.equal(state.tables.events.find((e) => e.id === 1).status, 'rejected');
    const dmToSub = state.apiCalls.find((c) => c.method === 'sendMessage' && c.params.chat_id === 5001);
    assert.match(dmToSub.params.text, /Missing venue details/);

    // 3) Admin unpublishes/cancels approved event
    state.apiCalls.length = 0;
    await handleCallbackQueryUpdate(makeQuery(ADMIN_ID, 'ev:v:2'), {});
    const viewEdit = state.apiCalls.find((c) => c.method === 'editMessageText');
    const viewCbs = viewEdit.params.reply_markup.inline_keyboard.flat().map((b) => b.callback_data);
    assert.ok(viewCbs.includes('adm:del_ask:2'));

    state.apiCalls.length = 0;
    await handleCallbackQueryUpdate(makeQuery(ADMIN_ID, 'adm:del:2'), {});
    assert.equal(state.tables.events.find((e) => e.id === 2).status, 'cancelled');
    assert.ok(state.apiCalls.some((c) => c.method === 'deleteMessage' && c.params.message_id === 777));

    // 4) Multi-photo album broadcast uses sendMediaGroup
    const { broadcastEventToChannel } = await import('../tgcloud/lib/broadcast.js');
    state.apiCalls.length = 0;
    const fakeApi = {
      sendMediaGroup: async (p) => { state.apiCalls.push({ method: 'sendMediaGroup', params: p }); return [{ message_id: 888 }, { message_id: 889 }]; },
    };
    const bRes = await broadcastEventToChannel({
      api: fakeApi,
      channelId: -100123456,
      event: {
        title: 'Album Event',
        start_datetime: now + 3600,
        raw_content: { media_type: 'photo', file_ids: ['f1', 'f2'], caption: 'Two photos' },
      },
    });
    assert.equal(bRes.channelMessageId, 888);
    assert.equal(state.apiCalls.find((c) => c.method === 'sendMediaGroup').params.media.length, 2);

    // 5) Periodic session cleanup removes only expired sessions
    const { cleanupExpiredSessions } = await import('../tgcloud/lib/session.js');
    state.tables.sessions.push(
      { userId: 111, state: 'x', data: {}, updatedAt: now - 999999 },
      { userId: 222, state: 'y', data: {}, updatedAt: now }
    );
    await cleanupExpiredSessions();
    assert.ok(!state.tables.sessions.some((s) => s.userId === 111));
    assert.ok(state.tables.sessions.some((s) => s.userId === 222));
  });

  it('12. Rep can request edit on approved event, sending REP EDITED card to Admin Group for approval or rejection', async () => {
    const ADMIN_ID = 8888;
    state.tables.admins.push({ telegramId: ADMIN_ID, name: 'Mod Alice', permissionLevel: 'moderator', isActive: true });

    const now = Math.floor(Date.now() / 1000);
    state.tables.events.push(
      {
        id: 2,
        title: 'AI Meetup',
        status: 'approved',
        clubId: 1,
        location: 'Old Hall',
        channelMessageId: 555,
        startDatetime: now + 3600,
        rawContent: { submitter_telegram_id: 5001, media_type: 'text', caption: 'Meetup' },
        createdAt: now,
      },
      {
        id: 3,
        title: 'Original Title',
        status: 'approved',
        clubId: 1,
        location: 'Room 1',
        startDatetime: now + 7200,
        rawContent: { submitter_telegram_id: 5001, media_type: 'text', caption: 'Talk' },
        createdAt: now,
      }
    );

    // Rep opens edit menu and picks location
    state.apiCalls.length = 0;
    await handleCallbackQueryUpdate(makeQuery(5001, 'rep:edt:2'), {});
    await handleCallbackQueryUpdate(makeQuery(5001, 'rep:ef:l:2'), {});
    await handleMessageUpdate({ chat: { id: 5001, type: 'private' }, from: { id: 5001, first_name: 'Rep' }, text: 'New Hall C' }, {});

    // Original approved event remains untouched until admin approves
    assert.equal(state.tables.events.find((e) => e.id === 2).location, 'Old Hall');
    const admCard = state.apiCalls.find((c) => c.method === 'sendMessage' && String(c.params.chat_id).startsWith('-100'));
    assert.match(admCard.params.text, /REP EDITED/);
    assert.match(admCard.params.text, /New Hall C/);
    const admCbs = admCard.params.reply_markup.inline_keyboard.flat().map((b) => b.callback_data);
    assert.ok(admCbs.includes('adm:eapp:2'));
    assert.ok(admCbs.includes('adm:erej:2'));

    // Admin approves edit -> updates DB + channel message in place + notifies rep
    state.apiCalls.length = 0;
    await handleCallbackQueryUpdate(makeQuery(ADMIN_ID, 'adm:eapp:2'), {});
    assert.equal(state.tables.events.find((e) => e.id === 2).location, 'New Hall C');
    assert.ok(state.apiCalls.some((c) => c.method === 'editMessageText' && c.params.message_id === 555));
    assert.ok(state.apiCalls.some((c) => c.method === 'sendMessage' && c.params.chat_id === 5001 && /approved/i.test(c.params.text)));

    // Rep requests edit on event 3, admin rejects -> original stays intact
    await handleCallbackQueryUpdate(makeQuery(5001, 'rep:ef:t:3'), {});
    await handleMessageUpdate({ chat: { id: 5001, type: 'private' }, from: { id: 5001, first_name: 'Rep' }, text: 'Changed Title' }, {});
    state.apiCalls.length = 0;
    await handleCallbackQueryUpdate(makeQuery(ADMIN_ID, 'adm:erej:3'), {});
    assert.equal(state.tables.events.find((e) => e.id === 3).title, 'Original Title');
    assert.ok(state.apiCalls.some((c) => c.method === 'sendMessage' && c.params.chat_id === 5001 && /not approved/i.test(c.params.text)));

    // Invalid link in rep edit and admin edit returns friendly validation error with Cancel button
    state.apiCalls.length = 0;
    await handleCallbackQueryUpdate(makeQuery(5001, 'rep:ef:lk:2'), {});
    await handleMessageUpdate({ chat: { id: 5001, type: 'private' }, from: { id: 5001 }, text: 'sddg' }, {});
    const repErrMsg = state.apiCalls.find((c) => c.method === 'sendMessage' && c.params.chat_id === 5001);
    assert.match(repErrMsg.params.text, /Invalid link/i);
    assert.equal(repErrMsg.params.reply_markup.inline_keyboard[0][0].callback_data, 'rep:ef:x:2');

    state.apiCalls.length = 0;
    await handleCallbackQueryUpdate(makeQuery(ADMIN_ID, 'adm:ef:lk:2'), {});
    await handleMessageUpdate({ chat: { id: ADMIN_ID, type: 'private' }, from: { id: ADMIN_ID }, text: 'sddg' }, {});
    const admErrMsg = state.apiCalls.find((c) => c.method === 'sendMessage' && c.params.chat_id === ADMIN_ID && /Invalid link/i.test(c.params.text));
    assert.ok(admErrMsg);
    assert.equal(admErrMsg.params.reply_markup.inline_keyboard[0][0].callback_data, 'adm:ef:x:2');
  });

  it('13. Location step offers 7 campus venue presets plus Other manual entry', async () => {
    const now = Math.floor(Date.now() / 1000);
    state.tables.sessions.push({
      userId: 5001,
      state: SUBMISSION_STATES.WHERE,
      data: { program_type: 'event', title: 'Venue Test', club: 1, category: 1, start_datetime: now + 3600 },
      updatedAt: now,
    });

    state.apiCalls.length = 0;
    await handleCallbackQueryUpdate(makeQuery(5001, 'sub:wh:phys'), {});
    const locEdit = state.apiCalls.find((c) => c.method === 'editMessageText');
    const buttons = locEdit.params.reply_markup.inline_keyboard.flat();
    assert.ok(buttons.some((b) => b.text.includes('Old Graduation Hall (OGH)') && b.callback_data === 'sub:loc:0'));
    assert.ok(buttons.some((b) => b.text.includes('Blue Carpet (Block 50)') && b.callback_data === 'sub:loc:1'));
    assert.ok(buttons.some((b) => b.text.includes('Red Carpet') && b.callback_data === 'sub:loc:2'));
    assert.ok(buttons.some((b) => b.text.includes('Auditorium (New Graduation Hall)') && b.callback_data === 'sub:loc:3'));
    assert.ok(buttons.some((b) => b.text.includes('LT 47') && b.callback_data === 'sub:loc:4'));
    assert.ok(buttons.some((b) => b.text.includes('LT 48') && b.callback_data === 'sub:loc:5'));
    assert.ok(buttons.some((b) => b.text.includes('Amphitheatre') && b.callback_data === 'sub:loc:6'));
    assert.ok(buttons.some((b) => b.callback_data === 'sub:loc:other'));
    assert.ok(buttons.every((b) => Buffer.byteLength(b.callback_data, 'utf8') < 64));

    // Selecting a preset sets location and advances to NEEDS_REG
    await handleCallbackQueryUpdate(makeQuery(5001, 'sub:loc:3'), {});
    const afterPreset = state.tables.sessions.find((s) => s.userId === 5001);
    assert.equal(afterPreset.state, SUBMISSION_STATES.NEEDS_REG);
    assert.equal(afterPreset.data.location, 'Auditorium (New Graduation Hall)');

    // Selecting Other allows typing custom location
    state.tables.sessions.find((s) => s.userId === 5001).state = SUBMISSION_STATES.LOCATION;
    await handleCallbackQueryUpdate(makeQuery(5001, 'sub:loc:other'), {});
    await handleMessageUpdate({ chat: { id: 5001, type: 'private' }, from: { id: 5001 }, text: 'Block 52 Room 101' }, {});
    const afterManual = state.tables.sessions.find((s) => s.userId === 5001);
    assert.equal(afterManual.state, SUBMISSION_STATES.NEEDS_REG);
    assert.equal(afterManual.data.location, 'Block 52 Room 101');
  });

  it('14. Terminal success, error, and expired messages include Main Menu button', async () => {
    const now = Math.floor(Date.now() / 1000);

    // 1) Restricted user hitting /submit gets Main Menu button
    state.apiCalls.length = 0;
    await handleMessageUpdate({ chat: { id: 9991, type: 'private' }, from: { id: 9991 }, text: '/submit' }, {});
    const deniedMsg = state.apiCalls.find((c) => c.method === 'sendMessage' && c.params.chat_id === 9991);
    assert.equal(deniedMsg.params.reply_markup.inline_keyboard[0][0].callback_data, 'btn:main_menu');

    // 2) Stale sub:c gets Main Menu button
    state.apiCalls.length = 0;
    await handleCallbackQueryUpdate(makeQuery(9991, 'sub:c'), {});
    const expiredEdit = state.apiCalls.find((c) => c.method === 'editMessageText');
    assert.equal(expiredEdit.params.reply_markup.inline_keyboard[0][0].callback_data, 'btn:main_menu');

    // 3) Successful submission gets Main Menu button
    state.tables.sessions.push({
      userId: 5001,
      state: SUBMISSION_STATES.CONFIRM,
      data: {
        program_type: 'event',
        title: 'Menu Nav Event',
        club: 1,
        category: 1,
        start_datetime: now + 3600,
        location: 'Red Carpet',
        raw_content: { media_type: 'text', caption: '', submitter_telegram_id: 5001 },
      },
      updatedAt: now,
    });
    state.apiCalls.length = 0;
    await handleCallbackQueryUpdate(makeQuery(5001, 'sub:c'), {});
    const successEdit = state.apiCalls.find((c) => c.method === 'editMessageText');
    assert.equal(successEdit.params.reply_markup.inline_keyboard[0][0].callback_data, 'btn:main_menu');
  });

  it('15. Guards group chats and private ev:v:<id>, expires old announcements, and supports /search, stats, and organizer management', async () => {
    const now = Math.floor(Date.now() / 1000);
    const { OWNER_ID } = await import('../tgcloud/lib/config.js');
    const { getEvents } = await import('../tgcloud/lib/services/events.js');

    // 1) Group chat message does not hijack private session or reply with idle hint
    state.tables.sessions.push({
      userId: 5001,
      state: SUBMISSION_STATES.TITLE,
      data: { program_type: 'event' },
      updatedAt: now,
    });
    state.apiCalls.length = 0;
    await handleMessageUpdate({ chat: { id: -100999, type: 'supergroup' }, from: { id: 5001 }, text: 'Random group chat' }, {});
    assert.equal(state.apiCalls.length, 0);
    assert.equal(state.tables.sessions.find((s) => s.userId === 5001).state, SUBMISSION_STATES.TITLE);

    // 2) ev:v:<id> blocks non-approved events from unrelated users
    state.tables.events.push(
      { id: 10, title: 'Secret Draft', status: 'pending', clubId: 1, startDatetime: now + 3600, rawContent: { submitter_telegram_id: 5001 } },
      { id: 11, title: 'Hackathon AI Night', status: 'approved', clubId: 1, startDatetime: now + 3600, rawContent: { submitter_telegram_id: 5001, caption: 'Bring laptops' } },
      { id: 12, title: 'Old Notice', programType: 'announcement', status: 'approved', clubId: 1, startDatetime: now - 16 * 86400, rawContent: {} },
      { id: 13, title: 'Fresh Notice', programType: 'announcement', status: 'approved', clubId: 1, startDatetime: now - 5 * 86400, rawContent: {} }
    );
    state.apiCalls.length = 0;
    await handleCallbackQueryUpdate(makeQuery(9991, 'ev:v:10'), {});
    const blockedEdit = state.apiCalls.find((c) => c.method === 'editMessageText');
    assert.match(blockedEdit.params.text, /not found/i);

    // 3) Announcements > 15 days old without deadline are filtered out (<= 15 days kept)
    const activeAnns = await getEvents({ status: 'approved', range: 'announcements', referenceSec: now });
    assert.ok(!activeAnns.some((e) => e.id === 12));
    assert.ok(activeAnns.some((e) => e.id === 13));

    // 4) /search finds approved upcoming event by keyword
    state.apiCalls.length = 0;
    await handleMessageUpdate({ chat: { id: 9991, type: 'private' }, from: { id: 9991 }, text: '/search Hackathon' }, {});
    const searchMsg = state.apiCalls.find((c) => c.method === 'sendMessage' && c.params.chat_id === 9991);
    assert.match(searchMsg.params.text, /Hackathon AI Night/);

    // 5) Owner stats & organizer rename/delete
    state.apiCalls.length = 0;
    await handleCallbackQueryUpdate(makeQuery(OWNER_ID, 'own:stats'), {});
    const statsEdit = state.apiCalls.find((c) => c.method === 'editMessageText');
    assert.match(statsEdit.params.text, /Live Stats/);

    await handleCallbackQueryUpdate(makeQuery(OWNER_ID, 'own:org_ren:1'), {});
    await handleMessageUpdate({ chat: { id: OWNER_ID, type: 'private' }, from: { id: OWNER_ID }, text: 'Renamed Club' }, {});
    assert.equal(state.tables.clubs.find((c) => c.id === 1).name, 'Renamed Club');

    await handleCallbackQueryUpdate(makeQuery(OWNER_ID, 'own:org_del:1'), {});
    assert.ok(!state.tables.clubs.some((c) => c.id === 1));
    assert.ok(!state.tables.club_officers.some((o) => o.clubId === 1));
  });

  it('16. cleanupOldEvents purges >30d rejected/cancelled and >60d expired approved posts while keeping pending and recent items', async () => {
    const now = Math.floor(Date.now() / 1000);
    const { cleanupOldEvents } = await import('../tgcloud/lib/services/events.js');

    state.tables.events.push(
      { id: 20, title: 'Old Rejected', status: 'rejected', startDatetime: now - 40 * 86400, submittedAt: now - 35 * 86400 },
      { id: 21, title: 'Old Cancelled', status: 'cancelled', startDatetime: now - 40 * 86400, submittedAt: now - 35 * 86400 },
      { id: 22, title: 'Old Expired Event', status: 'approved', programType: 'event', startDatetime: now - 70 * 86400, submittedAt: now - 75 * 86400 },
      { id: 23, title: 'Old Pending Kept', status: 'pending', startDatetime: now - 90 * 86400, submittedAt: now - 90 * 86400 },
      { id: 24, title: 'Recent Approved Kept', status: 'approved', programType: 'event', startDatetime: now - 10 * 86400, submittedAt: now - 10 * 86400 }
    );

    const deletedCount = await cleanupOldEvents(now);
    assert.equal(deletedCount, 3);
    assert.ok(!state.tables.events.some((e) => e.id === 20));
    assert.ok(!state.tables.events.some((e) => e.id === 21));
    assert.ok(!state.tables.events.some((e) => e.id === 22));
    assert.ok(state.tables.events.some((e) => e.id === 23));
    assert.ok(state.tables.events.some((e) => e.id === 24));
  });

  it('17. Supports Digest subscriptions, Daily/Weekly digest idempotency, Notify Me reminders, and watcher change alerts', async () => {
    const realNow = Math.floor(Date.now() / 1000);
    const { getTodayRange } = await import('../tgcloud/lib/time.js');
    const { runDailyDigest, runWeeklyDigest, processDueReminders, notifyEventWatchers } = await import('../tgcloud/lib/digest.js');
    const { CHANNEL_ID } = await import('../tgcloud/lib/config.js');

    // 1) User toggles Daily and Weekly digest subscriptions
    await handleCallbackQueryUpdate(makeQuery(9991, 'btn:digest'), {});
    await handleCallbackQueryUpdate(makeQuery(9991, 'dig:tog:daily'), {});
    await handleCallbackQueryUpdate(makeQuery(9991, 'dig:tog:weekly'), {});
    const sub = state.tables.subscribers.find((s) => s.userId === 9991);
    assert.equal(sub.dailyDigest, true);
    assert.equal(sub.weeklyDigest, true);

    // 2) Add an upcoming event (+2h from realNow) and set Notify Me
    const evStart = realNow + 7200;
    const evDayRef = getTodayRange(evStart).start + 6 * 3600;
    state.tables.events.push({
      id: 30,
      title: 'Tech Talk Today',
      programType: 'event',
      status: 'approved',
      clubId: 1,
      location: 'Red Carpet',
      startDatetime: evStart,
      rawContent: { submitter_telegram_id: 5001, caption: 'Join us' },
    });

    await handleCallbackQueryUpdate(makeQuery(9991, 'rem:t:30'), {});
    assert.equal(state.tables.event_reminders.length, 1);
    assert.equal(state.tables.event_reminders[0].eventId, 30);

    // 3) Daily & Weekly digests send to channel + subscribers and respect idempotency
    state.apiCalls.length = 0;
    const { api } = await import('sdk');
    const d1 = await runDailyDigest({ api, channelId: CHANNEL_ID, referenceSec: evDayRef });
    assert.equal(d1.skipped, false);
    assert.equal(d1.dmSent, 1);
    assert.ok(state.apiCalls.some((c) => c.method === 'sendMessage' && c.params.chat_id === CHANNEL_ID));

    const d2 = await runDailyDigest({ api, channelId: CHANNEL_ID, referenceSec: evDayRef });
    assert.equal(d2.skipped, true);
    assert.equal(d2.reason, 'already_sent');

    const w1 = await runWeeklyDigest({ api, channelId: CHANNEL_ID, referenceSec: evDayRef });
    assert.equal(w1.skipped, false);
    assert.equal(w1.dmSent, 1);

    // 4) Due reminders fire when remindAt <= checkSec and mark sentAt
    state.apiCalls.length = 0;
    const remRes = await processDueReminders({ api, referenceSec: realNow + 4000 });
    assert.equal(remRes.sentCount, 1);
    assert.ok(state.tables.event_reminders[0].sentAt !== null);

    // 5) Watcher alert on event update includes before/after diff
    state.apiCalls.length = 0;
    const alertCount = await notifyEventWatchers({
      api,
      previousEvent: { id: 30, title: 'Tech Talk Today', location: 'Old Hall' },
      event: { id: 30, title: 'Tech Talk Today', location: 'Red Carpet' },
      kind: 'updated',
    });
    assert.equal(alertCount, 1);
    const alertMsg = state.apiCalls.find((c) => c.method === 'sendMessage' && c.params.chat_id === 9991);
    assert.match(alertMsg.params.text, /Event Updated/i);
    assert.match(alertMsg.params.text, /changed from <i>Old Hall<\/i> to <b>Red Carpet<\/b>/i);
  });

  it('18. runSchedule auto mode respects Addis Ababa time windows for Daily (8-12 EAT) and Sunday Weekly (20-24 EAT)', async () => {
    const { default: runSchedule } = await import('../tgcloud/endpoints/runSchedule.js');
    const { parseEventDateTimeInput } = await import('../tgcloud/lib/time.js');

    const sunMorning = parseEventDateTimeInput('27/12/2026 08:07'); // Sunday 8:07 AM EAT (2:07 LT)
    const sunNight = parseEventDateTimeInput('27/12/2026 20:07');   // Sunday 8:07 PM EAT (2:07 LT night)
    const monAfternoon = parseEventDateTimeInput('28/12/2026 16:51'); // Monday 4:51 PM EAT

    state.tables.events.push({
      id: 40,
      title: 'Sunday Event',
      programType: 'event',
      status: 'approved',
      clubId: 1,
      startDatetime: sunMorning + 3600,
      rawContent: {},
    });

    const r1 = await runSchedule({ mode: 'auto', referenceSec: sunMorning });
    assert.ok(r1.out.daily);
    assert.equal(r1.out.weekly, undefined);

    const r2 = await runSchedule({ mode: 'auto', referenceSec: sunNight });
    assert.equal(r2.out.daily, undefined);
    assert.ok(r2.out.weekly);

    const r3 = await runSchedule({ mode: 'auto', referenceSec: monAfternoon });
    assert.equal(r3.out.daily, undefined);
    assert.equal(r3.out.weekly, undefined);
  });

  it('19. Rep and Admin edits use button-based Location presets and inline Date/Time Picker', async () => {
    const ADMIN_ID = 8888;
    const now = Math.floor(Date.now() / 1000);
    state.tables.admins.push({ telegramId: ADMIN_ID, name: 'Mod Alice', permissionLevel: 'moderator', isActive: true });
    state.tables.events.push({
      id: 2,
      title: 'Button Edit Event',
      status: 'approved',
      clubId: 1,
      location: 'Old Hall',
      startDatetime: now + 86400,
      rawContent: { submitter_telegram_id: 5001, media_type: 'text', caption: 'Details' },
    });

    // 1) Rep location edit shows preset buttons and tapping rep:loc:2 submits pending_edit
    state.apiCalls.length = 0;
    await handleCallbackQueryUpdate(makeQuery(5001, 'rep:ef:l:2'), {});
    const repLocEdit = state.apiCalls.find((c) => c.method === 'editMessageText');
    const repLocCbs = repLocEdit.params.reply_markup.inline_keyboard.flat().map((b) => b.callback_data);
    assert.ok(repLocCbs.includes('rep:loc:2'));
    assert.ok(repLocCbs.includes('rep:loc:other'));

    await handleCallbackQueryUpdate(makeQuery(5001, 'rep:loc:2'), {});
    assert.equal(state.tables.events.find((e) => e.id === 2).rawContent.pending_edit.fields.location, 'Red Carpet');

    // 2) Rep date edit opens DatePicker (PICK_DATE) and picking date+hour+minute submits pending_edit
    await handleCallbackQueryUpdate(makeQuery(5001, 'rep:ef:d:2'), {});
    const repDpSess = state.tables.sessions.find((s) => s.userId === 5001);
    assert.equal(repDpSess.state, SUBMISSION_STATES.PICK_DATE);
    assert.equal(repDpSess.data.edit_target, 'rep');
    const nonce = repDpSess.data.picker_nonce;

    const { getAddisComponents } = await import('../tgcloud/lib/time.js');
    const tc = getAddisComponents(now + 86400);
    const tomorrowStr = `${tc.year}-${String(tc.month).padStart(2, '0')}-${String(tc.date).padStart(2, '0')}`;
    await handleCallbackQueryUpdate(makeQuery(5001, `dp:d:${tomorrowStr}:${nonce}`), {});
    await handleCallbackQueryUpdate(makeQuery(5001, `dp:h:14:${nonce}`), {});
    await handleCallbackQueryUpdate(makeQuery(5001, `dp:min:30:${nonce}`), {});
    assert.ok(state.tables.events.find((e) => e.id === 2).rawContent.pending_edit.fields.startDatetime > now);

    // 3) Admin location edit uses adm:loc:* buttons and updates immediately
    await handleCallbackQueryUpdate(makeQuery(ADMIN_ID, 'adm:ef:l:2'), {});
    await handleCallbackQueryUpdate(makeQuery(ADMIN_ID, 'adm:loc:4'), {});
    assert.equal(state.tables.events.find((e) => e.id === 2).location, 'LT 47');

    // 4) Admin date edit opens DatePicker and updates immediately
    await handleCallbackQueryUpdate(makeQuery(ADMIN_ID, 'adm:ef:d:2'), {});
    const admSess = state.tables.sessions.find((s) => s.userId === ADMIN_ID);
    assert.equal(admSess.state, SUBMISSION_STATES.PICK_DATE);
    const admNonce = admSess.data.picker_nonce;
    await handleCallbackQueryUpdate(makeQuery(ADMIN_ID, `dp:d:${tomorrowStr}:${admNonce}`), {});
    await handleCallbackQueryUpdate(makeQuery(ADMIN_ID, `dp:h:16:${admNonce}`), {});
    await handleCallbackQueryUpdate(makeQuery(ADMIN_ID, `dp:min:00:${admNonce}`), {});
    assert.ok(state.tables.events.find((e) => e.id === 2).startDatetime > now);
  });

  it('20. Reschedules reminders, preserves duration on start edit, handles >8 digest overflow, and attaches channel Notify Me deep-link', async () => {
    const ADMIN_ID = 8888;
    const now = Math.floor(Date.now() / 1000);
    state.tables.admins.push({ telegramId: ADMIN_ID, name: 'Mod Alice', permissionLevel: 'moderator', isActive: true });

    // 1) Duration preservation & reminder rescheduling on startDatetime edit
    const start1 = now + 7200;
    const end1 = start1 + 5400; // 1.5h duration
    state.tables.events.push({
      id: 50,
      title: 'Duration Event',
      programType: 'event',
      status: 'approved',
      clubId: 1,
      startDatetime: start1,
      endDatetime: end1,
      rawContent: { submitter_telegram_id: 5001, caption: '' },
    });
    state.tables.event_reminders.push({
      id: 1,
      eventId: 50,
      userId: 9991,
      remindAt: start1 - 3600,
      sentAt: null,
      createdAt: now,
    });

    const newStart = now + 86400;
    const { updateEventFields } = await import('../tgcloud/lib/services/events.js');
    const { rescheduleRemindersForEvent } = await import('../tgcloud/lib/services/notifications.js');
    const updated = await updateEventFields(ADMIN_ID, 50, { startDatetime: newStart });
    assert.equal(updated.endDatetime, newStart + 5400);

    await rescheduleRemindersForEvent(updated, now);
    assert.equal(state.tables.event_reminders[0].remindAt, newStart - 3600);

    // 2) Channel post attaches Notify Me deep-link button via api.getMe
    const { broadcastEventToChannel } = await import('../tgcloud/lib/broadcast.js');
    const { resetBotUsernameCache } = await import('../tgcloud/lib/links.js');
    resetBotUsernameCache();
    const fakeApi = {
      getMe: async () => ({ username: 'AASTU_Events_Bot' }),
      sendMessage: async (p) => { state.apiCalls.push({ method: 'sendMessage', params: p }); return { message_id: 999 }; },
    };
    state.apiCalls.length = 0;
    await broadcastEventToChannel({
      api: fakeApi,
      channelId: -100123456,
      event: { id: 50, title: 'Duration Event', startDatetime: newStart, linkUrl: 'https://forms.gle/test', linkKind: 'register', rawContent: {} },
    });
    const sent = state.apiCalls.find((c) => c.method === 'sendMessage');
    const btns = sent.params.reply_markup.inline_keyboard[0];
    assert.equal(btns.length, 2);
    assert.equal(btns[1].url, 'https://t.me/AASTU_Events_Bot?start=rem_50');

    // 3) Digest overflow (>25 events today) adds "...plus N more" and clickable links
    const { getTodayRange } = await import('../tgcloud/lib/time.js');
    const { runDailyDigest } = await import('../tgcloud/lib/digest.js');
    const { start: todayStart } = getTodayRange(now);
    for (let i = 0; i < 27; i++) {
      state.tables.events.push({
        id: 100 + i,
        title: `Overflow Event ${i + 1}`,
        programType: 'event',
        status: 'approved',
        clubId: 1,
        startDatetime: todayStart + (10 + i) * 900,
        rawContent: {},
      });
    }
    state.apiCalls.length = 0;
    await runDailyDigest({ api: fakeApi, channelId: -100123456, force: true, referenceSec: todayStart + 3600 });
    const digMsg = state.apiCalls.find((c) => c.method === 'sendMessage' && c.params.chat_id === -100123456);
    assert.match(digMsg.params.text, /Tap any event below to jump to its post/i);
    assert.match(digMsg.params.text, /https:\/\/t\.me\/AASTU_Events_Bot\?start=ev_100/);
    assert.match(digMsg.params.text, /plus 2 more/i);
  });

  it('21. Attaches buttons under album posts, shows imminent reminder toast, and handles /start ev_<id>', async () => {
    const now = Math.floor(Date.now() / 1000);
    const { broadcastEventToChannel } = await import('../tgcloud/lib/broadcast.js');
    const { resetBotUsernameCache } = await import('../tgcloud/lib/links.js');
    resetBotUsernameCache();

    // 1) Album broadcast attaches Notify Me button on reply message
    const albumApi = {
      getMe: async () => ({ username: 'AASTU_Events_Bot' }),
      sendMediaGroup: async (p) => { state.apiCalls.push({ method: 'sendMediaGroup', params: p }); return [{ message_id: 700 }, { message_id: 701 }]; },
      sendMessage: async (p) => { state.apiCalls.push({ method: 'sendMessage', params: p }); return { message_id: 702 }; },
    };
    state.apiCalls.length = 0;
    const albumRes = await broadcastEventToChannel({
      api: albumApi,
      channelId: -100123456,
      event: {
        id: 60,
        title: 'Album Event',
        startDatetime: now + 3600,
        rawContent: { media_type: 'photo', file_ids: ['f1', 'f2'], caption: 'Two photos' },
      },
    });
    assert.equal(albumRes.channelMessageId, 700);
    assert.equal(albumRes.channelExtraMessageId, 702);
    const replyCall = state.apiCalls.find((c) => c.method === 'sendMessage' && c.params.reply_to_message_id === 700);
    assert.ok(replyCall, 'Should send reply carrying buttons under album');
    assert.match(replyCall.params.reply_markup.inline_keyboard[0][0].url, /start=rem_60/);

    // 2) Imminent reminder (<15 min) shows imminent feedback & /start ev_<id> opens card
    state.tables.events.push({
      id: 61,
      title: 'Imminent Event',
      programType: 'event',
      status: 'approved',
      clubId: 1,
      startDatetime: now + 600,
      rawContent: {},
    });
    state.apiCalls.length = 0;
    await handleMessageUpdate({
      message_id: 1,
      from: { id: 9001, first_name: 'Stu' },
      chat: { id: 9001, type: 'private' },
      text: '/start ev_61',
    }, {});
    const evCard = state.apiCalls.find((c) => c.method === 'sendMessage' && String(c.params.text || '').includes('Imminent Event'));
    assert.ok(evCard, '/start ev_61 should open single event card');

    state.apiCalls.length = 0;
    await handleCallbackQueryUpdate(makeQuery(9001, 'rem:t:61'), {});
    const toast = state.apiCalls.find((c) => c.method === 'answerCallbackQuery');
    assert.match(toast.params.text, /starts very soon/i);
  });
});
