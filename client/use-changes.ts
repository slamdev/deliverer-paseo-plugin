import { useSettings } from "@getpaseo/plugin/client";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { type Settings, settingsDocument } from "../shared/settings";

type Change = (now: Settings) => Settings;

interface Typed {
  field: string;
  change: Change;
  // Whether the human is done with it.
  isLeft: boolean;
  // Whether it could not be saved. It stays in its field, and only something else to save has it tried again.
  isRefused: boolean;
}

const applied = (changes: Change[], values: Settings) => changes.reduce((now, change) => change(now), values);

function tidy(values: Settings): Settings {
  return settingsDocument.schema.parse({ ...values, skillsDirectory: values.skillsDirectory?.trim() || null });
}

// The settings, and the changes to them that are not stored yet. Every save carries the whole document, so a change waits
// for the save before it. A mouse leaves a text field just before it presses something else, and that press has to count
// while the text is still being saved.
export function useChanges() {
  // Paseo can run on this machine or in a private network, so being offline does not matter. `useSettings` can't be told
  // so, and pauses its calls then. Paseo gives the plugin a query client of its own, so this reaches nothing else.
  useQueryClient().setDefaultOptions({ queries: { networkMode: "always" }, mutations: { networkMode: "always" } });
  const settings = useSettings(settingsDocument);
  const [typed, setTyped] = useState<Typed[]>([]);
  const [pressed, setPressed] = useState<Change[]>([]);
  const isStoring = useRef(false);

  useEffect(() => {
    const left = typed.filter(({ isLeft }) => isLeft);
    const isWaiting = pressed.length > 0 || left.some(({ isRefused }) => !isRefused);
    if (settings.status !== "ready" || isStoring.current || !isWaiting) return;
    const { values, revision, save } = settings;
    const next = tidy(applied([...left.map(({ change }) => change), ...pressed], values));
    isStoring.current = true;
    const done = (saved: boolean) => {
      isStoring.current = false;
      setTyped((now) =>
        now.flatMap((entry) => (left.includes(entry) ? (saved ? [] : { ...entry, isRefused: true }) : entry)),
      );
      setPressed((now) => now.slice(pressed.length));
    };
    const isSame = JSON.stringify(next) === JSON.stringify(values);
    void (isSame ? Promise.resolve(true) : save(next, revision)).then(done);
  }, [settings, typed, pressed]);

  const leave = () =>
    setTyped((now) =>
      now.map((entry) => (entry.isLeft && !entry.isRefused ? entry : { ...entry, isLeft: true, isRefused: false })),
    );
  return {
    settings,
    // With what is typed and not stored yet.
    shown: (values: Settings) =>
      applied(
        typed.map(({ change }) => change),
        values,
      ),
    // Whether a press is being saved. Until it is, nothing else can be pressed.
    saving: pressed.length > 0,
    type: (field: string, change: Change) =>
      setTyped((now) => [
        ...now.filter((entry) => entry.field !== field),
        { field, change, isLeft: false, isRefused: false },
      ]),
    // What is typed is saved now: the human has left the field, or loaded the settings again after a failed save.
    leave,
    press(change: Change) {
      // On a phone, a press doesn't leave the field.
      leave();
      setPressed((now) => [...now, change]);
    },
  };
}
