# Round 3 common acceptance specification

Use the IDs from [03 §18](../research/digital-commonwealth-round-2-research.md#18-round-3-acceptance-testing) and the trust boundaries in [04](../docs/digital-commonwealth-threat-model.md). Document 03 remains the Round 2 baseline. Record Round 3 evidence in [05](../research/digital-commonwealth-round-3-research.md).

## 1. Fixture

Configure founder A and surviving operators B and C with separate state, identities, credentials and configuration. Give clean client D an empty profile. Keep an inventory of the endpoints, keys and initial addresses visible to each role. Identify who actually administers each role. A fourth process with access to A's files does not qualify as a clean client.

Perform an online provisioning phase if needed. Pin versions, preserve verification material and record every outside dependency. In the exercise phase, enforce network boundaries before startup, record routes or equivalent isolation controls and check a forbidden connection. Give D only the contact and trust material a new member would receive. Run a positive control before each removal. Restore a fresh fixture between independent trials or record the exact sequence when one trial depends on another.

## 2. Procedures and required observations

| ID | Procedure | Evidence required for Pass |
|---|---|---|
| 01 Independent deployment | Have two operators deploy compatible nodes from the same public instructions with separate administrative credentials. Exchange a native operation. | Configurations, version and both operator records. Each operator can restart its own node independently. |
| 02 DNS independence | Demonstrate normal native communication first. Deny conventional name resolution and confirm the denial. Repeat with a new session and uncached input. | Denial control and successful verified operation between peers. Disclose static addresses, resolver caches and installation dependencies. |
| 03 Bootstrap independence | Disconnect upstream discovery, start D with empty state and use only locally supplied contacts. Enroll a new member and perform an authorized operation. | Initial state, contact provenance, observed endpoints, issued credential and verified operation. A previously connected node tests a different condition. |
| 04 Founding node failure | Confirm A is serving. Stop A and its founder-only services. Have B and C complete a new operation requiring communication after the stop. | Control before shutdown, proof A is unavailable and verified fresh result from a survivor. Include effects on fresh joins. |
| 05 Portable identity | Enroll on D, export or recover into a replacement profile, sign a fresh challenge and verify it at a surviving operator. | Same identity, independently verified signature and recovery dependencies. Record exposure of the former device and rotation options. |
| 06 Encrypted correspondence | Send a unique disposable payload across a distinct intermediary. Inspect its ordinary operator-visible data, configuration and key custody. Decrypt at the recipient. | Successful recipient read, documented end-to-end mechanism and key lifecycle, intermediary view and metadata. Absence of a plaintext string alone is insufficient. |
| 07 Membership authorization | Issue an invitation, redeem it, perform a member operation, revoke membership and retry at another operator. Reauthenticate the identity separately. | Authenticated success, post-revocation denial, observed propagation time and continuing proof of identity. |
| 08 Application development | An unrelated developer builds and deploys the common fixture using public interfaces. Record native, integrated and custom pieces. | Versioned source, build and installation recipe, exercised application and developer provenance. |
| 09 Scoped permissions | Grant read access to one test resource. Read it, attempt access to a second resource, revoke and retry. Preserve an unrelated grant as a control. | Authorized read, denied out-of-scope and revoked reads plus successful control. Record propagation and cached data. |
| 10 Independent distribution | Disable the original distribution path. From a clean profile obtain, verify and install the fixture from another operator. Try a modified copy as a verification control. | Independent trust root or pretrusted key, verified bytes, rejected modified copy and successful launch. Record how the runtime itself was obtained. |
| 11 Data continuity | Write a unique signed public item and replicate it. Stop the origin, then fetch into a fresh store from a survivor. | Verified author and content, stopped origin, empty reader store and independent replica provenance. Document retention, export and restore limits. |
| 12 Member usability | Observe a consenting nontechnical participant follow the member instructions in a fresh client. Ask them to join, verify their identity and complete the fixture action. | Steps completed, prompts, elapsed time, help required and failure points. Publish anonymized observations with consent. Automation alone cannot establish usability. |

Software freedom is a separate eligibility check. For every indispensable component, record the exact revision, license file, redistribution and modification terms, available source and unresolved dependencies. A component-level review covers only the component inspected.

## 3. Commonwealth Hello fixture

Use disposable Alice and Bob identities. Admit Alice using an invitation, authenticate her, grant the fixture permission to publish to one test resource and publish a signed greeting containing a fresh run identifier. Have Bob verify it through a second node and receive a distinct encrypted payload. Revoke the fixture's grant and attempt a second publication. Separately revoke membership and verify Alice's identity persists. Record the expected and observed result at each step. Label any omitted behavior when exercising a component in isolation.

Compare what an operator must maintain for the same observable behavior on each candidate. A fixture may use native examples and tooling. Record the precise role of external identity, authorization, transport and distribution components.

## 4. Recording results

For each run record the date, repository revision or CI run, candidate version or digest, environment, topology, inputs, isolation control, commands, exit status and observations. Link a rerunnable recipe and sanitized evidence. Keep private keys, tokens, raw user profiles and personal details out of published output.

Use **Pass** for the complete required observation, **Partial** for a demonstrated subset, **Fail** for an observed contradiction in a valid trial and **Untested** when evidence is absent or the fixture failed before the behavior could be exercised. Distinguish harness failures from candidate failures. Record a blocked trial and its reason even if its rating remains Untested.

**Record what a fresh participant can verify after the dependency disappears.**
