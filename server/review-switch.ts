import type { Settings } from "./parts";
import { isReviewOn } from "./settings-rows";

export interface ReviewSwitch {
  isOn(): boolean;
  // Calls back whenever that changes.
  subscribe(listener: () => void): () => void;
}

// Keeps up with whether a reviewer is on, for the Run tab, which can't wait until the settings are read.
export async function followReviewSwitch(settings: Settings): Promise<ReviewSwitch> {
  const listeners = new Set<() => void>();
  let isOn: boolean | undefined;
  settings.subscribe((stored) => {
    const before = isOn;
    isOn = isReviewOn(stored);
    if (isOn !== before) for (const listener of listeners) listener();
  });
  // Off where they can't even be read as text, because the plugin has to start all the same.
  const atStart = await settings.read().then(isReviewOn, () => false);
  // A change during that is newer.
  isOn ??= atStart;
  return {
    isOn: () => isOn === true,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
