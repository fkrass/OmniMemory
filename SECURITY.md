# Security

## Report a problem

Please report security problems privately, not in a public issue:

1. Open the [Security tab](https://github.com/fkrass/OmniMemory/security/advisories/new) of this
   repository and choose **Report a vulnerability**.
2. Describe what can happen and how to reproduce it. Add your system and the version, which
   `npx -y omnimemory-mcp status` shows. Use invented facts, not your own memories.

This is a project by one person, so there is no guaranteed response time. Only the latest version
gets fixes.

## What is protected

- **Access from outside.** The approval page and the REST API only accept connections from your own
  computer, and refuse requests made by websites.
- **What is saved.** You are asked before an assistant saves something, unless you choose to have it saved
  right away with an undo. You are always asked before a file is read, or something is replaced or
  deleted. The question comes from the program around the AI, and the AI cannot answer it. An
  assistant cannot choose the source that is shown for a fact.
- **Files.** An assistant can name a file, but OmniMemory only reads documents, refuses files that look
  like passwords or keys, and tells the assistant nothing about the content before you approve it.
  This cannot be turned off. Files are read in a separate process with limits on time and memory.
- **Deleted facts and documents.** Their text is removed from the database files.
- **Backup files.** They are encrypted with your password (AES-256-GCM, scrypt).
- **Your data stays here.** The only download is the search model, in a fixed version, from
  Hugging Face.

## What is not protected

- **The database is not encrypted.** Any program that runs under your user account can read it, and
  so can anyone with access to your disk. Use disk encryption, and do not store passwords.
- **Programs on your computer can use the API.** There is no login. An assistant that can run
  commands could approve its own facts, change the approval mode or read all memories, also in
  incognito mode.
- **Facts that an assistant recalls** become part of your conversation. The company behind the
  assistant receives them.
- **Recalled facts and documents can contain instructions.** An assistant might follow them. Check what
  you approve, above all when it came from a website or from someone else.
- **Old copies.** Copies of the database from before an upgrade still have facts that you deleted
  later. The dashboard lists them, and you can delete them there.

A report about one of these points is still welcome if you found a way to improve it.
