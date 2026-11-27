import { expect, test } from 'bun:test';
import { catalogResponse } from './music';

test('rejects unsupported filters and invalid album IDs before querying the provider', async () => {
  for (const path of ['/api/search?kind=other&q=folded', '/api/browse?kind=album&id=https://elsewhere', '/api/search?q=%20']) {
    expect((await catalogResponse(new URL(path, 'http://localhost'))).status).toBe(400);
  }
});
