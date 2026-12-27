// Here and not in the server part, because the whole-run harness looks for it in the chats and can't load that part.
export const REMINDER =
  "Your turn ended without a question and without a report. If you need the user, ask with `deliverer_ask`. If this stage is finished, call `deliverer_report`. Otherwise carry on, or end your turn again if you are only waiting for a command that still runs.";
