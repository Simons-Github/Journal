# 12 Week Mastery

[![CI](https://github.com/Simons-Github/Journal/actions/workflows/ci.yml/badge.svg)](https://github.com/Simons-Github/Journal/actions/workflows/ci.yml) [![License: MIT](https://img.shields.io/badge/License-MIT-1e4a3e)](LICENSE)

A journal and planner built around the "12-week year": morning and evening journals, tasks, projects, habits, notes and goals in one app.

**Live demo:** [journal.berger-labs.com](https://journal.berger-labs.com). No account needed. Your data stays in the browser until you register to sync it.

<img src="docs/screenshots/today-dark.png" alt="The Today page with journals, habits and tasks" width="100%">

## Features

- Morning, evening and weekly journals with habits, gratitude and a brain dump
- Goals per life area, projects per goal, progress calculated from tasks
- Tasks with inbox, today, next 7 days, priorities and a drag-and-drop calendar
- Habit tracker with streaks and a 30-day chart
- Notes, study notes with review dates and a book list
- Quiz: flashcard decks with active recall (type your answer, then reveal) and spaced repetition with the Anki SM-2 scheduler that RemNote uses by default, including learning steps; cards can be generated through MCP
- Multiple-choice cards in the same decks, with none, one or several correct answers
- Voice input for quiz answers: your browser’s dictation, or Whisper through Groq when you are signed in
- AI tutor in quiz sessions: hints before you reveal a card, explanations after, by text or voice, with replies read aloud in a natural voice on request
- AI assistant that searches your notes and suggests tasks, with Claude (your Anthropic key) or an open model on Groq (your key or the shared one)
- Optional AI course import that turns a PDF, web page or YouTube course into a project with dated tasks
- MCP server: let Claude Code or another agent add and change tasks, projects and goals, or generate flashcards, from chat, without a deploy
- English and German interface

<p>
  <img src="docs/screenshots/morning-entry.png" alt="Morning journal" width="49%">
  <img src="docs/screenshots/tasks.png" alt="Task list" width="49%">
</p>

## Tech stack

| | |
| --- | --- |
| Frontend | React 18, TypeScript, React Router, Vite, plain CSS with light and dark themes |
| Backend | Express, deployed as a single Vercel Function under `/api` |
| Database | PostgreSQL (Neon), Prisma 7 |
| Auth | JWT in an httpOnly cookie, bcrypt, Zod for input validation, hashed personal access tokens for agents |
| AI | Anthropic SDK, Groq (assistant, voice input), optionally Gemini and the YouTube Data API for course import |
| Spaced repetition | Anki SM-2 as in RemNote, in [`src/srs.ts`](src/srs.ts) |
| Agents | MCP over Streamable HTTP (`@modelcontextprotocol/sdk`) |
| Tooling | Vitest, GitHub Actions, Vercel |

## How it works

```
Browser (React)
  ├── localStorage      the whole workspace as one JSON document
  └── /api/*            Express on Vercel
        ├── /auth       register, login, logout, account
        ├── /workspace  load, versioned save, backups, restore
        ├── /ai         assistant, course import, API keys
        ├── /mcp        MCP endpoint for agents (token only)
        └── Prisma  ->  Postgres
```

Every change is written to `localStorage` right away, so the app works offline and without an account. With an account, the workspace is uploaded about a second later together with the version it was based on. If another device saved in the meantime, the server answers with `409` and the app asks which version to keep.

I store the workspace as one JSON document per user (up to 4 MB) instead of separate tables for tasks, notes and habits. That keeps sync, export and import simple, and I don't need a migration for every UI change. The downside is that the server can't query inside the data, and conflicts are resolved for the whole workspace, not per entry. To make mistakes recoverable, the server keeps the last 50 versions and takes a snapshot before imports, restores and conflicts.

AI features run with the user's own API key or, for the assistant and voice input, with the operator's shared Groq key (see below). Users' keys are encrypted with AES-256-GCM and never sent back to the browser. When the assistant reads a course page from a pasted link, the server only connects to public addresses and checks every redirect, so it can't be used to reach internal services (SSRF).

## Quiz and spaced repetition

Decks and cards live in the same workspace document as everything else. Decks can be grouped into subjects (the same ones as on the Study page), and a subject can be linked to a goal or a project. Add cards one by one, paste many (`question :: answer` per line) or let an agent create them through MCP. In a session you see the question, optionally type your answer, reveal the real one and grade yourself: Again, Hard, Good or Easy.

### Archive

Old material can be taken out of rotation without deleting it: archive a single card, a deck or a whole subject (with all its decks). Use the archive icon, the “Archive deck” button, the “Archived” switch of a subject, or drag a deck onto the archive field that appears while dragging. Archived items are not quizzed or counted as due, and the study notes of an archived subject drop out of the review lists. They are listed under “Archive” on the Quiz page; restoring keeps the schedule, so cards that became overdue in the meantime are due right away. Agents can archive decks and subjects with `update_deck` and `update_subject`.

### Multiple choice

Pick "Multiple Choice" under "New card", enter 2 to 8 options and tick the correct ones: none, one or several. An explanation is optional.

In a session the options form one list with a checkbox each, even if only one is correct, so the shape never gives the number away. Their order is shuffled every time the card appears. Tick with the mouse, a finger or the keys `1` to `8`, then press `Enter`; ticking nothing means "none is correct". The list then marks each option as got it, missed or wrong. Only the exact set counts as right. The app highlights Good or Again to match, and you still choose the grade yourself.

Agents create such cards by passing `choices` to `add_cards` and change them with `update_cards` or remove them with `delete_cards`. Pasting many cards at once makes plain flashcards only, and the app does not convert a card from one type to the other.

During a session you can fix a card right there (pencil or `E`) or bookmark it for later (`M`). Bookmarked cards are listed on the Quiz page until you remove the bookmark. Editing a card keeps its schedule.

Answers are formatted with a small Markdown subset so they can be read at a glance: the first paragraph is the key answer and is set large, followed by details as a short list. Supported are paragraphs, `- ` and `1. ` lists, `**bold**` and `` `code` ``; anything else is shown as typed and never turned into HTML.

```
In the **matrix** of the mitochondria.

- Substrate: acetyl-CoA
- Per turn: 3 NADH, 1 FADH₂, 1 GTP
```

Questions and answers can also contain a [Mermaid](https://mermaid.js.org) diagram in a ```` ```mermaid ```` block (flowcharts, sequence, state, class and so on). The library is loaded only when a card needs it and runs in strict mode; images are not drawn, and a diagram with a syntax error shows its source. Pasting several cards at once stays one card per line, so it cannot carry diagrams.

Cards created through MCP have to follow this: key answer first, at most 7 flat list items, no HTML, headings or tables, at most 200 characters for the question and 600 for the answer. Multiple-choice options are single lines of at most 200 characters without duplicates, and their explanation follows the same answer rules. `add_cards` and `update_cards` reject the whole batch and name each broken card, so the agent can fix it in one go.

Scheduling follows RemNote's default scheduler, [Anki SM-2](https://help.remnote.com/en/articles/6026144-the-anki-sm-2-spaced-repetition-algorithm). New cards go through learning steps of 1 and 2 days ("hard" on a brand-new card waits half the first step, "easy" graduates straight to 4 days), then intervals grow by 1.2 (hard), the card's ease (good, starting at 230 %) or ease × 1.3 (easy), plus part of any delay and a little noise. Forgetting a card lowers its ease by 20 points, shows it again after 1 minute, then after 1 and 4 days, and brings it back at a tenth of its old interval. All numbers are RemNote's defaults, read from its scheduler settings. Like in RemNote they can be changed under Settings → Study scheduler (learning and relearning steps, easy interval, starting ease, easy bonus, interval multiplier, overdue bonuses, maximum interval, wait after "again", interval after forgetting), with a preview of how a new card develops and a reset to the defaults. The choice is stored per device; see `SchedulerSettings` in [`src/srs.ts`](src/srs.ts). Steps under a day only run within a session.

### Answering by voice

The answer field grows with your text up to nine lines and then scrolls. You can type or dictate. Without an account the app uses the speech recognition built into the browser. Signed in with a Groq key available (your own or the server’s), it records up to two minutes and has Whisper transcribe the clip, with the question as context so technical terms come out right. The server passes the audio on and does not store it.

Both paths drop filler sounds and understand three spoken commands, without any AI: "new line", "new paragraph" and "bullet point" (in German "neue Zeile", "neuer Absatz" and "Stichpunkt"). The rules are in [`src/dictation.ts`](src/dictation.ts).

### The tutor

Signed in with an AI key available, a session shows a **Tutor** button next to the question. The tutor knows the card you're looking at. Before you reveal it, it gives hints without the answer; afterwards it explains the answer or gives examples, and it can propose changes to the card that are only saved when you accept them. You can type, tap a suggestion or press the microphone. The conversation belongs to that card and isn't stored.

Replies are not read aloud by default. Each reply has a **Listen** button that turns into **Stop** while it plays. If you asked by voice (microphone or dictation), the answer is read aloud right away, like a voice assistant. The voice comes from:

1. **Google Cloud Text-to-Speech** (Chirp 3 HD) if a Google Cloud key is saved. It starts in under a second. The first million characters a month are free; the server counts characters per user and stops at 900,000 (`AI_TTS_FREE_CHARS`), after which a Gemini key or the device voice takes over.
2. **Gemini TTS** with a Gemini key. Natural too, but often a few seconds slower, and the free tier has a small daily quota; after a quota error the app uses the device voice for 15 minutes.
3. **The device's own voice** otherwise, picking the most natural one installed.

With either Google voice the reply text goes to Google. Audio that has already been generated is cached in the tab, so listening again costs nothing. The code is in [`src/components/CardTutor.tsx`](src/components/CardTutor.tsx), [`src/components/speech.ts`](src/components/speech.ts) and [`server/ai/speech.ts`](server/ai/speech.ts).

## The AI assistant and API keys

| You have | Assistant | Voice input |
| --- | --- | --- |
| no key of your own | shared Groq key, if the operator set one | shared Groq key, else browser dictation |
| a Groq key | your Groq key | your Groq key |
| an Anthropic key | Claude | as above (Claude does not transcribe audio) |

The operator can share one Groq key with every signed-in user (`GROQ_API_KEY`). The browser never sees it. The server counts all use of that key and stops before Groq’s free quota is reached; after that the app asks for your own key and voice input falls back to the browser. This limit is a safeguard, not a billing guarantee: only a Groq account on the free plan, without a payment method, can never be charged. The free plan allows few tokens per minute, so with several people at once the assistant may have to wait.

Course import needs an Anthropic key. A natural reading voice for the tutor needs a Google Cloud key with the Cloud Text-to-Speech API enabled, or a Gemini key; both are added under Settings → AI like the others.

## Connect an agent (MCP)

The app has a remote [MCP](https://modelcontextprotocol.io) endpoint, so you can say "add three tasks for tomorrow" in Claude Code and the change shows up in the app, with no commit or deploy in between.

1. Sign in, open Settings → MCP connection and create a token. It is shown once.
2. Pick a way to connect: paste a ready-made prompt into your agent, run the `claude mcp add` command in a terminal, or enter the URL and header by hand in another tool.

```sh
claude mcp add --transport http journal https://journal.berger-labs.com/api/mcp --header "Authorization: Bearer wm_..."
```

The tools cover tasks (list, add, update, complete, delete), projects (list, add, update, archive), goals (list, add, update), subjects that group decks and can belong to a goal or project (list, add, update), flashcard decks (list, add, update, list cards, add and update cards in bulk) and areas (read only). So you can say "make 15 cards on the Krebs cycle" and learn them in the app the same day. Journal entries, habits, notes and account actions are not exposed.

I treated this as write access for a program, so it is deliberately narrow:

- **Same rules as the app.** The endpoint uses the workspace version check, never overwrites with `force` and retries on a conflict. Before every change the server takes a backup labelled "Claude Code: …" that you can restore under Settings → Data.
- **Tokens are limited.** Only a SHA-256 hash is stored. A token can use `/api/mcp` and the workspace API, but it can't create tokens, change the account or use the AI endpoints, which would spend your own API keys. Invalid tokens are rate-limited per address. You can revoke a token at any time.
- **Open tabs catch up.** The app pulls the server state when you switch back to a tab, so an agent's change appears without a conflict dialog.

A local stdio variant of the same tools lives in [`mcp/server.ts`](mcp/server.ts) for testing against `npm run dev`. Details are in [docs/development.md](docs/development.md).

## Running locally

You need Node.js 22.12 or newer.

```sh
npm install
cp .env.example .env     # set JWT_SECRET, e.g. openssl rand -hex 32
npm run db:start         # local Postgres via prisma dev
npx prisma migrate dev
npm run dev              # app on :5180, API on :3001
```

To try the assistant and Whisper locally, add a free `GROQ_API_KEY` to `.env`. For the tutor's natural voice, add `GOOGLE_TTS_API_KEY` (or save a key in the app).

Environment variables, scripts and troubleshooting are in [docs/development.md](docs/development.md), deployment in [docs/deployment.md](docs/deployment.md).

## Tests

`npm test` runs the Vitest suite without a database or network. It covers the date helpers and progress math, the sync rules (409 on stale versions, the size limit, backups) against the real Express app with an in-memory Prisma stand-in, the SSRF checks, the key encryption, the dictation rules, the limits on the shared Groq key, the Groq chat, the text-to-speech requests and their monthly character limit, the read-aloud state, token sign-in and the MCP endpoint (tools over HTTP, scopes, rate limit, backups) and the workspace operations the tools use. CI runs the tests and the production build.

## Limitations

- No password reset by email, since the app doesn't send emails.
- Browser dictation depends on the browser (Firefox has none), and some browsers send the audio to their vendor.
- Google Cloud has no hard spending cap for Text-to-Speech. The app's character limit keeps you inside the free tier, but a budget alert in Google Cloud is a good idea as a second safeguard.
- Switching the language translates the interface, not your entries.
- The MCP endpoint signs in with a personal token, not OAuth, so it works with tools that accept a custom header (Claude Code, Cursor, VS Code) but can't be added as a connector in claude.ai.
- Agents can change tasks, projects and goals only. Notes, journal entries and habits stay out of reach on purpose.
- Not installable as a PWA. On phones it runs in the browser.

## License

MIT. Screenshots show sample data.
