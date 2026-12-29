import { usePaseo, useRpc } from "@getpaseo/plugin/client";
import { useEffect, useRef, useState } from "react";
import {
  type Answer,
  answerText,
  isAnswered,
  isSameAnswer,
  type RoundView,
  saveAnswersRpc,
  sendAnswersRpc,
} from "../shared/questions";
import { reasonOf } from "../shared/reason-of";
import { onConnect } from "./plugin-away";

interface Change {
  answer: Answer;
  // The stored answer that it was given in place of. Another device can have stored a newer one since, which stays.
  madeOn: Answer;
}
type Changes = (Change | null)[];

function check<Reply extends { refused: string | null }>(reply: Reply): Reply {
  if (reply.refused !== null) throw new Error(reply.refused);
  return reply;
}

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
  // For each question, what this page has sent since the last answer that it knows to be stored, and that one. A save
  // can arrive although its reply is lost.
  const sent = useRef<Answer[][]>(questions.map(() => []));
  const answers = round.answers.map((saved, index) => unsaved[index]?.answer ?? saved);

  function setChanges(changes: Changes) {
    latest.current = changes;
    setUnsaved(changes);
  }

  // One call at a time, so that an earlier text can't arrive after a later one.
  async function saveChanges() {
    const dropped: string[] = [];
    while (latest.current.some(Boolean)) {
      const batch = latest.current;
      const given = batch.map((change) => change?.answer ?? null);
      sent.current = sent.current.map((earlier, index) => [...earlier, ...(given[index] ? [given[index]] : [])]);
      let overtakenBy: (Answer | null)[] = [];
      try {
        const madeOn = batch.map((change) => change?.madeOn ?? null);
        ({ overtakenBy = [] } = check(await save({ agentId, roundId, answers: given, madeOn })));
      } catch (error) {
        throw new Error(`Your answers are not saved: ${reasonOf(error)}`, { cause: error });
      }
      setChanges(
        latest.current.map((change, index) => {
          const saved = given[index];
          if (!change || !saved) return change;
          const stored = overtakenBy[index];
          if (!stored) {
            sent.current[index] = [saved];
            return change === batch[index] ? null : { ...change, madeOn: saved };
          }
          // An earlier one of this page, so this is tried again in place of that.
          if (sent.current[index]?.some((own) => isSameAnswer(own, stored))) return { ...change, madeOn: stored };
          dropped.push(`${questions[index]?.title} (here: ${answerText(change.answer) || "no answer"})`);
          return null;
        }),
      );
    }
    if (dropped.length > 0) {
      throw new Error(`Not saved, because another answer was given elsewhere meanwhile: ${dropped.join(", ")}`);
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
  useEffect(() => onConnect(paseo, () => saveAgain.current()), [paseo]);

  function change(given: (Answer | null)[]) {
    setChanges(
      latest.current.map((old, index) => {
        const answer = given[index];
        const seen = round.answers[index];
        return answer && seen ? { answer, madeOn: old?.madeOn ?? seen } : old;
      }),
    );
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
      await report(saveAll().then(async () => void check(await send({ agentId, roundId }))));
      setSending(false);
    },
  };
}
