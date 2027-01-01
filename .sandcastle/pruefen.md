# TASK

Review and finish the work on ticket #{{NUMMER}}: {{TITEL}}. Another agent wrote it.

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

# STEPS

1. Call the Skill tool with "code-review", with `origin/main` as the fixed point, `/tmp/spec.md` and `/tmp/ticket.md` as the spec, and `AGENTS.md` and `GLOSSARY.md` as the standards.
2. Check yourself that each acceptance criterion holds, and that a test would fail without it.
3. Look for what earlier reviews missed. Trace each in the code: a request fails or only its answer is lost; the app restarts or the page reloads with unsaved input; a list fails to load that another page needs; someone lacks the right or has left; an older version of the app is still open.
4. Fix the real problems and commit the fixes. Do not add anything the ticket does not ask for.
5. These must pass: `{{PRUEFUNGEN}}`
6. Call the Skill tool with "pr", and write the PR text in German to `/tmp/pr.md`. Say plainly what is open, what you decided, and what a human should try out. Leave out `Closes #{{NUMMER}}` and the "Generated with Claude Code" line: the script adds both.

When all of this is done and committed, output <promise>COMPLETE</promise>. If a criterion is not met and you cannot fix it, say why, and do not output it.
