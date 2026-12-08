# Holochain conductor lab

This disposable lab exercises Holochain 0.7.2 with its native conductor, `hc` CLI and a two-crate Rust WebAssembly zome pair (687 lines total). It uses the Kitsune2 bootstrap server with iroh relay support from the same release. The launcher, Moss and member-facing applications remain outside this experiment. No technology, hosting platform or language is selected.

## Run

Use x86-64 Linux with Bash, Python 3.8 or later, Rust 1.96.1 with the `wasm32-unknown-unknown` target, curl and GNU coreutils. From the repository root, install the toolchain target, build the zomes and provision the three release binaries into a temporary directory. The installer checks their SHA-256 digests before making them executable. [Official Holochain release](https://github.com/holochain/holochain/releases/tag/holochain-0.7.2).

```sh
rustup toolchain install 1.96.1 --profile minimal --target wasm32-unknown-unknown
(cd lab/holochain/zomes && cargo build --locked --release --target wasm32-unknown-unknown)
tool_dir=$(mktemp -d)
bash lab/holochain/install-binaries.sh "$tool_dir"
PATH="$tool_dir:$PATH" python3 lab/holochain/run.py
```

To exercise the same fixture with upstream connectivity and conventional DNS denied, build the zomes and provision the binaries first. Run inside a fresh user, network and mount namespace that exposes only loopback and shadows host DNS sockets and `/etc/resolv.conf`. This variant requires Linux user, network and mount namespaces, `ip` and `getent`.

```sh
PATH="$tool_dir:$PATH" unshare --user --map-root-user --net --mount bash -euc '
  ip link set lo up
  if [ -d /run/systemd/resolve ]; then mount -t tmpfs tmpfs /run/systemd/resolve; fi
  tmp_resolv=$(mktemp)
  mount --bind "$tmp_resolv" /etc/resolv.conf
  rm -f "$tmp_resolv"
  ip -brief address >&2
  test -z "$(ip route show default)"
  if timeout 4 getent ahosts example.net >&2; then
    echo "Conventional name resolution unexpectedly succeeded" >&2
    exit 1
  fi
  exec python3 lab/holochain/run.py --require-isolated --offline-build
'
```

## What the script verifies

The script compiles a disposable integrity zome (`hdi` 0.8.2) and coordinator zome (`hdk` 0.7.2) under `zomes/`. It injects a per-run charter Ed25519 `issuer_pubkey` into `dna/dna.yaml` and packs a one-role `commonwealth-hello` DNA and hApp. It starts a loopback Kitsune2 bootstrap and iroh relay endpoint. Three empty conductors (`node-a`, `node-b` and `node-c`) launch with separate sandbox directories and keystores, generate Lair `AgentPubKey` identities and join with charter-signed `membrane_proof` credentials.

It then exercises seven areas over Holochain's native admin and app WebSocket APIs:

- **Native membrane-proof admission and rogue rejection:** `node-a`, `node-b`, `node-c` and `fresh-node` join using charter-signed `membrane_proof` credentials verified in `genesis_self_check` and `validate`. A separate `rogue-node` conductor attempting `install-app` with a missing or forged `membrane_proof` is rejected natively by `genesis_self_check` (`GenesisFailed`).
- **Signed public entry replication:** Founder `node-a` publishes a signed `Greeting` entry linked to a shared anchor; `node-b` and `node-c` retrieve it from the DHT and verify its author key and payload.
- **End-to-end encrypted correspondence:** `node-c` publishes an X25519 recipient public key and `node-a` seals a disposable plaintext using ephemeral X25519, HKDF-SHA256 and ChaCha20-Poly1305 (`EncryptedMessage`). Intermediary `node-b`'s `dump-full-state` JSON is inspected to confirm `CreateEntry` and `CreateRecord` integration, absence of the plaintext and inability to decrypt, while `node-c` retrieves and decrypts the exact message.
- **Scoped capability grants and revocation:** On `node-b`, `setup_cap_grants` creates two native `Transferable` capability grants (`publish_alpha` and `read_control`) and leaves `publish_beta` ungranted. An unprivileged external Ed25519 caller succeeds on `publish_alpha` and `read_control` while failing natively (`zome_call_unauthorized`) on out-of-scope `publish_beta`. After `delete_cap_grant` revokes the alpha grant, the caller fails on `publish_alpha` and still succeeds on `read_control`.
- **Independent `.happ` distribution and tampered copy rejection:** Surviving operator `node-b` publishes a publisher-signed `BundleManifest` on the DHT and holds a mirror copy of the `.happ` bundle. After the original `app/` and `dna/` build directories are deleted, an empty installer directory fetches the `.happ` from `node-b`'s mirror. It rejects a 1-byte modified copy before installation, verifies the Ed25519 publisher signature and SHA-256 digest and installs the verified copy into `fresh-node`.
- **Founder removal, data continuity and portable identity:** After confirming `node-a` is serving, the script stops `node-a`, confirms its admin port closes and deletes its entire sandbox directory. Empty client `fresh-node` joins from empty state, retrieves `node-a`'s original greeting by hash and anchor and verifies a post-founder greeting from `node-b`. Alice's portable Ed25519 member key (first bound to `node-a` via `IdentityBinding`) moves onto `fresh-node` to publish a rotated `IdentityBinding` and fresh `IdentityChallenge`. Both `node-b` and `node-c` validate those entries despite the distinct Lair `AgentPubKey`.
- **Membership revocation and post-revocation identity check:** Surviving `node-b` publishes a charter-signed `MembershipRevocation` targeting `node-c`. After replication, `check_membership` returns `false` on `node-c` and `create_greeting` on `node-c` is denied (`membership_revoked`). Active control `fresh-node` continues writing. Meanwhile `node-c`'s Lair Ed25519 identity signature on a fresh challenge still verifies via both `verify_agent_signature` and standalone Ed25519 verification.

The workflow runs the isolated namespace variant on a GitHub-hosted Linux runner. [Workflow](../../.github/workflows/holochain.yml) · [Evidence](../../results/holochain/README.md).

**The lab measures native discovery, membrane admission, founder loss recovery, portable key delegation, end-to-end encryption, bundle verification and scoped capability enforcement.**
