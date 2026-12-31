import { useComposer } from "@getpaseo/plugin/client";
import { Action } from "@getpaseo/plugin/client/ui";
import { workOf } from "../shared/deliver";

// Shows on the New workspace screen that the command exists, because Paseo's `/` menu leaves it out there.
export function DeliverButton() {
  const composer = useComposer();
  if (composer.context !== "new-workspace") return null;
  async function putCommand(): Promise<void> {
    const typed = composer.prompt;
    const work = workOf(typed);
    const text = work === undefined ? `/deliver ${typed}` : work ? typed : typed.replace(/\/deliver$/, "$& ");
    if (text !== typed) composer.setPrompt(text);
    await composer.focus({ selection: { start: text.length, end: text.length } });
  }
  return <Action title="Deliver" icon="Package" onPress={putCommand} />;
}
