# Testing strategy

## Levels

| Level               | What is tested                                                                                                    | Tooling                                | Evidence boundary                                                         |
| ------------------- | ----------------------------------------------------------------------------------------------------------------- | -------------------------------------- | ------------------------------------------------------------------------- |
| Unit                | Pure domain rules, feature use cases, schemas, serializers and adapters with controlled inputs                    | Vitest                                 | Proves the tested code paths, not Obsidian host behavior                  |
| Integration         | Library sessions, persistence, backup/restore, ZIP import/export, action-to-use-case and fault-recovery pipelines | Vitest + in-memory fixtures/fakes      | Controlled integration evidence; not a real vault                         |
| DOM / UI contract   | Rendered component contracts, action wiring, navigation state, feedback and accessibility structure               | Vitest harness and DOM-like fixtures   | Synthetic UI evidence; not a real Obsidian interaction                    |
| Host integration    | Plugin load/unload, workspace, vault, real commands/events and UI in a disposable Obsidian profile/vault          | Isolated Obsidian Desktop test harness | Must record exact installed SHA, app version, profile/vault and artifacts |
| Manual device smoke | Android installation, touch behavior, safe-area and lifecycle on a physical device                                | Dedicated disposable test vault/device | Must be separately recorded; CI cannot establish this result              |

## Current automated test inventory — 2026-12-12

The isolated fork delivery candidate at `017b9a3d5759e1dc8dea6d80da7f9fafa33077c9` contains **99 Vitest test files**. Its exact-SHA CI run passed **1,109 tests**.

Coverage is organized across:

- Semantic IDs, combinations, public API and markup parsing.
- Palette/Background schemas, validation, contrast and safe CSS emission.
- Effect provider registry, API/capability compatibility, runtime budgets and fallback.
- Gallery, catalog, navigation, selection and shared UI contracts.
- Action registry/dispatcher, confirmation gates and end-to-end harness wiring.
- Library persistence, migrations, activity history, journal, backup/restore, ZIP import/export, fault recovery and undo/redo.
- Plugin wiring, Android runtime dependency boundaries and teardown idempotency.

Vitest runs in a plain Node environment and includes `tests/**/*.test.ts`. Zero discovered tests are an error: the initial Phase 1 exception `passWithNoTests` has been removed now that a substantive suite exists. Coverage reporting is configured, but a coverage threshold is not currently enforced; do not infer coverage completeness from a passing test count.

## Guidelines

- Keep domain rules and pure functions in `core` (or feature application layers) so they can be tested without Obsidian.
- Prefer small, focused tests that document behavior.
- Integration tests use in-memory or file-system fixtures; never use the owner's real vault, notes, settings or plugin data.
- Exploratory UI/agent actions must be converted into repeatable committed tests.
- A handler-presence test does not prove a complete user journey. Trace visible entry point → capability/input → handler/use case → repository/persistence → authoritative reload → truthful feedback → accessibility.
- Use real trusted input for host UI interaction classes when the active task requires it; synthetic DOM events alone are not equivalent.

## Required host/device verification

The following remain separate from automated CI and are **NOT VERIFIED** until a dedicated evidence record exists:

1. Obsidian Desktop installation in a disposable profile/vault, plugin enable, no console errors and actual user interactions.
2. Disable/unload cleanup, re-enable without duplicate listeners and persistence/reload behavior.
3. Android installation and basic physical-device smoke testing, including touch targets and safe-area behavior.
4. Any claimed real-host performance or rendering measurements.

The owner's normal profile, vault, notes, frontmatter/Properties, Obsidian settings and real plugin data must never be used for testing.

## Exact-SHA rule

- Every CI/Package claim is tied to one immutable commit SHA and real workflow run.
- A green test run applies only to its tested SHA.
- Any source or generated-package change requires fresh CI and Package checks on the final exact HEAD.
- A Package PASS proves the build, inventory, reproducibility, checksums and ZIP structure actually checked by that workflow; it does not prove runtime correctness in Obsidian.
