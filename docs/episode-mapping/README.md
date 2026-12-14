# Episode mapping agent playbook

Start here for each implementation session. The [design](../episode-mapping-implementation-plan.md) defines the intended behavior. [Work cards](tasks.md) split it into testable changes. [Progress](progress.md) records what actually happened. [Verification](verification.md) lists commands, failure cases and release checks. This process does not grant permission to start implementation, change a live account or publish a release.

## Resume in five minutes

1. Read [AGENTS.md](../../AGENTS.md) and the latest section of [HANDOFF.md](../../HANDOFF.md). Follow the current user request and relevant instruction modules. Confirm the requested scope. If the user requested planning or review only, leave implementation pending.
2. From the repository root run the following read-only commands. Check the remote host and repository locally without recording credentials.

```sh
git branch --show-current
git rev-parse HEAD
git remote get-url origin
git status --short --branch
git diff --stat
git diff --cached --stat
node --version
node docs/episode-mapping/status.mjs
```

3. Read the latest checkpoint for the selected card, its prerequisite evidence and just the relevant design section. Inspect working files, staged and unstaged changes, and the individual untracked files. Git diff omits untracked files. Match the checkpoint to the actual code and tests before accepting it. A completed card can be reopened.
4. Confirm who is editing overlapping files. With no other writer, claim the next card **before editing** by appending an active entry. If a previous agent stopped, recover the existing card first. Do not duplicate its work. If an owner is still working, coordinate before taking over.
5. Run the narrowest relevant check from [verification](verification.md). Record the baseline or interruption state. Work through eligible cards while authorized and time permits. No pause for approval is needed between ordinary local tasks within scope.

The helper only reads the two Markdown files. It cannot see outstanding processes, validate tests or establish ownership. If Node is unavailable, scan the last entry per ID manually, prefer unfinished active work, then take the first open card whose dependencies are all verified. A missing entry means pending. A blocked dependency blocks its descendants.

## Baseline and custody

The tracker baseline was developed on top of `0d65a4947630806c77c2511be5e6f27e57895217` in AniBloomHQ/AniBloom. That parent commit lacks the tracker, batch sync and playbook. Use a revision containing this playbook and the runtime modules in M00. Continue in the same workspace across limits to retain any subsequent local edits. If the checkout changed, compare against the previously authorized workspace or a verified backup before recreating missing work. Do not reset, clean, stash, switch branches, stage unrelated work or copy private profile storage to recover.

Local checkpoints survive session limits when the workspace persists. They cannot recover a lost disk or an unrelated checkout. If moving machines is necessary, first obtain the appropriate authorization for a private source backup or commit. Include reviewed new source, tests and docs as well as tracked changes. Exclude caches, credentials, real history, private links and generated logs. Verify that the destination contains the same code and checkpoint before resuming. Follow repository rules for any authorized publication and refresh the root handoff afterward.

## One work cycle

| Point | Action | Evidence to leave immediately |
| --- | --- | --- |
| Claim | Pick one card, state its acceptance test, identify owned files and any overlap. | Active entry with starting revision, relevant existing edits and next command. |
| Reproduce | Add the smallest synthetic case or benchmark. Confirm the expected failure or document existing correct behavior. | Test name, observed versus expected result, path. A failing regression is acceptable mid-card. |
| Change | Make one coherent change. Keep compatibility wrappers while callers migrate. Keep unverified matching rules out of write paths. | Record new files, changed contracts, unresolved decisions and the exact next function or assertion. |
| Check | Run the card's named suites and inspect the changes. Validate errors and negative cases. | Commands, exit/result, failures, remaining checks and what ran against mocks. |
| Close | Check every exit criterion, update relevant docs, inspect untracked files and run the status helper. | Append verified only after passing. If incomplete leave active, or blocked with a specific dependency and unblock action. |

One card can span sessions. Checkpoint after each meaningful substep, before a long command, before a risky boundary and before switching work. For long edits checkpoint roughly every 10–15 minutes even if Codex gives no warning. Keep entries short. If the change grows, name substeps in the active card and finish one at a time. A test result belongs to the code that was tested. If later edits invalidate it, reopen that card and recheck dependents.

## Checkpoint format

Append one complete section to [progress.md](progress.md) per update. Use the actual ID, state, time with zone, short owner label and revision. Use `active`, `blocked`, `verified` or `reopen`. Write the heading first. Use all five lines in order, with “none” where appropriate, then the end marker on its own line. This lets the helper reject interrupted writes even partway through the last field. Leave blank lines between entries only. Do not store a transcript or secrets.

```md
## M02 active
- Context — YYYY-MM-DD HH:MM TZ · owner · branch@revision · baseline changes
- Work — lib/nuvio-batch-plan.js, test/nuvio-batch.test.js · regression added, no fix yet
- Evidence — node --test test/nuvio-batch.test.js · new partial-source test fails as expected, proposes 3 → 1
- Risk — fake services only · no external write · summary precedence still unchecked
- Next — In buildBatchPlan retain explicit unresolved roots before aggregation, then rerun the named test
<!-- end -->
```

This is an example only. For verified entries cite the actual passing checks, card exit evidence and remaining limitations. For blocked entries include the reason, what was attempted, and what will unblock it. Record decisions and rationale in Work. Keep user identifiers, real titles tied to accounts, callback URLs, request bodies, tokens and raw logs out of checkpoints. Do not assume temporary files, terminal session IDs, browser sessions or prior chat history will persist.

## Recovery when a session ends

| Situation | Recovery |
| --- | --- |
| Limit warning or very little time left | Stop expanding scope. Save the smallest coherent edit. Record the last good check, unfinished files, any active command and exact next step. Avoid starting an apply, release or large migration. |
| Hard cutoff before a checkpoint | Treat the log as a lower bound. Compare actual files with the last entry and card. Look for partial patches, new files and unfinished tests. Check running commands and listeners. Run syntax and the narrow test before editing. Record the recovered state even if nothing completed. |
| Truncated log or conflicting entries | Inspect the tail and relevant files. Finish a torn section as active with evidence marked unknown. Preserve prior valid history. Resolve competing claims with the other writer. Never infer verified from a partial entry. |
| Changed branch, revision or dependency | Reconcile user changes, compare affected contracts and reopen invalidated work. An old verified dependent is stale after its prerequisite is reopened. Recheck in dependency order and append new verified entries. |
| Tests interrupted or machine restarted | Recover a running test if possible. If exit status is unknown, rerun the affected suite. A missing result is unverified. A stale PID is not proof of ownership. |
| Setup, preview or callback worker active | Check for ongoing OAuth, batch requests and tracker leases before restart. Preserve the user's state. Use isolated fakes for verification. Follow the local restart procedure in verification.md. |
| A live write might have been sent | Record “outcome unknown” without payloads. Do not replay, undo, force retry, clear a lease or assume success. Use authorized readback and current versions to reconcile. Require a fresh review for changed effects. Work on independent fake-service tests meanwhile. |
| Blocker unrelated to other tasks | Record blocked and continue eligible independent work. If all remaining cards depend on it, report the smallest needed input or approval and the next command. |

## Multiple agents and shared files

Default to one writer. If the user authorizes parallel agents, designate one coordinator to own the progress log, integration and final checks. Assign independent ready cards with disjoint files. Record ownership before edits. Treat tests, shared fixtures and public response shapes as shared files too. Do not run two writers against the planner, tracker, profile handler or the same preview. Agree on the contract first. Contributors return paths, checks, risks and next steps to the coordinator. Recheck combined changes before closing a card. Never declare a concurrently edited file safe by timestamp alone.

## Copyable prompts

**Start or resume authorized implementation**

```text
Implement the local AniBloom episode mapping plan in the existing workspace. Read AGENTS.md, HANDOFF.md and docs/episode-mapping/README.md. Run node docs/episode-mapping/status.mjs and reconcile the log with Git, untracked files and tests. Resume unfinished work first. Follow the cards and verification gates, checkpoint before edits and after each meaningful step, and continue through eligible work. Use synthetic fixtures and fake writes. Preserve user changes and existing account state. No live mutations, commits, pushes or deployment. Report verified work, blockers and the next exact action.
```

**Review without implementation**

```text
Read the AniBloom episode mapping playbook, run its status helper and inspect the latest card against the actual files. Report missing evidence, stale dependencies, possible incorrect writes and the safest next task. Do not change files or accounts.
```
