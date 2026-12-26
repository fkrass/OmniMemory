# OmniMemory

A memory for AI assistants that stays on your computer. Claude, ChatGPT, Gemini, or any other
assistant that supports [MCP](https://modelcontextprotocol.io), can save facts about you and your
work and recall them in later conversations. They all share one memory.

- **You decide what is saved.** Your assistant's program asks you in the chat, or everything is saved
  right away and you can undo it. You choose.
- **Search by meaning.** "Which city is home?" finds "User lives in Toronto", also across
  languages. Exact codes such as `INV-2041` are looked up literally.
- **Facts can change.** When you move from Toronto to Berlin, OmniMemory offers to replace the old
  fact. It is kept as history, and assistants no longer see it.
- **Work notes.** When a piece of work is finished, the assistant can save the result, the
  decisions and their reasons, what is left to do, and which files belong to it.
- **Documents.** Assistants can save the files they worked with: Markdown, text, PDF, Word, PowerPoint
  and Excel. Every other assistant then finds the passage that answers a question.
- **Linked facts.** "User works on Project Atlas" and "Project Atlas uses PostgreSQL" are
  connected, so questions that need both can be answered.
- **Local.** One SQLite file and a search model that runs on your computer. No account, no API key.

This is an early, basic version for one person on one computer.

## Install

### Let your assistant do it

Give this sentence to an assistant that can use the terminal of your computer, such as Claude Code,
Codex or Antigravity:

> Install OmniMemory for me: https://github.com/fkrass/OmniMemory

It asks you two questions, installs OmniMemory, and connects all assistants it finds, also those that
cannot install programs themselves, such as the Claude and ChatGPT apps. Then quit your assistants and
start them again.

To update or remove OmniMemory later, say "Update OmniMemory" or "Remove OmniMemory", with the same
link.

### Do it yourself

You need [Node.js](https://nodejs.org) 22 or newer (20.12 works too, but cannot read PDF files) and
about 1 GB of free disk space. Then run this in a terminal:

```bash
npx -y omnimemory-mcp install
```

Run the same command again to update. `npx -y omnimemory-mcp uninstall` removes the program and keeps
your memories.

### Instructions for AI agents

If a user gave you this page to install, update or remove OmniMemory, follow these steps. It has to run
on the user's own computer. In a cloud session, stop and tell the user.

1. Run `node --version`. OmniMemory needs 20.12 or newer, better 22. If Node.js is missing or too old,
   ask the user before you install it.
2. Ask the user these questions, unless they have answered them already:
   - *Do you want to approve what is saved (recommended), or should it be saved right away?* This is
     `--approval ask` or `--approval show`. Never choose `show` yourself.
   - *Search by meaning needs a one-time download of about 206 MB. Is that fine?* This is
     `--search meaning` (recommended) or `--search keywords`.
3. Install it. This writes to `~/.omnimemory` and adds one entry to the settings of each assistant that
   is found, with a backup. In a sandbox, ask for permission to use the network and these files.

   ```bash
   npx -y omnimemory-mcp install --approval ask --search meaning
   ```

   Or without the npm registry, from the latest release of this repository. In PowerShell, write
   `curl.exe`.

   ```bash
   curl -fsSLO https://github.com/fkrass/OmniMemory/releases/latest/download/omnimemory-mcp.tgz
   npx -y ./omnimemory-mcp.tgz install --approval ask --search meaning
   ```

4. The output ends with "OmniMemory … works" and a list of what is connected. If not, show the user the
   error. `npx -y omnimemory-mcp check` shows the list again.
5. Tell the user which assistants to quit and start again, as named in the output. This includes you, if
   you are one of them. Give them the link to the dashboard.

To update, run step 3 again without options. It keeps the settings and memories. To remove it, run
`npx -y omnimemory-mcp uninstall`. This keeps the memories. Delete them only if the user says so.

The npm package is called `omnimemory-mcp`. `omnimemory` is a different project.

### Which assistants work

OmniMemory runs on your computer, so only programs on your computer can start it. Websites, phone
apps and assistants that work in the cloud cannot.

| Assistant | How the setup connects it |
|---|---|
| Claude Desktop | `claude_desktop_config.json` |
| Claude Code | `claude mcp add`, for all your projects |
| ChatGPT desktop app and Codex | `~/.codex/config.toml`, which both use |
| Antigravity | `~/.gemini/config/mcp_config.json` |
| Gemini app for macOS | The same file. If OmniMemory does not appear, add a local MCP server in the connector settings of the app, with the command that the setup shows |

Tested with Claude and Codex. Gemini and Antigravity are supported but less tested, so please report
any problems. If an app limits which files a local server can use, allow access to `~/.omnimemory`.

For any other client, add this to its MCP settings. The first start takes about a minute.

```json
{
  "mcpServers": {
    "omnimemory": {
      "command": "npx",
      "args": ["-y", "omnimemory-mcp"]
    }
  }
}
```

## Use

Tell your assistant something worth remembering, for example "Remember that I prefer brief answers".
To see all your memories, open <http://localhost:3042/dashboard>, or say "Open my OmniMemory
dashboard". It works while an assistant is running.

### Who decides what is saved

You choose one of two ways in the dashboard, and can change it at any time:

- **Ask me first.** Nothing is saved before you agree.
- **Save it and show me.** Facts, work notes and texts are saved right away, and you can undo it.

In both, you are always asked before OmniMemory reads a file from your computer, replaces something, or
deletes something.

How you are asked depends on the program:

| Your program can show | You see |
|---|---|
| cards in the chat | the fact with buttons to save, correct or reject it |
| dialogs | a question with the same choices |
| neither | a link to <http://localhost:3042/approve> |

**The AI cannot answer for you.** The buttons and dialogs belong to the program around it. An AI can be
misled by a website or a document, so it can only suggest.

If a new fact is close to older ones, you see them too. Choose **Replace** if the older fact is no
longer true, or **Keep both**. Outdated facts are kept in the dashboard, where you can restore them.

Say "Forget that" to delete something. You are asked before it is gone.

### The dashboard

| Section | What it is for |
|---|---|
| Memories | All facts as sentences, sorted by who or what they are about. Correct or delete them |
| Projects | Open tasks, facts, work and documents of each project on one page |
| Documents | Drop files here to add them, read their text, or delete them |
| Activity | What each assistant saved and read. Take back what was saved |
| Settings | Whether you are asked first, which assistants are connected, backup |

With **Try it** at the top, you see what an assistant would find for a question.

**Edit** is for mistakes, such as a typo or a wrong value. The old text is removed and does not become
history.

Switch on **Incognito** when no assistant should see your memories. It applies to all assistants and
windows until you switch it off. New facts can still be suggested.

A work note is approved as a whole, but each part of it can be found by itself. It names the files
that belong to it, without their contents. Tick off open tasks in the dashboard, or let a later note
finish them.

### Documents

Say for example "Save this report in OmniMemory". What is saved depends on where the document is:

| The document is | OmniMemory saves | Shown as |
|---|---|---|
| a file on your computer | the text of the file, which it reads itself | original file |
| in the chat only, and short | the text, as the assistant passes it on | full text, copied by the AI |
| in the chat only, and long | what the assistant finds important | key points only |

An assistant can make mistakes when it copies a text. With **Add original** in the dashboard, you
replace a copy or key points with the file itself. You can also add files there without an
assistant.

OmniMemory reads Markdown, text, PDF, Word, PowerPoint, Excel, CSV and HTML files. Markdown
needs no conversion, and everything else is turned into text with Markdown headings. You do not need
to convert anything yourself.

Only the text is saved, without pictures and layout. Scanned pages have no text and cannot be read.
A document can have up to one million characters, about 500 pages. When the file changes, save it
again: the approval page then offers to replace the older version, which is deleted.

### When assistants use it

You do not have to mention OmniMemory. It tells the assistant to look here before it answers anything
that could depend on you, and to save what lasts. The assistant still decides. If yours forgets, give
it standing instructions. See [docs/instructions](./docs/instructions/README.md) for two templates.

Keep the memory that comes with your assistant on if you like. OmniMemory works alongside it, and is
the one that all your assistants share.

[docs/MCP_SERVER.md](./docs/MCP_SERVER.md) describes the tools an assistant gets.

## How it works

A fact has three parts: an entity, a relationship and a value, such as *User / lives_in / Toronto*.

1. The assistant sends a fact. It is stored in SQLite right away, as a proposal until you approve it.
2. In the background, the search model turns the fact into a vector: 768 numbers that describe
   its meaning.
3. A question is turned into a vector too. The facts with the closest vectors are returned, after
   any fact that contains an exact code from the question.
4. Facts that are too far away are left out, so "how do I boil an egg" returns nothing. If the
   closest ones fit only weakly, the answer says so.
5. Facts that share a name with a result are added as `connected`.
6. Documents are split into passages of up to 900 characters, each with a vector of its own. Up to
   four passages that fit are added to the answer. A long document takes some minutes until all of it
   can be found by meaning.

While the model is downloading, or if it cannot be loaded, OmniMemory searches by keyword and
says so in its answer.

`npm run test:recall` measures this with invented facts and questions. With 2,694 facts stored:

| Questions | Right fact in the top 3 |
|---|---|
| English, mostly reworded | 58 of 60 |
| German | 20 of 20 |
| Chinese | 20 of 20 |
| Question and fact in different languages | 69 of 70 |
| Exact codes | 60 of 60 |
| Parts of work notes | 39 of 40 |
| Broad questions, such as "user preferences" | 30 of 30 |
| Needs two linked facts (among 5 results and 5 connected facts) | 13 of 14 |
| Passages of documents (6 documents in 3 languages) | 25 of 28 |

Of 120 unrelated questions in English, German and Chinese, 117 returned nothing or came with the
note that nothing clearly fits. 4 of 300 right answers got that note too. It does not help with
questions about someone known when the answer was never saved, such as a shoe size: there, other facts
about that person came back without the note in 28 of 30 cases.

When a new fact made an older one outdated, the older one was offered for replacing in 16 of 16
cases, together with about two others that were still true. That is why a person or the assistant
has to choose.

None of the 120 unrelated questions returned a passage of a document.

The sets are small and written for this project, so expect different numbers with your own facts.

## Privacy and security

- Facts, documents, proposals and settings are in `~/.omnimemory`. OmniMemory sends them nowhere. The only
  download is the search model, from Hugging Face.
- OmniMemory only reads a file when you add it or an assistant names it. **If an assistant names it,
  you are always asked before the content is saved.** Until then,
  the assistant learns nothing about the content. Files that look like passwords or keys are refused.
- Facts and passages the assistant recalls become part of your conversation, so the company behind that
  assistant receives them.
- **The database is not encrypted.** Only backup files are. Any program running under your user
  account can read it. Turn on disk encryption, and do not store passwords.
- The approval page only accepts connections from your computer, and refuses requests made by
  other websites.
- What you see in a card or dialog passes through your assistant's program. For a file, that is only its
  name, place and size.
- Approval is a safeguard against unwanted memories, not a lock. An assistant that can run
  commands on your computer could approve its own facts.

### Deleting

When you delete or correct a fact, delete a work note or a document, or reject a proposal, OmniMemory
also removes the text from its database files, not only from the list. The original file of a document
stays where it is. If another program is reading the database at that
moment, this happens shortly after, at the latest when OmniMemory starts again.

These places still have a fact that you deleted:

- **Old copies.** OmniMemory keeps a copy of the database from before an upgrade
  (`omnimemory.db.backup-v…`), and sets a damaged one aside (`omnimemory.db.corrupt.…`). The
  database of version 1.0.0 is still in the program folder. OmniMemory never deletes these by itself. The dashboard lists them with a delete button, and
  `npx -y omnimemory-mcp status` shows them too. Delete them once everything works after an update.
- Backup files that you made with `export`.
- Conversations in which an assistant used the fact, and backups of your computer.

After an update, restart every assistant that uses OmniMemory. A copy that was started before still
deletes the old way.

To remove everything, delete the `~/.omnimemory` folder.

[SECURITY.md](./SECURITY.md) lists what is and is not protected, and how to report a problem.

## Backup

Save all memories in a password-protected file, also while your assistant is running:

```bash
npx -y omnimemory-mcp export ~/Documents/memories.backup
```

The dashboard shows when you last did this, and reminds you when there is no backup or the last one
is older than 30 days.

Restore them on this or another computer:

```bash
npx -y omnimemory-mcp import ~/Documents/memories.backup
```

Importing adds what is missing and changes nothing else. That includes facts you deleted after the
backup. The file is encrypted (AES-256-GCM, with a key made from your password by scrypt).
**Without the password it cannot be opened, and there is no way to reset it.**

## Settings

Set these as environment variables, or in `~/.omnimemory/.env`. Environment variables win.

| Name | Default | Meaning |
|---|---|---|
| `REQUIRE_APPROVAL` | `true` | Whether you are asked first, until you choose it in the setup or the dashboard |
| `SEMANTIC_SEARCH` | `true` | Search by meaning. `false` = keywords only, no model |
| `API_PORT` | `3042` | Port of the approval page |
| `FACT_LIMIT` | `5000` | Most facts to store. `0` = no limit. Documents do not count |
| `OMNIMEMORY_DATA_DIR` | `~/.omnimemory` | Data folder (environment variable only) |

## Good to know

- Several assistants, or several windows of one, can use the same memory at the same time.
- The search model needs about 800 MB of memory while in use. It is stopped after 5 minutes
  without a search, so the first search after a break takes one to two seconds longer.
- Facts are linked by name. When two names look alike, such as "Atlas" and "Project Atlas", the
  approval page asks whether they are the same. You can undo your answer in the dashboard.
- There is no sync between computers.

## Troubleshooting

| Problem | What to do |
|---|---|
| Does it work, and what is connected? | `npx -y omnimemory-mcp check` |
| "Port 3042 is used by another program" | Set `API_PORT` to a free port and restart your assistant |
| The search model does not download | Search works by keyword meanwhile. Run the installation again |
| "Reading PDF files needs Node.js 22" | Install a newer Node.js, then run the installation again |
| "This PDF file has no text" | It is a scan. Run it through a program for text recognition first |
| Nothing in the assistant after setup | Quit it completely and start it again |

## Development

```bash
git clone https://github.com/fkrass/OmniMemory.git
cd OmniMemory
npm install
npm run build
npm run setup              # connects your assistants to this folder
```

```bash
npm run lint
npm run build
npm test -- --run
npm run test:mcp           # MCP protocol, with a temporary database
npm run smoke:dist-views   # built pages
npm run smoke:mvp          # facts survive a restart
npm run test:recall        # recall quality with the real model
npm run api                # approval page and REST API only
npm run build:package      # the npm package, as build/omnimemory-mcp.tgz
npm run smoke:package      # installs, updates and removes that package in a temporary folder
```

```text
src/
  adapters/     Context formats for different models
  api/          Approval page, dashboard, REST API, start file for MCP clients
  cli/          setup, check, status, start, export, import
  config/       Settings
  core/         Vault (save and recall) and knowledge graph
  documents/    Text of files, split into passages
  installer/    The program in the npm package
  mcp/          MCP server
  persistence/  SQLite
  search/       Search model and keyword search
  testing/      Test helpers and recall check
```

[docs/RELEASING.md](./docs/RELEASING.md) describes how to publish a new version.

## License

MIT, see [LICENSE](./LICENSE). The search model is
[EmbeddingGemma 2](https://huggingface.co/onnx-community/embeddinggemma-2-ONNX) by Google
(Apache 2.0). It is downloaded separately and is not part of this repository.
