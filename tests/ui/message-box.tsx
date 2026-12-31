import type { PluginComposer, PluginComposerItemContribution } from "@getpaseo/plugin/client";
import { PluginComposerProvider } from "@getpaseo/plugin/client/host";
import { screen } from "@testing-library/react";
import { useState } from "react";
import { TextInput, View } from "react-native";
import { only } from "../only";
import { surfaceProps } from "./render";

interface Props {
  items: PluginComposerItemContribution[];
  context: PluginComposer["context"];
  text?: string;
}

export const box = () => screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Message" });

// One of Paseo's own message boxes, with what the plugin adds to it. As in Paseo, a new text is in the box at once, and
// the item gets to know it with its next render.
export function MessageBox({ items, context, text = "" }: Props) {
  const [prompt, setPrompt] = useState(text);
  const composer = only<PluginComposer>("composer", {
    context,
    prompt,
    setPrompt: (next) => {
      box().value = next;
      setPrompt(next);
    },
    focus: async (options) => {
      box().focus();
      if (options?.selection) box().setSelectionRange(options.selection.start, options.selection.end);
    },
  });
  return (
    <View>
      <TextInput accessibilityLabel="Message" multiline defaultValue={text} onChangeText={setPrompt} />
      <PluginComposerProvider composer={composer}>
        {items.map(({ id, Component }) => (
          <Component key={id} {...surfaceProps} />
        ))}
      </PluginComposerProvider>
    </View>
  );
}
