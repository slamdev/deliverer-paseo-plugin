---
sent: To an agent that was cut off before it had read what the human wrote, or to the one in its place
values:
  # Claude forgets a message that is cut off just after it got it, although the chat shows it.
  someUnheard: Whether the human wrote anything that the agent may not have read
  unheard: What the human wrote and answered since the agent last did something, the oldest first
  message: What the user wrote or answered, word for word
usedIn:
  - messages/after-continue
  - messages/after-restart
  - messages/unheard
---

{{#someUnheard}}

You may not have read yet what the user last wrote:
{{/someUnheard}}
{{#unheard}}

<message>
{{message}}
</message>
{{/unheard}}
