import { readFileSync } from "node:fs";
import { Text } from "react-native";

export function Planted() {
  readFileSync("planted");
  return <Text>{document.title}</Text>;
}
