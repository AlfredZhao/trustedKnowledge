# trustedKnowledge Development Guide

## Project Structure

- `frontend/`: React + Vite frontend.
- `backend/`: FastAPI backend.
- `scripts/`: service start, stop, and status scripts.
- `logs/`: frontend and backend runtime logs.

## Common Commands

- Start all services: `scripts/start-all.sh`
- Check service status: `scripts/status.sh`
- Stop all services: `scripts/stop-all.sh`
- Start frontend only: `scripts/start-frontend.sh`
- Start backend only: `scripts/start-backend.sh`
- Verify frontend build: `cd frontend && npm run build`

## Development Rules

- Preserve the existing UI style, component structure, and Tailwind patterns.
- Keep edits scoped to the requested behavior; avoid unrelated refactors.
- After frontend changes, run `cd frontend && npm run build` when feasible.
- For important feature changes, bug fixes, or project-rule updates, update `CHANGELOG.md` under `## 本次版本更新`. **Before every changelog edit, first inspect the file header for an existing `[Unreleased]` section. If `[Unreleased]` exists, add the entry only to its matching `Added`, `Changed`, or `Fixed` subsection. Never add a new entry to an already released version. If `[Unreleased]` is absent, create it above the latest released version before adding the entry.**
- For bug fixes with meaningful regression risk, add or update an entry in `docs/regression-notes.md` with the symptom, trigger, root cause, safe pattern, and guardrail test.
- For frontend layout, navigation, display count, pagination, or pure presentation behavior changes, update `docs/frontend-overview.md` in the same change.
- For every UI-affecting change (including navigation, filters, pagination, theme, loading states, dialogs, and reusable controls), preserve the existing interaction pattern across related modules and verify desktop/mobile plus applicable light/dark, normal/loading/empty/dialog states. Core navigation and actions must remain reachable without clipping or overflow.
- For user-scoped modules, default filters and `清空筛选条件` behavior should return to the current user's default visible scope unless the requirement explicitly says otherwise. Do not silently change a module to a global cross-user default.
- Do not change API fields, database structure, or authentication behavior unless explicitly requested.
- For every Oracle SQL execution, pass only bind names that occur in that statement's SQL text. In update workflows, keep row-lock/read, update, count, and vector-query parameter dictionaries separate; never reuse business-field binds for a preceding `SELECT ... FOR UPDATE` query. Add a regression test when changing dynamic SQL bindings.
- For every application-owned Oracle schema change, add a new ordered migration under `scripts/database/oracle/migrations`, update `install.sql` and `verify.sql`, and test both a repeated install and an upgrade from the previous shape. Do not add new repository runtime DDL without synchronizing the installer.
- Do not delete user data, logs, or existing business code unless explicitly requested.
- If a service command fails because of sandbox or port permissions, report the exact command and error before changing process state.
- Do not start, stop, restart, or infer the real runtime status of frontend/backend services. When service restarts are needed, tell the user the exact command(s) to run and let the user operate them.
- If a change requires service restart, config reload, cache clear, schema migration, or other manual post-change action, state that explicitly in the final response with the exact command(s) and the reason they are needed.

## Notes for Codex

- Read the relevant files before making code changes.
- Prefer `rg` for searching project code.
- Work with any existing user changes instead of reverting them.
