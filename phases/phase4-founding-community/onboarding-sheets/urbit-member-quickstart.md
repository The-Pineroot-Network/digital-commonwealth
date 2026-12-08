# Urbit Member Quickstart (Test 12 Onboarding Sheet)

**Status:** Test 12 consenting usability sheet for the **Urbit** finalist (`Vere 4.6` / `Azimuth`, retained by explicit exception). No foundational technology, hosting provider, implementation language, legal structure or member application has been selected.

**Reference:** [Reference Deployment Specification](../../../docs/digital-commonwealth-reference-deployment.md) · [Phase 4 Overview](../README.md)

## What you need before starting

- This one-page sheet.
- A single-use invitation code beginning with `cw-invite:v0:` provided by your sponsor.
- A prepared clean client session with the verified ship pier or web login code for this trial.

## Onboarding steps

1. **Open your ship interface.** Start the verified pier session on your clean device and open the local web address shown by the session card in your browser. Sign in with the one-time access code provided for your empty profile.
2. **Redeem your invitation code.** Open the Digital Commonwealth onboarding screen and paste the complete `cw-invite:v0:...` invitation line without line breaks. The client validates the checksum, verifies the steward signature and records the sponsor and surviving peer addresses.
3. **Secure your ship and keyfile backup.** Download or copy your keyfile and recovery phrase to a safe offline location. Keeping your own pier backup lets you move to another host or adopt a new sponsor if needed.
4. **Verify your identity and send the greeting.** Confirm that your ship name and member badge read **Verified**, then post your public test greeting containing the session identifier.
5. **Read and answer the encrypted message.** Open your private message view, verify that the incoming test message from your partner is readable and send one encrypted reply.

## Common errors and recovery

| Message shown | What it means | What to do |
|---|---|---|
| `CHECKSUM_MISMATCH` or missing prefix | The pasted invitation code is incomplete or altered | Copy the full `cw-invite:v0:...` line again without extra spaces |
| `TOKEN_ALREADY_USED` or `EXPIRED_INVITATION` | The invitation was already redeemed or past its time limit | Request a fresh single-use invitation from your sponsor |
| `sponsor unreachable` or delayed peer reply | Your ship cannot reach its current star or peer endpoint | Wait thirty seconds for peer retry or check the surviving address in your contact bundle |

## Test 12 observation rule

Follow this sheet without asking for verbal hints. If you remain stuck on a single prompt or concept for more than **five minutes (300 seconds)**, let the observer note the exact blocking step before continuing.

**Own your ship, keep your backup and verify every peer without relying on a single sponsor.**
