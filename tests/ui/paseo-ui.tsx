import type * as PaseoUi from "@getpaseo/plugin/client/ui";
import { forwardRef } from "react";
import { ScrollView as NativeScrollView, Text } from "react-native";

// The published package has only the types of Paseo's components, so each one the plugin uses gets a stand-in here.

export const Loading: typeof PaseoUi.Loading = () => <Text>Loading file...</Text>;

export const ScrollView: typeof PaseoUi.ScrollView = forwardRef((props, ref) => (
  <NativeScrollView {...props} ref={ref} />
));
