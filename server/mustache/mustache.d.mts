// By hand, for the few parts that are used here. Beside the copy, so that TypeScript finds it.

declare class Context {
  constructor(view: unknown, parent?: Context);
  push(view: unknown): Context;
  lookup(name: string): unknown;
}

declare const mustache: {
  Context: typeof Context;
  render(
    template: string,
    view: Context,
    partials: (name: string) => string,
    config: { escape: (value: unknown) => string },
  ): string;
};
export default mustache;
