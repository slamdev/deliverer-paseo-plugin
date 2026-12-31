import { type RefObject, useEffect, useRef } from "react";
import type { LayoutChangeEvent, ScrollView, TextInput, TextInputSelectionChangeEvent } from "react-native";

// Keeps a text field at the end of a scroll view in view while the on-screen keyboard is open for it, and otherwise
// leaves the scroll view where the human scrolled it to. `liftedBy` changes with the keyboard's height, and is 0 without
// one. The field gets what this returns.
export function useFieldInView(text: string, liftedBy: number, scrollView?: RefObject<ScrollView | null>) {
  const ref = useRef<TextInput>(null);
  const height = useRef(0);
  const cursor = useRef<number>(undefined);
  const latest = useRef({ text, liftedBy });
  useEffect(() => {
    latest.current = { text, liftedBy };
  });

  function show(): void {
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
  useEffect(show, [liftedBy, scrollView]);

  return {
    ref,
    onLayout({ nativeEvent }: LayoutChangeEvent) {
      const grown = nativeEvent.layout.height > height.current;
      height.current = nativeEvent.layout.height;
      if (grown) show();
    },
    onSelectionChange({ nativeEvent }: TextInputSelectionChangeEvent) {
      cursor.current = nativeEvent.selection.end;
    },
  };
}
