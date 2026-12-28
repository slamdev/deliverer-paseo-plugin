import { usePaseo, useRpc } from "@getpaseo/plugin/client";
import { useEffect, useRef, useState } from "react";
import { type Answer, isAnswered, type RoundView, saveAnswersRpc, sendAnswersRpc } from "../shared/questions";
import { reasonOf } from "../shared/reason-of";
import { onReconnect } from "./plugin-away";

type Changes = (Answer | null)[];

const check = ({ refused }: { refused: string | null }) => {
  if (refused !== null) throw new Error(refused);
};

// The answers to an open round. Each change is saved at once, so that it is there on another device. `onProblem` gets
// what went wrong, and `null` once it works again.
export function useAnswers(agentId: string, round: RoundView, onProblem: (problem: string | null) => void) {
  const { id: roundId, questions } = round;
  const save = useRpc(saveAnswersRpc);
  const send = useRpc(sendAnswersRpc);
  const [sending, setSending] = useState(false);
  // What was changed here and is not saved yet.
  const [unsaved, setUnsaved] = useState<Changes>(() => questions.map(() => null));
  // The same, for a save that is under way while the human goes on typing.
  const latest = useRef(unsaved);
  const saving = useRef<Promise<void>>(null);
  const answers = round.answers.map((saved, index) => unsaved[index] ?? saved);

  function setChanges(changes: Changes) {
    latest.current = changes;
    setUnsaved(changes);
  }

  // One call at a time, so that an earlier text can't arrive after a later one.
  async function saveChanges() {
    while (latest.current.some(Boolean)) {
      const batch = latest.current;
      try {
        check(await save({ agentId, roundId, answers: batch }));
      } catch (error) {
        throw new Error(`Your answers are not saved: ${reasonOf(error)}`, { cause: error });
      }
      setChanges(latest.current.map((change, index) => (change === batch[index] ? null : change)));
    }
  }

  function saveAll(): Promise<void> {
    saving.current ??= saveChanges().finally(() => {
      saving.current = null;
    });
    return saving.current;
  }

  function report(work: Promise<void>): Promise<void> {
    return work.then(
      () => onProblem(null),
      (error: unknown) => onProblem(reasonOf(error)),
    );
  }

  const paseo = usePaseo();
  const saveAgain = useRef(() => {});
  useEffect(() => {
    saveAgain.current = () => {
      if (latest.current.some(Boolean)) void report(saveAll());
    };
  });
  useEffect(() => onReconnect(paseo, () => saveAgain.current()), [paseo]);

  function change(changes: Changes) {
    setChanges(latest.current.map((old, index) => changes[index] ?? old));
    void report(saveAll());
  }

  return {
    answers,
    sending,
    answer: (at: number, answer: Answer) => change(questions.map((_, index) => (index === at ? answer : null))),
    agreeWithTheRest: () =>
      change(
        questions.map(({ recommended }, index) => {
          const answer = answers[index];
          return answer && isAnswered(answer) ? null : { picks: [recommended], text: "" };
        }),
      ),
    async send() {
      setSending(true);
      await report(saveAll().then(async () => check(await send({ agentId, roundId }))));
      setSending(false);
    },
  };
}
