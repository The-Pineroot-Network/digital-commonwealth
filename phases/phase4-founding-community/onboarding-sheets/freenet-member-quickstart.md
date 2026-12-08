# Freenet Member Quickstart (Test 12 Onboarding Sheet)

**Status:** Test 12 consenting usability sheet for the **Freenet** finalist (`0.2.172`). No foundational technology, hosting provider, implementation language, legal structure or member application has been selected.

**Reference:** [Reference Deployment Specification](../../../docs/digital-commonwealth-reference-deployment.md) · [Phase 4 Overview](../README.md)

## What you need before starting

- This one-page sheet.
- A single-use invitation code beginning with `cw-invite:v0:` provided by your sponsor.
- A blank profile directory prepared for this trial (no existing accounts or passwords required).

## Onboarding steps

1. **Open the local gateway page.** Launch the verified Freenet client provided for this session and open the local web address shown by your test environment (`http://127.0.0.1:...`) in an ordinary browser.
2. **Paste your invitation code.** Select **Join with Invitation** and paste the entire `cw-invite:v0:...` line without spaces or line breaks. The client checks the integrity checksum, verifies the steward signature and loads the surviving operator contact bundle.
3. **Save your recovery key.** When your member keypair is created, write down or store the recovery backup in a safe offline location before continuing. Your cryptographic identity belongs to you even if a server disappears.
4. **Verify your identity and post the public greeting.** Confirm that the status indicator shows **Verified**, open the test greeting space and publish a short test greeting such as `Hello, Commonwealth.` using your session run identifier.
5. **Read and send an encrypted reply.** Open the private test message addressed to your alias, confirm that it decrypts locally and send one encrypted reply back to your test partner.

## Common errors and recovery

| Message shown | What it means | What to do |
|---|---|---|
| `CHECKSUM_MISMATCH` or incomplete code | One or more characters changed while copying | Copy the original `cw-invite:v0:...` line again from start to finish |
| `EXPIRED_INVITATION` or `TOKEN_ALREADY_USED` | The single-use code timed out or was already redeemed | Ask your sponsor for a fresh single-use invitation |
| Peer or gateway timeout | The local Freenet node could not reach a surviving gateway | Check that the local gateway process is running and retry once |

## Test 12 observation rule

Attempt every step using only this sheet and your invitation code. If you remain blocked on a single step for more than **five minutes (300 seconds)**, tell the observer which prompt or term caused the block so it can be recorded without personal details.

**One invitation, one browser interface and no system administration required.**
