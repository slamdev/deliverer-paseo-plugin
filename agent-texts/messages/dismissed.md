---
sent: To an agent that was replaced or whose stage's result was set by hand, along with the first message that the human writes to it after that
values:
  isReplaced: Whether Retry put a fresh agent in its place. Otherwise the human set the result of its stage by hand
---

{{#isReplaced}}The user has replaced you with a fresh agent, which has taken over your work{{/isReplaced}}{{^isReplaced}}The user has set the result of this stage by hand{{/isReplaced}}, so the run no longer waits for you, and other agents may be at work in the same files. From now on, only answer what the user writes to you. Do not go on with the stage, and do not commit, push, merge or publish anything, even if the user allowed it before. The exception is what the user asks you for from now on. If you have not answered their last message yet, do that now.
