// What to mask, kept in the Redact folder (above src/) and never committed: list.json holds your names, key makes your tokens yours
import { randomBytes } from 'node:crypto';
import { link, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { COUNTRIES, type Rules } from './mask.ts';
import { MaskingStopped } from './proxy.ts';

export const FOLDER = join(import.meta.dirname, '..');

async function readKey(folder: string) {
  const file = join(folder, 'key');
  const saved = await readFile(file, 'utf8').catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error;
    return null;
  });
  // The first request makes the key. It appears whole or not at all, so several first requests at once end up with the same one
  if (saved === null) {
    const draft = `${file}-${randomBytes(6).toString('hex')}`;
    await writeFile(draft, randomBytes(32).toString('hex'), { mode: 0o600 });
    await link(draft, file).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'EEXIST') throw error;
    });
    await rm(draft);
  }
  const key = saved ?? (await readFile(file, 'utf8'));
  if (!/^[0-9a-f]{64}$/.test(key)) throw new MaskingStopped(`the key file is damaged. Delete ${join(folder, 'key')}`);
  return key;
}

/** Throws on anything that is not a list, so nothing is ever masked or saved from half of one */
export function parseList(text: string): Rules {
  const { deny, allow = [], countries = [] } = JSON.parse(text);
  if (![deny, allow, countries].every((terms) => Array.isArray(terms) && terms.every((term) => typeof term === 'string'))) throw new Error();
  const unknown = countries.find((country: string) => !Object.hasOwn(COUNTRIES, country));
  if (unknown !== undefined) throw new MaskingStopped(`list.json names an unknown country "${unknown}". Known: ${Object.keys(COUNTRIES).join(', ')}`);
  return { deny, allow, countries };
}

/** Read on every request, so an edit to the list counts at once */
export async function readConfig(folder = FOLDER): Promise<Rules & { key: string }> {
  let list: string;
  try {
    list = await readFile(join(folder, 'list.json'), 'utf8');
  } catch {
    throw new MaskingStopped(`there is no list yet. Create ${join(folder, 'list.json')} with {"deny": ["Your Name"]}`);
  }
  try {
    return { ...parseList(list), key: await readKey(folder) };
  } catch (error) {
    throw error instanceof MaskingStopped ? error : new MaskingStopped(`could not read ${join(folder, 'list.json')}`);
  }
}
