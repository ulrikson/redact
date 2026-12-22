// Small checks the rules share: a value must pass one to count

/** Kind, pattern, and what part of the match to mask (null: a false alarm). The last group, when there is one, is the value */
export type Rule = [kind: string, pattern: RegExp, pick?: (text: string) => string | null];

export const digits = (text: string) => text.replace(/\D/g, '');

export function luhn(number: string) {
  let sum = 0;
  [...number].reverse().forEach((digit, i) => {
    const n = Number(digit) * (i % 2 ? 2 : 1);
    sum += n > 9 ? n - 9 : n;
  });
  return sum % 10 === 0;
}

/** The words after a value can look like more of it, as in "4111 1111 1111 1111 12/28": drop them one at a time until it fits */
export const trimmedTo = (ok: (text: string) => boolean) => (text: string) => {
  for (let end = text.length; end > 0; end = text.replaceAll('\u00a0', ' ').lastIndexOf(' ', end - 1)) if (ok(text.slice(0, end))) return text.slice(0, end);
  return null;
};

export const when = (ok: (text: string) => boolean) => (text: string) => (ok(text) ? text : null);
