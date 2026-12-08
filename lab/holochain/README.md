# Holochain conductor lab

This disposable lab exercises Holochain 0.7.2 with its native conductor and `hc` CLI. It uses the Kitsune2 bootstrap server with iroh relay support from the same release. The launcher, Moss and member-facing applications remain outside this experiment. No technology, hosting platform or language is selected.

## Run

Use x86-64 Linux with Bash, Python 3.8 or later, curl and GNU coreutils. From the repository root, provision the three release binaries into a temporary directory. The installer checks their SHA-256 digests before making them executable. [Official Holochain release](https://github.com/holochain/holochain/releases/tag/holochain-0.7.2).

```sh
tool_dir=$(mktemp -d)
bash lab/holochain/install-binaries.sh "$tool_dir"
PATH="$tool_dir:$PATH" python3 lab/holochain/run.py
```

To exercise the same fixture with upstream connectivity and conventional DNS denied, provision the binaries first. Run with a fresh network namespace that contains only loopback. This variant requires Linux user and network namespaces, `ip` and `getent`.

```sh
PATH="$tool_dir:$PATH" unshare --user --map-root-user --net bash -c '
  set -e
  ip link set lo up
  ip -brief address
  ip route
  if timeout 4 getent ahostsv4 example.net; then
    echo "Conventional name resolution unexpectedly succeeded" >&2
    exit 1
  fi
  exec python3 lab/holochain/run.py
'
```

## What the script verifies

The script packs a DNA with no zomes and a one-role hApp. It allocates a loopback bootstrap and relay endpoint, then provisions three sandboxes with separate conductor directories, keystores and agent keys. A stateless admin CLI in an empty working directory confirms that all three have enabled probe cells for one DNA hash. Each conductor must discover all three identities and integrate a genesis DHT operation for every agent. The script then starts a fourth sandbox from empty state with the same hApp and local bootstrap endpoint and checks for four identities and four integrated genesis authors on each conductor.

The workflow runs the loopback fixture on a standard GitHub-hosted Linux runner. The namespace variant adds an egress and name-resolution control. [Workflow](../../.github/workflows/holochain.yml) · [Evidence](../../results/holochain/README.md).

**The lab measures native discovery and genesis integration.**
