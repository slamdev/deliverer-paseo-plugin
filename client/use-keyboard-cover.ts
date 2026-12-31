import { useCallback, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { Keyboard, type View } from "react-native";

function subscribe(onChange: () => void): () => void {
  // "Did show" comes again when the height changes. Android sends no others.
  const shown = Keyboard.addListener("keyboardDidShow", onChange);
  const hidden = Keyboard.addListener("keyboardDidHide", onChange);
  return () => {
    shown.remove();
    hidden.remove();
  };
}

// react-native-web has no `metrics`, but there the keyboard is never visible.
const upperEdgeNow = () => (Keyboard.isVisible() ? Keyboard.metrics()?.screenY : undefined);

// Whether the on-screen keyboard is open, and how much of a place on the screen it covers. An open one can cover nothing,
// such as Android's floating keyboard. The place gets `ref` and `onLayout`, and must not move or shrink itself with the
// result.
export function useKeyboardCover() {
  const ref = useRef<View>(null);
  const [lowerEdge, setLowerEdge] = useState<number>();
  const upperEdge = useSyncExternalStore(subscribe, upperEdgeNow);
  const onLayout = useCallback(() => {
    ref.current?.measureInWindow((_x, y, _width, height) => setLowerEdge(y + height));
  }, []);
  // The place can have moved without a new layout of its own.
  useLayoutEffect(onLayout, [onLayout, upperEdge]);
  const covered = lowerEdge === undefined || upperEdge === undefined ? 0 : Math.max(0, lowerEdge - upperEdge);
  return { ref, onLayout, covered, keyboardOpen: upperEdge !== undefined };
}
