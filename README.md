# ClaudeTutor

## Overview

ClaudeTutor is a multi-agent tutoring workflow that turns a course's syllabus, slides and textbooks into a lesson plan, then teaches it one concept at a time. Three Claude agents share the work: one reads the materials and drafts the plan, one teaches, and one answers side questions.

**The problem:** studying with AI chats meant uploading the same files again, explaining where I left off, and juggling several chats so none of them ran out of context.

**The approach:** each course has its own folder with its materials, its plan and a record of what has been covered. Every session starts from those files, so a lesson picks up where the last one stopped and follows what the professor teaches.

It runs locally on a Mac, for one person, and is built on the Claude Agent SDK.

## Agent workflow

ClaudeTutor splits the work of teaching a course across three Claude agents. They share the course's files, and the app controls what each one can do.

```mermaid
flowchart TD
  M[Syllabus, slides, textbook] --> R[Reader]
  R -->|drafts plan| H{You approve}
  H -->|ask for changes| R
  H -->|approved| P[(course.md)]
  P --> T[Teacher]
  T -->|MCP tool calls| A[App checks lesson step]
  A --> G[(progress.md)]
  G --> T
  T --> C[Lesson chat]
  C -->|read only| S[Side chat]
```

| Agent | Model | Job |
|---|---|---|
| Reader | Sonnet 5.6 | Outlines the slides, then drafts the course plan and revises it when asked |
| Teacher | Opus 5.6 | Teaches one concept at a time, asks exam-style questions and marks the answers |
| Side chat | Sonnet 5.6 | Answers questions using the lesson's context, without changing the lesson |

- **Shared memory in files:** `course.md` holds what to teach and `progress.md` holds what has been covered and how the answers went. A new session starts from these files, so nothing has to be uploaded or explained again.
- **MCP tools:** the teacher acts through five custom tools on an in-process MCP server: `show_page`, `ask_question`, `record_answer`, `advance` and `save_summary`.
- **Steps enforced by the app:** each lesson runs as teach, question, feedback, with two questions on the whole lesson at the end. The app checks every progress update against the current step and rejects any that don't fit.
- **Human approval:** a new or changed plan is only a draft until you approve it.
- **Limited access:** agents can read files in the current course's folder and nothing else. They have no shell, web access or file editing.
- **Models matched to jobs:** the stronger model teaches, and a cheaper one handles reading and side questions. Both are set in `settings.json`.

### How it was made

I set the requirements and directed the workflow's design, then tested it on real course materials. Claude Code wrote the code and tests. The [design spec](docs/superpowers/specs/2026-12-23-claude-tutor-design.md) marks which decisions Claude proposed.

## Starting it

Open **ClaudeTutor** from your Dock, Spotlight, or the Applications folder inside your home folder. It opens the page at http://127.0.0.1:4317. Quitting it stops the app. Your progress is saved as you go.

If you move this folder, or the app goes missing, make it again:

```bash
scripts/mac-app/build.sh
```

You can also double-click `start.command`, which does the same in a Terminal window. Closing that window stops the app. If something goes wrong, the app's log is `~/Library/Logs/ClaudeTutor.log`.

The app needs Node.js and Poppler (`brew install poppler`), which lets Claude read PDFs.

## Logging in to Claude

Run this once in a terminal, from this folder:

```bash
node_modules/@anthropic-ai/claude-agent-sdk-darwin-arm64/claude auth login
```

Usage counts toward your Claude plan's limits. The bars at the bottom left show how much of the 5-hour and weekly limits is used. For personal use only: Anthropic doesn't allow apps made for other people to use a Claude plan login.

To pay per use with an API key instead, change `auth` to `"api-key"` in `settings.json` and set `ANTHROPIC_API_KEY` before starting the app.

## Adding a course

1. Click **Add course**, give it a name, and add the syllabus as a PDF or pasted text. Add slides and a textbook as PDFs if you have them.
2. Claude reads everything and drafts a plan. Check the order and topics, change anything, and approve it.
3. Click **Continue** to study.

To add slides later, open the course and click **Course files**. You review the new plan before it replaces the old one, and your progress is kept.

## Studying

Ask to see something in action, such as "show me binary search step by step", and Claude builds an interactive visual in the chat that you can step through.

The app opens on a home page with your courses, where you left off, concepts to review and coming exams. Click **Home** at the top to get back to it.

To go back to a concept you've covered, click it in the course list on the left. You can reread it, have it explained again, or get a new question. Your place in the lesson is kept.

To ask something without affecting the lesson, click **Side chat** at the top of it. Claude Sonnet answers there. It can see your lesson chat, but nothing you ask changes the lesson or your progress.

## Changing the plan

Open the course and click **Edit plan**. Tell Claude what to change, such as "split lesson 2 in two", or edit it yourself. Your lessons keep using the old plan until you click **Approve plan**.

## Your files

Each course is a folder in `courses/`:

| File | What it holds |
|---|---|
| `course.md` | The plan: what needs to be taught |
| `progress.md` | What has been taught, and how your answers went |
| `materials/` | The syllabus, slides and textbook |
| `sessions/` | Saved lesson chats and photos |

You can read these files anytime. The app reads the block at the top of `course.md` and `progress.md` and rewrites the rest. If you edit that block and something is wrong, the app tells you what and leaves the file alone.

## Deleting

- **A course:** click the trash can next to its name in the course list.
- **A file:** open the course, click **Course files**, then **Delete** next to the file. Lessons that used it stay, and so does your progress.

Both go to the Trash. To get a course back, put its folder back from the Trash in Finder. To use a deleted file again, add it like a new one.

## Changing how it works

- `prompts/teacher.md` is how Claude teaches. Changes apply from your next message.
- `prompts/reader.md` is how Claude turns files into a plan, and changes it when you ask.
- `prompts/side.md` is how Claude answers in the side chat.
- `settings.json` sets the models, their effort, and the port. Restart the app after changing it.
