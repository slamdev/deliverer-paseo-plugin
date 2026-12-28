import { useToast } from "@getpaseo/plugin/client/ui";
import { useEffect, useRef, useState } from "react";
import { reasonOf } from "../shared/reason-of";

// A call from a dialog, which the server can refuse. What went wrong stays until the human changes something, which
// clears it with `setProblem`.
export function useSending() {
  const toast = useToast();
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // Whether the human has closed the dialog while the call is under way.
  const [isClosed, setIsClosed] = useState(false);
  const isGone = useRef(false);
  useEffect(() => () => void (isGone.current = true), []);

  function fail(reason: string) {
    setProblem(reason);
    // The human has gone elsewhere meanwhile, so there is no dialog to say it.
    if (isGone.current) toast.error(reason);
  }

  async function send(call: () => Promise<{ refused: string | null }>, onAccepted: () => void): Promise<void> {
    setSending(true);
    try {
      const { refused } = await call();
      if (refused === null) {
        setProblem(null);
        onAccepted();
      } else fail(refused);
    } catch (error) {
      fail(reasonOf(error));
    }
    setSending(false);
    setIsClosed(false);
  }

  return {
    sending,
    problem,
    setProblem,
    send,
    // For Paseo's `Modal`. On a phone its sheet closes by itself, and only one whose `open` was false opens again. So the
    // dialog closes in the middle of a call too, and comes back with the reason if the call goes wrong.
    dialog: (onClose: () => void) => ({
      open: !isClosed,
      onOpenChange(open: boolean) {
        if (open) return;
        if (sending) setIsClosed(true);
        else onClose();
      },
    }),
  };
}
