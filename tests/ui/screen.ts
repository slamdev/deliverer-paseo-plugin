import { act } from "@testing-library/react";
import { Keyboard, type KeyboardEvent } from "react-native";
import { afterEach, vi } from "vitest";
import { only } from "../only";

// jsdom has no layout and react-native-web no keyboard, so a test makes both up. Heights are in points, from the top of
// the screen.

const SCREEN_HEIGHT = 800;

const paddingBelow = (element: Element) => parseFloat(getComputedStyle(element).paddingBottom) || 0;

function ancestors(element: Element): Element[] {
  const { parentElement } = element;
  return parentElement ? [parentElement, ...ancestors(parentElement)] : [];
}

// How much room is left free below an element by what is around it.
export const freeBelow = (element: Element) =>
  ancestors(element).reduce((sum, around) => sum + paddingBelow(around), 0);

export const isShown = (element: Element) =>
  [element, ...ancestors(element)].every((one) => getComputedStyle(one).display !== "none");

// react-native-web measures in a timer, which is set by now.
const measured = () => act(() => new Promise((resolve) => setTimeout(resolve)));

// Until the sheet has scrolled too: in the next frame it measures the field and what scrolls, one after the other.
async function laidOut(): Promise<void> {
  await measured();
  await act(() => new Promise((resolve) => requestAnimationFrame(resolve)));
  await measured();
  await measured();
}

// Where the Run tab ends on the screen. What is in it ends there too, or higher by the room that is left free below it.
export function placeRunTab({ bottom }: { bottom: number }): void {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    return new DOMRect(0, 100, 400, bottom - freeBelow(this) - 100);
  });
}

// A place that scrolls, whose content is higher than it.
export function makeScrollable(place: Element, contentHeight: number): void {
  vi.spyOn(place, "scrollHeight", "get").mockReturnValue(contentHeight);
}

const placesWithLayout = new Set<Element>();
let tellOfLayout: ResizeObserverCallback | undefined;

// jsdom has none, and react-native-web makes a single one for every `onLayout`. It hears only of what `giveHeight` does.
window.ResizeObserver = class {
  constructor(callback: ResizeObserverCallback) {
    tellOfLayout = callback;
  }
  observe = (place: Element) => void placesWithLayout.add(place);
  unobserve = (place: Element) => void placesWithLayout.delete(place);
  disconnect = () => placesWithLayout.clear();
};

// Lays out one place anew, in place of what `placeRunTab` says of it.
export async function giveHeight(place: HTMLElement, height: number): Promise<void> {
  // Not a spy, which would change the one of `placeRunTab` for every element.
  place.getBoundingClientRect = () => new DOMRect(0, 100, 400, height);
  Object.defineProperty(place, "offsetHeight", { configurable: true, value: height });
  if (placesWithLayout.has(place))
    tellOfLayout?.([only<ResizeObserverEntry>("entry", { target: place })], only<ResizeObserver>("observer", {}));
  await laidOut();
}

// Tells of itself as React Native's does on a phone: after it has opened or changed its height, and after it has closed.
export class MadeUpKeyboard {
  private showing: KeyboardEvent | undefined;
  private readonly listeners = { keyboardDidShow: new Set<Listener>(), keyboardDidHide: new Set<Listener>() };

  constructor() {
    vi.spyOn(Keyboard, "isVisible").mockImplementation(() => this.showing !== undefined);
    // react-native-web's has none.
    Keyboard.metrics = () => this.showing?.endCoordinates;
    vi.spyOn(Keyboard, "addListener").mockImplementation((name, listener) => {
      // An event that Android never sends.
      if (name !== "keyboardDidShow" && name !== "keyboardDidHide") throw new Error(`No phone-wide event: ${name}`);
      this.listeners[name].add(listener);
      return { remove: () => this.listeners[name].delete(listener) } as unknown as ReturnType<
        typeof Keyboard.addListener
      >;
    });
  }

  // Also for another height, while it is open.
  open(height: number): Promise<void> {
    this.showing = {
      duration: 0,
      easing: "keyboard",
      endCoordinates: { screenX: 0, screenY: SCREEN_HEIGHT - height, width: 400, height },
    };
    return this.tell("keyboardDidShow", this.showing);
  }

  close(): Promise<void> {
    this.showing = undefined;
    const endCoordinates = { screenX: 0, screenY: SCREEN_HEIGHT, width: 400, height: 0 };
    return this.tell("keyboardDidHide", { duration: 0, easing: "keyboard", endCoordinates });
  }

  private async tell(name: keyof typeof this.listeners, event: KeyboardEvent): Promise<void> {
    act(() => {
      for (const listener of this.listeners[name]) listener(event);
    });
    await laidOut();
  }
}

type Listener = (event: KeyboardEvent) => void;

afterEach(() => {
  vi.restoreAllMocks();
  delete (Keyboard as Partial<typeof Keyboard>).metrics;
});
