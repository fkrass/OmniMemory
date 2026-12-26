# Standing instructions for your assistants

OmniMemory tells every assistant that connects when to recall and what to save. Whether it does so
is up to the assistant. If yours forgets, give it one of these texts. They work for all assistants:

- [STRICT.md](./STRICT.md): save little, only what lasts
- [PROACTIVE.md](./PROACTIVE.md): save more, such as ongoing work and habits

Use the same one everywhere, because all assistants share one memory.

## Where to put it

| Assistant | Place |
|---|---|
| Claude | Settings, custom instructions. For one project only: the instructions of that project |
| Claude Code | `~/.claude/CLAUDE.md` |
| ChatGPT | Settings, custom instructions |
| Codex | `~/.codex/AGENTS.md` |
| Antigravity | `~/.gemini/GEMINI.md` |
| Gemini app | Settings, your instructions for Gemini |

The names in the settings change from time to time. To try a text first, paste it at the start of a
chat.

## The memory that comes with your assistant

ChatGPT, Codex, Gemini and Claude also have a memory of their own. You can keep it on: OmniMemory is
made to work alongside it.

- Their own memory also works on your phone and on the web, but the other assistants cannot see it.
- OmniMemory is shared by all assistants on this computer, and you decide what is in it.

If the two disagree, the assistant should ask you. Deleting something in one does not delete it in the
other. If a fact ends up only in the assistant's own memory, say "save this in OmniMemory".
