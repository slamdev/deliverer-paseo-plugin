import agentTexts from "./agent-texts.generated.json";
import mustache from "./mustache/mustache.mjs";

export type Value = string | number | boolean | null | Values | readonly Value[];
// `null` or `false` stand for what is missing on purpose.
export type Values = { readonly [name: string]: Value };

// Mustache itself leaves a gap for a name that it can't find.
class Names extends mustache.Context {
  readonly #text: string;

  constructor(text: string, values: unknown, around?: Names) {
    super(values, around);
    this.#text = text;
  }

  // For each item of a list. Mustache's own would let a field that is missing there pass.
  override push(values: unknown): Names {
    return new Names(this.#text, values, this);
  }

  override lookup(name: string): unknown {
    const value = super.lookup(name);
    if (value === undefined) throw new Error(`The agent text ${this.#text} was not given “${name}”`);
    return value;
  }
}

/** Fills in the text of this name, such as `messages/reminder`. It includes blocks from the folder `shared`. */
export function fillIn(texts: Readonly<Record<string, string>>, name: string, values: Values): string {
  const find = (file: string) => {
    const text = texts[file];
    if (text === undefined) throw new Error(`There is no agent text ${file}`);
    return text;
  };
  const filledIn = mustache.render(find(name), new Names(name, values), (block) => find(`shared/${block}`), {
    // Agents read Markdown, not HTML.
    escape: String,
  });
  // The line break at the file's end.
  return filledIn.replace(/\n$/, "");
}

export type AgentTextName = keyof typeof agentTexts;

/** Fills in a text from the folder `agent-texts`. */
export const agentText = (name: AgentTextName, values: Values = {}): string => fillIn(agentTexts, name, values);
