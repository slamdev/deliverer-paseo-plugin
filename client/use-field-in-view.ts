import { type RefObject, useEffect, useRef } from "react";
import type { LayoutChangeEvent, ScrollView, TextInput, TextInputSelectionChangeEvent } from "react-native";

// Where a text field is at the end of a scroll view that is lifted above the on-screen keyboard.
export interface LiftedPlace {
  scrollView: RefObject<ScrollView | null>;
  // Changes with the keyboard's height, and is 0 without one.
  liftedBy: number;
}

// Keeps a text field in view while the on-screen keyboard is open for it, and otherwise leaves the scroll view where the
// human scrolled it to. The field gets what this returns.
export function useFieldInView(text: string, place?: LiftedPlace) {
  const scrollView = place?.scrollView;
  const liftedBy = place?.liftedBy ?? 0;
  const ref = useRef<TextInput>(null);
  const height = useRef(0);
  const cursor = useRef<number>(undefined);
  const latest = useRef({ text, liftedBy });
  useEffect(() => {
    latest.current = { text, liftedBy };
  });

  function scrollIntoViewIfTyping(): void {
    // React Native on Android runs a scroll command before the layout that was made ahead of it, so wait for that one.
    requestAnimationFrame(() => {
      if (latest.current.liftedBy === 0 || !ref.current?.isFocused()) return;
      scrollView?.current?.getNativeScrollRef()?.measureInWindow((_x, _y, _width, roomHeight) => {
        ref.current?.measureInWindow((_fieldX, _fieldY, _fieldWidth, fieldHeight) => {
          const atEnd = cursor.current === undefined || cursor.current >= latest.current.text.length;
          // Else the end would push the line that the human types in out of view.
          if (atEnd || fieldHeight <= roomHeight) scrollView.current?.scrollToEnd({ animated: false });
        });
      });
    });
  }
  useEffect(scrollIntoViewIfTyping, [liftedBy, scrollView]);

  return {
    ref,
    onLayout({ nativeEvent }: LayoutChangeEvent) {
      const grown = nativeEvent.layout.height > height.current;
      height.current = nativeEvent.layout.height;
      if (grown) scrollIntoViewIfTyping();
    },
    onSelectionChange({ nativeEvent }: TextInputSelectionChangeEvent) {
      cursor.current = nativeEvent.selection.end;
    },
  };
}
