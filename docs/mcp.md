# MCP server (spec, not built)

Status: proposal, 2026-12-10. Nothing here is implemented.

## Why

Bombarie's content is plain files, so an agent with shell or file access
already has an API: write a folder under `data/posts/`. That covers local
agents. It does not cover hosted agents, which cannot reach the server's
filesystem. An MCP endpoint inside Bombarie gives those agents the same
capabilities without SSH, and works for every MCP client instead of one
vendor's connector format.

Cheaper first step, independent of this spec: an `AGENTS.md` in this repo
documenting the folder convention, frontmatter and draft rule, so file-based
agents need no reverse engineering.

## Shape

- Remote MCP over HTTPS at `/mcp` on the existing Bombarie origin, served by
  the same container. No second process, no database.
- The server is a thin layer over the existing core in `src/`: every tool
  reads or writes the same markdown files the UI uses. A post created over
  MCP is indistinguishable from one created in the UI or by hand.
- Off by default. An admin enables it in Settings.

## Auth

- One bearer token per user, created and revoked in Settings, shown once.
  Stored hashed in `config/`, never in `data/`.
- A token acts as its user: posts it creates carry `by: <user>`, and it can
  only reach channels that user can reach in the UI.
- Two scopes: `draft` (read + create/edit drafts) and `schedule` (also plan
  and unplan). Default `draft`. Scheduling is the consequential act, so it
  is a separate grant, not a parameter.
- Rate limit per token; every write is logged with token name and post path.

## Tools

| Tool | Scope | Does |
|---|---|---|
| `list_channels` | draft | Channels with id, platform, username |
| `list_posts` | draft | Posts in a date range: path, channel, date, status, title |
| `get_post` | draft | One post file: frontmatter, body, media list, state |
| `create_draft` | draft | New post folder + channel file + media, no `status` |
| `update_draft` | draft | Replace body/frontmatter of a draft; refuses planned or posted |
| `schedule_post` | schedule | Set `date` + `status: planned` on a draft |
| `unschedule_post` | schedule | Remove `status`, back to draft |

No delete tool in v1. No tool touches `config/`, tokens or channel setup.

`create_draft` input: `channel`, `title`, `body` (markdown, media referenced
as `![](01.jpg)`), optional `date` (a placeholder while drafting), `media`:
up to 10 files as `{ filename, content_base64 }`, 25 MB total. Base64 only;
the server never fetches URLs an agent supplies. Output: post path and the
file as written, so the agent can show the user exactly what exists.

Idempotency: `create_draft` takes a `client_request_id`; a repeat with the
same id returns the existing post instead of a second folder.

## Rules the server enforces

- Draft by default. `create_draft` cannot set `status: planned`, whatever
  the input says; only `schedule_post` can, and only with the `schedule`
  scope.
- Same validation as the UI: unknown channel, unparseable date, media
  referenced but not uploaded, or a date in the past for scheduling are
  errors with a plain message, not silent fixes.
- Filenames are sanitised to the post folder; no path escapes `data/posts/`.
- A late post is skipped, never posted late. MCP changes nothing there.

## Out of scope

- Posting immediately ("post now"). Scheduling a minute ahead covers it and
  keeps one code path.
- Statistics, entities, ideas inbox, channel connection flows.
- A local stdio server. File access already covers local agents.

## Open questions

- Token UI: per user in Settings, or one admin-managed list?
- Should `schedule` scope also require the post to have been shown to the
  user first? The protocol cannot know; the scope split is the guardrail.
- Media limits per platform (Instagram carousel caps, video size) belong in
  core validation, shared with the UI, not in the MCP layer.
