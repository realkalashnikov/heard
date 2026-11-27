import assert from 'node:assert/strict';
import { test } from 'bun:test';
import { listening } from './presence';

test('Discord timestamps follow listened position and reject insecure artwork', () => {
	const activity = listening({
		id: 'track', kind: 'song', title: 'Song', artist: 'Artist', album: 'Album',
		seconds: 240, source: 'youtube', cover: 'http://example.com/cover.jpg',
	}, 12.5, 240, 1_000_000);
	assert.equal(activity.start, 987);
	assert.equal(activity.end, 1227);
	assert.equal(activity.cover, undefined);
	assert.equal(listening({
		id: 'track', kind: 'song', title: 'Song', artist: 'Artist', seconds: 10,
		source: 'youtube', cover: 'https://example.com/cover.jpg',
	}, -5, 10, 1_000_000).cover, 'https://example.com/cover.jpg');
});
