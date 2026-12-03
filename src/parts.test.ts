import assert from 'node:assert/strict';
import { test } from 'node:test';
import { splitParts } from './parts.ts';

test('a line with only three dashes starts the next part, and every part is trimmed', () => {
  assert.deepEqual(splitParts('One.\n\n---\n\nTwo.\n  ---  \nThree.'), ['One.', 'Two.', 'Three.']);
});

test('text without a separator is one part, and a dash inside a line is not a separator', () => {
  assert.deepEqual(splitParts('A well-known --- thing'), ['A well-known --- thing']);
  assert.deepEqual(splitParts(''), ['']);
});

test('a separator can name the LinkedIn channel that posts the comment, and joining gives the same text back', async () => {
  const { joinThread, splitThread } = await import('./parts.ts');
  const body = 'Post.\n\n--- joop-linkedin\n\nFirst.\n\n---\n\nSecond.';
  assert.deepEqual(splitThread(body), [{ text: 'Post.' }, { text: 'First.', by: 'joop-linkedin' }, { text: 'Second.' }]);
  assert.equal(joinThread(splitThread(body)), body);
  assert.equal(splitThread('A\n--- not a channel\nB').length, 1);
});

test('a [link](address) line in a later part is its link, and joining gives it back', async () => {
  const { joinThread, splitThread } = await import('./parts.ts');
  const body = 'First.\n\n---\n\nRead this.\n\n[link](https://example.com/a)';
  const parts = splitThread(body);
  assert.deepEqual([parts[1]?.text, parts[1]?.link], ['Read this.', 'https://example.com/a']);
  assert.equal(joinThread(parts), body);
  assert.equal(splitThread('[link](https://example.com/a)')[0]?.text, '[link](https://example.com/a)');
});
