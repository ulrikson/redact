#!/usr/bin/env node
// The one way to change your list. Between changes it is locked, so a stray command can't empty it
import { execFileSync } from 'node:child_process';
import { closeSync, copyFileSync, existsSync, lstatSync, openSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { FOLDER, parseList } from './config.ts';
import { COUNTRIES, type Rules } from './mask.ts';

/** macOS refuses every write, rename and delete of a file with this flag */
function lock(file: string, flag: 'uchg' | 'nouchg') {
  if (process.platform === 'darwin' && existsSync(file)) execFileSync('chflags', [flag, file]);
}

export function changeList(folder: string, verb: 'add' | 'remove', name: 'deny' | 'allow' | 'countries', terms: string[]) {
  if (!terms.length || terms.some((term) => !term.trim())) throw new Error('name at least one term, none of them blank');
  const file = join(folder, 'list.json');
  const backup = `${file}.bak`;
  const busy = `${file}.busy`;

  // One change at a time: two at once would each save over the other
  try {
    closeSync(openSync(busy, 'wx'));
  } catch {
    throw new Error(`another change is running, so nothing changed. If none is, delete ${busy}`);
  }
  try {
    const stop = (what: string) => new Error(`${file} is ${what}, so nothing changed. The list from before the last change is ${backup}`);
    const saved = existsSync(file);
    if (!saved && existsSync(backup)) throw stop('gone');
    if (saved && lstatSync(file).isSymbolicLink()) throw stop('a link');

    let rules: Required<Rules> = { deny: [], allow: [], countries: [] };
    if (saved) {
      try {
        rules = { countries: [], ...parseList(readFileSync(file, 'utf8')) };
      } catch {
        throw stop('damaged');
      }
    }

    // The masking ignores case for deny and not for allow, so a term is the same one here as it is there. A country is written in lower case
    if (name === 'countries') terms = terms.map((term) => term.toLowerCase());
    const key = (term: string) => (name === 'deny' ? term.toLowerCase() : term);
    const before = rules[name];
    const has = new Set(before.map(key));
    const named = new Set(terms.map(key));
    const next =
      verb === 'add'
        ? [...before, ...terms.filter((term, at) => !has.has(key(term)) && terms.findIndex((other) => key(other) === key(term)) === at)]
        : before.filter((term) => !named.has(key(term)));
    if (verb === 'remove' && next.length === before.length) throw new Error(`nothing on the ${name} list matches, so nothing changed`);
    const unknown = next.find((country) => name === 'countries' && !Object.hasOwn(COUNTRIES, country));
    if (unknown !== undefined) throw new Error(`unknown country "${unknown}", so nothing changed. Known: ${Object.keys(COUNTRIES).join(', ')}`);

    // An unchanged list leaves the backup alone
    if (saved && next.length === before.length) {
      lock(file, 'uchg');
    } else {
      const draft = `${file}.tmp`;
      const { countries, ...rest } = { ...rules, [name]: next };
      // A list with no countries leaves the field out, as most lists do
      writeFileSync(draft, `${JSON.stringify(countries.length ? { ...rest, countries } : rest, null, 2)}\n`, { mode: 0o600 });
      if (saved) copyFileSync(file, backup);
      try {
        lock(file, 'nouchg');
        // The new list appears whole, so a request never reads half of it
        renameSync(draft, file);
      } finally {
        lock(file, 'uchg');
      }
    }
    return { before: before.length, after: next.length };
  } finally {
    rmSync(busy);
  }
}

// Node names this file by its real path, so a linked folder has to be resolved before comparing
if (process.argv[1] && realpathSync(process.argv[1]) === import.meta.filename) {
  const [verb, ...rest] = process.argv.slice(2);
  const name = rest[0] === '--allow' ? 'allow' : rest[0] === '--country' ? 'countries' : 'deny';
  const terms = name === 'deny' ? rest : rest.slice(1);
  if ((verb !== 'add' && verb !== 'remove') || terms.some((term) => term.startsWith('--'))) {
    console.error('usage: node list.ts add|remove [--allow | --country] <term>...');
    process.exit(1);
  }
  const { before, after } = changeList(FOLDER, verb, name, terms);
  console.log(`${name}: ${before} -> ${after} terms`);
}
