import assert from 'node:assert/strict';
import test from 'node:test';
import { preview } from './preview.ts';

const lengthOf = (text: string): number => preview(text, 'x', new Map()).length;

test('X counts a link as 23, and emoji and wide characters as 2', () => {
  assert.equal(lengthOf('café – “yes”'), 12);
  assert.equal(lengthOf('see https://example.com/a/very/long/address/that/goes/on'), 27);
  assert.equal(lengthOf('👨‍👩‍👧 🇳🇱 漢'), 8);
  assert.match(preview('a'.repeat(281), 'x', new Map()).notes.join(), /1 characters over the X limit of 280/);
});
