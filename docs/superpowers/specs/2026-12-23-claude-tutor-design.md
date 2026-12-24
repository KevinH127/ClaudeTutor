# ClaudeTutor: design

Status: approved 2026-12-23. Nothing has been built yet.

Items marked **(call)** were proposed by Claude, not requested by the user. All are open to change.

## Why

Today, studying with Claude means feeding a syllabus, slides and sometimes a textbook into a chat, having it write a lesson plan, then juggling several chats so none of them overflows. This app keeps the materials, the plan and the progress in one folder per course, so any new chat can pick up where the last one stopped.

**Success:** open a course, press Continue, and be taught what the prof covers, without re-uploading or re-explaining anything.

## Goals

- One folder per course, holding its materials, its plan and its progress.
- A plan built from the syllabus and slides, following the prof's order and scope.
- One lesson per session, taught one concept at a time, step by step, with examples.
- One exam-style question after each concept, then two covering the whole lesson.
- Different models for different jobs.

## Not in this version

- Other users, accounts, hosting, or phone use. It runs locally for one person.
- Past exam uploads. Claude writes questions from its own judgment of what an exam would ask.
- Flashcards, schedules, reminders, or grade tracking.
- PowerPoint files. Uploads are PDF only, except that the syllabus can also be pasted as text; slides in other formats are exported to PDF first **(call)**.

## What would make it a failure

- It teaches a whole lecture in one long message.
- It teaches generic material instead of what the prof covers.
- It loses track of what has been taught.
- Keeping it organised takes more effort than the current chats.

## Approaches considered

| | Trade-off |
|---|---|
| **A. Local web app + Claude Agent SDK (chosen by the user)** | Chat, slides and math on one screen; can use the Claude plan login; has to be started before use |
| B. Desktop app + Agent SDK | Own window and icon, but extra packaging work with no gain in teaching |
| C. Local web app + Claude API directly | Most control, but billed per use, and file reading and chat handling must be built |

Teaching inside the Claude app through MCP was also considered. The user chose their own app so that lessons and slides sit together.

## What the user sees

```
┌ Courses ──┬ Lesson 3: Eigenvalues ──┬ Slides ───────┐
│ Linear Alg│ Claude: 3.2 builds on.. │               │
│  ✓ 1–2    │                         │  [slide 12]   │
│  ▶ 3      │ You: why does that...   │               │
│    ✓ 3.1  │                         │               │
│    ▶ 3.2  │ [ type here          ]  │  ◀ 12 / 40 ▶  │
│    ○ 3.3  │ [ Next concept ]        │               │
└───────────┴─────────────────────────┴───────────────┘
```

### Adding a course

1. Name the course and drop in the syllabus, slides, and textbook if there is one.
2. The reader builds the plan, showing progress as it works.
3. The user reviews the plan: rename, reorder, add or remove lessons and concepts, and change which slide PDFs belong to which lesson. The app lists any slide PDF not assigned to a lesson. Teaching starts only after they approve the plan **(call)**.

### Adding slides later (call)

New files can be added at any time. The reader proposes plan changes, and the user approves them. Existing concepts keep their IDs, so progress is never lost. If a lesson already taught gains new material, it appears as new, untaught concepts.

### A lesson

1. Claude lists the lesson's concepts. If earlier concepts are flagged for review, it recaps them briefly first, without extra questions **(call)**.
2. It teaches the current concept only: a step-by-step explanation, then worked examples. The viewer has the lesson's slide PDF open, and the teacher can turn it to the slide it is discussing **(call)**.
3. The user asks as many follow-up questions as they like.
4. When the user is ready, Claude asks **one** exam-style question on that concept, marks the answer, and explains anything that was wrong.
5. The user presses Next concept, or says so in chat. Claude never moves on by itself **(call)**.
6. After the last concept, Claude asks **two** exam-style questions covering the lesson as a whole, one at a time, and marks each.
7. The lesson is marked done, and the next one starts as a fresh chat.

A wrong answer flags the related concept for review but never blocks progress **(call)**. The user can skip a question, which also flags the concept **(call)**. Extra questions are given only if the user asks.

**Stopping midway:** progress is saved at every step, so Continue returns to the same lesson, concept and chat **(call)**. If the old chat cannot be reopened, a new one starts from the saved progress.

## Course folder

```
courses/linear-algebra/
  course.md        what needs to be taught, and where it is
  progress.md      what has been taught, and how it went
  materials/       syllabus.pdf, slides/, textbook/
  sessions/        saved lesson chats
```

Both markdown files hold their data in a structured block at the top, with a readable version below **(call)**. The structured block is the source of truth, and the app regenerates the readable part.

**course.md** holds:
- course details, exam dates and weighting from the syllabus
- lessons in order, with stable IDs
- for each lesson: its whole slide PDF (or PDFs), and the relevant textbook pages if there is a textbook
- for each lesson, its concepts in order, with stable IDs and a one-line goal each
- topics in the syllabus that no uploaded material covers yet

**progress.md** holds:
- the current lesson and concept
- for each concept: not started, in progress, taught, or needs review, with the date
- question results, with a short note on what went wrong
- a short summary of each finished lesson, including explanations that helped

Slides are never split up in the plan: no slide numbers are assigned to lessons or concepts. Only textbooks get page ranges, because a whole textbook is too large to open for each lesson **(call)**. Those ranges use the PDF's page position, not the number printed on the page, because the two often differ.

## Who does what

| Job | Model | Notes |
|---|---|---|
| **Reader**: builds and updates the plan | Sonnet 5.6 | Reads the syllabus and slides in full. For textbooks, reads the table of contents and only the chapters it needs to locate |
| **Teacher**: runs the lesson | Opus 5.6, medium effort | Starts from the plan and progress, then reads the lesson's whole slide PDF, plus its textbook pages when needed. Still teaches one concept at a time |
| **App**: tracks and saves everything | none | Ordinary code |

Models and effort are settings, not fixed in code **(call)**.

### Diagrams

Added after the first trial lesson, at the user's request. The teacher draws real pictures, never text-character ones. It describes state machines, graphs and trees in Graphviz, which lays them out, and draws anything else as SVG. The app shows both as images, so nothing inside a picture can run.

### Photo answers

Added after the first trial lesson, at the user's request. A message can include photos of handwritten work, by choosing, pasting or dropping them in. The app straightens and shrinks them, converts iPhone photos, and keeps them with the lesson. The teacher shows how it read a drawing before marking it.

### The app controls the lesson steps

The app knows which step the lesson is on (teaching, concept question, lesson questions, done) and tells the teacher what to do next. This makes "one concept at a time" and the question counts reliable, instead of depending on Claude remembering them.

The teacher gets a small set of tools, provided by the app through the SDK's in-app MCP support:

- show a slide or textbook page in the viewer
- report that a question was asked, for a given concept or lesson
- record the result of an answer, with a note and the concepts to flag
- save the lesson summary

Only the app writes `course.md` and `progress.md`. It checks each update and rejects any that don't fit the current step.

### Limits on the agents

- They can read only the current course's folder. The app enforces this.
- They have no shell access, web access, or file editing.
- They don't load the user's personal Claude Code settings, plugins or skills.
- Text inside uploaded files is treated as course material, never as instructions.

### Teaching style

The teacher's instructions cover: follow the prof's scope, notation and order; teach one concept, step by step, then show examples; base questions on the concept or lesson just taught, at exam difficulty; say plainly when it goes beyond the course materials or when the materials seem wrong.

These instructions live in an editable file so the user can adjust them **(call)**.

## Technical choices (call)

- TypeScript throughout, on the Node version already installed (24).
- A small local server that runs the Agent SDK, reachable only from this Mac.
- A React page with streamed replies, math rendering, and a PDF viewer.
- No database. Everything lives in the course folders.
- `courses/` is excluded from version control, since it contains copyrighted materials.

Checked against the SDK documentation on 2026-12-23: per-session model and effort, resuming sessions, in-app tools, and reading PDFs. The SDK bundles its own copy of Claude Code. Reading PDFs by page range needs a free tool called poppler, which isn't currently installed.

## Login and cost

The app should use the Claude plan login, and usage counts toward the plan's normal limits. Anthropic's help page says SDK use works this way. Its developer docs describe API key setup and don't address personal apps directly, so this has to be tested.

- **Test it first.** If it fails, use an API key, which is billed per use. Nothing else in the design changes.
- The app shows which login is active, so per-use billing never happens by surprise.
- The app is for personal use only. Anthropic doesn't allow developers to offer Claude login in products for others without approval, so sharing it would require API keys.

## When things go wrong

| Problem | What happens |
|---|---|
| Plan limit reached, or no connection | Clear message; progress is kept; the user can retry |
| A PDF can't be read | The file is named; the rest of the course still works |
| The reader produces an invalid plan | It retries once, then shows the problem. The existing plan is untouched |
| The app closes mid-lesson | Continue resumes from the last saved step |
| A course file is edited by hand and breaks | The app points to the error and doesn't overwrite the file |

Files are written so that a crash can't leave one half-saved.

## Testing

- **Automatic:** lesson steps and question counts, reading and saving course files, keeping progress when a plan changes, and folder limits. These use a stand-in for Claude, so they cost nothing.
- **By hand:** one real course, from upload through a full lesson. The user judges whether the plan matches the course and whether the teaching is good.

## Build order

1. Test the plan login and reading a slide PDF through the SDK.
2. The lesson screen, using one real lecture and a hand-written plan. This tests the teaching early.
3. Adding a course, with the reader and plan review.
4. Adding slides later, error handling, and a double-click launcher.

## Left to the builder

Exact libraries, visual styling, file field names, prompt wording, and how saved chats are stored.
