import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFile, lstat, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { changeList } from './list.ts';

const mac = process.platform === 'darwin';
const folders: string[] = [];
after(async () => {
  for (const folder of folders.reverse()) {
    if (mac && !folder.endsWith('-link')) execFileSync('chflags', ['-R', 'nouchg', folder]);
    await rm(folder, { recursive: true });
  }
});

async function folderWith(list?: string) {
  const folder = await mkdtemp(join(tmpdir(), 'redact-list-'));
  folders.push(folder);
  if (list !== undefined) await writeFile(join(folder, 'list.json'), list);
  return folder;
}
const read = async (folder: string, name = 'list.json') => JSON.parse(await readFile(join(folder, name), 'utf8'));

test('add keeps every old term and keeps the list from before', async () => {
  const folder = await folderWith('{"deny": ["Anna"], "allow": ["Bo"]}');
  changeList(folder, 'add', 'deny', ['Cleo', 'Anna', 'list.json']);
  assert.deepEqual(await read(folder), { deny: ['Anna', 'Cleo', 'list.json'], allow: ['Bo'] });
  assert.deepEqual(await read(folder, 'list.json.bak'), { deny: ['Anna'], allow: ['Bo'] });
});

test('remove takes out only the named term, also on a locked list', async () => {
  const folder = await folderWith();
  changeList(folder, 'add', 'deny', ['Anna', 'Cleo']);
  changeList(folder, 'remove', 'deny', ['Anna']);
  assert.deepEqual(await read(folder), { deny: ['Cleo'], allow: [] });
});

test('a plain write cannot empty the list', { skip: !mac && 'the lock is macOS only' }, async () => {
  const folder = await folderWith();
  changeList(folder, 'add', 'deny', ['Anna']);
  await assert.rejects(writeFile(join(folder, 'list.json'), ''), { code: 'EPERM' });
  assert.throws(() => execFileSync('sh', ['-c', ': > "$1"', 'sh', join(folder, 'list.json')], { stdio: 'ignore' }));
  assert.deepEqual((await read(folder)).deny, ['Anna']);
});

test('a damaged or missing list is never written over', async () => {
  for (const damaged of ['', '{"deny": "Anna"}']) {
    const folder = await folderWith(damaged);
    assert.throws(() => changeList(folder, 'add', 'deny', ['Cleo']), /list\.json\.bak/);
    assert.equal(await readFile(join(folder, 'list.json'), 'utf8'), damaged);
  }
  const lost = await folderWith();
  await writeFile(join(lost, 'list.json.bak'), '{"deny": ["Anna"]}');
  assert.throws(() => changeList(lost, 'add', 'deny', ['Cleo']), /list\.json\.bak/);
});

test('no terms or a blank term changes nothing', async () => {
  const folder = await folderWith('{"deny": ["Anna"]}');
  for (const terms of [[], ['  ']]) assert.throws(() => changeList(folder, 'add', 'deny', terms));
  assert.deepEqual(await read(folder), { deny: ['Anna'] });
});

test('a list that Redact would refuse is never written over', async () => {
  for (const damaged of ['["Anna"]', '{}', '"Anna"', 'null', '{"dney": ["Anna"]}']) {
    const folder = await folderWith(damaged);
    assert.throws(() => changeList(folder, 'add', 'deny', ['Cleo']), /damaged/);
    assert.equal(await readFile(join(folder, 'list.json'), 'utf8'), damaged);
  }
});

test('a second change at the same time is refused, not lost', async () => {
  const folder = await folderWith('{"deny": ["Anna"]}');
  await writeFile(join(folder, 'list.json.busy'), '');
  assert.throws(() => changeList(folder, 'add', 'deny', ['Cleo']), /list\.json\.busy/);
  assert.deepEqual(await read(folder), { deny: ['Anna'] });
});

test('deny ignores case like the masking does, allow does not', async () => {
  const folder = await folderWith('{"deny": ["Anna", "Cleo"], "allow": ["Bo"]}');
  assert.deepEqual(changeList(folder, 'add', 'deny', ['anna', 'Dag', 'DAG']), { before: 2, after: 3 });
  assert.deepEqual(changeList(folder, 'remove', 'deny', ['ANNA']), { before: 3, after: 2 });
  assert.throws(() => changeList(folder, 'remove', 'allow', ['bo']), /nothing/);
  assert.throws(() => changeList(folder, 'remove', 'deny', ['Eve']), /nothing/);
  assert.deepEqual(await read(folder), { deny: ['Cleo', 'Dag'], allow: ['Bo'] });
});

test('a linked list is refused, not replaced', async () => {
  const folder = await folderWith();
  await writeFile(join(folder, 'real.json'), '{"deny": ["Anna"]}');
  await symlink(join(folder, 'real.json'), join(folder, 'list.json'));
  assert.throws(() => changeList(folder, 'add', 'deny', ['Cleo']), /a link/);
  assert.ok((await lstat(join(folder, 'list.json'))).isSymbolicLink());
});

/** A copy of the script in a throwaway folder, so a run never touches a real list */
async function script(...args: string[]) {
  const folder = await folderWith('{"deny": ["Anna"]}');
  // The same layout as the repo: the code in src/, the list one folder up
  await mkdir(join(folder, 'src'));
  await mkdir(join(folder, 'src', 'countries'));
  for (const file of ['list.ts', 'config.ts', 'proxy.ts', 'mask.ts', 'wire.ts', 'agents.ts', 'checks.ts', 'countries/se.ts', 'countries/us.ts']) {
    await copyFile(join(import.meta.dirname, file), join(folder, 'src', file));
  }
  const link = `${folder}-link`;
  await symlink(folder, link);
  folders.push(link);
  const run = spawnSync(process.execPath, [join(link, 'src', 'list.ts'), ...args], { encoding: 'utf8' });
  return { ...run, deny: (await read(folder)).deny };
}

test('run through a linked folder, the script still makes the change', async () => {
  const { status, stdout, deny } = await script('add', 'Cleo');
  assert.equal(status, 0);
  assert.match(stdout, /1 -> 2/);
  assert.deepEqual(deny, ['Anna', 'Cleo']);
});

test('a misplaced flag is not saved as a term', async () => {
  const { status, deny } = await script('add', 'Cleo', '--allow');
  assert.equal(status, 1);
  assert.deepEqual(deny, ['Anna']);
});

test('countries are kept on every change, and can be added and removed', async () => {
  const folder = await folderWith('{"deny": ["Anna"], "allow": [], "countries": ["se"]}');
  changeList(folder, 'add', 'deny', ['Cleo']);
  assert.deepEqual((await read(folder)).countries, ['se']);
  changeList(folder, 'add', 'countries', ['US']);
  assert.deepEqual((await read(folder)).countries, ['se', 'us']);
  assert.throws(() => changeList(folder, 'add', 'countries', ['xx']), /unknown country/);
  changeList(folder, 'remove', 'countries', ['se']);
  assert.deepEqual((await read(folder)).countries, ['us']);
});
