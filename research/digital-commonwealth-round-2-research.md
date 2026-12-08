# Digital Commonwealth — Round 2 Foundational Technology Assessment

**Research date:** December 7, 2026  
**Status:** Working research assessment; no technology selected.  
**Companion documents:** [01 — Philosophical and Technical Foundation](../docs/digital-commonwealth-foundation.md) · [02 — Platform and Launch Requirements](../docs/digital-commonwealth-platform-requirements.md)

This third document records the Round 2 discovery findings, comparative rankings, proposed eliminations and practical acceptance criteria for Round 3. It does not supersede either foundation document.

The most important constraint in the second document is that **no member-facing application is required for launch**. We are selecting the substrate upon which independently developed applications can eventually operate. Existing chat, mail or social applications are evidence of extensibility, not a reason in themselves to select a platform.

## 1. Foundational requirements

| Requirement | Importance |
|---|---|
| Independence from conventional DNS | Fundamental |
| Resistance to centralized network shutdown | Fundamental |
| Cryptographically controlled identities | Fundamental |
| Independent node operation | Fundamental |
| End-to-end encryption | Fundamental |
| Independent application development | Fundamental |
| Distributed application execution or hosting | Very high |
| Distributed data availability | Very high |
| Invitation-based membership | Very high |
| Fine-grained application authorization | Very high |
| Independent software distribution | Very high |
| Key recovery and rotation | Very high |
| Metadata protection and optional anonymity | High |
| Ordinary user accessibility | High |
| Developer accessibility | High |
| Software maturity and active maintenance | High |
| Reproducible infrastructure deployment | High |
| Compatibility with conventional internet services | Desirable |

Three forms of decentralization must be distinguished:

- **Federated:** independent servers communicate with one another.
- **Distributed:** application data or execution is spread across multiple nodes.
- **Peer-to-peer:** participants communicate without necessarily depending on conventional application servers.

The ideal foundation combines these properties where appropriate rather than forcing every service into the same architectural model. Resisting shutdown of an existing network is also different from allowing new members to join after the original infrastructure disappears. Both must be demonstrated.

### Round 1 screening decisions

Matrix, XMPP, AT Protocol, ActivityPub, Solid and Nym were eliminated as primary foundation candidates. Their limitations include domain- or server-bound identities, conventional discovery or centralized directory dependencies, or a specialized network scope rather than a complete application foundation. Their exclusion is not a judgment that they are unsuitable for their intended purposes.

Urbit was retained as an explicit exception despite sponsorship, DNS discovery and blockchain identity concerns. The founder has interviewed with both Urbit and Brave and has a connection at Brave interested in Urbit. Potential future employment and professional contributions justify continued investigation, but do not count toward its technical score.

## 2. Findings that change the previous assessment

| Discovery | Implication |
|---|---|
| Reticulum reference implementation has restrictive licensing terms | Potential conflict with the software-freedom doctrine |
| Freenet acknowledges unresolved network-level Sybil resistance | Censorship resistance is promising but not demonstrated against well-resourced adversaries |
| Veilid supports DNS-independent bootstrap and isolated networks | Stronger architectural candidate than its small ecosystem suggests |
| Holochain 0.7 has improved networking and identity recovery | Deserves reconsideration |
| GNU Name System is specified in RFC 9498 | Strong candidate for decentralized naming |
| Urbit supports sponsor changes, direct peer connections and personal servers | Its hierarchy is more nuanced than a conventional centralized service |
| Pear supports peer-to-peer application distribution and configurable discovery | More than a decentralized database library |

Software freedom requires more than publicly available source code: licensing must preserve the ability to develop and distribute software without restrictions on fields of endeavor.

## 3. Revised rankings and evidence

The Round 2 assessment is more conservative than Round 1. An elegant design should not receive full credit for experimental, undocumented or unimplemented capabilities.

| Category | Points |
|---|---:|
| Censorship resistance and infrastructure independence | 25 |
| Cryptographic identity, encryption and privacy | 20 |
| General-purpose application platform | 20 |
| Federation, membership and extensibility | 15 |
| Developer and ordinary user accessibility | 10 |
| Maturity, maintenance and security evidence | 10 |
| **Total** | **100** |

Free and open-source licensing is a separate eligibility requirement. The scores are qualitative engineering assessments, not measurements, security audit scores or independently calculated performance benchmarks. Differences of a few points are not decisive.

| Rank | Candidate | Score | Main strength |
|---:|---|---:|---|
| 1 | Freenet (new) | 80/100 | General-purpose decentralized web |
| 2 | Pear / Hypercore | 79/100 | Conventional developer experience |
| 3 | Holochain + Moss | 77/100 | Decentralized community application platform |
| 4 | Veilid | 73/100 | Integrated privacy-oriented framework |
| 5 | Nostr | 72/100 | Portable identity and public expression |
| 6 | Urbit | 71/100 | Sovereign personal computing environment |
| 7 | GNUnet | 63/100 | Decentralized naming and networking research |
| 8 | I2P | 62/100 | Established anonymous service network |
| 9 | Hyphanet | 58/100 | Resilient publishing and friend-to-friend networking |
| — | Reticulum | 63/100 technical | Transport-independent architecture; reference implementation conditionally disqualified by licensing |

### Development activity

The preceding research recorded the following release or development milestones. These are historical findings as of the research date, not a live release tracker.

| Project | Reported milestone | Date |
|---|---|---|
| Freenet | 0.2.172 | Dec. 5, 2026 |
| Holochain | 0.7.2 | Dec. 3, 2026 |
| Reticulum | 1.6.2 | Dec. 2, 2026 |
| Pear | 3.8.0 | Dec. 1, 2026 |
| I2P | 2.14.1 | Nov. 4, 2026 |
| Veilid | 0.5.8 | Nov. 1, 2026 |
| GNUnet | 0.29.1 | Sep. 9, 2026 |
| Hyphanet | 0.7.5 build 1507 | Sep. 4, 2026 |
| Urbit | Vere 4.6 and continuing Arvo development | 2026 |
| Nostr | Continuing NIP specification development | 2026 |

All ten showed evidence of continuing development in the Round 2 review. Comparable current active-user statistics were not established across all candidates.

**Evidence note:** This Markdown edition preserves the preceding conversation's research findings and reported dates. The original inline chat citation markers are not portable Markdown references; project documentation and repository links are included throughout instead. Exact historical release claims and measurements should be rechecked against the linked primary sources before being treated as independently verified. No new research or hands-on tests were conducted in preparing this edition.

## 4. Freenet — 80/100

**General-purpose decentralized application infrastructure**

[Website](https://freenet.org/) · [Source code](https://github.com/freenet/freenet-core) · [Developer documentation](https://freenet.org/build/) · [Whitepaper](https://freenet.org/whitepaper/) · [Releases](https://github.com/freenet/freenet-core/releases)

Freenet remains the most direct answer to whether a decentralized application platform already exists upon which the commonwealth could be established.

### Architecture

| Component | Function |
|---|---|
| User interface | HTML, CSS, JavaScript and TypeScript |
| Local delegates | Private keys, encryption, authorization and local secrets |
| Distributed contracts | Shared application state, validation and synchronization |
| Freenet Core | Rust runtime, WebAssembly execution and P2P networking |
| Network peers | Independent distribution and replication |

A contract contains validation and reconciliation logic as well as shared state. A delegate runs locally and handles private operations. The UI communicates with these components through the local runtime. Unlike a blockchain, applications do not require global consensus for every change in state. This is particularly suited to asynchronous communications, social applications, publishing and collaborative applications with reconcilable state.

### Reported network measurements

The 2026 whitepaper reported the following network snapshot for a period ending May 24, 2026:

| Metric | Reported result |
|---|---:|
| Distinct observed peers over 24 hours | 604 |
| Active peers during final 10 minutes | 443 |
| Observed GET operations | 1,302 |
| Median GET route | 6 hops |

These are not December network statistics and cannot establish performance at substantially larger scales. They are more informative than repository star counts as evidence of a deployed network. See the [whitepaper](https://freenet.org/whitepaper/) for the original methodology and limitations.

### Censorship resistance

| Requirement | Assessment |
|---|---|
| DNS-independent application addressing | Yes |
| Independent peer operation | Yes |
| Distributed application code | Yes |
| Distributed mutable application state | Yes |
| Replaceable initial gateways | Supported; requires validation |
| Global identity authority | Not inherently required |
| Mandatory blockchain or cryptocurrency | No |
| Anonymous networking | No inherent guarantee |
| Network-wide censorship immunity | Not established |

Existing peers can introduce other peers after initial bootstrap. New nodes still need a way to locate the network. Custom gateway configuration exists, but a reported issue involving isolation from default gateways warrants checking in the commonwealth's deployment.

### Serious architectural weaknesses

| Unresolved issue | Implication |
|---|---|
| Sybil resistance | Attackers controlling many network locations may disrupt data availability |
| Durable storage of inactive content | Public archives and dormant data may not remain automatically available |
| Network-wide abuse resistance | Coordinated resource exhaustion remains a concern |
| Cross-device secret synchronization | Platform-level key portability and recovery are incomplete |
| Network-level anonymity | Private content does not imply anonymous participation |
| Application-defined consistency | Developers must implement correct reconciliation logic |

Transport encryption between neighboring nodes does not automatically provide confidentiality across intermediaries. Application content must be encrypted where necessary.

### Identity and membership

Ghost Keys provides identity-related functionality including a local vault and blind-signed credentials. Its donation-backed issuance model does not automatically satisfy the commonwealth's independently governed invitation system. Determine whether existing mechanisms can issue membership credentials without dependence on one mint or financial relationship.

### Developer ecosystem

| Application area | Existing project or capability |
|---|---|
| Group communications | River |
| Decentralized mail | Freenet Mail |
| Git hosting | Freenet Git |
| Identity | Ghost Keys |
| Application discovery | Decentralized discovery infrastructure |
| Application migration | Freenet Migrate |

These are evidence of extensibility, not committed launch applications. The mail implementation is particularly relevant to the deferred internal encrypted correspondence concept.

### Deployment

Container images and configurable memory, storage, bandwidth and peer limits are available. The reviewed configuration described a default target of 25 minimum peer connections and a maximum of 64 for ordinary nodes, with higher gateway capacity. Verify against the current configuration documentation.

The founding organization could operate reliable infrastructure while members run local nodes and independently developed applications.

**Verdict: Advance.** Strongest candidate for replacing conventional application hosting itself. Unresolved network security, durability and identity concerns prevent immediate production selection.

## 5. Pear / Hypercore — 79/100

**Peer-to-peer development and software distribution platform**

[Documentation](https://docs.pears.com/) · [Pear source](https://github.com/holepunchto/pear) · [Hypercore source](https://github.com/holepunchto/hypercore) · [HyperDHT](https://github.com/holepunchto/hyperdht) · [Pear releases](https://github.com/holepunchto/pear/releases)

Pear offers a familiar development environment for independent developers rather than requiring a specialized programming language or computing universe.

### Architecture

| Component | Function |
|---|---|
| Bare | Cross-platform JavaScript runtime |
| Hypercore | Cryptographically verifiable distributed logs |
| Hyperdrive | Peer-to-peer filesystem |
| HyperDHT | Distributed peer discovery |
| Hyperswarm | Peer connectivity |
| Pear | Application development and distribution |
| Blind peers | Additional data availability |
| Blind relays | Connectivity assistance |

Applications and data can be distributed directly among peers instead of through conventional application servers.

A developer can commit source code to Git, build and test through public CI/CD, sign and publish a cryptographically addressed application, and have independent peers replicate it. Loss of the original source hosting service does not necessarily extinguish an already distributed application, provided peers retain it and its authenticity can be verified.

### DNS independence and runtime distribution

HyperDHT supports custom bootstrap peers and independently configured networks. Peer and application addressing use cryptographic keys rather than conventional domains. However, the reported Pear 3.8.0 installation changes make installation use sidecar networking state rather than the installation command's custom DHT bootstrap setting directly. The complete installation, discovery and update experience must be tested independently of Holepunch's default infrastructure; underlying library capabilities do not prove the complete runtime is independent.

### Identity

The reviewed documentation describes a portable identity mechanism derived from a 24-word mnemonic. This is a useful starting point for migration across devices, but not a complete federation-wide membership, revocation and permission model.

| Advantages | Disadvantages |
|---|---|
| Familiar JavaScript ecosystem | No complete commonwealth membership model |
| Distributed application delivery | Specialized runtime |
| Cryptographic addressing | Direct peers can ordinarily observe network endpoints |
| Independently configured DHT | Application security remains developer-dependent |
| Multisignature software releases | No comprehensive shared authorization architecture |
| Mobile and desktop development | Runtime distribution requires independence testing |

The project documents multisignature release workflows, peer-assisted distribution and native mobile development.

### Organizational dependency

Corporate participation is not inherently incompatible with the founding doctrine. Indispensability is. The network, runtime, tooling and software distribution must remain independently operable. Pear's CLI/runtime repository identifies Apache-2.0 licensing; verify all relevant components separately.

**Verdict: Advance.** Potentially the strongest option for attracting independent developers with conventional language skills. Shared identity, authorization and privacy require further integration.

## 6. Holochain + Moss — 77/100

**Agent-centric decentralized community applications**

[Holochain](https://www.holochain.org/) · [Developer documentation](https://developer.holochain.org/) · [Core repository](https://github.com/holochain/holochain) · [Moss](https://github.com/lightningrodlabs/moss) · [The Weave](https://theweave.social/)

Holochain combined with Moss and The Weave resembles the intended community architecture, with independently developed applications assembled into shared group spaces.

### Architecture

Agents maintain individually signed source chains and share validated data through distributed hash tables. Application rules define valid participation and data rather than imposing a global authoritative database.

| Component | Purpose |
|---|---|
| Agent keypair | Cryptographic identity |
| Source chain | Individually signed application history |
| DHT | Distributed shared data |
| DNA | Application-specific network and rules |
| Membrane proof | Evidence of permission to join |
| Capability grant | Scoped application authorization |
| Moss | Community application environment |
| The Weave | Application integration and interoperability |

Membrane proofs are particularly relevant to invitation-based admission. Moss describes a reference environment for groups to assemble independently developed tools, resembling the distinction between ordinary members and tinkerers or developers.

### Encryption and access control

Holochain provides private local entries, signed actions and revocable capability grants. Ordinary shared DHT content is accessible to participating peers. Confidential group data requires application-level encryption beyond invitation-based admission. Admission and confidentiality are separate requirements.

### Development and maturity

The reviewed November 30, 2026 roadmap identified work on per-application networking infrastructure, stronger membrane-proof enforcement, SDK stability, distributed public-key infrastructure and general security. The reported December 3 release of 0.7.2 followed improvements to chain recovery and direct communication security. Moss release history also indicates that tools can require rebuilding against new Holochain versions and that some pre-release clients have not interoperated.

### Censorship resistance and licensing

Agent identities are not inherently conventional domain names. Discovery and connectivity services remain dependencies; independent operators must demonstrate that replacements work after original infrastructure disappears. Holochain core identifies the Cryptographic Autonomy License (CAL-1.0), while some newer components use Apache-2.0. Conduct a component-level license review.

**Verdict: Advance.** Potentially the closest existing community experience. More specialized development and continuing networking and stability work are the trade-offs.

## 7. Veilid — 73/100

**Privacy-first peer-to-peer application framework**

[Website](https://veilid.com/) · [Source code](https://gitlab.com/veilid/veilid) · [Developer book](https://veilid.gitlab.io/developer-book/)

Veilid combines distributed application networking and privacy-oriented routing. Nodes communicate through direct or private routes, participate in a DHT and assist connectivity. Sender and recipient can contribute separate routing segments so that neither must trust the other to choose the entire communication path.

### DNS independence

The reviewed networking documentation explicitly states that DNS is not mandatory and any node can bootstrap a Veilid network. Separately configured networks, including networks restricted by a shared key, are supported. This is relevant to an independently governed, invitation-only community, although a shared network key is not a substitute for individual revocable membership credentials.

| Capability | Status |
|---|---|
| Peer networking | Implemented |
| Private routing | Implemented |
| Distributed key-value records | Implemented |
| Cryptographic primitives | Implemented |
| Application events | Implemented |
| Local protected storage | Supported |
| Community-wide identity | Integration required |
| Independent application marketplace | Integration required |
| Shared application execution | Not a complete built-in platform |

Veilid is closer to a networking SDK embedded in applications than a complete decentralized application environment.

### Independent audit concern

The official audit page reviewed in Round 2 stated that audits were planned but none were available to share. This prevents equating its privacy-oriented design with demonstrated nation-state-resistant anonymity. The project also identifies routing security improvements as future work.

**Verdict: Advance for deeper investigation.** Particularly attractive as a privacy-oriented network substrate even if another system provides the application and identity experience.

## 8. Nostr — 72/100

**Portable cryptographic identity and censorship-resistant events**

[Specifications](https://github.com/nostr-protocol/nips) · [Developer guide](https://nostrcg.github.io/devguide/)

Nostr identities are cryptographic. DNS is not necessary to verify an event's signature. Members can retain identities and use other relays when one disappears.

| Specification | Function |
|---|---|
| [NIP-01](https://github.com/nostr-protocol/nips/blob/master/01.md) | Signed events and relay communication |
| [NIP-17](https://github.com/nostr-protocol/nips/blob/master/17.md) | Encrypted private direct messages |
| [NIP-34](https://github.com/nostr-protocol/nips/blob/master/34.md) | Git collaboration |
| [NIP-42](https://github.com/nostr-protocol/nips/blob/master/42.md) | Relay authentication |
| [NIP-43](https://github.com/nostr-protocol/nips/blob/master/43.md) | Relay membership and access requests |
| [NIP-46](https://github.com/nostr-protocol/nips/blob/master/46.md) | Remote signing |
| [NIP-65](https://github.com/nostr-protocol/nips/blob/master/65.md) | Relay discovery information |
| [NIP-77](https://github.com/nostr-protocol/nips/blob/master/77.md) | Event synchronization |
| [NIP-78](https://github.com/nostr-protocol/nips/blob/master/78.md) | Application-specific data |
| [NIP-89](https://github.com/nostr-protocol/nips/blob/master/89.md) | Application discovery |
| [NIP-98](https://github.com/nostr-protocol/nips/blob/master/98.md) | HTTP authentication |

Availability, maturity and implementation of optional NIPs vary by client and relay. NIP-43 was previously identified as an optional draft.

### Limitations

Nostr is fundamentally a signed-event protocol, not an entire distributed execution environment. It lacks inherent private routing or guaranteed data persistence. Relays can refuse to store events; clients must find other copies. NIP-77 provides reconciliation, not an obligation for all relays to retain all data. Encrypted messaging and MLS-based extensions exist but require compatible implementations.

Nostr may excel for public expression, Git-related collaboration, publishing and identity interoperability. Additional foundations would be needed for private routing, distributed execution, recovery and scoped application permissions.

**Verdict: Conditional primary candidate and strong complementary protocol.** It remains relevant but is not the most comprehensive foundational application platform.

## 9. Urbit — 71/100

**Integrated sovereign personal computing environment**

[Website](https://urbit.org/) · [Documentation](https://docs.urbit.org/) · [Arvo source](https://github.com/urbit/urbit) · [Vere source](https://github.com/urbit/vere)

Urbit provides an entire persistent personal computing environment rather than only a network or application library.

| Layer | Function |
|---|---|
| Applications and user interfaces | Community apps, publishing and personal computing |
| Gall / Clay | Application agents and versioned data |
| Arvo | Persistent operating system |
| Hoon / Nock | Programming language and computational model |
| Vere | Runtime, event log and snapshots |
| Ames / Azimuth | Encrypted networking and cryptographic identities |

Urbit's core operating system and runtime identify MIT licensing. Its personal servers let users operate persistent identities, applications and data. Ames provides encrypted peer communication and allows direct connections when connectivity permits.

| Requirement | Urbit capability |
|---|---|
| Persistent member identity | Yes |
| User-operated computing | Yes |
| Encrypted peer communication | Yes |
| Application framework | Yes |
| Independent application distribution | Yes |
| Persistent application state | Yes |
| Community applications | Yes |
| Conventional server deployment | Possible |
| Independent cryptographic governance | Qualified |

### Identity hierarchy

| Identity type | Theoretical capacity or role |
|---|---|
| Galaxies | 256; governance, sponsorship and infrastructure |
| Stars | 65,280, excluding galaxies; infrastructure and sponsorship |
| Planets | Approximately 4.3 billion potential persistent individual identities |
| Moons and comets | Subordinate or self-issued identities outside ordinary Azimuth ownership registration |

These are address-space capacities, not active users or node counts. See Urbit's identity documentation for distinctions among ship classes.

### Critical architectural dependencies

| Dependency | Assessment |
|---|---|
| Galaxy-based peer discovery | Structural concern |
| Conventional DNS lookup for galaxies | Implemented dependency |
| Sponsor availability | Relevant to ordinary network operation |
| Ethereum-based Azimuth identity | Structural dependency for registered identities |
| Galaxy governance of identity contracts | Governance concentration |
| Software update distribution | Independently maintainable in principle |
| Direct Ames communications | Partial independence from routing hierarchy |

Urbit documentation describes galaxy discovery using DNS and Ames as capable of implementation over different underlying networks. Sponsorship can change. Layer 2 identity transactions can be collected and submitted by independently operated Urbit nodes rather than requiring a single designated aggregator. These features are meaningful, but do not establish that the network meets the commonwealth's full independence criteria.

### Participation models

| Model | Implication |
|---|---|
| Ordinary planets | Straightforward participation with existing sponsorship dependencies |
| Commonwealth-operated star | Greater infrastructure autonomy while remaining within the hierarchy |
| Independent Urbit-derived network | Potentially greater sovereignty, with possible engineering and ecosystem fragmentation |

Operating a star is particularly worth investigating. We would still need to establish which authorities remain indispensable and whether the independent network would retain access to the upstream ecosystem.

### Ecosystem and professional consideration

The reviewed 2026 activity included directed messaging, Git-related applications, interoperability experiments, personal AI and agent tooling, new database infrastructure, alternative languages targeting Nock and community computing projects.

The founder has previously interviewed with Urbit and Brave and has a connection at Brave interested in Urbit. Contributing to this ecosystem could complement future employment opportunities. This is a reason to continue investigation, **not part of the technical score**. Operating infrastructure or contributing software differs from joining the network only as a user.

**Verdict: Advance as an explicit exception and serious architectural investigation.** Its integrated computing model is excellent; sponsorship, identity hierarchy, DNS and routing require practical validation.

## 10. GNUnet — 63/100

[Website](https://www.gnunet.org/) · [Documentation](https://docs.gnunet.org/) · [Source code](https://git.gnunet.org/gnunet/gnunet/) · [RFC 9498: The GNU Name System](https://www.rfc-editor.org/rfc/rfc9498.html)

GNUnet is philosophically and architecturally strong. Practical maturity and integration burden are the main concerns.

### GNU Name System

GNS addresses the dependence on ICANN, Verisign and conventional DNS. Its protocol was published as RFC 9498 in November 2023, an informational RFC.

| Conventional DNS | GNS |
|---|---|
| Global root hierarchy | Independently controlled naming zones |
| Registry-mediated ownership | Cryptographically controlled zones |
| Centralized delegation hierarchy | User-selected trust relationships |
| Registry-level domain seizure | No equivalent universal registry mechanism |

GNS may be useful independently of adopting GNUnet as the entire platform.

### Maturity

The reviewed November 2026 status documentation characterized GNUnet overall as alpha-stage research.

| Subsystem | Reported status |
|---|---|
| GNS | Most mature component |
| re:claimID | In development |
| Messenger | In development |
| File sharing | In development |
| VPN | In development |
| Voice communications | Experimental |
| Core transport | Continuing development |
| CADET encrypted channels | Implementation limitations |
| Random peer sampling | Experimental |

The documentation also identifies insufficient network size for strong anonymity, mobile privacy issues and potential incompatibility across major releases. The transparency is welcome, but these concerns make it difficult to recommend GNUnet for a lean launch.

**Verdict: Provisionally remove as a complete-platform candidate.** Retain GNS and other components for potential integration unless the commonwealth chooses to become a substantial networking research project.

## 11. I2P — 62/100

[Website](https://www.i2p.net/) · [Documentation](https://www.i2p.net/en/docs/)

I2P is an established cryptographically addressed overlay independent of conventional DNS for native destination identity. Its internal naming uses cryptographic destinations, local address books and naming services. Its bootstrap infrastructure includes reseed services and file-based reseeding, supported since 2014.

| Requirement | Assessment |
|---|---|
| Anonymous service hosting | Strong architectural fit |
| DNS-independent destinations | Yes |
| Independent router operation | Yes |
| Established application connectivity | Yes |
| Shared user identity | Not provided as a complete platform |
| Distributed application execution | No |
| Distributed application databases | No |
| Federation-wide permissions | Additional architecture needed |

Decentralization does not eliminate denial-of-service vulnerabilities. The project reported instability associated with denial-of-service and resource exhaustion on February 4, 2026. The reported 2.14.1 release followed in November 2026, demonstrating continuing maintenance in the reviewed release history.

I2P's SusiMail and mail gateway concept remains a research reference for later internal/external mail interoperability, not an initial application commitment.

**Verdict: Strong complementary network candidate.** Provisionally eliminate as sole application foundation; adopting I2P would still leave almost the entire shared application platform to be built or integrated.

## 12. Hyphanet — 58/100

[Website](https://www.hyphanet.org/) · [Source code](https://github.com/hyphanet/fred) · [Releases](https://github.com/hyphanet/fred/releases)

Hyphanet (the original Freenet) is particularly strong for publication that does not depend on a conventional hosting provider continuing to serve information. It provides cryptographically addressed distributed content, censorship-resistant publishing, friend-to-friend participation, independent nodes and longstanding experience with anonymous distributed storage.

The friend-to-friend model is relevant to an invitation-only community. The reported September 2026 release, build 1507, included privacy improvements and update-key recovery changes.

Modern interactive applications, shared identity, revocable authorization and familiar development tooling would still require substantial additional integration. Distributed publishing can also conflict with deletion expectations: independently replicated copies may remain accessible after the publisher removes the original.

**Verdict: Provisionally remove as a complete application foundation.** Retain for possible archival and resilient publishing infrastructure.

## 13. Reticulum — technical score 63/100; licensing disqualification

[Website](https://reticulum.network/) · [Documentation](https://reticulum.network/manual/) · [Source and license](https://github.com/markqvist/Reticulum) · [Open Source Definition](https://opensource.org/osd)

Reticulum is technically aligned with the commonwealth's desire to avoid dependence on particular physical networks. Its cryptographic destinations, encrypted communication and distributed routing can operate over internet, Wi-Fi, Ethernet, radio, mesh and serial connections. Conventional IP is not mandatory. Its documented design goal includes operating over links as slow as five bits per second.

### Licensing concern

The reference implementation license reviewed in Round 2 contains restrictions on certain harmful uses and AI-related activities. Regardless of their motivation, field-of-use restrictions are inconsistent with the Open Source Definition and the commonwealth's unrestricted software-freedom doctrine. This is especially relevant to allowing independent developers to build AI applications without requiring the foundational software copyright holder to approve entire fields of development.

Alternative implementations include [Reticulum-rs](https://github.com/BeechatNetworkSystemsLtd/Reticulum-rs) and [reticulum-go](https://github.com/thatSFguy/reticulum-go), identified in the preceding research as MIT-licensed. Verify licensing, independent provenance, protocol compatibility and implementation completeness separately.

**Verdict: Eliminate the current reference implementation as primary foundation.** Preserve the underlying protocol and independently licensed implementations for possible future investigation. Licensing eligibility should be rechecked at the time of selection.

## 14. Head-to-head comparison

| Capability | Freenet | Pear | Holochain | Veilid | Nostr | Urbit |
|---|---|---|---|---|---|---|
| Cryptographic addressing | Yes | Yes | Yes | Yes | Partial | Yes |
| DNS-independent operation | Conditional | Conditional | Conditional | Supported | Conditional | Weak |
| Persistent user identity | App-level | Supported | Supported | App-level | Native | Native |
| Invitation model | Custom | Custom | Native mechanism | Partial | Extension | Custom |
| Application framework | Native | Native | Native | SDK | Event protocol | Native |
| Application distribution | Native | Native | Supported | External | External | Native |
| Distributed shared state | Native | Native | Native | DHT | Events | App-dependent |
| Private application data | Supported | Supported | Supported | Supported | Supported | Supported |
| Private routing | No | No | No | Yes | No | No inherent anonymity |
| Fine-grained permissions | Partial | Custom | Strong | Custom | Partial | App-dependent |
| Mandatory blockchain | No | No | No | No | No | Registered identities |
| Familiar developer environment | Good | Excellent | Moderate | Good | Excellent | Specialized |
| Integrated community experience | Emerging | Custom | Strong | Custom | Partial | Strong |

Supported means the architecture provides mechanisms or primitives, not that all relevant privacy, authorization, federation or recovery guarantees are implemented automatically.

### Foundational API comparison

This maps directly onto the eight prospective interfaces in the second foundation document. It is a comparative engineering interpretation, not a claim that compatible APIs already exist.

| Interface | Freenet | Pear | Holochain | Veilid | Nostr | Urbit |
|---|---|---|---|---|---|---|
| Identity | Partial | Strong | Strong | Partial | Strong | Strong |
| Authorization | Partial | Custom | Strong | Custom | Partial | Partial |
| Storage | Strong | Strong | Strong | Partial | Partial | Strong |
| Communications | Strong | Strong | Strong | Strong | Strong | Strong |
| Publishing | Strong | Strong | Strong | Partial | Strong | Strong |
| Federation / P2P | Strong | Strong | Strong | Strong | Strong | Strong |
| Events | Strong | Strong | Strong | Strong | Strong | Strong |
| Application discovery | Emerging | Partial | Strong | Custom | Supported | Strong |

Holochain stands out for authorization; Nostr for identity and signed public events; Freenet and Pear for distributing applications themselves.

## 15. Censorship resistance and architectural independence

| Disruption | Required property |
|---|---|
| Domain registry removes the organization's domains | Cryptographic identities and native service addresses remain valid |
| Hosting provider terminates service | Independent nodes and retained data continue |
| Original project disappears | Source, clients and implementations remain maintainable |
| Software distribution service disappears | Applications remain independently distributable |
| Major operator becomes hostile | No universal power to revoke identities or suppress content |
| Network connectivity is disrupted | Surviving communication paths determine actual availability |

A platform can satisfy the first five and fail the sixth. Cryptographic addressing does not make an internet connection immune to blocking. Data with no remaining reachable replica is unavailable regardless of cryptographic integrity. No software architecture guarantees immunity from legal obligations, physical seizure, network-level disruption or compromised endpoints.

### Strongest candidates by layer

| Layer | Candidates |
|---|---|
| Decentralized applications | Freenet, Holochain |
| Distributed software delivery | Pear, Freenet |
| Cryptographic public expression | Nostr |
| Private network routing | Veilid, I2P |
| Decentralized naming | GNUnet |
| Personal sovereign computing | Urbit |
| Distributed archival publication | Hyphanet |
| Alternative physical networking | Reticulum protocol |

The ideal foundation provides enough capabilities natively that complementary components remain optional. We should avoid both forcing one technology to solve unrelated problems and combining eight immature technologies into a complex custom stack.

## 16. Adoption versus composition

The second founding document establishes three legitimate routes: adopt an existing platform, compose existing technologies, or build only the missing technology.

| Research direction | Candidate platforms | Approach |
|---|---|---|
| A. Adopt a decentralized application platform | Freenet or Holochain | Establish membership, documentation, a community entry point and developer tooling on an existing foundation |
| B. Compose a developer-oriented foundation | Pear or Veilid | Use established P2P primitives and tooling; add shared identity, admission and authorization as needed |
| C. Adopt a personal computing ecosystem | Urbit | Establish the commonwealth within an existing personal computing environment; investigate independent sponsorship infrastructure |

Nostr remains potentially useful across all three, particularly for public expression and application interoperability. These are alternative paths for research, not a recommendation to combine all of them.

## 17. Infrastructure and operational implications

Kubernetes may be substantially less important than initially anticipated if the selected platform distributes applications rather than hosting all of them on centrally administered servers.

| Platform | Founding infrastructure | Member-side infrastructure |
|---|---|---|
| Freenet | Gateways and persistent peers | Local or independently hosted nodes |
| Pear | Bootstrap peers, availability nodes and developer services | Application runtime |
| Holochain | Bootstrap, connectivity and application distribution infrastructure | Local application conductor |
| Veilid | Reliable network nodes and developer infrastructure | Applications containing network nodes |
| Nostr | Relays, optional storage and discovery services | Compatible clients |
| Urbit | Sponsorship and community infrastructure | Personal ships |

Infrastructure as code, public CI/CD, Ansible, OpenTofu or Terraform, and Kubernetes remain useful deployment tools where appropriate. No provider or orchestration system is selected. The commonwealth's independence should primarily derive from its underlying network architecture, not merely an ability to recreate a conventional server cluster.

**We might operate the infrastructure that helps sustain the network without operating every application that runs upon it.**

## 18. Round 3 acceptance testing

The next round should use controlled proof-of-concept environments. Marketing claims and theoretical capabilities do not constitute passes. Tests must distinguish existing-network survival from independent onboarding of new nodes and members.

| ID | Test | Required outcome |
|---|---|---|
| 01 | Independent deployment | Deploy two independently administered compatible nodes |
| 02 | DNS independence | Demonstrate native communication without conventional DNS in an isolated test environment |
| 03 | Bootstrap independence | Establish a new test member using independently operated infrastructure |
| 04 | Founding node failure | Remove the original test node and verify that the remaining network continues |
| 05 | Portable identity | Move a member identity to replacement infrastructure or a replacement device |
| 06 | Encrypted correspondence | Verify that intermediary operators cannot decrypt a private test payload |
| 07 | Membership authorization | Issue and revoke a membership credential without destroying its underlying identity |
| 08 | Application development | Build a minimal independently developed application using the foundation |
| 09 | Scoped permissions | Grant and revoke application access to a specific test resource |
| 10 | Independent distribution | Distribute and verify the application without relying on the original repository |
| 11 | Data continuity | Verify availability and integrity after the original hosting node disappears |
| 12 | Member usability | Demonstrate straightforward onboarding for an ordinary nontechnical member |

### Evaluation worksheet

Use `Pass`, `Partial`, `Fail`, or `Untested`; record reproducible evidence, version, deployment configuration, and any caveats separately. No tests were performed during Round 2.

| Test | Freenet | Pear | Holochain | Veilid | Nostr | Urbit |
|---|---|---|---|---|---|---|
| 01 Independent deployment | Untested | Untested | Untested | Untested | Untested | Untested |
| 02 DNS independence | Untested | Untested | Untested | Untested | Untested | Untested |
| 03 Bootstrap independence | Untested | Untested | Untested | Untested | Untested | Untested |
| 04 Founding node failure | Untested | Untested | Untested | Untested | Untested | Untested |
| 05 Portable identity | Untested | Untested | Untested | Untested | Untested | Untested |
| 06 Encrypted correspondence | Untested | Untested | Untested | Untested | Untested | Untested |
| 07 Membership authorization | Untested | Untested | Untested | Untested | Untested | Untested |
| 08 Application development | Untested | Untested | Untested | Untested | Untested | Untested |
| 09 Scoped permissions | Untested | Untested | Untested | Untested | Untested | Untested |
| 10 Independent distribution | Untested | Untested | Untested | Untested | Untested | Untested |
| 11 Data continuity | Untested | Untested | Untested | Untested | Untested | Untested |
| 12 Member usability | Untested | Untested | Untested | Untested | Untested | Untested |

## 19. Proposed Round 3 shortlist

### Primary candidates

| Rank | Candidate | Score | Research focus |
|---:|---|---:|---|
| 1 | Freenet | 80/100 | Decentralized, independently distributed applications |
| 2 | Pear / Hypercore | 79/100 | Developer accessibility and decentralized software distribution |
| 3 | Holochain + Moss | 77/100 | Community-owned, extensible application spaces |

### Secondary candidates

| Rank | Candidate | Score | Research focus |
|---:|---|---:|---|
| 4 | Veilid | 73/100 | Privacy-oriented network framework |
| 5 | Nostr | 72/100 | Portable identity, events, publishing and interoperability |
| 6 | Urbit | 71/100 | Complete personal computing model; architectural questions and separate professional relevance |

### Proposed eliminations from primary consideration

| Candidate | Reason | Preserve for |
|---|---|---|
| GNUnet | Overall maturity and integration burden | Decentralized naming |
| I2P | Networking layer rather than complete application platform | Anonymous service connectivity |
| Hyphanet | Limited modern general-purpose application architecture | Distributed archives and publishing |
| Reticulum reference implementation | Licensing conflict and incomplete application platform | Independently licensed networking implementations |

These are recommendations, not approved elimination decisions. Previously identified building blocks, including IPFS and libp2p, remain available for possible composition. No new foundation candidate was selected in Round 2.

## 20. Final assessment

Freenet represents the possibility of establishing the commonwealth on a genuinely decentralized application network without conventional servers for every service.

Pear represents the possibility of attracting independent developers with familiar tooling while distributing applications and data independently of conventional hosting.

Urbit represents the possibility of an entire existing personal computing ecosystem becoming the home of the commonwealth. Its professional relevance justifies investigating it alongside technically stronger alternatives, without changing its technical score.

Holochain and Moss are also strong candidates because their community model resembles the intended institution. Veilid and Nostr remain relevant for private network routing and portable public expression respectively.

No candidate should be selected before practical testing. The research strengthens the case for adopting or composing an existing foundation rather than inventing a new decentralized network. The question is which architectural compromises are acceptable in exchange for usable applications, development velocity and a functioning ecosystem.

### Research limitations

Round 2 assessed published project documentation, repositories, release histories, specifications, licensing and technical research. It did not execute the systems, conduct a cryptographic audit or independently measure performance or active network size. Exact release information and reported measurements are historical findings preserved from the prior response, with primary-source entry points rather than the original chat citations. Scores are provisional qualitative engineering judgments using the disclosed weighting. Proposed eliminations remain subject to approval. Neither of the first two founding documents is modified by this companion.

The commonwealth may ultimately be an independent community organized around existing open protocols, with original engineering concentrated on making independent participation straightforward. No member-facing application, hosting provider, legal entity or implementation stack is selected by this report.

**The commonwealth should establish a community on infrastructure that nobody owns exclusively, identities that nobody can universally revoke, and an application ecosystem that nobody controls exclusively.**
