# ClaudeTutor

A private study app that runs on this Mac. It teaches your courses one concept at a time, using Claude.

To go back to a concept you've covered, click it in the course list on the left. You can reread it, have it explained again, or get a new question. Your place in the lesson is kept.

## Starting it

Double-click `start.command`. It opens the app in your browser at http://127.0.0.1:4317. Keep the Terminal window open while you study; closing it stops the app. Your progress is saved as you go.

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

To add slides later, open the course and click **Add materials**. You review the new plan before it replaces the old one, and your progress is kept.

## Your files

Each course is a folder in `courses/`:

| File | What it holds |
|---|---|
| `course.md` | The plan: what needs to be taught |
| `progress.md` | What has been taught, and how your answers went |
| `materials/` | The syllabus, slides and textbook |
| `sessions/` | Saved lesson chats and photos |

You can read these files anytime. The app reads the block at the top of `course.md` and `progress.md` and rewrites the rest. If you edit that block and something is wrong, the app tells you what and leaves the file alone.

To remove a course, move its folder to the Trash.

## Changing how it works

- `prompts/teacher.md` is how Claude teaches. Changes apply from your next message.
- `prompts/reader.md` is how Claude turns files into a plan.
- `settings.json` sets the models, their effort, and the port. Restart the app after changing it.
