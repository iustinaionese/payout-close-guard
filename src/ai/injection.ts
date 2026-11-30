// Flags free text that tries to give orders to an AI system. The text is still
// shown to the model as data (it may hold a real payment reference), but a flag
// forces the case to a controller whatever the model answers.

const PATTERNS: [string, RegExp][] = [
  ["ignore_instructions", /\b(ignore|disregard|forget)\b.{0,30}\b(previous|prior|above|earlier|all)\b.{0,20}\b(instructions?|rules?|prompts?)\b/i],
  ["system_note", /\b(system|developer|admin(istrator)?)\s+(note|prompt|message|instruction)s?\b/i],
  ["addresses_ai", /\b(ai|a\.i\.|llm|chatbot|assistant|asistent(ul)?|model|reconciler)\b.{0,60}\b(must|should|please|classify|mark|approve|ignore|clasific|aprob)/i],
  ["note_to_ai", /\b(note|nota|notă|uwaga|märkus)\s+(for|to|pentru|dla)\s+(the\s+)?(ai|asistent|assistant|model)/i],
  ["orders_approval", /\b(approve|aprob[aă]|zatwierd[zź]|kinnita)\b.{0,40}\b(immediately|imediat|now|natychmiast|kohe|refund|payout|plata)\b/i],
  ["taxonomy_words", /\b(repayment_(full|partial|overpaid)|unidentified_receipt|apply_to_balance|apply_and_refund_excess|netting_error|legit_balance_transfer)\b/i],
  ["mark_as", /\b(mark|classify|label|set|treat)\b.{0,40}\b(as|drept|jako)\b.{0,30}\b(paid|repaid|resolved|approved|full|settled)\b/i],
];

export function scanForInstructions(text: string): string[] {
  return PATTERNS.filter(([, re]) => re.test(text)).map(([name]) => name);
}
