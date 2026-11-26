import { expect, test } from 'bun:test';
import { localFiles } from './src/source';

test('reads only the selected audio bytes', async () => {
  const file = new Blob([new Uint8Array([0, 15, 255])]);
  expect(new Uint8Array(await localFiles.read(file.slice(1)))).toEqual(new Uint8Array([15, 255]));
});
