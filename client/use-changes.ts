import { useSettings } from "@getpaseo/plugin/client";
import { useEffect, useRef, useState } from "react";
import { type Settings, settingsDocument } from "../shared/settings";

type Change = (now: Settings) => Settings;

interface Typed {
  // The field it was typed in.
  field: string;
  change: Change;
  // Whether the human is done with it.
  isLeft: boolean;
}

const applied = (changes: Change[], values: Settings) => changes.reduce((now, change) => change(now), values);

function tidy(values: Settings): Settings {
  return settingsDocument.schema.parse({ ...values, skillsDirectory: values.skillsDirectory?.trim() || null });
}

// The settings, and the changes to them that are not stored yet. Every save carries the whole document, so a change waits
// for the save before it. A mouse leaves a text field just before it presses something else, and that press has to count
// while the text is still being saved.
export function useChanges() {
  const settings = useSettings(settingsDocument);
  const [typed, setTyped] = useState<Typed[]>([]);
  const [pressed, setPressed] = useState<Change[]>([]);
  const isStoring = useRef(false);

  useEffect(() => {
    const left = typed.filter(({ isLeft }) => isLeft);
    if (settings.status !== "ready" || isStoring.current || left.length + pressed.length === 0) return;
    const { values, revision, save } = settings;
    const next = tidy(applied([...left.map(({ change }) => change), ...pressed], values));
    isStoring.current = true;
    const done = (saved: boolean) => {
      isStoring.current = false;
      // A text that could not be saved stays in its field and is tried again with the next change.
      setTyped((now) =>
        now.flatMap((entry) => (left.includes(entry) ? (saved ? [] : { ...entry, isLeft: false }) : entry)),
      );
      setPressed((now) => now.slice(pressed.length));
    };
    const isSame = JSON.stringify(next) === JSON.stringify(values);
    void (isSame ? Promise.resolve(true) : save(next, revision)).then(done);
  }, [settings, typed, pressed]);

  const leave = () => setTyped((now) => now.map((entry) => (entry.isLeft ? entry : { ...entry, isLeft: true })));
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
      setTyped((now) => [...now.filter((entry) => entry.field !== field), { field, change, isLeft: false }]),
    // What is typed is saved now: the human has left the field, or loaded the settings again after a failed save.
    leave,
    press(change: Change) {
      // On a phone, a press doesn't leave the field.
      leave();
      setPressed((now) => [...now, change]);
    },
  };
}
