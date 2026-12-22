import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { readConfig } from './config.ts';

test('needs a list it can read, and keeps one key', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'redact-'));
  await assert.rejects(readConfig(folder), /there is no list yet/);
  await writeFile(join(folder, 'list.json'), '{"deny": "Anna"}');
  await assert.rejects(readConfig(folder), /could not read/);
  await writeFile(join(folder, 'list.json'), '{"deny": ["Anna"]}');
  const both = await Promise.all([readConfig(folder), readConfig(folder)]);
  assert.deepEqual(both[0], both[1]);
  assert.deepEqual(both[0].deny, ['Anna']);
  const fresh = await mkdtemp(join(tmpdir(), 'redact-'));
  await writeFile(join(fresh, 'list.json'), '{"deny": []}');
  const keys = await Promise.all(Array.from({ length: 20 }, () => readConfig(fresh).then(({ key }) => key)));
  assert.equal(new Set(keys).size, 1);
});

test('a list names only countries Redact knows', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'redact-'));
  await writeFile(join(folder, 'list.json'), '{"deny": [], "countries": ["xx"]}');
  await assert.rejects(readConfig(folder), /unknown country "xx"/);
  await writeFile(join(folder, 'list.json'), '{"deny": [], "countries": ["se"]}');
  assert.deepEqual((await readConfig(folder)).countries, ['se']);
});
