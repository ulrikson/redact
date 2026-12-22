// Rules for Sweden. On when the list has "countries": ["se"]
import { digits, luhn, trimmedTo, when, type Rule } from '../checks.ts';

function personnummer(text: string) {
  const ten = digits(text).slice(-10);
  const month = Number(ten.slice(2, 4));
  // A samordningsnummer adds 60 to the day
  const day = Number(ten.slice(4, 6)) % 60;
  return month >= 1 && month <= 12 && day >= 1 && day <= 31 && luhn(ten);
}

const mod11 = (number: string) => [...number].reverse().reduce((sum, digit, i) => sum + Number(digit) * ((i % 10) + 1), 0) % 11 === 0;
const within = (number: number, ranges: number[][]) => ranges.some(([from, to]) => number >= from && number <= to);

/** A Swedish bank account: a clearing number, then the account. The clearing number says how long the account is and which check digit it has */
function bankAccount(text: string) {
  const all = digits(text);
  // Swedbank writes a fifth clearing digit, as in 8327-9, with a check digit of its own
  const five = /^8\d{3}-\d\D/.test(text);
  if (five && !luhn(all.slice(0, 5))) return false;
  const clearing = Number(all.slice(0, 4));
  const account = all.slice(five ? 5 : 4);
  // A placeholder such as 5000-0000000
  if (!/[1-9]/.test(account)) return false;
  if (within(clearing, [[8000, 8999]])) return account.length >= 8 && account.length <= 10 && luhn(account);
  // Ten digits with a Luhn check. At Nordea 3300 the account is a personnummer
  if (within(clearing, [[3300, 3300], [3782, 3782], [9180, 9189], [9300, 9349], [9570, 9579], [9890, 9899]])) return account.length === 10 && luhn(account);
  if (within(clearing, [[6000, 6999]])) return account.length >= 8 && account.length <= 9 && mod11(account);
  if (account.length !== 7) return false;
  if (within(clearing, [[2300, 2399], [4000, 4999]])) return mod11(all);
  if (within(clearing, [[1100, 3999], [5000, 5999], [7000, 7999]])) return mod11(all.slice(1));
  return clearing >= 9000 && (mod11(all) || mod11(all.slice(1)));
}

export const RULES: Rule[] = [
  ['PERSONNUMMER', /(?<![A-Za-z\d.-])(?:19|20)?\d{6}[-+ \u00a0\u2013]?\d{4}(?![\w-])/g, when(personnummer)],
  // A comma only after Swedbank's five digits: "1200, 3456789" is a list
  // The account starts with three digits or more, so a date and a number, as in "2022-03-02 200", is not one
  ['BANK_ACCOUNT', /(?<![\w.,+-])(?:8\d{3}-\d,?[ \u00a0]?|\d{4}[- \u00a0\u2013])\d{3,}(?:[ \u00a0-]\d+){0,5}(?![\w-])/g, trimmedTo(bankAccount)],
  // A Swedish mobile number without its +, as payment and SMS services write it
  ['PHONE_NUMBER', /(?<![\w.+-])467[02369]\d{7}(?![\w-]|\.\d)/g],
];
