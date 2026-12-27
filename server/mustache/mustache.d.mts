// By hand, for the few parts that are used here. Beside the copy, so that TypeScript finds it.

declare class Context {
  constructor(view: unknown, parent?: Context);
  push(view: unknown): Context;
  lookup(name: string): unknown;
}

type Token =
  | [kind: "#" | "^", name: string, start: number, end: number, inside: Token[], endOfInside: number]
  | [kind: ">", name: string, start: number, end: number, ...where: unknown[]]
  | [kind: "name" | "&" | "text" | "!" | "=", nameOrText: string, start: number, end: number];

declare const mustache: {
  Context: typeof Context;
  parse(template: string): Token[];
  render(
    template: string,
    view: Context,
    partials: (name: string) => string,
    config: { escape: (value: unknown) => string },
  ): string;
};
export default mustache;
