# Bombarie

A social media planner where every post is a markdown file. You write posts, plan them on a calendar, and Bombarie posts them at the planned time, or reminds you when a platform has no API. Content lives in plain files you can read, edit and keep in git. It runs as one small container with no database.

Built by [Pop-Up City](https://popupcity.net), an urban innovation studio, for its own use, because the existing tools did not fit. It is shared as it is: no support, pull requests welcome.

> **Early software: an update can break your installation.** Bombarie keeps no backward compatibility. A new version may expect your files in another form and does not convert them, and it may then not start. [Make a backup](#backup-and-restore) before every update.

## What it does

- A calendar and a list of everything planned, posted and late, with a live preview per platform.
- Posts to LinkedIn, Instagram, Facebook, Threads and Bluesky through their APIs. Substack and your own website are shown from their RSS feeds; Substack and X posts are reminders: Substack has no posting API, and posting to X through its API is not built.
- A Stats page with the numbers of your channels side by side: followers, views, reach, what was shared, your top posts and where your audience is. See [Statistics](#statistics).
- One post, several channels: a post folder holds one markdown file per channel, so each channel can have its own text and pictures.
- Replies on Threads, Bluesky and LinkedIn after the first `---` in a post. A wait after the separator (`--- +15m`, `+2h`, `+1d`, counted from the part above it) posts that reply later by itself. A LinkedIn reply can be posted by another connected account: `--- joop-linkedin`.
- An ideas inbox you can fill from a bookmarklet or a Telegram bot (send `/planned` to the bot to see what is coming; its reminders for posts you make by hand come with the text and the media), and entities (`[[Name]]`) that become real mentions on LinkedIn, Instagram and Bluesky.
- A story you post by hand on Instagram is linked to its post by comparing the pictures.
- A late post is skipped, never posted late.

## Status per platform

What follows is what has been used live, not what the code claims. Everything else is built and tested with mocks only. This table is about posting; for numbers see [Statistics](#statistics).

| Platform | Used live | Built, not verified |
|---|---|---|
| LinkedIn (person) | text, images, a video, a reply on a post | delete a post or a reply, PDF |
| Instagram | one picture, a carousel | story, Reel, video |
| Threads | text, pictures, a video, a reply | delete (Threads does not allow it) |
| Bluesky | nothing yet | text, links, mentions, pictures, a link card, replies, delete |
| Facebook page | nothing yet | text, pictures |
| Substack | notes as reminders | nothing is posted automatically |
| X | nothing yet | notes as reminders, nothing is posted automatically |
| LinkedIn company page | not supported | |

Each platform needs your own developer app (Meta, LinkedIn, Threads); Bluesky needs only an app password you make in its settings. The setup steps are in the app: open a channel, or add one, and choose Setup guide. LinkedIn replies use the `w_member_social` scope.

## Statistics

Bombarie fetches the numbers itself, once a day (Instagram stories every two hours), and keeps them as CSV files in `data/channels/<channel>/`. History starts where the platform lets it start, so some lines are short at first.

| Source | What you see | How |
|---|---|---|
| Instagram | followers, views (posts and stories), reach, posts, stories, audience by country and city, who tagged you | the channel's connection |
| Facebook page | followers, views, reach, posts, audience, who tagged you | the channel's connection, with the permissions to read insights |
| Threads | followers, views, posts, audience | the channel's connection |
| Bluesky | followers, posts with likes, replies, reposts and quotes (no views) | the channel's connection |
| Substack | followers, views, newsletters, audience by country | you upload the CSV files Substack lets you download |
| Website | where your visitors come from, and the pageviews of each article in your feed | a self-hosted [Umami](https://umami.is) |
| LinkedIn | nothing yet | LinkedIn gives these numbers only to approved apps |

For a website, add a Website channel with its RSS or Atom feed, your Umami address, or both. For the visits you need an API key from Umami (your profile, then Settings, API keys). Umami has no read-only keys, so treat it like your other secrets. Built against Umami 3.5; Umami Cloud uses another address layout and does not work.

Website visits are not added to the totals on Stats. Analytics often count automated visits, and a total would hide them. The pageviews on article cards include them too.

## Run it

You need Docker and an https address in front of it (Meta and LinkedIn only redirect to https, and Instagram and Threads fetch pictures from your public address).

```
curl -O https://raw.githubusercontent.com/popupcity/bombarie/main/docker-compose.yml
docker compose up -d
```

Open the address within 15 minutes. Bombarie asks for a name and a time zone, and makes a passkey on your device: you are the first admin. Admins add everyone else in Settings and send each person an invite link. If nobody has set it up after 15 minutes, setup closes; restart the container to open it again.

Lost every passkey? The container writes a recovery link to its log at start: `docker logs bombarie | grep Recovery`. Open it, pick your name and make a new passkey.

Then use Add channel. The first channel creates `channels/channels.yml`. There is no `.env` to write; Telegram (reminders and ideas by message) is set on the Settings page, and so is your time zone.

Optional environment variables in `docker-compose.yml`:

| Variable | What it is |
|---|---|
| `BOMBARIE_SECRET` | Your own key for encrypting the platform tokens and app keys. Without it Bombarie makes `config/secret.key` the first time. Set it if you want a copy of `config/` to be useless without it. Keep a copy: without the key the tokens cannot be read and you connect your channels again. |
| `BOMBARIE_ROOT` | Content folder. `/data` in Docker, `./data` when you develop. |
| `BOMBARIE_TOKENS`, `BOMBARIE_APPS` | Where the platform tokens and app keys live. `/config/...` in Docker. |

## Your content

Two folders hold everything, and both are mounted by `docker-compose.yml`:

- `data/`: your content. Back this up, or make it a git repository.
- `config/`: platform tokens, app keys and your Umami key (`tokens.json`, `apps.json`). Secrets: never put these in git. The files are encrypted (AES-256-GCM). The key is in `config/secret.key`, so a copy of the whole folder can be read; set `BOMBARIE_SECRET` to keep the key elsewhere.

```
data/
  channels/
    channels.yml                 your channels
    jeroen-linkedin/avatar.jpg   what the app keeps per channel: avatar, feed.json, statistics
  settings.yml                   your time zone
  posts/2026-12-01-launch/
    jeroen-linkedin.md           one file per channel
    jeroen-linkedin.state.json   what the app did: status, remote id, replies
    01.jpg
  ideas/2026-11-25-an-idea/idea.md
  entities/pop-up-city.md        name: Pop-Up City, linkedin: urn:..., instagram: ...
```

A post file:

```
---
date: 2026-12-01T09:00
title: Launch
status: planned
---
Opening today at [[Pop-Up City]].

![](01.jpg)

---

A reply, posted under the post on Threads.

![](02.jpg)
```

Files are standard markdown image lines under the text they belong to: the post or one reply.

`status: planned` makes it due at `date`. Without it the post stays a draft. `manual: true` makes it a reminder only. The `.state.json` file next to a post is written by the app; deleting it makes the app forget that the post was posted.

## Backup and restore

Everything Bombarie knows is in the two folders next to `docker-compose.yml`: `data/` and `config/`. Back them up together, with the app stopped so nothing changes halfway:

```
docker compose stop
sudo tar czf bombarie-$(date +%F-%H%M).tar.gz data config
docker compose start
```

- The backup holds your platform tokens and, in `config/secret.key`, the key that opens them. Keep it as private as a password.
- If you set `BOMBARIE_SECRET`, that key is not in the backup. Keep it somewhere else: without it the tokens cannot be read and you connect your channels again.
- A git repository of `data/` is a good extra history of your content, but it does not cover `config/`.

To restore, put both folders back from the same backup. This keeps the current ones aside under another name:

```
docker compose down
sudo mv data data.old
sudo mv config config.old
sudo tar xzpf bombarie-2026-12-01-0900.tar.gz
docker compose up -d
```

A backup knows only what had been posted when it was made. Posts that went out later are still planned in it. One that is more than an hour overdue is skipped, but one due within the last hour would be posted a second time. Check the calendar of the days since the backup.

## Update

Make a [backup](#backup-and-restore) first, then:

```
docker compose pull && docker compose up -d
```

If the new version does not work, `docker compose logs bombarie` says why. To go back, set the image in `docker-compose.yml` to the version you had (every build is also tagged with its commit, as `ghcr.io/popupcity/bombarie:sha-<commit>`), and restore the backup. Note which one you run before updating:

```
docker inspect "$(docker compose images -q bombarie)" --format '{{index .Config.Labels "org.opencontainers.image.revision"}}'
```

The first seven characters are the commit in the tag.

## Develop

```
pnpm install
pnpm dev          http://localhost:4321, content in ./data
pnpm test         node's test runner
pnpm typecheck
pnpm build
```

`src/` is the core without any framework (types, providers, state, planning). `app/` is the Astro UI. `packages/ui` is the design system, `@popupcity/ui`. Styling is Tailwind classes only. The decisions and their reasons are in `docs/decisions.md`.

## Limits

- One process: the scheduler runs inside the app and checks every minute. If the container is down at the planned time, the post is skipped after an hour.
- Admins and members differ only in who manages the Users page: everyone who can sign in can plan and post on every channel.
- Whoever has both `config/` and `BOMBARIE_SECRET` has your tokens, and Meta and LinkedIn change their APIs. Expect to reconnect a channel now and then.

## Licence

GNU Affero General Public License v3.0, see `LICENSE`. Copyright (c) 2026 Pop-Up City. Contributions are welcome under the terms in `CONTRIBUTING.md`; third-party code is listed in `THIRD-PARTY-NOTICES.md`.
