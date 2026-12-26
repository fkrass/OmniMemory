/**
 * Approval REST API
 * List, approve, and reject pending memory proposals.
 * Also GET/POST /memories for smoke-testing and simple UIs.
 */

import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { factSentence } from '../core/sentence.js';
import type { ApprovalMode, Memory } from '../core/types.js';
import { InvalidInputError, type Vault } from '../core/vault.js';
import { getClients, getStartFile, isConnected } from '../cli/clients.js';
import { MAX_FILE_BYTES } from '../documents/read-file.js';
import { APPROVAL_UI_HTML, DASHBOARD_UI_HTML } from './views/loader.js';

/** Only programs on this computer can connect. */
const HOST = '127.0.0.1';
const LOCAL_NAMES = new Set(['localhost', '127.0.0.1', '[::1]']);
const MAX_BODY_BYTES = 1024 * 1024;
/** How much of a waiting document the approval page shows at first. */
const PREVIEW_LENGTH = 1500;
/** How often to check whether a port used by another process has become free. */
const RETRY_MS = 10_000;
const SERVICE_NAME = 'omnimemory-approval-api';
/** How programs call themselves, and how people do. */
const PROGRAM_NAMES: Array<[RegExp, string]> = [
  [/^claude-code/i, 'Claude Code'],
  [/^claude/i, 'Claude'],
  [/^codex|^chatgpt|^openai/i, 'ChatGPT or Codex'],
  [/^antigravity/i, 'Antigravity'],
  [/^gemini/i, 'Gemini'],
  [/^dashboard$/i, 'You'],
];
const programName = (source: string) =>
  PROGRAM_NAMES.find(([pattern]) => pattern.test(source))?.[1] ?? source;

/** Works from any folder, so the user can copy it from the dashboard. */
const EXPORT_COMMAND = `node "${getStartFile()}" export`;

function readBody(req: IncomingMessage, maxBytes = MAX_BODY_BYTES): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new InvalidInputError(`This is too large (at most ${maxBytes >> 20} MB)`));
        // Drop the rest, but keep the connection so the reply can be sent.
        req.removeAllListeners('data');
        req.resume();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

async function readJson<T>(req: IncomingMessage): Promise<Partial<T>> {
  const raw = (await readBody(req)).toString('utf-8');
  let body: unknown;
  try {
    body = JSON.parse(raw || '{}');
  } catch {
    throw new InvalidInputError('Invalid JSON body');
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new InvalidInputError('The body must be a JSON object');
  }
  return body as Partial<T>;
}

function requireIds(value: unknown, name: string): string[] {
  if (!Array.isArray(value) || !value.every((id) => typeof id === 'string')) {
    throw new InvalidInputError(`${name} must be a list of ids`);
  }
  return value;
}

/**
 * Websites open in the user's browser can send requests to this computer too.
 * Refuse those: the memories are private, and only the user may approve facts.
 */
function isFromAnotherSite(req: IncomingMessage): boolean {
  const host = req.headers.host ?? '';
  // A website can point its own domain at 127.0.0.1, but it cannot fake the Host header.
  if (!LOCAL_NAMES.has(host.replace(/:\d+$/, ''))) return true;
  const origin = req.headers.origin;
  if (origin !== undefined) return origin !== `http://${host}`;
  const site = req.headers['sec-fetch-site'];
  // Following a link to a page is fine.
  if (req.method === 'GET' && req.headers['sec-fetch-mode'] === 'navigate') return false;
  return site === 'cross-site' || site === 'same-site';
}

interface FactBody {
  entity: string;
  relationship: string;
  value: string;
  confidence: number;
  source: string;
}

export function createApprovalApi(vault: Vault): Server {
  return createServer(async (req: IncomingMessage, res: ServerResponse) => {
    const url = req.url ?? '/';
    const method = req.method ?? 'GET';

    const setJson = (status: number, body: object) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    const setHtml = (html: string) => {
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        // No other page may show this one in a frame and trick the user into clicking.
        'Content-Security-Policy': "frame-ancestors 'none'",
        'X-Frame-Options': 'DENY',
      });
      res.end(html);
    };

    if (isFromAnotherSite(req)) {
      setJson(403, { error: 'Requests from other sites are not allowed' });
      return;
    }

    const pathname = url.split('?')[0];
    /** A fact as the pages show it. `key` is the same for names that the user linked. */
    const forPage = (memory: Memory) => ({
      ...memory,
      sentence: factSentence(memory),
      by: programName(memory.source),
      key: vault.keyOf(memory.entity),
    });
    const pathMatch = pathname.match(/^\/proposals(?:\/([^/]+)\/(approve|reject))?\/?$/);
    const memoryMatch = pathname.match(/^\/memories\/([^/]+)\/?$/);
    const memoryDoneMatch = pathname.match(/^\/memories\/([^/]+)\/done\/?$/);
    const noteDeleteMatch = pathname.match(/^\/notes\/([^/]+)\/?$/);
    const memoryRestoreMatch = pathname.match(/^\/memories\/([^/]+)\/restore\/?$/);
    const undoMatch = pathname.match(/^\/undo\/([^/]+)\/?$/);
    const documentMatch = pathname.match(/^\/documents\/([^/]+)(\/text)?\/?$/);
    const pathParts = pathMatch ? (pathMatch[1] ? [pathMatch[1], pathMatch[2]] : []) : null;

    try {
      if (method === 'GET' && (pathname === '/proposals' || pathname === '/proposals/')) {
        const proposals = await vault.getProposalsToReview();
        setJson(200, {
          proposals: proposals.map((p) => ({
            ...p,
            source: p.memory.source,
            by: programName(p.memory.source),
            sentence: factSentence(p.memory),
            similar: p.similar.map((memory) => ({ ...memory, sentence: factSentence(memory) })),
          })),
          notes: vault
            .getNotesToReview()
            .map((proposal) => ({ ...proposal, by: programName(proposal.note.source) })),
          documents: vault.getDocumentsToReview().map(({ text, ...proposal }) => ({
            ...proposal,
            by: programName(proposal.document.source),
            preview: text.slice(0, PREVIEW_LENGTH),
          })),
          deletions: vault
            .getDeletionsToReview()
            .map((proposal) => ({ ...proposal, by: programName(proposal.source) })),
          names: vault.suggestSameNames(),
        });
        return;
      }

      if (method === 'POST' && (pathname === '/proposals' || pathname === '/proposals/')) {
        const body = await readJson<FactBody>(req);
        const result = vault.propose({ ...(body as FactBody), source: body.source ?? 'api' });
        if ('saved' in result) {
          setJson(200, {
            ok: true,
            memoryId: result.saved.id,
            message: 'This fact was already stored',
          });
          return;
        }
        const proposal = result.waiting;
        setJson(201, { ok: true, proposalId: proposal.id, message: 'Proposal created', proposal });
        return;
      }

      if (method === 'POST' && pathParts?.length === 2) {
        const [id, action] = pathParts;
        if (action === 'approve') {
          const body = await readJson<{
            replaces: string[];
            done: string[];
            replace: boolean;
            value: string;
          }>(req);
          if (typeof body.value === 'string') vault.editProposal(id, body.value);
          const replaces = requireIds(body.replaces ?? [], 'replaces');
          const done = requireIds(body.done ?? [], 'done');
          const memory = vault.approve(id, replaces);
          if (memory) {
            setJson(200, { ok: true, message: 'Proposal approved', memoryId: memory.id });
            return;
          }
          const note = vault.approveNote(id, done);
          if (note) {
            setJson(200, { ok: true, message: 'Work note approved', noteId: note.id });
            return;
          }
          const document = vault.approveDocument(id, body.replace === true);
          if (document) {
            setJson(200, { ok: true, message: 'Document approved', documentId: document.id });
            return;
          }
          const deleted = vault.approveDeletion(id);
          if (deleted !== null) {
            setJson(200, { ok: true, message: 'Deleted', deleted });
            return;
          }
        } else if (vault.reject(id)) {
          setJson(200, { ok: true, message: 'Proposal rejected' });
          return;
        }
        setJson(404, { error: 'Proposal not found', id });
        return;
      }

      if (method === 'GET' && (pathname === '/memories' || pathname === '/memories/')) {
        setJson(200, {
          stats: vault.getStats(),
          memories: vault
            .getMemories()
            .filter((memory) => !memory.note)
            .map(forPage),
          notes: vault.getNotes().map((note) => ({
            ...note,
            by: programName(note.source),
            key: vault.keyOf(note.project),
          })),
          documents: vault.getDocuments().map((document) => ({
            ...document,
            by: programName(document.source),
            key: vault.keyOf(document.project),
          })),
          history: vault.getHistory().map(forPage),
          names: vault.getNameLinks(),
          backup: { ...vault.getBackupStatus(), command: EXPORT_COMMAND },
          oldCopies: vault.getOldCopies(),
        });
        return;
      }

      if (method === 'GET' && pathname === '/activity') {
        const activity = vault.getActivity().map((entry) => ({
          ...entry,
          by: programName(entry.source),
        }));
        setJson(200, { activity });
        return;
      }

      if (method === 'POST' && undoMatch) {
        const id = decodeURIComponent(undoMatch[1]);
        if (!vault.undo(id)) {
          setJson(404, { error: 'This is gone already', id });
          return;
        }
        setJson(200, { ok: true, message: 'Undone', id });
        return;
      }

      // What an assistant would find, for the user to try.
      if (method === 'GET' && pathname === '/search') {
        const text = new URL(url, `http://${HOST}`).searchParams.get('q')?.trim() ?? '';
        if (!text) throw new InvalidInputError('q is required');
        const { memories, connected, passages, notice } = await vault.query({ semantic: text });
        setJson(200, {
          memories: memories.map(forPage),
          connected: connected.map(forPage),
          passages,
          notice: notice ?? null,
        });
        return;
      }

      if (method === 'GET' && pathname === '/assistants') {
        const assistants = getClients()
          .map((client) => ({
            name: client.name,
            found: client.found,
            connected: isConnected(client),
          }))
          .filter(({ found, connected }) => found || connected);
        setJson(200, { assistants });
        return;
      }

      if (method === 'POST' && pathname === '/old-copies/delete') {
        const { path = '' } = await readJson<{ path: string }>(req);
        if (!vault.deleteOldCopy(path)) {
          setJson(404, { error: 'There is no such old copy' });
          return;
        }
        setJson(200, { ok: true, message: 'Old copy deleted', path });
        return;
      }

      if (method === 'POST' && (pathname === '/names' || pathname === '/names/')) {
        const body = await readJson<{ name: string; target: string; decision: string }>(req);
        const { name = '', target = '', decision } = body;
        if (decision === 'undo') {
          if (!vault.undoNames(name, target)) {
            setJson(404, { error: 'There is no decision about these names' });
            return;
          }
        } else if (decision === 'same' || decision === 'different') {
          vault.decideNames(name, target, decision === 'same');
        } else {
          throw new InvalidInputError('decision must be same, different or undo');
        }
        setJson(200, { ok: true, name, target, decision });
        return;
      }

      if (method === 'DELETE' && noteDeleteMatch) {
        const id = decodeURIComponent(noteDeleteMatch[1]);
        const note = vault.getNotes().find((other) => other.id === id);
        if (!note) {
          setJson(404, { error: 'Work note not found', id });
          return;
        }
        vault.forget(note.parts.map((part) => part.id));
        setJson(200, { ok: true, message: 'Work note deleted', id });
        return;
      }

      if (method === 'POST' && (pathname === '/documents' || pathname === '/documents/')) {
        const query = new URL(url, `http://${HOST}`).searchParams;
        const bytes = await readBody(req, MAX_FILE_BYTES);
        const document = await vault.addFile(bytes, query.get('name') ?? '', {
          project: query.get('project') ?? undefined,
          replaces: query.get('replaces') ?? undefined,
        });
        setJson(201, { ok: true, message: 'Document stored', documentId: document.id });
        return;
      }

      if (documentMatch) {
        const id = decodeURIComponent(documentMatch[1]);
        if (method === 'GET' && documentMatch[2]) {
          const text = vault.getDocumentText(id);
          if (text !== null) {
            // Never as a page: the text can come from anywhere, and this address can approve facts.
            res.writeHead(200, {
              'Content-Type': 'text/plain; charset=utf-8',
              'X-Content-Type-Options': 'nosniff',
              'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
            });
            res.end(text);
            return;
          }
        } else if (method === 'DELETE' && !documentMatch[2] && vault.deleteDocument(id)) {
          setJson(200, { ok: true, message: 'Document deleted', id });
          return;
        }
        setJson(404, { error: 'Document not found', id });
        return;
      }

      if (method === 'POST' && memoryDoneMatch) {
        const id = decodeURIComponent(memoryDoneMatch[1]);
        if (!vault.finishItem(id)) {
          setJson(404, { error: 'Open item not found', id });
          return;
        }
        setJson(200, { ok: true, message: 'Marked as done', id });
        return;
      }

      if (method === 'POST' && memoryRestoreMatch) {
        const id = decodeURIComponent(memoryRestoreMatch[1]);
        const memory = vault.restore(id);
        if (!memory) {
          setJson(404, { error: 'Memory not found', id });
          return;
        }
        setJson(200, { ok: true, message: 'Memory restored', memoryId: memory.id });
        return;
      }

      if (method === 'GET' && (pathname === '/memory-policy' || pathname === '/memory-policy/')) {
        // Newest first
        const latest = vault
          .getMemories({ entity: 'User', relationship: 'memory_policy' })
          .find((m) => m.value === 'strict' || m.value === 'proactive');

        setJson(200, {
          policy: latest ? latest.value : null,
          memoryId: latest ? latest.id : null,
          timestamp: latest ? latest.timestamp : null,
        });
        return;
      }

      if (method === 'POST' && (pathname === '/memories' || pathname === '/memories/')) {
        const body = await readJson<FactBody>(req);
        const { memory, duplicate } = vault.remember({
          ...(body as FactBody),
          source: body.source ?? 'api',
        });
        setJson(duplicate ? 200 : 201, {
          ok: true,
          memoryId: memory.id,
          message: duplicate ? 'This fact was already stored' : 'Memory stored',
        });
        return;
      }

      if (method === 'PUT' && memoryMatch) {
        const id = decodeURIComponent(memoryMatch[1]);
        const memory = vault.edit(id, (await readJson<FactBody>(req)) as FactBody);
        if (!memory) {
          setJson(404, { error: 'Memory not found', id });
          return;
        }
        setJson(200, { ok: true, message: 'Memory corrected', memory });
        return;
      }

      if (method === 'DELETE' && memoryMatch) {
        const id = decodeURIComponent(memoryMatch[1]);
        if (vault.forget([id]) === 0) {
          setJson(404, { error: 'Memory not found', id });
          return;
        }
        setJson(200, { ok: true, message: 'Memory deleted', id });
        return;
      }

      if (
        method === 'POST' &&
        (pathname === '/memories/delete-related' || pathname === '/memories/delete-related/')
      ) {
        const body = await readJson<{ term: string; field: string }>(req);
        const term = String(body.term ?? '')
          .trim()
          .toLowerCase();
        const field = body.field ?? 'all';
        if (!term) throw new InvalidInputError('term is required');
        if (!['all', 'entity', 'relationship', 'value'].includes(field)) {
          throw new InvalidInputError('field must be entity, relationship, value or all');
        }

        const fields = (field === 'all' ? ['entity', 'relationship', 'value'] : [field]) as Array<
          'entity' | 'relationship' | 'value'
        >;
        // Outdated facts too, because the user wants the information gone.
        const ids = [...vault.getMemories(), ...vault.getHistory()]
          .filter(
            (memory) =>
              fields.some((name) => memory[name].toLowerCase().includes(term)) ||
              (field === 'all' && memory.note?.title.toLowerCase().includes(term))
          )
          .map((memory) => memory.id);

        setJson(200, {
          ok: true,
          deleted: vault.forget(ids),
          term: body.term,
          field,
          // A document is much more than this term, so the user decides about each one.
          documents: field === 'all' ? vault.countDocumentsWith(term) : 0,
        });
        return;
      }

      if (method === 'GET' && (pathname === '/dashboard' || pathname === '/dashboard/')) {
        setHtml(DASHBOARD_UI_HTML);
        return;
      }

      if (
        method === 'GET' &&
        (pathname === '/' || pathname === '/approve' || pathname === '/approve/')
      ) {
        setHtml(APPROVAL_UI_HTML);
        return;
      }

      if (method === 'GET' && pathname === '/health') {
        setJson(200, { status: 'ok', service: SERVICE_NAME, vault: vault.id });
        return;
      }

      if (pathname === '/approval-mode' || pathname === '/approval-mode/') {
        if (method === 'POST') {
          vault.setApprovalMode((await readJson<{ mode: ApprovalMode }>(req)).mode!);
        }
        if (method === 'GET' || method === 'POST') {
          setJson(200, { mode: vault.getApprovalMode() });
          return;
        }
      }

      if (pathname === '/incognito' || pathname === '/incognito/') {
        if (method === 'POST') {
          const body = await readJson<{ enabled: boolean }>(req);
          vault.setIncognito(body.enabled === true);
        }
        if (method === 'GET' || method === 'POST') {
          setJson(200, { incognito: vault.isIncognito() });
          return;
        }
      }

      setJson(404, { error: 'Not found', path: url });
    } catch (err) {
      if (err instanceof InvalidInputError) {
        setJson(400, { error: err.message });
        return;
      }
      const raw = err instanceof Error ? err.message : String(err);
      // Log full error internally, return sanitized message to client
      console.error(`[API] Internal error on ${method} ${pathname}:`, raw);
      // Only expose known safe error messages (e.g. fact limit)
      const safeMessage = raw.includes('Fact limit') ? raw : 'Internal server error';
      setJson(500, { error: safeMessage });
    }
  });
}

export interface ApprovalApi {
  /** Address of the approval page, or null when another program uses the port. */
  approvalUrl(): string | null;
  close(): void;
}

async function isSameVault(port: number, vault: Vault): Promise<boolean> {
  try {
    const response = await fetch(`http://${HOST}:${port}/health`, {
      signal: AbortSignal.timeout(2000),
    });
    const body = (await response.json()) as { service?: string; vault?: string };
    return body.service === SERVICE_NAME && body.vault === vault.id;
  } catch {
    return false;
  }
}

/**
 * Serve the approval page and REST API.
 *
 * When Claude runs two copies of OmniMemory, only one can have the port. The other one keeps
 * working without it: both use the same database, so the page shows the facts of both. If the
 * first copy exits, the second takes over the port.
 */
export function startApprovalApi(vault: Vault, port: number, retryMs = RETRY_MS): ApprovalApi {
  const server = createApprovalApi(vault);
  let state: 'starting' | 'own' | 'shared' | 'blocked' = 'starting';
  let retryTimer: NodeJS.Timeout | undefined;
  let closed = false;

  const listen = () => {
    if (!closed) server.listen(port, HOST);
  };
  server.on('listening', () => {
    state = 'own';
    const actual = (server.address() as AddressInfo).port;
    port = actual;
    console.error(`✅ Approval page: http://localhost:${actual}/approve`);
    console.error(`   Dashboard:     http://localhost:${actual}/dashboard`);
  });
  server.on('error', (err: NodeJS.ErrnoException) => {
    if (err.code !== 'EADDRINUSE') {
      console.error('⚠️  Approval page stopped:', err.message);
      state = 'blocked';
      return;
    }
    void isSameVault(port, vault).then((same) => {
      const next = same ? 'shared' : 'blocked';
      if (next !== state) {
        console.error(
          same
            ? `ℹ️  Another OmniMemory process already serves the approval page on port ${port}.`
            : `⚠️  Port ${port} is used by another program, so the approval page is not available. Set API_PORT to a free port.`
        );
      }
      state = next;
      retryTimer = setTimeout(listen, retryMs);
      retryTimer.unref();
    });
  });
  listen();

  return {
    approvalUrl: () => (state === 'blocked' ? null : `http://localhost:${port}/approve`),
    close: () => {
      closed = true;
      clearTimeout(retryTimer);
      server.close();
      server.closeAllConnections();
    },
  };
}
