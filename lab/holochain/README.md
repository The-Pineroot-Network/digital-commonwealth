# Holochain conductor lab

This disposable lab exercises Holochain 0.7.2 with its native conductor, `hc` CLI and a minimal Rust WebAssembly zome pair. It uses the Kitsune2 bootstrap server with iroh relay support from the same release. The launcher, Moss and member-facing applications remain outside this experiment. No technology, hosting platform or language is selected.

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
  ip -brief address
  test -z "$(ip route show default)"
  if timeout 4 getent ahosts example.net; then
    echo "Conventional name resolution unexpectedly succeeded" >&2
    exit 1
  fi
  exec python3 lab/holochain/run.py --require-isolated --offline-build
'
```

## What the script verifies

The script compiles a disposable integrity zome (`hdi` 0.8.2) and coordinator zome (`hdk` 0.7.2) under `zomes/`, then packs a one-role `commonwealth-hello` DNA and hApp. It starts a loopback Kitsune2 bootstrap and iroh relay endpoint, launches three conductors (`node-a`, `node-b` and `node-c`) with separate sandbox directories, keystores and agent keys, and waits for peer discovery and genesis integration.

It then exercises three behaviors over Holochain's native admin and app WebSocket APIs:

- **Signed public entry replication:** Founder `node-a` publishes a signed `Greeting` entry linked to a shared anchor; `node-b` and `node-c` retrieve it from the DHT and verify its author key and payload.
- **Scoped capability grants and revocation:** On `node-b`, `setup_cap_grants` creates two native `Transferable` capability grants (`publish_alpha` and `read_control`), leaving `publish_beta` ungranted. An unprivileged external Ed25519 caller succeeds on `publish_alpha`, is rejected natively (`zome_call_unauthorized`) on out-of-scope `publish_beta`, succeeds on `read_control`, fails on `publish_alpha` after `delete_cap_grant` revokes the alpha grant and still succeeds on `read_control`.
- **Founder removal and fresh-node continuity:** After confirming `node-a` is serving, the script stops `node-a`, confirms its admin port closes and deletes its entire sandbox directory. A fourth conductor (`fresh-node`) joins from empty state via the local bootstrap endpoint, retrieves `node-a`'s original signed greeting by action hash and anchor from the surviving DHT and verifies a new post-founder greeting published by surviving `node-b`.

The workflow runs the isolated namespace variant on a GitHub-hosted Linux runner. [Workflow](../../.github/workflows/holochain.yml) · [Evidence](../../results/holochain/README.md).

**The lab measures native discovery, founder loss recovery and scoped capability enforcement.**
