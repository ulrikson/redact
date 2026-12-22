// Finds private values in a request and swaps each for a token such as <EMAIL_ADDRESS_3fa9c1d2e0>.
// A token is a keyed hash of its value, so the same value gives the same token in every request and after a restart.
// Each request carries its whole chat, so the values to put back come from the request itself and nothing is written down
import { createHmac } from 'node:crypto';
import { isIPv6 } from 'node:net';
import { digits, luhn, trimmedTo, when, type Rule } from './checks.ts';
import { RULES as SWEDEN } from './countries/se.ts';
import { RULES as US } from './countries/us.ts';

/** `countries`: which country rules run as well, such as ["se"] */
export type Rules = { deny: string[]; allow: string[]; countries?: string[] };
export const COUNTRIES: Record<string, Rule[]> = { se: SWEDEN, us: US };
/** token -> the original value */
export type Originals = Map<string, string>;

function ibanOk(text: string) {
  const compact = text.replace(/\s/g, '');
  if (compact.length < 15 || compact.length > 34) return false;
  const number = (compact.slice(4) + compact.slice(0, 4)).replace(/[A-Z]/g, (letter) => String(letter.charCodeAt(0) - 55));
  return BigInt(number) % 97n === 1n;
}

// Not a secret: a variable, a file path, or a type or format that holds a digit
const PLAIN = /^(?:process\.env|import\.meta|\$(?:[{(]|[A-Z_][A-Z0-9_]*(?:$|\/))|~\/|\.{0,2}\/[\w.@-]+\/|(?:Big)?(?:Ui|I)nt\d+|Float\d+|OAuth2|base64|sha\d+)/;
const realSecret = when((text) => text.length >= 8 && /[a-z]/i.test(text) && /\d/.test(text) && !PLAIN.test(text));
// Everyday words that local databases use as a password. Masked, they would vanish from the whole chat
const DEFAULTS = /^(?:postgres|password|pass|root|admin|secret|user|test|guest|mysql|redis|mongo|minio|rabbitmq|string|token|changeme)$/i;
const NAMES = '(?:password|passwd|pwd|(?<![a-z])pass(?:phrase)?|passwort|senha|contraseña|lösenord|secret|token|credential|(?:api|access|private|secret|auth|encryption|signing|master)[_-]?key)s?(?:_(?:base|prod|production|staging|dev|test|live|old|new)|_?\\d{1,3})?';
const NAMED = new RegExp(`${NAMES}$`, 'i');
// password = …, "password": …, password := …, 'password' => …, password: str = …, config["password"] = …, --password …, **Password:** …
const KEYED = String.raw`(?:--[\w-]{0,30}${NAMES}\s+|${NAMES}(?:\\*["'\`])?\]?\??(?:\*\*|__)?\s*(?::\s*[\w.]{1,20}\s*=|:=|=>|={1,3}|:)\s*(?:(?:\*\*|__|[|>][-+]?\n)\s*)?)`;
// env.DB_PASSWORD || "…", getenv("DB_PASSWORD", "…"): only for a value in quotes
const FALLBACK = String.raw`(?:${KEYED}|${NAMES}["'\`]?\)?\s*(?:\|\||\?\?|,|or)\s*)`;

// Each header sits on its own line, or a long line of "word: word:" could be cut up in endless ways. A diff puts - or + first on a line, a file viewer a line number
const KEY_BLOCK = /-----BEGIN [A-Z ]*PRIVATE KEY(?: BLOCK)?-----(?:(?:\r?\n|(?:\\r)?\\n)[-+]?(?: {0,8}\d{1,6}[\t→])?[A-Za-z][A-Za-z-]{0,39}: [^\n\\]*){0,10}(?:\n-(?!----)|[A-Za-z0-9+/=\s\\→]){40,}(?:[-+]?-----END [A-Z ]*PRIVATE KEY(?: BLOCK)?-----)?/g;

const RULES: Rule[] = [
  ['SECRET', KEY_BLOCK],
  // The same with something else on each line: a comment mark, quotes, a >
  ['SECRET', /-----BEGIN [A-Z ]*PRIVATE KEY(?: BLOCK)?-----(?:(?!-----(?:BEGIN|END))[^]){40,8000}-----END [A-Z ]*PRIVATE KEY(?: BLOCK)?-----/g],
  ['SECRET', /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g],
  ['SECRET', /\b(?:gh[pousr]_|github_pat_|gl(?:pat|dt|rt|cbt|ptt|ft|soat)-|hf_|npm_|ntn_|secret_|sbp_|sb_secret_|lin_api_|phx_|dp\.pt\.|dop_v1_|shp(?:at|ca|pa|ss)_|pypi-|rubygems_|glsa_|dckr_[po]at_|figd_)[\w-]{20,}/g],
  ['SECRET', /\bSG\.[\w-]{16,}\.[\w-]{16,}/g],
  ['SECRET', /\b(?:[sr]k_(?:live|test)_|whsec_|xox[a-z]-|xapp-)[\w-]{10,}/g],
  ['SECRET', /\bsk-[\w-]{20,}/g],
  ['SECRET', /\b(?:AIza[\w-]{35}|GOCSPX-[\w-]{20,}|ya29\.[\w-]{20,})/g],
  ['SECRET', /\bhooks\.slack\.com\/services\/([\w/]{20,})/g],
  ['SECRET', /\bpat-[a-z]{2}\d-[0-9a-f-]{36}/g],
  ['SECRET', /(?<![\w-])eyJ[\w-]{8,}\.eyJ[\w-]{8,}\.[\w-]+/g],
  // Quoted: all of it, up to the same quote. In JSON inside a string both quotes are written \". Not quoted: up to a space
  ['SECRET', new RegExp(String.raw`${FALLBACK}(["'\`])((?:\\.|(?!\1)[^\n\\]){8,2000})\1`, 'gi'), realSecret],
  ['SECRET', new RegExp(String.raw`${KEYED}(\\+["'\`])((?:\\+\1|(?!\1)(?:[^\n\\]|\\(?!\\*\1))){8,2000})\1`, 'gi'), realSecret],
  ['SECRET', new RegExp(`${KEYED}([^\\s"'\`<>\\\\]{8,})`, 'gi'), (text) => (/[([]/.test(text) ? null : realSecret(text.replace(/[;&,][\w ]+[=:].*|(?<![.,;)}\]])[.,;)}\]]+$/, '')))],
  ['SECRET', new RegExp(`<[\\w.:-]{0,40}${NAMES}>([^\\s<>]{8,200})`, 'gi'), realSecret],
  ['SECRET', /\bbasic\s+([A-Za-z0-9+/]{8,}={0,2})/gi, when((text) => /^[\x20-\x7e]+:[\x20-\x7e]*$/.test(Buffer.from(text, 'base64').toString('latin1')))],
  ['SECRET', /\bbearer\s+([\w.~+/=-]{16,})/gi, realSecret],
  ['SECRET', /\b[a-z][a-z0-9+.-]{1,15}:\/\/([^\s:/@?#"'<>]{0,100}):(?!\1@)([^\s/?#"'<>]{3,200})@/gi, when((text) => !DEFAULTS.test(text) && !/^\$[A-Z_]+$|\$[{(]/.test(text))],
  // Not the end of a login in a URL: user:password@host
  ['EMAIL_ADDRESS', /(?<![\p{L}\w.+-])[\p{L}\w.+-]{1,64}(?:@|%40)(?<!:\/\/[^\s/?#:]{0,100}:[^\s/?#]{0,200}@)[\p{L}\w-]{1,63}(?:\.[\p{L}\w-]{1,63}){0,5}\.[a-z]{2,24}(?![\w@])/giu, when((text) => !/^git@|@(?:.*\.)?example\.(?:com|org|net)$|\.(?:png|jpe?g|gif|svg|webp|avif)$/i.test(text))],
  ['CREDIT_CARD', /(?<![\w.-])(?:[3-6]\d|2[2-7])(?:[ \u00a0-]?\d){11,20}(?![\w-])/g, trimmedTo((text) => digits(text).length >= 13 && digits(text).length <= 19 && luhn(digits(text)))],
  ['IBAN_CODE', /\b[A-Z]{2}\d{2}(?:[ \u00a0]?[A-Z0-9]){11,30}\b/g, trimmedTo(ibanOk)],
  ['PHONE_NUMBER', /(?<![\w+.-])(?:\+|00)[1-9][\d \u00a0().-]{6,18}\d(?!\w)/g, trimmedTo((text) => digits(text).length >= 8 && digits(text).length <= 15 && !/^\+(?:\d{4}-\d\d-\d\d|\d+(?:\.\d+|\.\d+\.\d+\.\d+)$|\d{14})/.test(text))],
  ['PHONE_NUMBER', /(?<![\w.-])(?:\(0[1-9]\d{0,3}\)|0[1-9]\d{0,3})[ \u00a0./-]?\d{2,8}(?:[ \u00a0.-]?\d{2,4}){0,4}(?![\w-])/g, trimmedTo((text) => !/^\d\d[./-]\d\d[./-]\d{4}/.test(text) && (/^\d{9,10}$/.test(digits(text)) || /^0\d{1,3}-\d{2,3}(?:[ \u00a0]\d\d){1,2}$/.test(text) && digits(text).length === 8 || (/\D/.test(text) && /^\d{11,12}$/.test(digits(text)))))],
  ['IP_ADDRESS', /(?<![\w.])(?:\d{1,3}\.){3}\d{1,3}(?![\w.]*\w)/g, when((text) => text.split('.').every((part) => Number(part) < 256) && !/^(?:127\.|0\.0\.0\.0$|255\.255\.255\.255$)/.test(text))],
  ['IP_ADDRESS', /(?<![\w:.])[0-9a-f]{0,4}(?::[0-9a-f]{0,4}){2,7}(?![\w:])/gi, when((text) => text.length > 6 && /\d/.test(text) && isIPv6(text))],
];

// A line break written out as \\n, or a terminal colour code. Its last letter would stick to the value after it
const GLUE = /\\[nrt]|(?:\x1b|\\u001[bB]|\\x1[bB]|\\033)\[[\d;]*m/g;
const escape = (text: string) => text.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&');
const longestFirst = (a: string, b: string) => b.length - a.length;

/** A listed name as it can turn up: ë as one letter or as e plus two dots (some file names), as \u00eb or as %C3%AB, in any case */
const spellings = (term: string) =>
  [...term.normalize('NFC')]
    .map((letter) => {
      if (letter === ' ') return '(?:[\\s\\u200b]{1,20}|%20|\\+)';
      if (letter <= '\x7f') return escape(letter);
      const cases = [letter.toLowerCase(), letter.toUpperCase()];
      const codes = cases.map((form) => [...form.matchAll(/[^]/g)].map(([unit]) => `\\u${unit.charCodeAt(0).toString(16).padStart(4, '0')}`).join(''));
      return `(?:${[letter, letter.normalize('NFD'), ...codes, ...cases.map(encodeURIComponent)].map(escape).join('|')})`;
    })
    .join('');

/** Secrets seen before. One is found by the name beside it, and may come back without that name. Kept in memory only, the newest 200 */
export type Known = Set<string>;

export function createMasker({ deny, allow, countries = [] }: Rules, key: string, known: Known = new Set()) {
  const terms = [...new Set(deny.map((term) => term.trim()).filter(Boolean))].sort(longestFirst);
  const denied = terms.length ? new RegExp(terms.map(spellings).join('|'), 'giu') : null;
  const allowed = new Set(allow);
  const rules = [...RULES, ...countries.flatMap((country) => {
    if (!Object.hasOwn(COUNTRIES, country)) throw new Error(`unknown country "${country}"`);
    return COUNTRIES[country];
  })];
  const kinds = new Map<string, string>();
  const add = (kind: string, value: string) => {
    if (allowed.has(value) || kinds.has(value)) return;
    kinds.set(value, kind);
    if (kind !== 'SECRET' || value.length < 8) return;
    known.delete(value);
    if (known.add(value).size > 200) known.delete([...known][0]);
  };
  function search([kind, pattern, pick]: Rule, text: string) {
    pattern.lastIndex = 0;
    for (let match = pattern.exec(text); match; match = pattern.exec(text)) {
      const found = match.at(-1) ?? match[0];
      const value = pick ? pick(found) : found;
      if (value) add(kind, value);
      // Numbers in a row: go on right after the part that was one, or after the first group when nothing was
      if (kind !== 'SECRET') pattern.lastIndex = match.index + (value ?? /^\S+/.exec(match[0])?.[0] ?? match[0]).length;
    }
  }
  return {
    /** Every text of the request goes through here first: a value spotted in one place is then masked in all of them.
     * `name`: the field that holds the text. It can say that the whole text is a secret */
    collect(text: string, name = '') {
      if (denied) for (const match of text.matchAll(denied)) add('DENYLIST', match[0]);
      for (const value of [...known]) if (text.includes(value)) add('SECRET', value);
      const parted = text.replace(GLUE, '\n');
      for (const rule of rules) {
        search(rule, parted);
        // A secret can hold such a break itself
        if (rule[0] === 'SECRET' && parted !== text) search(rule, text);
      }
      if (text.length <= 2000 && NAMED.test(name) && realSecret(text)) add('SECRET', text);
    },
    finish() {
      const originals: Originals = new Map();
      const tokens = new Map<string, string>();
      for (const [value, kind] of kinds) {
        const token = `<${kind}_${createHmac('sha256', key).update(value).digest('hex').slice(0, 10)}>`;
        tokens.set(value, token);
        originals.set(token, value);
      }
      // A short value that is not on the list only counts as a whole word, or "abc" would break every word that holds it
      const parts = [...tokens.keys()].sort(longestFirst).map((value) => (value.length < 8 && kinds.get(value) !== 'DENYLIST' ? `(?:(?<!\\w)|(?<=\\\\[nrt]|\\[[\\d;]*m))${escape(value)}(?!\\w)` : escape(value)));
      const values = parts.length ? new RegExp(parts.join('|'), 'gu') : null;
      return { originals, mask: (text: string) => (values ? text.replace(values, (value) => tokens.get(value) ?? value) : text) };
    },
  };
}

/** `quoted`: the text is a piece of raw JSON, so a value's quotes and line breaks need escaping */
export const restore = (text: string, originals: Originals, quoted = false) =>
  text.replace(/<[A-Z_]+_[0-9a-f]{10}>/g, (token) => {
    const value = originals.get(token);
    if (value === undefined) return token;
    return quoted ? JSON.stringify(value).slice(1, -1) : value;
  });

/** Joins a streamed text's pieces: a token cut in two waits for its second half */
export function createRestorer(originals: Originals, quoted: boolean) {
  let held = '';
  return {
    push(piece: string) {
      const text = held + piece;
      held = /<(?:[A-Z][A-Z_]{0,20}[0-9a-f]{0,10})?$/.exec(text)?.[0] ?? '';
      return restore(text.slice(0, text.length - held.length), originals, quoted);
    },
    flush() {
      const rest = held;
      held = '';
      return rest;
    },
  };
}
