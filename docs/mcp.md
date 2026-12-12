# MCP server (spec; round 1 built)

Status, 2026-12-10: round 1 is built: the `draft` scope only (`list_channels`, `list_posts`, `get_post`, `create_draft`, `update_draft`, `add_variant`, `delete_draft`) and, since 2026-12-12, the `schedule` scope with `schedule_post` and `unschedule_post`, built server side only: no token has the scope until an admin allows it in Settings, and nothing has been planned through it against a real post yet. Differences from this spec: tokens are made by admins in Settings (the page is admin-only) and act as that admin; the tools return `problems` (the same errors and warnings the editor shows) instead of refusing a draft over them; the server is stateless JSON over POST, so GET answers 405; `list_posts` also returns `unreadable`, the posts the editor lists as errors (for example an unknown `[[Name]]`), because those are not in the list.

## Why

Bombarie's content is plain files, so an agent with shell or file access
already has an API: write a folder under `data/posts/`. That covers local
agents. It does not cover hosted agents, which cannot reach the server's
filesystem. An MCP endpoint inside Bombarie gives those agents the same
capabilities without SSH, in a format clients share instead of one vendor's
connector format.

Cheaper first step, independent of this spec: an `AGENTS.md` in the content
folder (`data/`, which can be its own git repo) documenting the folder
convention, frontmatter and draft rule, so file-based agents need no reverse
engineering. The repo's own `AGENTS.md` is for product developers, not this.

## Shape

- Remote MCP over HTTPS at `/mcp` on the existing Bombarie origin, served by
  the same container. No second process, no database.
- The server is a thin layer over the existing core in `src/`: every tool
  reads or writes the same markdown files the UI uses. A post created over
  MCP is indistinguishable from one created in the UI or by hand.
- Off by default. An admin enables it in Settings.

## Auth

- One bearer token per user, created and revoked in Settings, shown once.
  Stored hashed in `config/`, never in `data/`. Assumption, not verified:
  a static bearer token is enough for claude.ai custom connectors, and other
  hosted clients may require OAuth. Verify against the clients that matter
  before building, and treat OAuth as a possible second step, not a v1
  requirement.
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
| `create_draft` | draft | New post folder + one file per channel + media, no `status` |
| `add_variant` | draft | Add a channel file to an existing draft post |
| `update_draft` | draft | Replace the body, the date, the media or a mix of a draft; refuses planned or posted |
| `delete_draft` | draft | Delete one channel file or a whole draft folder; refuses anything planned, posted or ever planned |
| `schedule_post` | schedule | Set `date` + `status: planned` on a draft, with the checks of the Plan button |
| `unschedule_post` | schedule | Back to draft; refuses anything with a state (posted, posting, failed, reminded) |

The only delete is `delete_draft` (2026-12-12): drafts that were never planned and have no state, a channel file with an optional revision check, or a whole folder; the last file of a post needs the folder. No tool posts or touches `config/`, tokens or channel setup.

`create_draft` input: `channels` (a list of `{ channel, body }`, one variant
file per entry, for example `[{ "channel": "pop-linkedin", "body": "..." }]`), `title`, optional `date` (date and time such as `2026-12-11T09:00`, in the installation's time zone; day-only is refused; the post stays a draft), `media`: up to 10 files as `{ filename, content_base64 }`, 25 MB
total. Base64 only; the server never fetches URLs an agent supplies. Output:
post path and the files as written, so the agent can show the user exactly
what exists. `add_variant` takes a post path, one channel and a body; like
the UI, it does not copy replies from another variant.

Bodies are plain text, not markdown: `**` and `![[` are refused, and
`[[Name]]` is the only link form. Media are referenced as `![](01.jpg)`
lines under the text they belong to. Replies after a `---` separator are
part of the body and agents may write them (`---` starts a reply, `--- <person>-linkedin` names another personal LinkedIn channel as its author, `--- +1h` delays it, and `![](file.jpg)` or `[link](https://...)` lines belong to the part they are under; the tool descriptions say so too). `create_draft`, `update_draft` and `add_variant` all take `media` (base64 files for the post folder); where a picture shows is decided only by the `![](file.jpg)` lines in the body, so a post and its replies can each have their own, and `create_draft` and `add_variant` refuse a name that is already in the folder, while `update_draft` replaces the file (also for other variants that use it), which is how an agent revises slides. A picture the body names but nobody uploaded comes back in `problems`, and so do the platform's own rules (a reply with a picture needs Threads; LinkedIn takes none in a comment); `update_draft` replaces the
whole body, replies included. Typed variants (story, note) are settable per
variant, same as in the UI. `manual: true` may be set with the `draft` scope
(it only means a reminder, never an automatic post) but removing it, which
turns a reminder into an automatic post, needs the `schedule` scope.

Idempotency: `create_draft` takes a `client_request_id`; a repeat with the
same id returns the existing post instead of a second folder. Seen ids live
in `config/mcp-requests.json`, pruned after 30 days. Still no database.

## Rules the server enforces

- Draft by default. `create_draft` cannot set `status: planned`, whatever
  the input says; only `schedule_post` can, and only with the `schedule`
  scope.
- `date` is always a local date and time in the installation's time zone (the same form as the file); `create_draft` and `update_draft` set it on a draft and never plan it.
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

## Agent convention: one story, one post folder

A story that goes out on several channels is one post folder with one
variant per channel, not one folder per channel. Agents must check
`list_posts` for an existing folder for the story before calling
`create_draft`. For another channel, or the same story on another date,
use `add_variant` on the existing folder, then `update_draft` to set that
variant's own date and time. Variants can carry different dates; the
folder name follows the earliest one.

This rule also belongs in the `create_draft` tool description, because
that is where an agent decides. Documentation alone is not enough: an
agent that knows `add_variant` exists can still create a second folder
if nothing at the decision point says not to.

One story is one post folder (2026-12-12): the `create_draft` description says so, and a second `create_draft` whose title shares at least 75% of its words with an existing folder (the shorter title counts) comes back with a `problem` naming that folder and pointing at `add_variant`. It is a hint on word overlap, not a block; a different story with a similar title gets the same hint and the agent can ignore it.

## The schedule scope (2026-12-12)

A token is `draft` unless it carries `schedule: true`. The flag is a separate grant, never a tool parameter: Settings > Agents shows one button per token ("Draft only" / "Can plan") that an admin flips, and a token created later starts as draft only. The server registers `schedule_post` and `unschedule_post` only for a token with the flag, and both refuse again at the function level without it. `schedule_post` takes `folder/channel`, an optional `date` and an optional `revision`; it sets the status `planned` through the same `saveVariant` as the Plan button (past date, empty text, a mention without entity, a text over the limit, a missing picture), so the refusal text is the editor's. A channel that is not connected turns the planned post into a reminder (`manual: true`), never an automatic post. A planned post cannot be edited or deleted through `update_draft` or `delete_draft`; `unschedule_post` is the way back, and it refuses once the post has a state. Removing `manual` with this scope is not built.
