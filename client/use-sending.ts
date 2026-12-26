import { useState } from "react";
import { reasonOf } from "../shared/reason-of";

// A call that the server can refuse. What went wrong stays until the human changes something, which clears it with
// `setProblem`.
export function useSending() {
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function send(call: () => Promise<{ refused: string | null }>, onAccepted: () => void): Promise<void> {
    setSending(true);
    try {
      const { refused } = await call();
      setProblem(refused);
      if (refused === null) onAccepted();
    } catch (error) {
      setProblem(reasonOf(error));
    }
    setSending(false);
  }

  return { sending, problem, setProblem, send };
}
