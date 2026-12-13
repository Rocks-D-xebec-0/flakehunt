const { test, expect } = require('@playwright/test');
const fs = require('fs'), os = require('os'), path = require('path');
const STATE = path.join(os.tmpdir(), 'pw-planted-dependency-state.txt');
test.describe('booking', () => {
  test('create booking', async () => { fs.writeFileSync(STATE, 'booked'); });
  // Hidden dependency: only passes if "create booking" ran first.
  test('cancel booking', async () => { expect(fs.readFileSync(STATE, 'utf8')).toBe('booked'); });
  test('independent', async () => { expect(1).toBe(1); });
});
