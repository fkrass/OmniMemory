# OmniMemory for MCP clients

The server speaks MCP over stdio. See the [README](../README.md) for how to connect a client.

## Tools

| Tool | What it does |
|---|---|
| `omnimemory_query` | Recall facts. `semantic` is the question in plain words. `entity` and `relationship` narrow the results. Without `semantic`, the newest facts are returned. `limit` is 1 to 50 (default 10) |
| `omnimemory_related` | Everything linked to a `name`, following up to `depth` links (1 to 3, default 1) |
| `omnimemory_store` | Remember a fact. The user is asked first, or can undo it, see [Approval](#approval) |
| `omnimemory_propose` | Suggest an uncertain fact. Always waits for approval |
| `omnimemory_save_work` | Save a work note. Like a fact |
| `omnimemory_read_note` | Read a whole work note by `id` |
| `omnimemory_save_document` | Save a document by `path`, or as `text`. See below for when it waits for approval |
| `omnimemory_read_document` | Read the text of a document by `id`, about 20,000 characters at a time |
| `omnimemory_forget` | Delete facts, work notes or documents by `ids`. The user always confirms it |
| `omnimemory_get_context` | The 50 most certain and most recent facts, the last 5 work notes and the last 5 documents as text |
| `omnimemory_stats` | Number of facts, work notes and documents, and how many are indexed or waiting. Also the approval mode and the link to the dashboard |

### Recall

```json
{ "semantic": "which database does Project Atlas use", "limit": 5 }
```

The answer has these parts:

- `memories`: the closest facts, best first. Facts that are too far away are left out, unless you
  asked for one `entity` or `relationship`. The list can be empty.
- `connected`: up to 5 facts that share a name with one of the results. `via` is that name.
- `documents`: up to 4 passages of saved documents, only present when some fit. Each has the document
  it is from, its place in it, such as "Page 4", and a `position` to read on from. With an `entity`
  and no `semantic`, this is instead the list of documents of that project.
- `notice`: only present when there is something to know about the results. No saved fact fits, the
  facts fit only weakly, or results are limited, for example while the search model is downloading.

A fact with an exact code from the question, such as `INV-2041`, is always returned. A question about
something known whose answer was never saved, such as the shoe size of the user, usually still
returns other facts about it without a notice.

A name with more than 25 facts, and "User", are not followed, because they link almost everything.

Names that the user confirmed as the same, such as "Atlas" and "Project Atlas", count as one name in
filters, links and suggestions.

### Store

```json
{ "entity": "User", "relationship": "prefers", "value": "brief answers", "confidence": 0.9 }
```

`status` in the answer is one of:

- `pending_approval` or `proposed`: not saved yet. The user sees a card in the chat, or `approvalUrl` is
  the page where they decide.
- `rejected`: the user does not want it.
- `stored`: saved.
- `already_stored`: the same fact was there before. Case, spaces and underscores do not matter.

`similar` in the answer lists up to 3 older facts about the same name that the new one might make
outdated. To replace one, call the tool again with the same fact and the older `id`:

```json
{ "entity": "User", "relationship": "moved_to", "value": "Berlin", "replaces": ["<id>"] }
```

This is a suggestion in both approval modes. The user decides, and can restore the older fact in the
dashboard. When the user is asked in the chat, `similar` is left out, because they see the similar facts
with the question.

The source of a fact is the name of the MCP client. The assistant cannot set it.

### Approval

The user chooses the mode in the dashboard. No tool can change it.

- `ask`: facts, work notes and documents wait for the user.
- `show`: they are saved right away. The answer has the id, and `omnimemory_forget` with it takes them
  back without a question, as long as the same assistant saved them in the same session.

Files from the computer, replacing and deleting wait for the user in both modes.

The server asks in the best way that the client supports:

1. **A card**, if the client supports MCP Apps (extension `io.modelcontextprotocol/ui`). The tools that
   save or delete then name the resource `ui://omnimemory/card.html`. Its buttons call
   `omnimemory_decide`, which is only visible to the card (`visibility: ["app"]`). It also needs a key
   that is only in the `_meta` of the result, so an AI that is offered the tool cannot use it.
2. **A dialog**, if the client supports elicitation with forms. The tool answers once the user has
   decided, after 50 seconds at the latest. Without an answer, it keeps waiting on the approval page.
3. **A link** to the approval page.

### Work notes

```json
{
  "title": "New checkout page",
  "project": "Webshop",
  "result": "The checkout has one step instead of three and is live",
  "decisions": [{ "what": "Dropped guest accounts", "why": "they caused most support requests" }],
  "open": ["Test on old phones"],
  "files": [{ "path": "design/checkout-v2.fig", "about": "final layout" }],
  "done": ["<id of an open item from an earlier note>"]
}
```

Only `title` and `result` are required. Each part is stored as a fact about the project, with the
relationship `result`, `decided`, `still to do` or `file`, so recall finds it by itself. Such facts
have a `note` with the id, title and part. For everything that is left to do in a project, query
with `"entity": "Webshop", "relationship": "still to do"`.

`earlierOpenItems` in the answer lists open items of the same project. If the work finished some of
them, call the tool again with the same note and their ids in `done`. Calling it again with the same
title and project updates a note that is still waiting.

### Documents

```json
{ "path": "/Users/me/Reports/study.pdf", "project": "Webshop", "about": "Why visitors leave" }
```

OmniMemory reads the file itself: Markdown and text, PDF, Word (.docx), PowerPoint (.pptx), Excel
(.xlsx), CSV and HTML files up to 25 MB. Pass files as they are. Markdown is the best choice only for
documents that an assistant writes itself.

This always waits for approval, whatever the mode, and the answer says nothing about the content.
An assistant that was misled by a website could otherwise read any document on the computer. Files
that look like passwords or keys are refused.

If there is no file on the computer:

```json
{
  "title": "Pricing study",
  "project": "Webshop",
  "about": "What customers think about our prices",
  "text": "# Results\n\nThree out of four wanted to see the price first.",
  "complete": false,
  "location": "pricing.pdf, uploaded to the chat"
}
```

`complete` is true only if `text` is the whole document, word for word. In the answer of
`omnimemory_query`, `content` says how much a document can be relied on: the original file, a full
text copied by an assistant, or only the key points.

`status` in the answer is `pending_approval`, `stored` or `already_stored`. A document with the same
project and title, or from the same place, as a saved one is a new version of it. It always waits for
approval, because the older version is deleted if the user chooses to replace it.

`omnimemory_read_note` lists the documents of the same project in `documentsOfProject`.

## Instructions

The server sends short instructions when a client connects: when to recall, what to save, how to
replace outdated facts, and when to write a work note. Whether the assistant follows them depends on
the client and the model. The first 512 characters are enough by themselves, because some clients
rely on that part.

Every tool says whether it only reads. Clients use this to decide when to ask the user: Codex, for
example, then recalls without asking. The tools that save are marked as not destructive, because
outdated facts are kept, and `omnimemory_forget` only asks the user.

## Resources and prompts

- `omnimemory://context` and `omnimemory://stats` have the same content as the two tools.
- `get_user_preferences`: all facts with the relationship `prefers`
- `search_memories`: recall as a prompt
- `memory_policy_onboarding`: lets the user choose how much is remembered, `strict` or
  `proactive`. The choice is a fact (`User`, `memory_policy`).

## REST API

Runs on `http://localhost:3042` next to the MCP server, for programs on the same computer. Requests
from websites are refused. Facts sent to `POST /memories` are saved without approval.

| Request | Purpose |
|---|---|
| `GET /approve`, `GET /dashboard` | Pages for the user |
| `GET /proposals`, `POST /proposals` | List or add waiting facts |
| `POST /proposals/:id/approve`, `POST /proposals/:id/reject` | Decide. `approve` takes `replaces`, a list of ids of older facts that become history, for work notes `done`, a list of ids of finished items (default: none), and for documents `replace`, whether to delete the older versions (default: false). `value` corrects a fact before it is saved |
| `POST /memories/:id/done` | Mark an open item of a work note as done |
| `DELETE /notes/:id` | Delete a work note with all its parts |
| `POST /documents?name=…` | Save the file in the body. `name` is the file name. Optional: `project`, or `replaces` with the id of a document to replace |
| `GET /documents/:id/text` | Text of a saved or waiting document |
| `DELETE /documents/:id` | Delete a document |
| `POST /memories/:id/restore` | Make an outdated fact current again |
| `GET /memories`, `POST /memories`, `DELETE /memories/:id` | List, save or delete facts. The list also has `notes`, `documents`, `history`, `names`, `backup` and `oldCopies` |
| `PUT /memories/:id` | Correct a current fact (`entity`, `relationship`, `value`). The old text is not kept. Parts of work notes cannot be corrected |
| `POST /memories/delete-related` | Delete all facts containing `term` (`field`: `entity`, `relationship`, `value` or `all`). Documents are not deleted, but `documents` in the answer says how many contain it |
| `POST /old-copies/delete` | Delete an old copy of the database (`path`, as in `oldCopies`) |
| `POST /names` | Say whether `name` and `target` mean the same (`decision`: `same`, `different` or `undo`) |
| `GET /activity` | What was saved, and which assistant read what, newest first. The last 200 reads are kept, as ids without any text |
| `POST /undo/:id` | Delete something that was saved. What a fact replaced becomes current again |
| `GET /search?q=…` | What an assistant would find for this question |
| `GET /assistants` | Which programs are installed and connected |
| `GET /memory-policy` | Current memory policy |
| `GET /approval-mode`, `POST /approval-mode` | Read or set (`mode`: `ask` or `show`) whether the user is asked first |
| `GET /incognito`, `POST /incognito` | Read or set (`enabled`) incognito mode |
| `GET /health` | Check that the server runs |

In incognito mode no saved facts are shared with any assistant, until it is switched off. Both pages
have a switch for it, or use:

```bash
curl -X POST http://localhost:3042/incognito -d '{"enabled": true}'
```

## Several copies at once

Every assistant starts its own copy, and Claude Desktop even two, for chat and for Code. All
copies use the same database and see each other's changes at once. Only one can have the port. The
others work without it, and one of them takes over when it becomes free.
