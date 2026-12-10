# AGENTS.md — rules for humans and AI working on 2ESDS

## Purpose

2ESDS is an Obsidian plugin for professional semantic styling of educational notes.  
This repository is a **modular monolith**. Keep boundaries clear.

## Architecture boundaries

- `src/main.ts` — thin entry point only.
- `src/app` — lifecycle and composition root.
- `src/core` — pure types, rules, contracts. **No** Obsidian, DOM, UI or storage imports.
- `src/features` — vertical feature modules (added when a feature is implemented).
- `src/platform/obsidian` — Obsidian API adapters.
- `src/infrastructure` — external implementations (storage, etc.).
- `src/ui` — shared UI only when reused by multiple features.
- `src/styles` — plugin-scoped styles.

Dependency direction: `main → app → features → core`.  
Platform/infrastructure implementations are wired in `app`.

## Hard rules

1. **Do not** implement the 32 decorative user Callouts. They are permanently out of scope.
2. **Do not** use `any`, `@ts-ignore`, `@ts-expect-error` or disable strict TypeScript/ESLint rules without a documented, localised reason.
3. **Do not** import Node.js, Electron or `fs` APIs into code that must run on Android. Keep `isDesktopOnly: false`.
4. **Do not** call `Plugin.loadData` / `Plugin.saveData` from many places — use a single storage adapter when storage appears.
5. **Do not** change files unrelated to the current task.
6. **Do not** push directly to the default branch. Work on feature/task branches and open Pull Requests.
7. **Do not** claim that a command, test or build passed unless it was actually run; include command, environment and result.
8. Register events and DOM handlers only through Obsidian lifecycle helpers (`registerEvent`, `registerDomEvent`, `registerInterval`, …).
9. Never merge your own work or bypass review. The repository owner/reviewer controls merging after independent review.
10. Preserve existing history and branches. Do not force-push, rewrite shared history, delete branches, or change repository settings.
11. Do not claim real Desktop/Android Obsidian runtime verification unless it was actually performed on those hosts. Distinguish automated tests, browser simulations, and real-device smoke tests.
12. Do not invent screenshots, logs, test output, coverage, or audit evidence. Mark unavailable evidence as NOT RUN / BLOCKED and explain why.

## Required Mistral workflow

- Read `docs/AI/MISTRAL_STAGE_1_7_START_HERE.md` first, then read the linked full execution specification and handoff in Vloge.
- Re-fetch the live product PR #28 base/head before branching. At the 2026-12-10 snapshot the active product branch is `feature/android-gallery-ux` (`179475398da4fa8141d4f8ce69e860f9bc78f1d5`) and its integration base is `delivery/android-installable` (`ea672539fa6c3fe5b19bf9bac6d89c7493fc35ca`). The owner fork has both refs at those SHAs. If still current, create `mistral/stage-1-7-completion` from `feature/android-gallery-ux`, not from the default branch.
- Target the implementation PR to `delivery/android-installable`, or whatever live integration base PR #28 targets after re-fetch. Do not target the default branch unless the live product PR integration target has explicitly changed.
- Never commit directly to the default branch.
- Commit coherent, reviewable increments. Keep each stage traceable to requirements and tests.
- Open a Pull Request targeting the live product integration base described above. Do not merge it.
- The PR description must include: scope, changed areas, stage/task mapping, tests actually run with results, known gaps, risk notes, and links to the audit report/evidence.
- Publish detailed reports and evidence to the Vloge repository when write access is available:
  https://github.com/saxaravgl-creator/Vloge
  Suggested location: `2ESDS/REPORTS/<stage-or-cycle>/`.
- If Mistral cannot write to Vloge, commit the reports under `docs/audit/<stage-or-cycle>/` in this repository and link them in the PR. Do not block code delivery solely because the separate report repository is unavailable.
- Continue through all requested stages and recursively address newly discovered in-scope defects until completion criteria are met or a concrete blocker is documented. Do not stop after merely producing a plan.
- At each stage boundary, record completed work, remaining work, test evidence, blockers, and the next action. Do not silently drop unfinished items.
- The independent reviewer will inspect the diff, reports, tests and CI. Make requested corrections in the same PR branch; do not merge until approval.

## Stage 2 pointers

- Stage 2 docs live in `docs/phase-2/` (`WORKLOG.md` is the resumable state; the owner adds the full Stage 2 specification document there).
- The semantic catalog's single executable source of truth is `src/core/semantic-classes/`; `docs/phase-2/semantic-catalog.md` documents it and the tests pin it.
- The note markup format is decided: `docs/architecture/decisions/002-semantic-markup-format.md` (ACCEPTED, Task 32 addendum) and `docs/architecture/decisions/004-semantic-inline-scope.md` (ACCEPTED) fix the inline bracketed span syntax. Extending the grammar beyond ADR-004 requires a new ADR.
- Combination statuses live in the accepted matrix (`docs/phase-2/combination-matrix.md`); 352 pairs remain `UNDECIDED` — never treat `UNDECIDED`, `CONTEXTUAL` or `DISALLOWED` pairs as allowed.
