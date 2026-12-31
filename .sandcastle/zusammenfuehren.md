# TASK

The PR for ticket #{{NUMMER}} ({{TITEL}}) conflicts with `origin/main`, because another ticket was merged first.

# ENVIRONMENT

- You are alone in a container, on branch `{{SOURCE_BRANCH}}`. Nobody can answer questions: decide, and note the decision in the commit message.
- The ticket is in `/tmp/ticket.md`, its spec in `/tmp/spec.md`. There is no `gh` and no GitHub access. Wherever a skill says to fetch a ticket or spec, read these files.
- PostgreSQL 18 runs in this container. `DATABASE_URL` points to it, and you may create databases. There is no Docker in here; use PostgreSQL 18 wherever the repo sets up a database.
- You have 4 CPUs. Run the test suites one after another: several at once cause timeouts that say nothing about the code.
- Tests that need Docker run only in GitHub's checks, after the push. Read them twice, and give hooks and commands that start or stop containers generous timeouts.
- Chromium for Playwright 1.66.1 is installed. Use that Playwright version.
- Do not push, do not switch branches, and do not touch other branches or worktrees. The script outside pushes and opens the PR.
- The repo is public. Follow the Security section in `AGENTS.md`. Never print or write environment variables that hold credentials. Use invented names only.

# STEPS

1. Run `git merge origin/main`.
2. Resolve each conflict so that the behaviour of both sides stays. Read `git log` to learn what the other side wanted. If both sides added a database migration, never edit or renumber yours: follow the migration section in `README.md` and generate it again. The server skips a migration that is older than the last one it ran.
3. Run `pnpm install`, then make these pass: `{{PRUEFUNGEN}}`
4. Commit the merge.

When it is committed and passes, output <promise>COMPLETE</promise>.
