export interface Rule {
  keywords: string[];
  reply: string;
}

const words = (s: string) => s.toLocaleLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/** First rule with a keyword that appears as a whole word in the text wins. */
export function matchRule(rules: Rule[], text: string): Rule | null {
  const inText = new Set(words(text));
  return rules.find((r) => r.keywords.some((k) => inText.has(k.toLocaleLowerCase()))) ?? null;
}

export function parseRules(json: string): Rule[] {
  const data = JSON.parse(json);
  if (!Array.isArray(data)) throw new Error("rules.json must be an array");
  return data.map((r, i) => {
    if (!Array.isArray(r?.keywords) || typeof r?.reply !== "string") throw new Error(`rule ${i} needs "keywords" and "reply"`);
    return { keywords: r.keywords.map(String), reply: r.reply };
  });
}
