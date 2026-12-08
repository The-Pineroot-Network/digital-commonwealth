# Nostr event recovery and intermediary visibility

**Status:** Local Linux x86-64 trial completed on 2026-12-07 Mountain time. No foundation has been selected.

The [fixture](../../lab/nostr/README.md) used the checksum-verified upstream nak v0.22.3 binary for three in-memory relays, client operations and synchronization. Each role received its own configuration path. One operator administered the host. All traffic in the exercise was on loopback. [Upstream release](https://github.com/fiatjaf/nak/releases/tag/v0.22.3)

| Observation | Scope |
|---|---|
| A signed publication was synchronized from A to B. A exited. B and C then synchronized, and a fresh reader verified the event signature and matched the complete event to the original. | Partial for 04 and 11. The harness supplied the relay addresses and requested synchronization. The surviving stores were in memory. Disk recovery and retention across restarts remain untested. |
| The relay returned a signed kind 1059 envelope addressed to Bob. A separate operator key failed to decrypt its seal. Bob recovered the original kind 14 payload and Alice's public key. | Partial for 06. The sender wrapped the message before publication. Neither endpoint key was supplied to the relay process. All processes shared one OS administrator, so independent host custody remains open. |

The relay could see the recipient tag, outer event key, ciphertext size and delivery timing. This trial used freshly generated identity keys. It did not exercise key rotation, compromise recovery, production relay policies or the full direct-message delivery protocol. The encryption and wrapping code came from the pinned client. [Client implementation](https://github.com/fiatjaf/nak/blob/v0.22.3/gift.go) · [NIP-59](https://github.com/nostr-protocol/nips/blob/master/59.md)

**Replication and private delivery had different trust boundaries in this trial.**
