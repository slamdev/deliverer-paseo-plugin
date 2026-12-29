import { useToast } from "@getpaseo/plugin/client/ui";
import { useEffect, useRef, useState } from "react";
import { reasonOf } from "../shared/reason-of";

// A call from a dialog, which the server can refuse. What went wrong stays until the human changes something, which
// clears it with `setProblem`. `onClose` takes the dialog away, with what was typed in it.
export function useSending(onClose: () => void) {
  const toast = useToast();
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // Whether the human has closed the dialog while the call is under way.
  const [isClosed, setIsClosed] = useState(false);
  // The same for the end of the call. Leaving for another chat or tab closes it too.
  const isLeft = useRef(false);
  useEffect(() => () => void (isLeft.current = true), []);

  function close(closed: boolean) {
    isLeft.current = closed;
    setIsClosed(closed);
  }

  function fail(reason: string) {
    setProblem(reason);
    // The dialog can't always come back to say it. Paseo keeps a tab that the human has left, and closes any dialog
    // there at once.
    if (isLeft.current) toast.error(reason);
  }

  // `onAccepted` is for a dialog that can stay open after it.
  async function send(call: () => Promise<{ refused: string | null }>, onAccepted = onClose): Promise<void> {
    setSending(true);
    try {
      const { refused } = await call();
      if (refused === null) {
        setProblem(null);
        if (isLeft.current) onClose();
        else onAccepted();
      } else fail(refused);
    } catch (error) {
      fail(reasonOf(error));
    }
    setSending(false);
    close(false);
  }

  return {
    sending,
    problem,
    setProblem,
    send,
    // For Paseo's `Modal`. On a phone its sheet closes by itself, and only one whose `open` was false opens again. So the
    // dialog closes in the middle of a call too, and comes back with the reason if the call goes wrong.
    dialog: {
      open: !isClosed,
      onOpenChange(open: boolean) {
        if (open) return;
        if (sending) close(true);
        else onClose();
      },
    },
  };
}
