import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  formatHour12,
  formatPickerConfirmation,
  buildQuickPickKeyboard,
  buildCalendarKeyboard,
  buildHourKeyboard,
  buildMinuteKeyboard,
  buildEndTimeKeyboard,
  validatePickerSession,
} from '../tgcloud/lib/datepicker.js';
import { addisToUnixSec, getAddisComponents } from '../tgcloud/lib/time.js';

function allButtons(kb) {
  return kb.inline_keyboard.flat();
}

describe('Inline Date & Time Picker (lib/datepicker.js)', () => {
  // Reference time: Thu 3 Dec 2026, 10:15 Addis Ababa time
  const refSec = addisToUnixSec(2026, 12, 3, 10, 15);

  it('builds quick-pick screen with Today, Tomorrow, next 5 weekdays, and fallback buttons', () => {
    const kb = buildQuickPickKeyboard({ referenceSec: refSec, allowEndOfDay: true, nonce: 'ab12' });
    const btns = allButtons(kb);
    const texts = btns.map((b) => b.text);

    assert.match(texts[0], /^Today \(Thu 3 Dec\)$/);
    assert.match(texts[1], /^Tomorrow \(Fri 4 Dec\)$/);
    assert.equal(texts[2], 'Sat 5 Dec');
    assert.equal(texts[3], 'Sun 6 Dec');
    assert.equal(texts[4], 'Mon 7 Dec');
    assert.equal(texts[5], 'Tue 8 Dec');
    assert.equal(texts[6], 'Wed 9 Dec');

    assert.ok(texts.some((x) => x.includes('End of day')));
    assert.ok(texts.some((x) => x.includes('Pick another date')));
    assert.ok(texts.some((x) => x.includes('Type it instead')));
  });

  it('generates Monday-first calendar grid with correct month lengths, leap years, today mark, and disabled past days', () => {
    // Dec 2026 starts on Tuesday -> 1 leading empty cell before 1st
    const decKb = buildCalendarKeyboard({ year: 2026, month: 12, referenceSec: refSec, nonce: 'ab12' });
    const weekdayRow = decKb.inline_keyboard[1].map((b) => b.text);
    assert.deepEqual(weekdayRow, ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su']);

    // Every calendar grid row (rows 2..N before footer) has 7 columns
    const gridRows = decKb.inline_keyboard.slice(2, -3);
    for (const row of gridRows) {
      assert.equal(row.length, 7);
    }

    // First day row: Mo=' ', Tu='·1' (past), We='·2' (past), Th='[3]' (today)
    assert.equal(gridRows[0][0].text, ' ');
    assert.equal(gridRows[0][1].callback_data, 'dp:past');
    assert.equal(gridRows[0][2].callback_data, 'dp:past');
    assert.equal(gridRows[0][3].text, '[3]');
    assert.equal(gridRows[0][3].callback_data, 'dp:d:2026-12-03:ab12');

    // Dec has 31 days
    const dayBtns = allButtons(decKb).filter((b) => b.callback_data.startsWith('dp:d:') || b.callback_data === 'dp:past');
    assert.equal(dayBtns.length, 31);

    // Non-leap Feb 2026 -> 28 days (use Jan 2026 ref so Feb is future)
    const janRef = addisToUnixSec(2026, 1, 10, 9, 0);
    const feb2026 = buildCalendarKeyboard({ year: 2026, month: 2, referenceSec: janRef });
    const feb26Days = allButtons(feb2026).filter((b) => b.callback_data.startsWith('dp:d:'));
    assert.equal(feb26Days.length, 28);

    // Leap Feb 2028 -> 29 days
    const feb2028 = buildCalendarKeyboard({ year: 2028, month: 2, referenceSec: janRef });
    const feb28Days = allButtons(feb2028).filter((b) => b.callback_data.startsWith('dp:d:'));
    assert.equal(feb28Days.length, 29);
  });

  it('prevents navigating before the current month and clamps past month requests', () => {
    const decKb = buildCalendarKeyboard({ year: 2026, month: 12, referenceSec: refSec, nonce: 'ab12' });
    const header = decKb.inline_keyboard[0];
    assert.equal(header[0].callback_data, 'dp:minm');
    assert.equal(header[1].text, 'December 2026');
    assert.equal(header[2].callback_data, 'dp:m:2027-01:ab12');

    // Requesting Nov 2026 clamps to Dec 2026
    const clamped = buildCalendarKeyboard({ year: 2026, month: 11, referenceSec: refSec });
    assert.equal(clamped.inline_keyboard[0][1].text, 'December 2026');

    // Future month allows navigating back
    const janKb = buildCalendarKeyboard({ year: 2027, month: 1, referenceSec: refSec, nonce: 'ab12' });
    assert.equal(janKb.inline_keyboard[0][0].callback_data, 'dp:m:2026-12:ab12');
  });

  it('labels hours in 12-hour form and disables passed hours today', () => {
    assert.equal(formatHour12(0), '12 AM');
    assert.equal(formatHour12(6), '6 AM');
    assert.equal(formatHour12(12), '12 PM');
    assert.equal(formatHour12(23), '11 PM');

    // At 10:15 today (2026-12-03), hours 6..9 are passed; 10..23 are enabled
    const todayHours = buildHourKeyboard({ dateStr: '2026-12-03', referenceSec: refSec, nonce: 'ab12' });
    const hBtns = allButtons(todayHours);
    const h9 = hBtns.find((b) => b.text.includes('9 AM'));
    const h10 = hBtns.find((b) => b.text === '10 AM');
    assert.equal(h9.callback_data, 'dp:past');
    assert.equal(h10.callback_data, 'dp:h:10:ab12');

    // On a future date, 6 AM is enabled
    const futureHours = buildHourKeyboard({ dateStr: '2026-12-04', referenceSec: refSec, nonce: 'ab12' });
    const fh6 = allButtons(futureHours).find((b) => b.text === '6 AM');
    assert.equal(fh6.callback_data, 'dp:h:06:ab12');

    // Other hours shows 12 AM .. 5 AM
    const otherHours = buildHourKeyboard({ dateStr: '2026-12-04', showOtherHours: true, referenceSec: refSec });
    const texts = allButtons(otherHours).map((b) => b.text);
    assert.ok(texts.includes('12 AM'));
    assert.ok(texts.includes('5 AM'));
  });

  it('formats confirmation line in both 12-hour and 24-hour forms and handles End of day 23:59', () => {
    const dt = addisToUnixSec(2026, 12, 7, 14, 30);
    assert.equal(formatPickerConfirmation(dt), 'Mon 7 Dec 2026, 2:30 PM (14:30)');

    const eod = addisToUnixSec(2026, 12, 7, 23, 59);
    const c = getAddisComponents(eod);
    assert.equal(c.hours, 23);
    assert.equal(c.minutes, 59);
    assert.equal(formatPickerConfirmation(eod), 'Mon 7 Dec 2026, 11:59 PM (23:59)');
  });

  it('keeps callback_data strictly under 64 bytes for every button in all keyboards', () => {
    const kbs = [
      buildQuickPickKeyboard({ referenceSec: refSec, allowEndOfDay: true, nonce: 'z9x8' }),
      buildCalendarKeyboard({ year: 2026, month: 12, referenceSec: refSec, allowEndOfDay: true, nonce: 'z9x8' }),
      buildHourKeyboard({ dateStr: '2026-12-03', showOtherHours: false, referenceSec: refSec, allowEndOfDay: true, nonce: 'z9x8' }),
      buildHourKeyboard({ dateStr: '2026-12-03', showOtherHours: true, referenceSec: refSec, allowEndOfDay: true, nonce: 'z9x8' }),
      buildMinuteKeyboard({ dateStr: '2026-12-03', hour: 10, referenceSec: refSec, nonce: 'z9x8' }),
      buildEndTimeKeyboard({ startUnixSec: refSec, nonce: 'z9x8' }),
    ];

    for (const kb of kbs) {
      for (const btn of allButtons(kb)) {
        assert.ok(Buffer.byteLength(btn.callback_data, 'utf8') < 64, `Callback too long: ${btn.callback_data}`);
      }
    }
  });

  it('validates session state, nonce, and required draft fields against stale buttons', () => {
    assert.equal(validatePickerSession(null, ['sub:pick_date']).valid, false);
    assert.equal(validatePickerSession({ state: 'sub:location', data: {} }, ['sub:pick_date']).valid, false);
    assert.equal(
      validatePickerSession({ state: 'sub:pick_hour', data: { picker_nonce: 'new1', picker_date: '2026-12-07' } }, ['sub:pick_hour'], ['picker_date'], 'old0').valid,
      false
    );
    assert.equal(
      validatePickerSession({ state: 'sub:pick_hour', data: { picker_nonce: 'new1' } }, ['sub:pick_hour'], ['picker_date'], 'new1').valid,
      false
    );
    assert.equal(
      validatePickerSession({ state: 'sub:pick_hour', data: { picker_nonce: 'new1', picker_date: '2026-12-07' } }, ['sub:pick_hour'], ['picker_date'], 'new1').valid,
      true
    );
  });
});
