// An object of Paseo's own type that has only the given parts. Using any other fails the test and names the part.
export function only<Whole extends object>(name: string, parts: Partial<Whole>): Whole {
  return new Proxy(parts, {
    get(target, key) {
      if (key in target) return Reflect.get(target, key) as unknown;
      // Read by JavaScript itself, for example when the object is awaited.
      if (typeof key === "symbol" || key === "then") return undefined;
      throw new Error(`The stand-in for Paseo has no ${name}.${key}. Add it if the plugin needs it.`);
    },
  }) as Whole;
}
