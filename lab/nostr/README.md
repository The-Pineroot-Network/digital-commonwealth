# Nostr signed events and encrypted delivery

Run `lab/nostr/run.sh` from a Linux x86-64 host with curl, sha256sum, Python 3, iproute2 and unprivileged user and network namespaces. The script downloads the pinned nak v0.22.3 no-database binary, verifies its digest and starts the trial in a loopback-only namespace.

Three in-memory relays have separate configurations. A client publishes a signed public event to A. A separate process synchronizes A to B using NIP-77. After A stops, it synchronizes B to C and a fresh reader retrieves and verifies the event at C. The procedure then delivers a unique private payload through B using a NIP-59 gift wrap and disposable endpoint keys. The operator control and recipient try the same retrieved envelope with different keys.

These trials address the signed-event and private-payload portions of Commonwealth Hello. The use of literal relay URLs, a synchronization process and trusted public keys are explicit fixture inputs. See the [results and trust boundary](../../results/nostr/README.md).

**A reader can verify which key signed the recovered event.**
