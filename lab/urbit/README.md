# Urbit sponsorship and ship continuity

The Urbit lab contains two separate component exercises. No foundational technology, hosting provider, implementation language, legal structure or member application has been selected.

| Exercise | Script | What it tests | What stays outside |
|---|---|---|---|
| Layer 1 sponsorship | [run.sh](run.sh) | Azimuth and Ecliptic escape, rejection and adoption on an in-memory EVM | Vere runtime, Ames packets, Layer 2 rollup and live Ethereum nodes |
| Vere ship continuity | [ship-continuity.sh](ship-continuity.sh) | Offline fake-ship (`-F`) boot from a pinned pill, loopback Ames (`\|hi`) and pier migration inside an isolated namespace | Live Azimuth PKI onboarding, public galaxy routing and member authorization |

## 1. Layer 1 sponsorship

Test the Layer 1 sponsorship relationship in Urbit's Azimuth and Ecliptic contracts. The fixture runs an in-memory EVM with disposable accounts for the star holder, the old galaxy, the prospective sponsor and the initial contract deployer. All transactions use the local provider. No chain account or real Urbit point is needed.

On Linux x86-64 with Python 3.12, Git, curl and sha256sum, run from the repository root:

```sh
python3.12 -m venv /tmp/dc-urbit-venv
. /tmp/dc-urbit-venv/bin/activate
python -m pip install -r lab/urbit/requirements.txt
lab/urbit/run.sh
```

Provisioning retrieves two exact source commits and a checksum-pinned Solidity compiler. Once compiled, the Python experiment invokes the bytecode directly in memory. The treasury proxy is unused in this exercise. Network-key fields use disposable fixtures. The exercise ends before any ship boots.

## 2. Isolated Vere ship continuity and pier portability

The continuity fixture downloads and SHA-256-verifies the pinned `vere-v4.6` Linux x86-64 binary (`linux-x86_64.tgz`) and the pinned `urbit-v4.6.pill` bootstrap pill during online provisioning. It then enters an isolated Linux namespace (`unshare --user --map-root-user --net --mount --fork`) with loopback `lo` only, empty `/etc/resolv.conf` and `hosts: files` `/etc/nsswitch.conf`.

On x86-64 Linux with unprivileged user namespaces, `ip`, `getent`, `curl`, `sha256sum` and Python 3, run from the repository root:

```sh
bash lab/urbit/ship-continuity.sh /tmp/urbit-evidence
```

Inside the isolated namespace, [ship_experiment.py](ship_experiment.py) verifies that external IPv4/IPv6 routes, conventional name resolution for `urbit.org` and external HTTP egress fail, records that a non-fake comet boot fails without upstream `comet-stars.jam` access, boots `~zod` and `~nec` concurrently with `-F` from the verified pill, exchanges loopback Ames `|hi` operations carrying a fresh `Commonwealth Hello` run token, stops `~nec`, verifies `~zod` receives no acknowledgement while `~nec` is stopped, moves `~nec`'s pier directory to a replacement operator path, restarts `~nec` offline and verifies persisted Dojo state and bidirectional Ames communication.

See the [sponsorship record](../../results/urbit/sponsorship.md) and the [Vere continuity record](../../results/urbit/README.md).

**A sponsor change requires a new sponsor, and local pier portability depends on pre-provisioned runtime state.**
