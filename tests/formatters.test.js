import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  safeEscape,
  escapeHtml,
  getCategoryEmoji,
  getEventStatusTag,
  buildEventSnippet,
  formatEventCard,
  formatSingleEvent,
  formatTodayEvents,
  formatWeekEvents,
  formatCategoryEvents,
  formatChannelPost,
  formatAdminPendingCard,
} from '../tgcloud/lib/formatters.js';
import { buildChannelPostUrl, resolveChannelLinkOpts, resetChannelUsernameCache } from '../tgcloud/lib/links.js';
import { parseEventDateTimeInput } from '../tgcloud/lib/time.js';

describe('Formatters and Localization', () => {
  const sampleEvent = {
    id: 1,
    title: 'Robotics & AI Expo 2026',
    club_name: 'AASTU Robotics & AI Society',
    category_name: 'Career/Workshop',
    start_datetime: parseEventDateTimeInput('05/09/2026 17:00'),
    end_datetime: parseEventDateTimeInput('05/09/2026 20:00'),
    location: 'Auditorium Hall',
    recurring: false,
    recurrence_pattern: null,
    raw_content: {
      media_type: 'photo',
      caption: '🤖 Don\'t miss our live drone flight showcase!',
      file_ids: ['sample_photo_id_123'],
      is_forwarded: false,
    },
  };

  it('safely escapes Telegram Markdown V1 reserved characters', () => {
    const raw = 'Special characters: *bold* _italic_ `code` [link] \\backslash';
    const escaped = safeEscape(raw);
    assert.equal(escaped, 'Special characters: \\*bold\\* \\_italic\\_ \\`code\\` \\[link\\] \\\\backslash');
  });

  it('maps category names to category emojis with fallback', () => {
    assert.equal(getCategoryEmoji('Academic'), '🎓');
    assert.equal(getCategoryEmoji('Sports'), '⚽');
    assert.equal(getCategoryEmoji('Career/Workshop'), '💼');
    assert.equal(getCategoryEmoji('Entertainment'), '🎭');
    assert.equal(getCategoryEmoji('Club Social'), '🎉');
    assert.equal(getCategoryEmoji('Religious'), '🕊️');
    assert.equal(getCategoryEmoji('UnknownCategory'), '📌');
    assert.equal(getCategoryEmoji(''), '📌');
  });

  it('safely escapes HTML special characters (&, <, >) in titles, locations, organizers, and snippets', () => {
    assert.equal(escapeHtml('A & B <script>alert(1)</script> > 0'), 'A &amp; B &lt;script&gt;alert(1)&lt;/script&gt; &gt; 0');

    const xssEvent = {
      ...sampleEvent,
      title: 'AI & ML <Intro> > All',
      club_name: 'Dev & Ops <Club>',
      location: 'Hall <A> & Room > B',
      raw_content: { caption: 'Learn <b>HTML</b> & C++ <iostream> in practice!' },
    };
    const card = formatEventCard(xssEvent, {
      referenceSec: parseEventDateTimeInput('05/09/2026 12:00'),
    });
    assert.match(card, /<b>AI &amp; ML &lt;Intro&gt; &gt; All<\/b>/);
    assert.match(card, /Dev &amp; Ops &lt;Club&gt;/);
    assert.match(card, /Hall &lt;A&gt; &amp; Room &gt; B/);
    assert.match(card, /&amp; C\+\+ &lt;iostream&gt;/);
  });

  it('builds channel post links for public, private, and missing message id', () => {
    const evWithMsg = { id: 1, channelMessageId: 42 };
    assert.equal(
      buildChannelPostUrl(evWithMsg, { channelUsername: 'aastu_events', channelId: -100123456 }),
      'https://t.me/aastu_events/42'
    );
    assert.equal(
      buildChannelPostUrl(evWithMsg, { channelUsername: '@aastu_events', channelId: -100123456 }),
      'https://t.me/aastu_events/42'
    );
    assert.equal(
      buildChannelPostUrl(evWithMsg, { channelUsername: '', channelId: -1004211514766 }),
      'https://t.me/c/4211514766/42'
    );
    assert.equal(
      buildChannelPostUrl({ id: 1, channelMessageId: null }, { channelUsername: 'aastu_events', channelId: -1004211514766 }),
      null
    );
  });

  it('retries resolveBotUsername after transient api.getMe error instead of caching null', async () => {
    const { resolveBotUsername, resetBotUsernameCache } = await import('../tgcloud/lib/links.js');
    resetBotUsernameCache();
    let calls = 0;
    const flakyApi = {
      getMe: async () => {
        calls++;
        if (calls === 1) throw new Error('Network timeout');
        return { username: '@AASTU_Events_Bot' };
      },
    };
    const first = await resolveBotUsername(flakyApi);
    assert.equal(first, '');
    const second = await resolveBotUsername(flakyApi);
    assert.equal(second, 'AASTU_Events_Bot');
    const third = await resolveBotUsername(flakyApi);
    assert.equal(third, 'AASTU_Events_Bot');
    assert.equal(calls, 2, 'Should retry after failure and cache once resolved');
    resetBotUsernameCache();

    const fallback = await resolveBotUsername(null, '@FallbackEventsBot');
    assert.equal(fallback, 'FallbackEventsBot');
    resetBotUsernameCache();
  });

  it('auto-resolves public channel username via api.getChat when CHANNEL_USERNAME is empty', async () => {
    resetChannelUsernameCache();
    let calls = 0;
    const mockApi = {
      getChat: async () => { calls++; return { id: -1004211514766, username: 'aastu_events_public' }; },
    };
    const opts1 = await resolveChannelLinkOpts(mockApi, { channelUsername: '', channelId: -1004211514766 });
    const opts2 = await resolveChannelLinkOpts(mockApi, { channelUsername: '', channelId: -1004211514766 });
    assert.equal(calls, 1, 'Should cache channel username per isolate');
    assert.equal(buildChannelPostUrl({ channelMessageId: 77 }, opts1), 'https://t.me/aastu_events_public/77');
    assert.equal(buildChannelPostUrl({ channelMessageId: 77 }, opts2), 'https://t.me/aastu_events_public/77');
    resetChannelUsernameCache();
  });

  it('computes status tag boundaries (before start, live, ended, no end time)', () => {
    const start = parseEventDateTimeInput('05/09/2026 14:00');
    const end = parseEventDateTimeInput('05/09/2026 16:00');
    const evWithEnd = { start_datetime: start, end_datetime: end };
    const evNoEnd = { start_datetime: start, end_datetime: null };

    // 2h 15m before start
    assert.equal(getEventStatusTag(evWithEnd, start - (2 * 3600 + 15 * 60)), '⏳ Starts in 2h 15m');
    // 25m before start
    assert.equal(getEventStatusTag(evWithEnd, start - 25 * 60), '⏳ Starts in 25m');
    // Live at start and before end
    assert.equal(getEventStatusTag(evWithEnd, start), '🔴 Live now');
    assert.equal(getEventStatusTag(evWithEnd, end - 1), '🔴 Live now');
    // Ended at end
    assert.equal(getEventStatusTag(evWithEnd, end), '✅ Ended');

    // No end time: first 2 hours are live, then ended
    assert.equal(getEventStatusTag(evNoEnd, start + 3600), '🔴 Live now');
    assert.equal(getEventStatusTag(evNoEnd, start + 2 * 3600), '✅ Ended');
  });

  it('truncates snippets on word boundaries and strips markup/newlines', () => {
    const longCaption = 'First line\n\n*Bold* _italic_ `code` ' + 'word '.repeat(30);
    const snippet = buildEventSnippet({ raw_content: { caption: longCaption } }, 110);
    assert.ok(snippet.length <= 111); // 110 + '…'
    assert.ok(snippet.endsWith('…'));
    assert.doesNotMatch(snippet, /[\n*_`]/);
    assert.equal(buildEventSnippet({ raw_content: { caption: '   ' } }), '');
  });

  it('formats event card for compact HTML list views with optional online badge and Read more link', () => {
    const refSec = parseEventDateTimeInput('05/09/2026 15:00');
    const card = formatEventCard(
      { ...sampleEvent, channelMessageId: 99, online: true },
      { referenceSec: refSec, linkOpts: { channelUsername: 'aastu_events', channelId: -1001 } }
    );
    assert.match(card, /<b>Robotics &amp; AI Expo 2026<\/b>/);
    assert.match(card, /AASTU Robotics &amp; AI Society/);
    assert.match(card, /📍 Auditorium Hall · 🌐 Online/);
    assert.match(card, /5:00 PM – 8:00 PM\s+⏳ Starts in 2h/);
    assert.match(card, /<a href="https:\/\/t\.me\/aastu_events\/99">Read more ›<\/a>/);
  });

  it('formats single event detailed HTML view', () => {
    const view = formatSingleEvent(sampleEvent, {
      referenceSec: parseEventDateTimeInput('05/09/2026 18:00'),
    });
    assert.match(view, /<b>Robotics &amp; AI Expo 2026<\/b>/);
    assert.match(view, /AASTU Robotics &amp; AI Society/);
    assert.match(view, /Career\/Workshop/);
    assert.match(view, /🔴 Live now/);
    assert.match(view, /Don't miss our live drone flight showcase!/);
  });

  it('flags custom club and category in single event view', () => {
    const customEvent = {
      ...sampleEvent,
      clubId: null,
      custom_club: 'Autonomous Systems Group',
      is_custom_club: true,
      categoryId: null,
      custom_category: 'AI & Drones',
      is_custom_category: true,
    };
    const view = formatSingleEvent(customEvent);
    assert.match(view, /CUSTOM \/ UNVERIFIED ENTRY/);
    assert.match(view, /CUSTOM \/ UNLISTED/);
  });

  it('formats today events empty and populated in HTML', () => {
    const refSec = parseEventDateTimeInput('05/09/2026 15:00');
    const emptyRes = formatTodayEvents([], 1, 5, 'en', refSec);
    assert.equal(emptyRes.totalCount, 0);
    assert.match(emptyRes.text, /Today · Sat 5 Sep/);
    assert.match(emptyRes.text, /No events scheduled for today/);
    assert.match(emptyRes.text, /\/week/);

    const populatedRes = formatTodayEvents([sampleEvent], 1, 5, 'en', refSec);
    assert.equal(populatedRes.totalCount, 1);
    assert.equal(populatedRes.totalPages, 1);
    assert.match(populatedRes.text, /📅 <b>\[Sat 5 Sep\] Today's Events \(1\)<\/b>/);
    assert.match(populatedRes.text, /Tap any event below to jump to its post/);
    assert.match(populatedRes.text, /- Robotics &amp; AI Expo 2026 · 5:00 PM/);
  });

  it('formats week events grouped by day skipping empty days and handles empty week', () => {
    const refSec = parseEventDateTimeInput('05/09/2026 10:00');
    const emptyWeek = formatWeekEvents([], 1, 8, 'en', refSec);
    assert.match(emptyWeek.text, /No events scheduled for the next 7 days yet/);

    const eventDay3 = {
      ...sampleEvent,
      id: 2,
      title: 'Football Championship',
      category_name: 'Sports',
      start_datetime: parseEventDateTimeInput('08/09/2026 16:00'),
      end_datetime: parseEventDateTimeInput('08/09/2026 18:00'),
    };

    const weekRes = formatWeekEvents([sampleEvent, eventDay3], 1, 8, 'en', refSec);
    assert.match(weekRes.text, /\[5 Sep – 11 Sep\] Upcoming Events \(2\)/);
    assert.match(weekRes.text, /Tap any event below to jump to its post/);
    assert.match(weekRes.text, /<u><b>Today<\/b><\/u>/);
    assert.doesNotMatch(weekRes.text, /<u><b>Tomorrow<\/b><\/u>/);
    assert.match(weekRes.text, /<u><b>Tue 8 Sep<\/b><\/u>/);
    assert.match(weekRes.text, /- Robotics &amp; AI Expo 2026 · 5:00 PM/);
    assert.match(weekRes.text, /- Football Championship · 4:00 PM/);
  });

  it('keeps every page under 4096 characters for a large number of long events', () => {
    const refSec = parseEventDateTimeInput('05/09/2026 08:00');
    const manyEvents = Array.from({ length: 60 }, (_, i) => ({
      ...sampleEvent,
      id: i + 1,
      title: `Long Campus Symposium Event #${i + 1} with Extra Details & Info`,
      location: 'Main Auditorium Hall Building B Room 101',
      channelMessageId: 100 + i,
      raw_content: {
        caption: 'This is a detailed event description designed to fill out the snippet length cleanly. '.repeat(3),
      },
    }));

    const page1 = formatTodayEvents(manyEvents, 1, 60, 'en', refSec, { channelUsername: 'aastu_events', channelId: -1001 });
    assert.ok(page1.totalPages > 1, 'Should split into multiple pages to stay under 4096');
    for (let p = 1; p <= page1.totalPages; p++) {
      const res = formatTodayEvents(manyEvents, p, 60, 'en', refSec, { channelUsername: 'aastu_events', channelId: -1001 });
      assert.ok(res.text.length <= 4096, `Page ${p} exceeded 4096 chars (${res.text.length})`);
    }
  });

  it('formats compact clickable event links with channel URL and bot deep-link fallback', () => {
    const refSec = parseEventDateTimeInput('05/09/2026 17:30');
    const linked = { ...sampleEvent, id: 7, channelMessageId: 42, is_online: 1 };
    const unlinked = { ...sampleEvent, id: 8, channelMessageId: null, channel_message_id: null };
    const res = formatTodayEvents([linked, unlinked], 1, 20, 'en', refSec, {
      channelUsername: 'aastu_events',
      botUsername: 'AASTU_Events_Bot',
    });
    assert.match(res.text, /<a href="https:\/\/t\.me\/aastu_events\/42">Robotics &amp; AI Expo 2026<\/a> · 5:00 PM 🔴 🌐/);
    assert.match(res.text, /<a href="https:\/\/t\.me\/AASTU_Events_Bot\?start=ev_8">Robotics &amp; AI Expo 2026<\/a> · 5:00 PM 🔴/);
  });

  it('formats forwarded channel post with untouched original caption and NO extra headers', () => {
    const originalCaption = '🎉 AASTU Hackathon 2026! Bring your laptops to ICT 508 on Saturday at 2pm.';
    const forwardedEvent = {
      ...sampleEvent,
      raw_content: {
        media_type: 'photo',
        is_forwarded: true,
        caption: originalCaption,
        file_ids: ['photo_id'],
      },
    };
    const post = formatChannelPost(forwardedEvent);
    assert.equal(post, originalCaption);
    assert.doesNotMatch(post, /NEW CAMPUS EVENT/);
    assert.doesNotMatch(post, /Organizer:/);
    assert.doesNotMatch(post, /Location:/);
  });

  it('formats manual channel post with full structured summary from all fields', () => {
    const manualEvent = {
      ...sampleEvent,
      raw_content: {
        media_type: 'text',
        is_forwarded: false,
        caption: 'Please bring your student ID and laptop.',
      },
    };
    const post = formatChannelPost(manualEvent);
    assert.match(post, /NEW CAMPUS EVENT/);
    assert.match(post, /Robotics & AI Expo 2026/);
    assert.match(post, /AASTU Robotics & AI Society/);
    assert.match(post, /Career\/Workshop/);
    assert.match(post, /Auditorium Hall/);
    assert.match(post, /Please bring your student ID and laptop\./);
  });

  it('formats admin pending review card with structured fields and caption snippet', () => {
    const card = formatAdminPendingCard(sampleEvent);
    assert.match(card, /NEW EVENT PENDING APPROVAL/);
    assert.match(card, /Robotics & AI Expo 2026/);
    assert.match(card, /AASTU Robotics & AI Society/);
    assert.match(card, /Career\/Workshop/);
    assert.match(card, /Auditorium Hall/);
    assert.match(card, /Don't miss our live drone flight showcase!/);
  });

  it('hides submission clock time on announcements, avoids double link emoji, and uses friendly channel link labels', () => {
    const ann = {
      id: 99,
      title: 'Semester Registration Notice',
      program_type: 'announcement',
      start_datetime: parseEventDateTimeInput('05/09/2026 12:34'),
      link_url: 'https://portal.aastu.edu.et/reg',
      link_kind: 'register',
      raw_content: { is_forwarded: false, caption: 'Register on the portal.' },
    };

    const card = formatEventCard(ann, { showDate: true, showStatus: false, showDeadline: true });
    assert.match(card, /📅 Sat 5 Sep/);
    assert.doesNotMatch(card, /12:34/);

    const single = formatSingleEvent(ann);
    assert.match(single, /📢 Announcement/);
    assert.doesNotMatch(single, /🕑/);
    assert.match(single, /<b>📝 Register:<\/b>/);
    assert.doesNotMatch(single, /🔗 📝/);

    const chPost = formatChannelPost(ann);
    assert.match(chPost, /\*📝 Register:\* https:\/\/portal\.aastu\.edu\.et\/reg/);
    assert.doesNotMatch(chPost, /Link \(register\)/);

    const noLocEvent = {
      title: 'Unlisted Venue Event',
      program_type: 'event',
      start_datetime: parseEventDateTimeInput('05/09/2026 14:00'),
      raw_content: { is_forwarded: false, caption: '' },
    };
    const chNoLoc = formatChannelPost(noLocEvent);
    assert.doesNotMatch(chNoLoc, /📍 \*Location:\* Campus/);
  });
});
