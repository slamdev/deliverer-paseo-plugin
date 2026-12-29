interface KeyDown {
  key: string;
  repeat?: boolean;
  preventDefault: () => void;
}

// Goes beside `onPress` on a `Pressable` whose role isn't `button`. Of any other, react-native-web takes only Enter. A
// phone never calls it.
export const pressOnSpace = (onPress: () => void) => ({
  onKeyDown(event: KeyDown) {
    if (event.key !== " ") return;
    // The page would scroll.
    event.preventDefault();
    if (!event.repeat) onPress();
  },
});
