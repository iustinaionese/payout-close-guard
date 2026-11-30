// What personal data looks like in this demo: partner legal names, the demo IBAN
// formats, email addresses and partner ids. Pseudonyms such as P_3f9a1c or
// IBAN_39a40f, and the word "IBAN" itself, are not identifiers.
export const PII_PATTERNS = [/Demo /, /\b[A-Z]{2}\d{2}(?:DEMO|9999|99)\d{10,}/, /@example\.com/, /\b(?:RO|PL|EE)-[RD]-\d{6}\b/];

export const hasIdentifiers = (text: string): boolean => PII_PATTERNS.some((re) => re.test(text));
