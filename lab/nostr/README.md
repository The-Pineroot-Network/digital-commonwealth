# Nostr signed events and encrypted delivery

Run `bash lab/nostr/run.sh` from a Linux x86-64 host with `curl`, `sha256sum`, Python 3, `iproute2`, `getent` and unprivileged user, network and mount namespaces. Pass an optional output file path (or set `NOSTR_SUMMARY_FILE`) to save the sanitized JSON summary emitted by `events.py` alongside stdout.

The script downloads the pinned `nak` v0.22.3 no-database binary, verifies its SHA-256 digest and enters an isolated namespace (`unshare --user --map-root-user --net --mount`). Before starting any relay, the harness bind-mounts an empty `/etc/resolv.conf` and a `hosts: files` `/etc/nsswitch.conf`, confirms empty IPv4 and IPv6 route tables, checks external route lookups fail and confirms `getent ahosts example.com` fails (Test 02 control).

Three in-memory relays (`founder`, `survivor-b` and `survivor-c`) run with separate `--config-path` directories on loopback:

1. **Continuity and founder failure (04, 11):** Alice signs and publishes a unique event to founder relay A. A separate replicator synchronizes A to B with NIP-77, founder A terminates and its directory is removed, the replicator synchronizes B to C and a clean reader retrieves and verifies the event at C.
2. **Portable identity (05):** Only Alice's secret key is exported from her initial profile directory (`alice`) into a clean replacement profile (`alice-replacement`) without copying local profile state. After founder A is removed, `alice-replacement` signs a fresh challenge event, publishes it to survivor C and a clean reader verifies the signature and identical public key.
3. **Encrypted correspondence (06):** Alice wraps a unique `kind 14` payload in a NIP-59 `kind 1059` envelope for Bob and publishes it to survivor B. An observer verifies the plaintext is absent while the recipient tag remains visible, an unrelated operator key fails to decrypt the seal and Bob recovers the original payload and Alice's public key.
4. **Revocation and uncustomized relay boundary (07, 09):** Alice publishes a NIP-09 (`kind 5`) deletion request referencing an earlier event on survivor B. The harness checks whether `nak serve` suppresses the referenced event on query and then demonstrates that Alice's key can still publish a new valid signed event to uncustomized survivor C.

The use of literal loopback relay URLs, an explicit synchronization process and pre-shared public keys are fixture inputs. See the [workflow](../../.github/workflows/nostr.yml) and [results and trust boundary](../../results/nostr/README.md).

**A reader can verify which key signed the recovered event.**
