# Mistral start-here: 2ESDS Stage 1–7 completion

## Repository and objective

- Working repository: https://github.com/saxaravgl-creator/2esds
- Repository is a fork of https://github.com/MyFajr/2esds
- Current default branch: `foundation/phase-1-project-foundation`
- Separate reports repository: https://github.com/saxaravgl-creator/Vloge
- Follow the repository-wide rules in `/AGENTS.md`.

Your assignment is to execute the full Stage 1–7 UI interaction audit and recursive completion task. This is implementation work, not a request to only review, plan, or write recommendations.

## Master context (read first)

Before implementation, read the consolidated project snapshot and its complete source-document inventory:

- Master handoff: https://github.com/saxaravgl-creator/Vloge/blob/coordination/2esds-master-handoff-2026-12-10/2ESDS/MASTER_HANDOFF/2ESDS_MASTER_HANDOFF_2026-12-10.md
- Complete inventory of 236 source documents: https://github.com/saxaravgl-creator/Vloge/blob/coordination/2esds-master-handoff-2026-12-10/2ESDS/MASTER_HANDOFF/2ESDS_SOURCE_DOCUMENT_INVENTORY_2026-12-10.md

The master handoff is a navigation and resume aid. It does not replace the full execution specification, historical reports, accepted ADRs or exact-SHA evidence.

## Mandatory source documents

1. Full execution specification (read the entire document):
   https://github.com/saxaravgl-creator/Vloge/blob/main/2ESDS/EXECUTION_TASKS/2ESDS_STAGE_1_7_FULL_UI_INTERACTION_AUDIT_AND_RECURSIVE_COMPLETION_2026-12-10.md
2. Handoff and current project state (read the entire document and its latest addenda):
   https://github.com/saxaravgl-creator/Vloge/blob/main/2ESDS/HANDOFF/2ESDS_GALLERY_UX_GROK_AUDIT_HANDOFF_2026-12-07.md

Do not replace these specifications with assumptions or a shorter summary. Resolve conflicts by following the newest explicit addendum and record any ambiguity in the report.

## Execution protocol

1. Inspect the repository, current default branch, recent commits, existing stage work, tests and CI before changing code. Do not assume every Stage 1–7 item is missing; verify actual state.
2. **Use the live product continuation baseline, not the repository default branch.** At the 2026-12-10 snapshot, the active product work is `feature/android-gallery-ux` at `179475398da4fa8141d4f8ce69e860f9bc78f1d5`, and PR #28 targets `delivery/android-installable` at `ea672539fa6c3fe5b19bf9bac6d89c7493fc35ca`. The owner fork contains both branches at those same SHAs. Re-fetch upstream and fork refs before creating a branch. If unchanged, create `mistral/stage-1-7-completion` from `feature/android-gallery-ux` (not from `foundation/phase-1-project-foundation`). Open the implementation PR against `delivery/android-installable`, matching PR #28's integration base. If either baseline moved, reconcile the live PR #28 base/head and record the chosen exact SHAs before branching. Never push to the default branch.
3. Build a requirement-to-evidence matrix for every task and UI interaction in the specification.
4. Implement missing behavior and repair defects. For every interactive control, verify its action, state changes, feedback, error handling, keyboard/accessibility behavior and lifecycle cleanup where applicable.
5. Add or update automated tests at the appropriate unit, integration and UI levels. Run the repository's actual quality gates (inspect `package.json` first); report exact commands and outcomes.
6. Test host-specific behavior honestly. Automated DOM tests are not proof of real Obsidian Desktop or Android behavior. If a real host/device is unavailable, record the test as NOT RUN / BLOCKED and give reproducible steps.
7. Continue recursively: defects found during implementation or testing that are in scope must be fixed, tested and added to the matrix. Do not stop at a plan or at the first successful build.
8. Keep changes modular, typed, Android-compatible and consistent with existing architecture and accepted ADRs. Do not broaden scope into the explicitly excluded 32 decorative callouts.
9. Publish detailed reports, matrices, logs, screenshots and other genuine evidence in Vloge under `2ESDS/REPORTS/<stage-or-cycle>/` if write access is available. If not, place them in `docs/audit/<stage-or-cycle>/` in this repository.
10. Open a separate implementation Pull Request from your work branch into `delivery/android-installable` (or the then-current live integration base of PR #28 if it changes). Do not target the default branch merely because it is the default. Keep the PR open for independent review. Never merge it.

## Required deliverables

- Implementation commits on a dedicated branch.
- Complete requirement-to-evidence matrix with PASS / FAIL / NOT RUN / BLOCKED for every requirement.
- UI control inventory: control, expected behavior, actual behavior, test/evidence, status.
- Test report with exact commands, environment, exit codes and relevant output summaries.
- Accessibility and Android compatibility findings.
- Defect log with severity, reproduction, fix commit and regression test.
- Remaining limitations and explicit blockers.
- Final stage-by-stage summary and links to all reports.
- Pull Request with a clear summary and direct links to reports/evidence.

## Completion standard

Do not mark a stage complete merely because code compiles. Completion requires implementation, appropriate regression coverage, actual test evidence, documented manual/host checks, and no silently omitted requirements. Clearly separate verified facts from assumptions and unverified claims.

When the work is ready, open the PR and stop. The repository owner/reviewer will inspect the diff and evidence, request changes if needed, and perform the merge only after approval.
