# Pear / Hypercore Member Quickstart (Test 12 Onboarding Sheet)

**Status:** Test 12 consenting usability sheet for the **Pear / Hypercore** finalist (`Pear 3.8.0` / `Hypercore 11.41.2`). No foundational technology, hosting provider, implementation language, legal structure or member application has been selected.

**Reference:** [Reference Deployment Specification](../../../docs/digital-commonwealth-reference-deployment.md) · [Phase 4 Overview](../README.md)

## What you need before starting

- This one-page sheet.
- A single-use invitation code beginning with `cw-invite:v0:` provided by your sponsor.
- A clean client environment with the verified Pear runtime installed.

## Onboarding steps

1. **Launch the verified application.** Open the Pear test application from your clean client launcher (or run the single `pear` launch command listed on your session card). Wait a few seconds while the local sidecar connects to the surviving bootstrap nodes.
2. **Paste your invitation code.** When prompted for admission, paste the entire `cw-invite:v0:...` line without adding spaces or line breaks. The application verifies the checksum, checks the 2-of-3 co-steward contact bundle signature and enrolls your clean profile.
3. **Back up your identity seed.** Copy the generated recovery seed to an offline note before leaving the setup screen. This seed lets you move your identity to another device without asking an operator for permission.
4. **Publish the verified greeting.** Confirm your member status shows **Verified**, type your short public test greeting with the session identifier and submit it to replicate across the co-steward feeds.
5. **Confirm the encrypted reply.** Open the private correspondence tab, read the encrypted message sent to your test alias and send a short encrypted reply back.

## Common errors and recovery

| Message shown | What it means | What to do |
|---|---|---|
| `CHECKSUM_MISMATCH` or invalid payload | Part of the `cw-invite:v0:...` string was dropped or edited | Recopy the exact single-line invitation code from your sponsor |
| `ERR_NETWORK_TIMEOUT` after changing settings | The background Pear sidecar kept an older bootstrap list | Close the Pear sidecar cleanly, reopen the launcher and retry |
| `INVALID_INVITE_SIGNATURE` | The invitation signature did not match a trusted steward | Stop and ask your sponsor for a newly signed invitation |

## Test 12 observation rule

Complete the steps using only this sheet and your invitation code. If a prompt or step stops your progress for more than **five minutes (300 seconds)**, inform the observer so the exact blocking prompt is recorded anonymously.

**Portable feeds, verified packages and plain-language onboarding from a clean device.**
