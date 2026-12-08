# 04 — Threat Model and Architectural Invariants

**Status:** Working Round 3 research specification. Foundation selection remains open.

**Companion documents:** [01 — Philosophical and Technical Foundation](digital-commonwealth-foundation.md) · [02 — Platform and Launch Requirements](digital-commonwealth-platform-requirements.md) · [03 — Round 2 Foundational Technology Assessment](../research/digital-commonwealth-round-2-research.md)

## 1. What has to survive

A member must retain control of their identity when an operator disappears or their membership ends. Two surviving operators must be able to continue serving the community, admit a new member and obtain verifiable software. Previously shared public state must remain available under the replication policy used in the experiment. Private correspondence requires confidentiality even when an intermediary administers the host that carries it.

Record the people, keys, software and services involved in each claim. Three processes under one administrator can demonstrate protocol behavior. Establishing independent administration also requires evidence from separate operators.

## 2. Assets and authority

| Asset | Authority and boundary | Observation to collect |
|---|---|---|
| Member identity and recovery material | The member controls identity keys or a documented recovery arrangement. A membership issuer controls admission. | Same identity verifies on a replacement device. A revoked member can still prove possession. |
| Invitations and scoped grants | A charter-authorized issuer admits members. Each independent service enforces applicable revocations. | An admitted member succeeds, a revoked member is denied and an unrelated permission still works. Record stale authorization windows. |
| Private payload | Sender and intended recipient are endpoints. A relay, replica, backup operator or administrator of an intermediate service is outside that boundary. | Identify where encryption and decryption occur, who holds each key and which routing, size and timing metadata remain visible. |
| Public state and software | Authors authorize updates. Replicas and distributors can disappear or return stale bytes. | A fresh reader verifies provenance and content using independently available trust material. Record freshness assumptions. |
| Operator configuration and institutional continuity | Operators retain separate administrative credentials and can restore service without the founder. | Inventory bootstraps, registries, mirrors, signing authorities, recovery custodians and any single-point-of-failure administrator. |

## 3. Events and limits

Exercise ordinary dependency loss in an isolated lab. Remove the founder, conventional DNS, an upstream bootstrap service and the original software source in separate trials. Record which dependencies were available during installation, initial contact and steady operation. An established connection may survive even when a new member cannot join.

Evaluate an intermediary with its normal operator privileges, a former member using their old credential and an application asking for a resource beyond its grant. Distinguish loss of one device from loss of every recovery factor. Record what member-approved recovery or rotation entails. Revocation can govern future operations. A recipient may retain data already delivered.

The initial trials assume uncompromised member endpoints, functioning local connectivity and at least one surviving copy of data expected to remain available. Global traffic analysis, collusion of all operators and permanent partition require separate evidence. A successful lab trial establishes only the property observed within its trust boundary.

## 4. Acceptable dependencies and decision rule

A dependency can be acceptable if an unrelated operator can obtain the necessary software, keys and configuration, replace it and demonstrate both continued service and fresh onboarding. List the operational cost, recovery steps and any actor whose consent is still needed. Separate optional conveniences from mandatory services, including those contacted only on first run.

Evaluate free licensing across the required runtime, clients, tooling and distribution path as a separate eligibility gate. Record component, version, exact license text and any unresolved terms. The technical score remains independent. Apply the same technical criteria to Urbit as to the other candidates.

Report each observed gap, the smallest existing integration that might close it and the burden of maintaining that integration. An unverified essential property stays open. A higher aggregate score cannot settle an essential failure. Finalist comparison and an architecture decision require separate records.

**The surviving operators and a new member must be able to demonstrate the claim.**
