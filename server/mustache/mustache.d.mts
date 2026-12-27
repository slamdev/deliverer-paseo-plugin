// `mustache.mjs` is the ES module of the npm package `mustache` 4.2.0, unchanged. It is a copy, because an installation
// from Git has no `node_modules`, and is in `server`, because Paseo's compiler refuses a module outside `client`,
// `server` and `shared`. Leave it as it is, so that it can be compared with the package and replaced as a whole.
//
// These types are written by hand, for the few parts that are used. TypeScript finds them only beside the copy.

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
