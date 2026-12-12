import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { z } from 'zod';
import { McpProblem, addVariantTo, createDraft, deleteDraft, getPost, listChannels, listPosts, schedulePost, unschedulePost, updateDraft } from '../../src/mcp.ts';
import type { McpContext, RequestLog } from '../../src/mcp.ts';
import { findToken, limited, parseTokens } from '../../src/mcp-tokens.ts';
import type { McpToken } from '../../src/mcp-tokens.ts';
import { appsPath, readSetting, writeSetting } from '../../src/secrets.ts';
import { roleOf } from '../../src/users.ts';
import { users } from './auth.ts';
import { content, loadConnections, root, states } from './data.ts';

const KEEP_MS = 30 * 24 * 60 * 60 * 1000;
const hits = new Map<string, number[]>();

export const mcpEnabled = async (): Promise<boolean> => (await readSetting(appsPath(), 'mcpEnabled')) === '1';
export const setMcpEnabled = (on: boolean): Promise<void> => writeSetting(appsPath(), 'mcpEnabled', on ? '1' : null);
export const mcpTokens = async (): Promise<McpToken[]> => parseTokens(await readSetting(appsPath(), 'mcpTokens'));
export const saveMcpTokens = (list: McpToken[]): Promise<void> => writeSetting(appsPath(), 'mcpTokens', list.length > 0 ? JSON.stringify(list) : null);

const requestsPath = (): string => join(dirname(appsPath()), 'mcp-requests.json');

async function readRequests(): Promise<Record<string, { folder: string; at: number }>> {
  if (!existsSync(requestsPath())) return {};
  try {
    return JSON.parse(await readFile(requestsPath(), 'utf8'));
  } catch {
    return {};
  }
}

const requests: RequestLog = {
  async get(id) {
    return (await readRequests())[id]?.folder;
  },
  async set(id, folder) {
    const now = Date.now();
    const kept = Object.fromEntries(Object.entries(await readRequests()).filter(([, entry]) => now - entry.at < KEEP_MS));
    await writeFile(requestsPath(), `${JSON.stringify({ ...kept, [id]: { folder, at: now } }, null, 2)}\n`);
  }
};

const BODY = 'Plain text, no markdown; [[Name]] is the only link form. A line --- starts a reply; "--- <person>-linkedin" lets another personal LinkedIn channel post it and "--- +1h" (+30m, +1d) delays it. A line ![](file.jpg) or [link](https://...) under a part belongs to that part.';

const MEDIA = z.array(z.object({ filename: z.string(), content_base64: z.string() })).max(10).optional().describe('Files for the post folder, base64, 25 MB together. Where a picture appears is decided by a ![](file.jpg) line in the body.');

const text = (value: unknown) => ({ content: [{ type: 'text' as const, text: JSON.stringify(value, null, 2) }] });

function serverFor(token: McpToken): McpServer {
  const ctx: McpContext = { root, store: content, states, user: token.user, requests, schedule: token.schedule === true, connection: async (name) => (await loadConnections())[name] ?? null };
  const run = (tool: string, summary: string, work: () => Promise<unknown> | unknown) => async () => {
    try {
      const result = await work();
      console.log(`mcp ${token.name} ${tool} ${summary}`);
      return text(result);
    } catch (err) {
      const message = err instanceof McpProblem ? err.message : 'something went wrong';
      if (!(err instanceof McpProblem)) console.error(`mcp ${token.name} ${tool}`, err);
      return { isError: true, content: [{ type: 'text' as const, text: message }] };
    }
  };
  const server = new McpServer({ name: 'bombarie', version: '1.0.0' });
  const draftChannel = z.object({ channel: z.string().describe('A channel name from list_channels'), body: z.string().describe(BODY), manual: z.literal(true).optional().describe('Only remind, never post automatically') });
  server.registerTool('list_channels', { description: 'Channels a draft can be made for, with typed variants such as stories.' }, run('list_channels', '', () => listChannels(ctx)));
  server.registerTool(
    'list_posts',
    { description: 'Posts in a date range: path, channel, date, status, title.', inputSchema: { from: z.string().optional().describe('First day, 2026-12-01'), to: z.string().optional().describe('Last day, 2026-12-31') } },
    (input) => run('list_posts', `${input.from ?? ''}..${input.to ?? ''}`, () => listPosts(ctx, input))()
  );
  server.registerTool(
    'get_post',
    { description: 'One post folder, or one channel file as folder/channel: the file as written, its status and its revision.', inputSchema: { path: z.string() } },
    (input) => run('get_post', input.path, () => getPost(ctx, input))()
  );
  server.registerTool(
    'create_draft',
    {
      description: 'Create a draft post: one file per channel, each with its own body. It is never planned; a person plans it in Bombarie. One story is one post folder: for another channel or another date of the same story, use add_variant on the existing folder and update_draft to set its date, not a second create_draft.',
      inputSchema: {
        title: z.string(),
        channels: z.array(draftChannel).min(1).max(8),
        date: z.string().optional().describe('Date and time in the installation time zone, 2026-12-11T09:00. The post stays a draft; a person plans it in Bombarie.'),
        media: MEDIA,
        client_request_id: z.string().optional().describe('Repeat the same id to get the same post back instead of a second one')
      }
    },
    (input) => run('create_draft', input.title, () => createDraft(ctx, input))()
  );
  server.registerTool(
    'update_draft',
    { description: 'Change the body, the date, the media or a mix of one channel file of a draft. A media file with a name already in the post folder replaces it (also for other variants that use it). Refuses planned or posted posts, and never plans.', inputSchema: { path: z.string().describe('folder/channel'), body: z.string().optional().describe(BODY), date: z.string().optional().describe('Date and time in the installation time zone, 2026-12-11T09:00'), media: MEDIA, revision: z.string().optional().describe('The revision you read; refused if the post changed since'), manual: z.literal(true).optional() } },
    (input) => run('update_draft', input.path, () => updateDraft(ctx, input))()
  );
  server.registerTool(
    'add_variant',
    { description: 'Add a channel file to an existing draft post. Replies of other variants are not copied.', inputSchema: { path: z.string().describe('The post folder'), channel: z.string(), body: z.string().describe(BODY), media: MEDIA, manual: z.literal(true).optional() } },
    (input) => run('add_variant', `${input.path} ${input.channel}`, () => addVariantTo(ctx, input))()
  );
  server.registerTool(
    'delete_draft',
    { description: 'Delete a draft: one channel file as folder/channel, or the whole post folder. Refuses anything planned, posted or ever planned.', inputSchema: { path: z.string().describe('folder or folder/channel'), revision: z.string().optional().describe('For a channel file: the revision you read; refused if it changed since') } },
    (input) => run('delete_draft', input.path, () => deleteDraft(ctx, input))()
  );
  if (token.schedule) {
    server.registerTool(
      'schedule_post',
      { description: 'Plan one channel file of a draft: sets the date (or keeps the one it has) and status planned, with the same checks as the Plan button. A channel that is not connected makes it a reminder, never an automatic post.', inputSchema: { path: z.string().describe('folder/channel'), date: z.string().optional().describe('Date and time in the installation time zone, 2026-12-11T09:00'), revision: z.string().optional().describe('The revision you read; refused if the post changed since') } },
      (input) => run('schedule_post', input.path, () => schedulePost(ctx, input))()
    );
    server.registerTool(
      'unschedule_post',
      { description: 'Take a planned channel file back to a draft. Refuses anything that was posted or is being posted.', inputSchema: { path: z.string().describe('folder/channel'), revision: z.string().optional().describe('The revision you read; refused if the post changed since') } },
      (input) => run('unschedule_post', input.path, () => unschedulePost(ctx, input))()
    );
  }
  return server;
}

export async function handleMcp(request: Request): Promise<Response> {
  if (!(await mcpEnabled())) return new Response('Not found', { status: 404 });
  const token = findToken(await mcpTokens(), request.headers.get('authorization'));
  if (!token || !roleOf(await users(), token.user)) return new Response('Unauthorized', { status: 401, headers: { 'www-authenticate': 'Bearer' } });
  if (limited(hits, token.id, Date.now())) return new Response('Too many requests', { status: 429, headers: { 'retry-after': '60' } });
  if (request.method !== 'POST') return new Response('Method not allowed', { status: 405, headers: { allow: 'POST' } });
  const server = serverFor(token);
  const transport = new WebStandardStreamableHTTPServerTransport({ enableJsonResponse: true });
  await server.connect(transport);
  return transport.handleRequest(request);
}
