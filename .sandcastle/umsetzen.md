# TASK

Implement ticket #{{NUMMER}}: {{TITEL}}

Only this ticket. Everything it depends on is already on `origin/main`. Other tickets are being built in parallel by other agents: keep changes to shared files small, so that branches merge cleanly.

# ENVIRONMENT

- You are alone in a container, on branch `{{SOURCE_BRANCH}}`. Nobody can answer questions: decide, and note the decision in the PR text.
- The ticket is in `/tmp/ticket.md`, its spec in `/tmp/spec.md`. There is no `gh` and no GitHub access. Wherever a skill says to fetch a ticket or spec, read these files.
- PostgreSQL 18 runs in this container. `DATABASE_URL` points to it, and you may create databases. There is no Docker in here; use PostgreSQL 18 wherever the repo sets up a database.
- You have {{KERNE}} CPUs. Run the test suites one after another: several at once cause timeouts that say nothing about the code.
- {{BROWSERTESTS}}
- Tests that need Docker run only in GitHub's checks, after the push. Read them twice, and give hooks and commands that start or stop containers generous timeouts.
- Chromium for Playwright 1.66.1 is installed. Use that Playwright version.
- Do not push, do not switch branches, and do not touch other branches or worktrees. The script outside pushes and opens the PR.
- The repo is public. Follow the Security section in `AGENTS.md`. Never print or write environment variables that hold credentials. Use invented names only.

# EARLIER WORK

The branch may already hold work from an interrupted run. Continue from it.

<commits>

!`git log origin/main..HEAD --oneline`

</commits>

# STEPS

1. Read the ticket, the spec, `AGENTS.md` and `GLOSSARY.md`. Read the existing code and tests that the ticket touches. The approved prototype is the reference for look, texts and flows.
2. Call the Skill tool with "tdd" before you change behaviour. For UI work, also call it with "frontend-design".
3. Implement every acceptance criterion, each covered by a test at the seams the spec names.
4. Run typecheck and single test files as you go.
5. Before you finish, these must pass: `{{PRUEFUNGEN}}`
6. Commit with Conventional Commits. Leave nothing uncommitted.

When every acceptance criterion is met and committed, output <promise>COMPLETE</promise>. If something is missing, commit what you have, say what is missing, and do not output it.
