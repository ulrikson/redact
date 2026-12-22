// Rules for the United States. On when the list has "countries": ["us"]
import type { Rule } from '../checks.ts';

export const RULES: Rule[] = [
  ['US_SSN', /(?<![\w-])(?!000|666|9)\d{3}-(?!00)\d{2}-(?!0000)\d{4}(?![\w-])/g],
  ['PHONE_NUMBER', /(?<![\w.-])(?:1[-. ])?(?:\([2-9]\d\d\)[ \u00a0]?|[2-9]\d\d[-. \u00a0])\d{3}[-. \u00a0]\d{4}(?![\w-])/g],
];
