# Nostr signed events, encrypted delivery and authorizing relays

Run `bash lab/nostr/run.sh` from a Linux x86-64 host with `curl`, `sha256sum`, Python 3, `iproute2`, `getent` and unprivileged user, network and mount namespaces. Pass an optional output file path (or set `NOSTR_SUMMARY_FILE`) to save the sanitized JSON summary emitted by `events.py` alongside stdout.

The script downloads the pinned `nak` v0.22.3 no-database binary, verifies its SHA-256 digest and enters an isolated namespace (`unshare --user --map-root-user --net --mount`). Before starting any relay, the harness bind-mounts an empty `/etc/resolv.conf` and a `hosts: files` `/etc/nsswitch.conf`. It confirms empty IPv4 and IPv6 route tables, checks that external route lookups fail and verifies `getent ahosts example.com` fails (Test 02 control).

## 1. Baseline `nak serve` trials

Three in-memory relays (`founder`, `survivor-b` and `survivor-c`) run with separate `--config-path` directories on loopback:

1. **Continuity and founder failure (04, 11):** Alice signs and publishes a unique event to founder relay A. A separate replicator synchronizes A to B with NIP-77. Founder A then terminates and its directory is removed. The replicator synchronizes B to C. A fresh reader retrieves and verifies the event at C.
2. **Portable identity (05):** Only Alice's secret key is exported from her initial profile directory (`alice`) into an empty replacement profile (`alice-replacement`) without copying local profile state. After founder A is removed, `alice-replacement` signs a fresh challenge event and publishes it to survivor C. A fresh reader verifies the signature and identical public key.
3. **Encrypted correspondence (06):** Alice wraps a unique `kind 14` payload in a NIP-59 `kind 1059` envelope for Bob and publishes it to survivor B. An observer verifies the plaintext is absent while the recipient tag remains visible. An unrelated operator key fails to decrypt the seal. Bob recovers the original payload plus Alice's public key.
4. **Revocation and uncustomized relay boundary (07, 09):** Alice publishes a NIP-09 (`kind 5`) deletion request referencing an earlier event on survivor B. The harness checks whether `nak serve` suppresses the referenced event on query. It then shows that Alice's key can still publish a new signed event to uncustomized survivor C.

## 2. Persistent SQLite and NIP-42 authorizing relays

Two independent SQLite-backed authorizing relays (`survivor-auth-b` and `survivor-auth-c`) running `lab/nostr/auth_relay.py` (Python 3 standard library plus `nak verify`) operate alongside baseline `founder-a`:

1. **Charter delegation and scoped admission (08, 09):** `founder-a-steward` delegates steward authority (`kind 4201`) to `steward-b`. It admits Alice (`kind 4202`) with `resource:alpha` and `resource:control` scopes and admits Bob with `resource:control`. Alice authenticates via NIP-42 (`kind 22242`), publishes `resource:alpha` to `survivor-auth-b` and receives a `restricted:` rejection on `resource:beta`.
2. **Cold-restart disk durability (11):** `survivor-auth-b` terminates and restarts from its on-disk `relay.db` SQLite store. A fresh reader (`cold-restart-reader`) authenticates via NIP-42 as Bob, retrieves Alice's `resource:alpha` event and verifies its signature.
3. **Replicated scope revocation (09):** `founder-a-steward` signs a `kind 4203` scope revocation for `resource:alpha` and replicates it to `survivor-auth-b` and `survivor-auth-c`. Both relays reject Alice's retries on `resource:alpha` while `survivor-auth-c` still accepts her `resource:control` event.
4. **Founder disappearance, membership revocation and post-founder enrollment (03, 04, 07):** `founder-a` terminates and its directory is removed. Surviving `steward-b` signs Alice's `kind 4204` membership revocation and replicates it to `survivor-auth-c`. That relay rejects Alice's `resource:control` write while Alice's standalone `nak verify` identity proof succeeds. `steward-b` then signs Charlie's `kind 4202` invitation and replicates it to `survivor-auth-c`. Fresh client `charlie-clean` authenticates via NIP-42 and publishes to `resource:alpha`. A fresh reader then verifies Charlie's event at `survivor-auth-c`.

The use of literal loopback relay URLs, explicit event replication and pre-shared charter keys are fixture inputs. See the [workflow](../../.github/workflows/nostr.yml) and [results and trust boundary](../../results/nostr/README.md).

**A reader can verify which key signed the recovered event.**
