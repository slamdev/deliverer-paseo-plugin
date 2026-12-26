import { fireEvent, screen } from "@testing-library/react";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { expect, test } from "vitest";
import { renderInPaseo } from "./render";

const noAnswer = () => Promise.reject(new Error("No answer in this test"));

const Loose = () => "loose";
const count = 0;

// React Native throws on each of these, and a browser shows them.
test.each([
  { name: "text in a view", ui: <View>loose</View>, text: "loose" },
  { name: "text in a pressable", ui: <Pressable>loose</Pressable>, text: "loose" },
  {
    name: "text in a fragment",
    ui: (
      <View>
        <>loose</>
      </View>
    ),
    text: "loose",
  },
  {
    name: "a component that returns a string",
    ui: (
      <View>
        <Loose />
      </View>
    ),
    text: "loose",
  },
  { name: "a stray 0", ui: <View>{count && <Text>questions</Text>}</View>, text: "0" },
])("fails on $name", ({ ui, text }) => {
  expect(() => renderInPaseo(ui, noAnswer)).toThrow(`Text outside <Text> crashes on a phone: "${text}"`);
});

// The helper leaves correct text alone.
test.each([
  {
    name: "text in a text",
    ui: (
      <View>
        <Text>fine</Text>
      </View>
    ),
  },
  {
    name: "a text in a text",
    ui: (
      <Text>
        still <Text>fine</Text>
      </Text>
    ),
  },
])("accepts $name", ({ ui }) => {
  renderInPaseo(ui, noAnswer);
  expect(screen.getByText("fine")).toBeTruthy();
});

// Loose text can appear long after the first render, for example with a reply.
test("fails on loose text that appears later", () => {
  function Late() {
    const [pressed, setPressed] = useState(false);
    return <Pressable onPress={() => setPressed(true)}>{pressed ? "loose" : <Text>Press</Text>}</Pressable>;
  }
  renderInPaseo(<Late />, noAnswer);
  expect(() => fireEvent.click(screen.getByText("Press"))).toThrow('Text outside <Text> crashes on a phone: "loose"');
});
