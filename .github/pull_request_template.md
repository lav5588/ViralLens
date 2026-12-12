## Summary

<!-- Briefly explain what this PR changes and why. -->

## Related task

- Task: `task_XX — <task title>`
- Related issue: <!-- Link, if applicable -->

## Changes made

<!-- List the meaningful changes. Keep this focused on the PR's scope. -->

- 
- 

## Dependencies

- [ ] All prerequisite tasks/PRs are merged.
- [ ] This PR does not introduce changes that depend on unmerged work.
- [ ] Any dependency or migration ordering is documented.

## Testing

<!-- Include the exact commands run and their results. Do not check a box for a test you did not run. -->

- [ ] Unit tests
- [ ] Integration tests
- [ ] End-to-end tests (if applicable)
- [ ] TypeScript typecheck
- [ ] Lint
- [ ] Formatting check
- [ ] Production build
- [ ] Manual testing completed (describe below)

**Commands and results:**

```text
# command — PASS/FAIL
```

**Manual test steps / results:**

1. 
2. 

## ViralLens-specific checks

- [ ] All database queries and resource lookups are scoped to the authenticated user.
- [ ] Document/version ownership and relationships are validated server-side.
- [ ] Default retrieval uses only each document's latest successfully processed version.
- [ ] Explicit historical-version retrieval uses only the selected completed version.
- [ ] A version cannot be selected without a document.
- [ ] Failed or processing uploads do not replace the current successful version.
- [ ] Answers are grounded in retrieved evidence; insufficient evidence produces a no-answer response.
- [ ] Every citation maps to a chunk retrieved for this request; unknown source IDs are rejected.
- [ ] Document content is treated as untrusted input (prompt-injection safeguards).
- [ ] Private files remain private; no storage credentials or secrets are exposed.
- [ ] Deletion and cleanup are safe, idempotent, and retryable (if this PR changes deletion).
- [ ] No document contents, credentials, tokens, or sensitive data are written to logs.

<!-- If a check is not relevant to this PR, mark it N/A in the notes rather than claiming it was tested. -->

## Database / API / configuration impact

- [ ] No database migration required.
- [ ] Database migration added and tested.
- [ ] API contract changed; shared schemas/types and consumers updated.
- [ ] New or changed environment variables documented in `.env.example`.
- [ ] Background job behavior changed; retry/idempotency behavior tested.
- [ ] External provider or storage configuration changed.
- [ ] Documentation updated.

**Migration / API / configuration notes:**

<!-- Include migration order, endpoint changes, env vars, compatibility notes, etc. -->

## Screenshots or recordings

<!-- Add screenshots/video for UI changes. Write N/A if not applicable. -->

## Risks and rollback

**Potential risks:**

- 

**Rollback / recovery plan:**

- 

## Known limitations / follow-ups

- None
- <!-- Or list anything intentionally deferred. -->

## Reviewer checklist

- [ ] PR is limited to one task or a clearly related, reviewable change.
- [ ] No unrelated refactors or generated files are included.
- [ ] No secrets, local files, uploaded documents, or debug artifacts are committed.
- [ ] Error handling and edge cases are covered.
- [ ] Tests verify important failure paths, not only the happy path.
- [ ] Documentation is accurate.
- [ ] I have reviewed my own diff before requesting review.
