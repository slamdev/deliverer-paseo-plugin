import { settingsRpc } from "@getpaseo/plugin";
import { useRpc, useSettings } from "@getpaseo/plugin/client";
import { useToast } from "@getpaseo/plugin/client/ui";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useReducer, useRef, useState } from "react";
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

// What a save that is under way will have stored.
interface Batch {
  typed: Typed[];
  pressed: Change[];
  saved: Promise<boolean>;
}

// What a screen that went away still saves. It is kept here, because a screen that opens meanwhile has to wait for it:
// Paseo refuses the second of two saves that began with the same revision.
let lateSave: Promise<void> | undefined;

const readSettings = settingsRpc(settingsDocument.id).read;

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
  const storing = useRef<Batch>(null);
  const [looks, lookAgain] = useReducer((count: number) => count + 1, 0);

  useEffect(() => {
    const left = typed.filter(({ isLeft }) => isLeft);
    const isWaiting = pressed.length > 0 || left.some(({ isRefused }) => !isRefused);
    if (settings.status !== "ready" || storing.current || !isWaiting) return;
    if (lateSave) {
      void lateSave.then(lookAgain);
      return;
    }
    const { values, revision, save } = settings;
    const next = tidy(applied([...left.map(({ change }) => change), ...pressed], values));
    const done = (saved: boolean) => {
      storing.current = null;
      setTyped((now) =>
        now.flatMap((entry) => (left.includes(entry) ? (saved ? [] : { ...entry, isRefused: true }) : entry)),
      );
      setPressed((now) => now.slice(pressed.length));
    };
    const isSame = JSON.stringify(next) === JSON.stringify(values);
    const saved = isSame ? Promise.resolve(true) : save(next, revision);
    storing.current = { typed: left, pressed, saved };
    void saved.then(done);
  }, [settings, typed, pressed, looks]);

  const read = useRpc(readSettings);
  const toast = useToast();
  // What is not stored yet when the screen goes away. It has no other place, and React doesn't tell a field that it is
  // left then.
  async function saveTheRest() {
    const batch = storing.current;
    const isStored = await batch?.saved;
    const rest = [
      ...typed.filter((entry) => !isStored || !batch?.typed.includes(entry)).map(({ change }) => change),
      ...pressed.slice(isStored ? batch?.pressed.length : 0),
    ];
    if (rest.length === 0) return;
    // The save before it has changed the revision.
    const now = await read({});
    if (now.status !== "ready") throw new Error(now.error);
    const values = settingsDocument.schema.parse(now.values);
    const next = tidy(applied(rest, values));
    if (JSON.stringify(next) === JSON.stringify(values)) return;
    if (!(await settings.save(next, now.revision))) throw new Error("Paseo did not save the settings");
  }
  const onGone = useRef(() => {});
  useEffect(() => {
    onGone.current = () => {
      const save = Promise.resolve(lateSave)
        .then(saveTheRest)
        .catch(() => toast.error("Your last change to the settings was not saved."))
        .finally(() => {
          if (lateSave === save) lateSave = undefined;
        });
      lateSave = save;
    };
  });
  useEffect(() => () => onGone.current(), []);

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
