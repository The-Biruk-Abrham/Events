import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  SUBMISSION_STATES,
  validateHttpUrl,
  applyWhereChoice,
  processLinkInput,
  applyLinkKind,
  finalizePickedDateTime,
} from '../tgcloud/lib/state_machine.js';
import {
  formatChannelPost,
  formatDeadlineRemaining,
  formatOnlineEvents,
  formatDeadlineEvents,
  formatTodayEvents,
  formatWeekEvents,
  formatCategoryEvents,
  formatAnnouncementEvents,
} from '../tgcloud/lib/formatters.js';
import {
  buildChannelLinkReplyMarkup,
  prepareBroadcastPayload,
  updateChannelMessageInPlace,
} from '../tgcloud/lib/broadcast.js';
import { addisToUnixSec, getTodayRange, getWeekRange } from '../tgcloud/lib/time.js';

describe('Program Types, Online Events, Deadlines & Channel Link Buttons', () => {
  const refSec = addisToUnixSec(2026, 12, 6, 12, 0);

  it('validates http and https URLs without global URL and rejects invalid schemes, missing dot, spaces, and >2000 chars', () => {
    const originalURL = globalThis.URL;
    globalThis.URL = undefined;
    try {
      assert.deepEqual(validateHttpUrl('https://en.wikipedia.org/wiki/Cat'), {
        valid: true,
        url: 'https://en.wikipedia.org/wiki/Cat',
      });
      assert.deepEqual(validateHttpUrl('https://forms.gle/example'), {
        valid: true,
        url: 'https://forms.gle/example',
      });
      assert.deepEqual(validateHttpUrl('http://aastu.edu.et:8080/apply?cohort=2026&track=ai#form'), {
        valid: true,
        url: 'http://aastu.edu.et:8080/apply?cohort=2026&track=ai#form',
      });
      assert.deepEqual(validateHttpUrl('  HTTPS://Forms.Gle/Example  \n'), {
        valid: true,
        url: 'HTTPS://Forms.Gle/Example'.replace(/^HTTPS:/, 'https:'),
      });

      // Rejected cases
      assert.equal(validateHttpUrl('http://localhost:3000/test').valid, false);
      assert.equal(validateHttpUrl('https://intranet/page').valid, false);
      assert.equal(validateHttpUrl('javascript:alert(1)').valid, false);
      assert.equal(validateHttpUrl('data:text/html,hi').valid, false);
      assert.equal(validateHttpUrl('file:///etc/passwd').valid, false);
      assert.equal(validateHttpUrl('ftp://example.com/file').valid, false);
      assert.equal(validateHttpUrl('https://').valid, false);
      assert.equal(validateHttpUrl('https://example.com/has space').valid, false);
      assert.equal(validateHttpUrl('https://example.com/' + 'a'.repeat(2000)).valid, false);
      assert.equal(validateHttpUrl('not a url').valid, false);
      assert.equal(validateHttpUrl('').valid, false);
    } finally {
      globalThis.URL = originalURL;
    }
  });

  it('supports End of day deadline parsing and rejects deadlines in the past', () => {
    const eodFuture = addisToUnixSec(2026, 12, 8, 23, 59);
    const okRes = finalizePickedDateTime(
      { program_type: 'opportunity', picker_target: 'deadline' },
      eodFuture,
      refSec
    );
    assert.equal(okRes.nextState, SUBMISSION_STATES.OPENS_ON_PROMPT);
    assert.equal(okRes.draft.deadline_datetime, eodFuture);

    const pastRes = finalizePickedDateTime(
      { program_type: 'opportunity', picker_target: 'deadline' },
      refSec - 60,
      refSec
    );
    assert.equal(pastRes.error, 'deadline_in_past');

    const exactNowRes = finalizePickedDateTime(
      { program_type: 'opportunity', picker_target: 'deadline' },
      refSec,
      refSec
    );
    assert.equal(exactNowRes.error, 'deadline_in_past');
  });

  it('formats deadline countdowns and enforces expiry boundary', () => {
    assert.equal(formatDeadlineRemaining(refSec + 45 * 60, refSec), '⏳ 45m left');
    assert.equal(formatDeadlineRemaining(refSec + 3 * 3600 + 15 * 60, refSec), '⏳ 3h 15m left');
    assert.equal(formatDeadlineRemaining(refSec + 2 * 86400 + 5 * 3600, refSec), '⏳ 2d 5h left');
    assert.equal(formatDeadlineRemaining(refSec, refSec), '✅ Ended');
  });

  it('branches Where step cleanly for physical, online, and both', () => {
    const phys = applyWhereChoice({ program_type: 'event' }, 'physical');
    assert.equal(phys.nextState, SUBMISSION_STATES.LOCATION);
    assert.equal(phys.draft.is_online, false);

    const onl = applyWhereChoice({ program_type: 'event' }, 'online');
    assert.equal(onl.nextState, SUBMISSION_STATES.LINK_URL);
    assert.equal(onl.draft.is_online, true);
    assert.equal(onl.draft.location, '');

    const both = applyWhereChoice({ program_type: 'event' }, 'both');
    assert.equal(both.nextState, SUBMISSION_STATES.LOCATION);
    assert.equal(both.draft.is_online, true);

    const linkRes = processLinkInput(onl.draft, 'https://meet.google.com/abc-defg-hij');
    assert.equal(linkRes.nextState, SUBMISSION_STATES.LINK_KIND);
    const kindRes = applyLinkKind(linkRes.draft, 'join');
    assert.equal(kindRes.nextState, SUBMISSION_STATES.REG_DEADLINE_PROMPT);
  });

  it('formats manual channel posts for event, opportunity, and announcement while leaving forwarded untouched', () => {
    const base = {
      title: 'Tech Fellowship 2026',
      club_name: 'AASTU Career Office',
      category_name: 'Career/Workshop',
      start_datetime: refSec,
      deadline_datetime: refSec + 3 * 86400,
      is_online: true,
      link_url: 'https://aastu.edu.et/fellowship',
      link_kind: 'apply',
      location: '',
      raw_content: { is_forwarded: false, caption: 'Open to all 3rd & 4th year students.' },
    };

    const oppPost = formatChannelPost({ ...base, program_type: 'opportunity' });
    assert.match(oppPost, /🎓 \*NEW OPPORTUNITY\*/);
    assert.match(oppPost, /\*Deadline:\*/);
    assert.match(oppPost, /🌐 Online/);
    assert.match(oppPost, /https:\/\/aastu\.edu\.et\/fellowship/);

    const annPost = formatChannelPost({ ...base, program_type: 'announcement', deadline_datetime: null });
    assert.match(annPost, /📢 \*NEW ANNOUNCEMENT\*/);

    const fwdPost = formatChannelPost({
      ...base,
      program_type: 'opportunity',
      raw_content: { is_forwarded: true, caption: 'Original untouched text' },
    });
    assert.equal(fwdPost, 'Original untouched text');
  });

  it('attaches inline URL button on broadcast and in-place edit, omits when no link or flag off', async () => {
    const evWithLink = {
      title: 'Online Workshop',
      program_type: 'event',
      start_datetime: refSec,
      is_online: true,
      link_url: 'https://meet.example.com/room',
      link_kind: 'join',
      raw_content: { media_type: 'text', is_forwarded: false, caption: 'Join us!' },
    };

    const payloadOn = prepareBroadcastPayload(evWithLink, true, { addButton: true });
    assert.deepEqual(payloadOn.replyMarkup, {
      inline_keyboard: [[{ text: '🔗 Join online', url: 'https://meet.example.com/room' }]],
    });

    const payloadOff = prepareBroadcastPayload(evWithLink, true, { addButton: false });
    assert.equal(payloadOff.replyMarkup, undefined);

    const payloadNoLink = prepareBroadcastPayload({ ...evWithLink, link_url: null }, true, { addButton: true });
    assert.equal(payloadNoLink.replyMarkup, undefined);

    // Edit in place updates reply_markup on channel message
    let editedCall = null;
    const mockApi = {
      editMessageText: async (params) => { editedCall = params; return {}; },
    };
    const ok = await updateChannelMessageInPlace({
      api: mockApi,
      event: { ...evWithLink, link_kind: 'register' },
      channelId: -100123,
      messageId: 55,
    });
    assert.equal(ok, true);
    assert.deepEqual(editedCall.reply_markup, {
      inline_keyboard: [[{ text: '📝 Register', url: 'https://meet.example.com/room' }]],
    });
    assert.equal(buildChannelLinkReplyMarkup({ link_url: '' }), undefined);
  });

  it('filters program types and renders /today, /week, /online, and /deadlines', () => {
    const { start } = getTodayRange(refSec);
    const { end: weekEnd } = getWeekRange(refSec);
    const evToday = {
      id: 1,
      title: 'Today Event',
      programType: 'event',
      start_datetime: start + 15 * 3600,
      deadline_datetime: start + 14 * 3600,
      is_online: true,
      location: 'Hall A',
    };
    const opp = {
      id: 2,
      title: 'Scholarship Call',
      programType: 'opportunity',
      start_datetime: start + 10 * 3600,
      deadline_datetime: weekEnd + 86400,
    };

    // Today / week formatters render event cards & deadlines
    const todayRes = formatTodayEvents([evToday], 1, 5, 'en', refSec);
    assert.match(todayRes.text, /Register by/);
    assert.match(todayRes.text, /🌐 Online/);

    const weekRes = formatWeekEvents([evToday], 1, 8, 'en', refSec);
    assert.match(weekRes.text, /Today Event/);

    const onlineRes = formatOnlineEvents([evToday], 1, 5, 'en', refSec);
    assert.match(onlineRes.text, /Upcoming Online Events/);
    assert.match(onlineRes.text, /Today Event/);

    const dlRes = formatDeadlineEvents([evToday, opp], 1, 5, 'en', refSec);
    assert.match(dlRes.text, /Open Deadlines · 2 items/);
    assert.match(dlRes.text, /left/);

    // Category view shows type badge & deadline for opportunities
    const catRes = formatCategoryEvents('Academic', [evToday, opp], 1, 5, 'en', refSec);
    assert.match(catRes.text, /🎓 Opportunity/);
    assert.match(catRes.text, /⏰ Deadline:/);

    // Announcements formatter renders active announcements and empty state
    const annEmpty = formatAnnouncementEvents([], 1, 5, 'en', refSec);
    assert.match(annEmpty.text, /No active announcements right now/);
    const annItem = {
      id: 3,
      title: 'Library Extended Hours',
      programType: 'announcement',
      start_datetime: start + 9 * 3600,
    };
    const annRes = formatAnnouncementEvents([annItem], 1, 5, 'en', refSec);
    assert.match(annRes.text, /Campus Announcements · 1/);
    assert.match(annRes.text, /Library Extended Hours/);
  });
});
