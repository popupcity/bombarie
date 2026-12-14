import assert from 'node:assert/strict';
import { test } from 'node:test';
import { linkExcludesMedia, takesLink } from './types.ts';

test('Facebook, Threads, Bluesky and Substack take a link, a story and the others do not', () => {
  for (const platform of ['facebook', 'threads', 'bluesky', 'substack'] as const) assert.equal(takesLink(platform, null), true);
  assert.equal(takesLink('facebook', 'story'), false);
  assert.equal(takesLink('linkedin', null), false);
  assert.equal(takesLink('instagram', null), false);
});

test('only Substack takes a link and pictures together', () => {
  assert.equal(linkExcludesMedia('substack'), false);
  for (const platform of ['facebook', 'threads', 'bluesky']) assert.equal(linkExcludesMedia(platform), true);
});
