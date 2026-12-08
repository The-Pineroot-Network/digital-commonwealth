# Digital Commonwealth — Platform and Launch Requirements

**Companion to:** [Philosophical and Technical Foundation](digital-commonwealth-foundation.md)  
**Status:** Revised working requirements — platform research and architecture selection. No member-facing application is committed to the initial launch.

## I. Purpose

The commonwealth is an invitation-only, independent indie hacker network founded upon the principles established in its philosophical and technical foundation. It is both a community for ordinary users and an open platform for people who wish to build, extend, host and improve the network.

Decentralized federation and encryption are the technical means by which the commonwealth protects individual liberty and institutional independence. Its members should be able to communicate, create, publish and cooperate without surrendering unnecessary control of their identities, data or infrastructure.

The founding organization shall identify, adopt, integrate or, where necessary, build the smallest useful foundation and invite others to build upon it. It shall not attempt to reproduce an entire commercial internet ecosystem itself.

The immediate question is whether a suitable decentralized, distributed, federated and encrypted application platform already exists. The commonwealth is an institution and community first; creating a new protocol or network is not an objective in itself. Existing free software should be reused when it can satisfy the founding doctrine. All member-facing applications, including email and chat, are deferred until the platform decision has been made.

**The organization builds the foundation. The community builds the ecosystem.**

## II. One Network, Two Experiences

### Member experience

- Invitation-based enrollment and a shared, federated digital identity.
- Eventually, a simple portal or equivalent entry point for accessing services and discovering community applications.
- Ordinary internet accessibility without requiring technical expertise or special networking software for routine use.
- Understandable security defaults and control over personal data; private correspondence when appropriate applications become available.
- Optional pseudonymous and anonymity-oriented access where supported.

### Builder experience

- Public source code, technical documentation, interoperability specifications and development tooling.
- A straightforward path to develop, test, publish and operate applications using the commonwealth's shared capabilities.
- Independently operated nodes and services that can participate in the federation without surrendering administrative control.
- The ability to contribute computing capacity, storage, bandwidth, software or entirely new services.

These are two experiences of the same network, not separate classes of membership. An ordinary member can become a tinkerer, developer or service operator without abandoning their identity or creating a new institutional affiliation. Elevated technical privileges require appropriate authorization, not merely membership.

## III. Foundational Platform Requirements

### Identity and membership

- Federated, cryptographically verifiable identities and pseudonymous membership.
- Invitation-based admission; no mandatory legal name, telephone number or external corporate account unless an explicitly justified requirement arises.
- Passwordless authentication where practical, support for multiple devices, key rotation, revocation and secure recovery.
- Portable identities and data; migration between compatible operators without unnecessary disruption.
- Separation of identity, membership credentials, application authorization and administrative authority.
- Separate personas where needed to reduce unwanted correlation between activities.
- Membership may be revoked under the charter without necessarily destroying a person's independent cryptographic identity.

### Federation and interoperability

- Every core service must be designed for federation or interoperability between autonomous operators; specific federation mechanisms will vary by service.
- Members may join the federation as service operators without hosting every core service or receiving access to other operators' infrastructure.
- Shared, openly documented protocols and compatibility tests; no mandatory dependence on a single operator, central registry or proprietary platform in the target architecture.
- Explicit, revocable trust relationships and independent administration; federation does not imply universal trust.
- Provider-independent deployment, portable data and tested migration and recovery.
- The federation should ultimately continue operating even if the founding node ceases to exist.

### Encryption and privacy

- End-to-end encryption by default wherever applicable, with user-controlled keys and independently verifiable clients.
- Encrypted application storage, protected transport and minimal metadata collection.
- Clear distinctions between public content, member-restricted content and end-to-end encrypted private content.
- No silent downgrade of confidentiality across federation, applications or gateways.
- Compartmentalization of operator privileges and application permissions; a compromised node must not automatically compromise the entire network.
- Optional anonymity and censorship-resistant access, with explicit threat models and limitations.

Federation, decentralization and encryption are complementary, not interchangeable. Federated systems can leak metadata, encrypted content can be unavailable, and decentralized systems can still depend on central identity or discovery services. These dependencies must be identified and reduced rather than hidden behind terminology.

## IV. First Objective: Identify the Foundation

Before selecting applications, hosting infrastructure or deployment topology, determine whether existing technology can provide the commonwealth's foundational capabilities.

### A. Adopt an existing platform

Use an existing open-source platform if it provides sufficiently mature identity, federation, encryption, application extensibility and independent operation. The commonwealth would establish its own membership, governance and community on that foundation rather than recreate the underlying system.

### B. Compose existing technologies

If no single platform satisfies the requirements, integrate existing interoperable protocols, libraries and systems into a minimal common substrate. Write only the adapters, tooling or shared components that are genuinely missing. Avoid introducing a mandatory central broker as the price of integration.

### C. Build a new platform

Develop a new foundation only if the evaluation demonstrates that existing options cannot meet essential requirements and that the organization can realistically maintain, secure and evolve the missing technology. Prefer established cryptographic primitives and reviewed implementations; do not invent cryptography for its own sake.

**Working preference: adopt first, compose where necessary, build only where justified.** This is a research policy, not a decision that a suitable platform already exists.

### Evaluation criteria

| Capability | What must be investigated |
|---|---|
| Identity | Portable, cryptographically verifiable identities; membership independent of identity; multi-device access, recovery and revocation |
| Federation | Autonomous operators can interoperate, establish trust and disconnect without surrendering control; no indispensable founding node |
| Decentralization | Identify central dependencies in discovery, identity, routing, governance and software distribution; test alternatives |
| Encryption | Client-side and end-to-end protection where applicable, user-controlled keys, secure key lifecycle and documented trust boundaries |
| Distribution | Independent nodes can contribute resources or host applications; replication and availability are explicit design questions |
| Anonymity | Optional pseudonymity, metadata protection and alternative access paths, with stated threat models |
| Extensibility | Independently developed applications, open interfaces, scoped authorization and permission revocation |
| Interoperability | Documented protocols, open formats and the ability to migrate data and identities across compatible implementations |
| Usability | Ordinary members can participate without becoming system administrators; developers have a practical onboarding path |
| Software freedom | Open-source implementation, verifiable builds and freedom to operate, modify and redistribute compatible software |
| Sustainability | Protocol maturity, independent implementations, security history, maintenance effort, operational cost and resource requirements |

Evaluate actual implementations and demonstrate the essential properties in a small, reproducible proof of concept. A project describing itself as decentralized, encrypted or federated is not evidence that it meets the requirements. Compare trade-offs, dependencies and security limitations explicitly.

## V. Initial Scope and Deliverables

The immediate work is research and validation, not the launch of a service provider. No email, chat, storage, publishing or other end-user application is a prerequisite for selecting the foundation.

| Deliverable | Purpose |
|---|---|
| Requirements and threat model | Define essential security, privacy, availability and trust properties |
| Existing-platform survey | Compare mature and experimental systems against the evaluation criteria |
| Architecture decision record | Document the evidence supporting adoption, composition or new development |
| Minimal proof of concept | Demonstrate identity, federation, encryption and a minimal extensibility path between independent operators |
| Public project materials | Charter, research notes, source code, documentation and participation instructions |
| Reproducible development tooling | Public tests, builds and deployment procedures as required to validate the foundation |

After the foundation is chosen, the initial community deployment may add invitation-based enrollment, a public website, onboarding tooling, a member/developer portal or equivalent entry point, and application discovery. Their precise form and sequence depend on what the selected platform already provides. Public CI/CD means public source, workflows and appropriate build results, not public production credentials, private member data or sensitive operational state. Untrusted contributions must not execute with production privileges.

The founding organization should provide as little first-party application functionality as necessary. A proof-of-concept application may demonstrate the platform without becoming a permanent member service. Members can later prioritize, build or independently operate applications according to demand.

## VI. Shared Application Capabilities

The commonwealth should expose openly documented, versioned interfaces that independent applications can build upon. These are functional contracts, not a decision to implement eight centralized services or invent new protocols.

| Capability | Application use |
|---|---|
| Identity API | Authenticate members and verify federated identities |
| Authorization API | Request narrowly scoped, revocable permissions |
| Storage API | Store and retrieve encrypted application data |
| Communications API | Send authorized messages and notifications |
| Publishing API | Publish content and feeds |
| Federation API | Discover and communicate with compatible independent services |
| Event API | Respond to authorized events |
| Application discovery | Discover, authorize and install community applications |

Identity, authorization, federation and cryptographic functionality are foundational research requirements. The remaining capabilities are prospective extension points, not commitments to implement separate APIs or services before the platform decision. An existing platform may expose them through different interfaces or protocols. A developer must not be required to consume every interface to participate.

Applications should be independently deployable, isolated, permission-controlled, revocable and able to support data export. Users must explicitly approve access to sensitive data. Application discovery may be distributed; inclusion in a directory is not blanket endorsement, and the founding organization should not become the sole gatekeeper for compatible applications.

## VII. Community Application Ecosystem

The following are deferred application candidates, not an approved launch backlog or a promise to operate any of them. Their priority, ownership and implementation will be determined after the foundation is selected. Members and independent operators may develop, deploy and federate them as demand arises.

| Application area | Desired capability |
|---|---|
| Internal and external mail | Encrypted asynchronous correspondence between federated identities; optional gateway for conventional internet email |
| Real-time communications | Channel-based community chat, encrypted direct and group messages, voice, video, screen sharing and file sharing |
| Public knowledge archives | Explicitly public, searchable, indexable chat channels with clear posting and archival expectations |
| File storage | Encrypted personal and shared storage, portable data and authorized cross-operator sharing |
| Publishing and social networking | Federated profiles, websites, blogs, posts, feeds, follows, replies and independent public expression |
| Software development | Distributed Git repositories, code review, issue tracking, builds, packages and collaborative development |
| Private networking | Peer connectivity, private resource access and distributed infrastructure participation, if a concrete need emerges |
| Other extensions | Traditional forums, collaborative office suites, password managers, calendars, contacts, traditional search, AI assistants, games, media services and other applications |

Public archives are an opt-in property of a channel, not the default for private conversations. Members must know before posting whether their content will be public, externally indexed or potentially retained by third parties. Private correspondence and restricted conversations must not be repurposed for public archives or AI training without explicit authorization.

A general-purpose password manager, traditional forum, office suite, calendar or search engine need not be operated by the founding organization. None is excluded from the broader ecosystem. Secure identity and key recovery are foundational requirements, distinct from general password storage.

Git remains useful for the project's public development workflow; a member-facing Git hosting service is not a prerequisite.

### Deferred correspondence research

Preserve the earlier dual-mail concept for later consideration: an internal, end-to-end encrypted mail-style service for federated identities and a gateway for conventional internet email. A single interface could expose both with clear confidentiality indicators, separate addressing where appropriate and no silent downgrade of internal protected correspondence. External email is not universally end-to-end encrypted, and gateways may process plaintext or metadata.

Research reference (not a selection): I2P's Mail.i2p service, accessed through SusiMail, illustrates internal and external correspondence through a gateway. It is not evidence that the service provides end-to-end encryption or guaranteed anonymity. See [I2P Mail documentation](https://www.i2p.net/en/docs/applications/i2p-mail/). No mail service is required at this stage.

## VIII. Network Research and Accessibility

Routine member access should remain simple. The network should also support alternative access methods, decentralized discovery, stronger anonymity and resistance to disruption as its architecture develops.

Research questions include metadata protection, cryptographic addressing, peer-to-peer connectivity, distributed content storage, censorship-resistant publishing, identity portability and safe interoperability between public and private networks.

User-named research candidates (Urbit, I2P, Nym, IPFS, Freenet). Tor is not the assumed choice; the optional Tor accessibility provision in the original foundation is to be understood as an open anonymity-network requirement, not a protocol commitment. These candidates address different problems and may be complementary rather than direct substitutes. No network or protocol has been selected.

A conventional member VPN is not a launch requirement. Private networking should be introduced only where it solves an actual unmet need, such as member-operated nodes or peer-to-peer access to private resources.

## IX. Operating and Participation Model

The founding organization maintains the charter, public research, compatibility requirements, documentation and contributor tooling. It may maintain a reference deployment or implementation if necessary; it need not create or control the underlying platform or operate every application. Independent operators retain ownership and administrative control of their own infrastructure and may participate under defined federation rules.

Membership is invitation-based and governed by the founding doctrine. Development can be publicly visible without exposing private membership information. Participation in the network does not confer unrestricted administrative access or permit an operator to read encrypted member content.

Governance must provide clear participation standards, transparent decisions, due process and accountable handling of abuse or compromised services. No particular company, legal structure, hosting provider, hardware ownership or physical location is a platform prerequisite.

## X. Research Acceptance Criteria and Open Decisions

Before committing to a production platform, the research should establish or demonstrate that:

1. An identity can be created and used across independently operated compatible nodes, with a documented approach to portability, key recovery and revocation.
2. Two independently administered test nodes can federate without sharing unrestricted administrative access. Identify any central dependencies and test the effect of losing the founding node.
3. A private test payload can be exchanged with end-to-end encryption across operators, with the key lifecycle, metadata exposure and trust assumptions documented. No new cryptographic primitive is required for this demonstration.
4. A minimal test application can authenticate a member, obtain narrowly scoped authorization and interact with the foundation through documented interfaces. Revocation and isolation are testable.
5. The deployment can be reproduced on independent infrastructure from public instructions and appropriate protected configuration; data export, encrypted backup, recovery and migration limitations are documented.
6. An ordinary member's onboarding path and a developer's contribution path can be explained and demonstrated without making specialized networking or system administration knowledge a universal requirement.
7. The evaluation records which properties existing software satisfies, which require integration or original development, and the security and operational costs of each option.

These are research and proof-of-concept targets, not claims of demonstrated capability. A full security review and service-specific acceptance criteria will be needed before production use.

Open decisions include whether to adopt, compose or build the foundation; identity and membership trust mechanisms; cryptographic key lifecycle; node admission and revocation; discovery and replication; anonymity integration; extension interfaces; and the practical model for independent operators. Portal design, email, messaging, storage, publishing, social networking, private networking and all other member applications are deferred decisions.

No implementation language, protocol, product stack, hosting provider, company structure or hardware ownership model has been chosen. No suitable platform has yet been established by this document. The next step is an evidence-based evaluation of existing systems, followed by a minimal proof of concept — not an immediate application rollout.

---

**One identity. Many applications. Independent operators. Shared principles.**

**The organization establishes the foundation. The community builds the ecosystem.**
