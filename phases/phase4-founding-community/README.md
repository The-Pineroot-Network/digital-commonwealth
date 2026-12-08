# Phase 4: Founding community

**Status:** Active Phase 4 reference prototype and Test 12 usability kit for the ratified **Pear / Hypercore** primary foundation and **Urbit** companion bridge (ADR 0001 Accepted, keeping all three finalist profiles testable). **No hosting provider, legal structure or permanent member application has been selected.**

**Companion documents:** [01 — Philosophical and Technical Foundation](../../docs/digital-commonwealth-foundation.md) · [02 — Platform and Launch Requirements](../../docs/digital-commonwealth-platform-requirements.md) · [08 — Reference Deployment Specification](../../docs/digital-commonwealth-reference-deployment.md) · [Next Steps and Roadmap](../../research/digital-commonwealth-next-steps.md) · [Common acceptance specification](../../tests/README.md)

## 1. Purpose and scope

Phase 4 prepares the invitation-only founding cohort workflow defined in [Next Steps §8](../../research/digital-commonwealth-next-steps.md#8-development-and-service-implementation-roadmap), [Document 01 §I](../../docs/digital-commonwealth-foundation.md#i-philosophical-foundation) and [Document 02 §II–§III, §IX](../../docs/digital-commonwealth-platform-requirements.md#ii-one-network-two-experiences). ADR 0001 ratified **Pear / Hypercore** as the primary foundation. Every component in this directory retains all three finalist profiles (**Freenet**, **Pear / Hypercore** and **Urbit**) for comparative regression testing using only the Python 3 standard library and the OpenSSL CLI.

| Artifact | Purpose | Governing requirement |
|---|---|---|
| [`founding_cohort.py`](founding_cohort.py) | Portable `cw-invite:v0:...` invitations, HKDF-SHA256 persona derivation, `DueProcessLedger` and `UsabilityRecord` validation | Document `01` §I · Document `02` §III, §IX · Document `08` §6 |
| [`onboarding-sheets/freenet-member-quickstart.md`](onboarding-sheets/freenet-member-quickstart.md) | One-page nontechnical Test 12 onboarding sheet for Freenet `0.2.172` | Document `08` §6 · Test 12 |
| [`onboarding-sheets/pear-member-quickstart.md`](onboarding-sheets/pear-member-quickstart.md) | One-page nontechnical Test 12 onboarding sheet for Pear `3.8.0` / Hypercore `11.41.2` | Document `08` §6 · Test 12 |
| [`onboarding-sheets/urbit-member-quickstart.md`](onboarding-sheets/urbit-member-quickstart.md) | One-page nontechnical Test 12 onboarding sheet for Urbit (`Vere 4.6` / `Azimuth`) | Document `08` §6 · Test 12 |
| [`test_phase4.py`](test_phase4.py) | `unittest` suite simulating a 5-member cohort, persona unlinkability, dissent protection, due process and Test 12 anonymization | Document `01` §I · Document `02` §III · Document `08` §6 |

## 2. Core mechanisms

### Portable onboarding packets (`OnboardingPacket`)

`OnboardingPacket` encodes a signed contact bundle, a single-use invitation token and a finalist selector (`freenet`, `pear` or `urbit`) as a Base64URL/JSON string prefixed with `cw-invite:v0:` and checked by a trailing checksum. The contact bundle holds the charter public key, issuer key and numeric surviving operator endpoints. Malformed codes, checksum mismatches, tampered signatures, untrusted issuers, expired invitations and replayed single-use tokens raise `OnboardingError` with plain-English nontechnical recovery hints.

### Unlinkable cryptographic personas (`derive_persona`)

Following [Document 02 §III](../../docs/digital-commonwealth-platform-requirements.md#identity-and-membership), `derive_persona` uses domain-separated HKDF-SHA256 derivation (`cw-persona-v0-ed25519` and `cw-persona-v0-x25519`) to generate independent Ed25519 signing and X25519 key-agreement pairs for `persona:civic`, `persona:builder` and `persona:pseudonymous`. Public descriptors expose no master seed or sibling keys, while `prove_ownership` and `verify_persona_ownership` permit voluntary zero-leakage challenge verification of a single chosen persona.

### Due-process charter and dissent protection (`DueProcessLedger`)

`DueProcessLedger` records cohort enrollment and governance proceedings in a hash-chained, Ed25519-signed ledger that enforces [Document 01 §I](../../docs/digital-commonwealth-foundation.md#i-philosophical-foundation) and [Document 02 §IX](../../docs/digital-commonwealth-platform-requirements.md#ix-operating-and-participation-model):

1. Motions grounded in `ideological_disagreement`, `founder_criticism` or related protected dissent categories raise `CharterInvariantViolation` immediately.
2. Conduct-based suspension or revocation requires a signed motion, written notice with an open response window, a recorded member statement (or elapsed window) and an M-of-N independent steward vote before execution.
3. Revoking cohort membership does not destroy the person's standalone cryptographic identity (`verify_member_identity` continues to succeed) and preserves full portable export via `export_member_data`.

### Test 12 usability recorder (`UsabilityRecord`)

`UsabilityRecord` validates consenting participant records under [Document 08 §6](../../docs/digital-commonwealth-reference-deployment.md#6-consenting-member-usability-protocol-test-12). It requires `consent_obtained=True`, rejects forbidden PII keys and string patterns (email addresses, IPv4/IPv6 addresses and user home directory paths) and computes `elapsed_seconds` plus `unassisted_completion`. Observers may intervene only after a block exceeds `300` seconds and must record the blocking prompt.

## 3. Nontechnical onboarding comparison across finalists

| Onboarding step | Freenet (`0.2.172`) | Pear / Hypercore (`3.8.0` / `11.41.2`) | Urbit (`Vere 4.6` / `Azimuth`) |
|---|---|---|---|
| **Entry surface** | Local gateway web address (`http://127.0.0.1:...`) in an ordinary browser | Verified Pear desktop/CLI launcher connecting to surviving bootstrap nodes | Local ship web interface using a prepared pier and one-time login code |
| **Invitation redemption** | Paste `cw-invite:v0:...` in **Join with Invitation** | Paste `cw-invite:v0:...` at admission prompt to load 2-of-3 co-steward bundle | Paste `cw-invite:v0:...` on the onboarding screen to load sponsor and peer addresses |
| **Key and recovery backup** | Export local member key backup offline | Copy portable identity seed offline | Export Urbit keyfile and recovery phrase offline |
| **Test 12 verification actions** | Confirm **Verified** badge, post public greeting and send encrypted reply | Confirm **Verified** badge, publish greeting to replicated feed and send encrypted reply | Confirm ship **Verified** badge, post greeting and send encrypted reply |
| **Primary nontechnical hazard** | Gateway process not running or copy-paste truncation | Warm sidecar retaining an old bootstrap list until restarted | Temporary sponsor unreachability requiring peer retry |

## 4. Running verification

Execute the unit test suite and repository link check from the repository root:

```sh
python3 -B -m unittest discover -s phases/phase4-founding-community -p 'test_*.py'
python3 -B tests/tools/check_markdown_links.py phases/phase4-founding-community/README.md
```

**An open community protects dissenters by rule and keeps every member's identity portable.**
