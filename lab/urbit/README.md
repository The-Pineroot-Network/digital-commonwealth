# Urbit sponsorship and ship continuity

The Urbit lab contains two separate component exercises. No foundational technology, hosting provider, implementation language, legal structure or member application has been selected.

| Exercise | Script | What it tests | What stays outside |
|---|---|---|---|
| Layer 1 sponsorship | [run.sh](run.sh) | Azimuth and Ecliptic escape, rejection and adoption on an in-memory EVM | Vere runtime, Ames packets, Layer 2 rollup and live Ethereum nodes |
| Vere 3+1 ship Commonwealth Hello | [ship-continuity.sh](ship-continuity.sh) | Offline fake-ship (`-F`) boot, `%commonwealth` Clay desk distribution, `%hello` Gall state machine, sealed correspondence, pier migration and founder removal inside an isolated namespace | Live Azimuth PKI onboarding, public galaxy routing and member usability (`12`) |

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

## 2. Isolated Vere 3+1 ship Commonwealth Hello exercise

The continuity fixture downloads and SHA-256-verifies the pinned `vere-v4.6` Linux x86-64 binary (`linux-x86_64.tgz`) and the pinned `urbit-v4.6.pill` bootstrap pill during online provisioning (or verifies cached copies when `URBIT_ASSET_CACHE` is set). It then enters an isolated Linux namespace (`unshare --user --map-root-user --net --mount --fork`) with loopback `lo` only, empty `/etc/resolv.conf` and `hosts: files` `/etc/nsswitch.conf`.

On x86-64 Linux with unprivileged user namespaces, `ip`, `getent`, `curl`, `sha256sum` and Python 3, run from the repository root:

```sh
bash lab/urbit/ship-continuity.sh /tmp/urbit-evidence
```

Inside the isolated namespace, [ship_experiment.py](ship_experiment.py) exercises a custom Hoon Gall agent ([hello.hoon](desk/app/hello.hoon)) packaged in the `%commonwealth` Clay desk ([desk.bill](desk/desk.bill) and [sys.kelvin](desk/sys.kelvin)) across a 3+1 fake-ship (`-F`) topology:

| Role | Ship | Pier path | Purpose in fixture |
|---|---|---|---|
| Founder A | `~zod` | `operator-a/zod` | Initial steward, merges `%base`, commits `%commonwealth`, initializes `%hello`, admits `~bud` and adds `~nec` as co-steward before permanent deletion |
| Surviving operator B | `~nec` | `operator-b/nec` | Installs `%commonwealth` from `~zod`, publishes `%commonwealth`, relays sealed correspondence without decrypting and serves post-founder Clay installs and governance |
| Surviving operator C / Alice | `~bud` | `operator-c/bud` -> `operator-c-migrated/bud` | Installs `%commonwealth`, tests `%alpha` acceptance and `%beta` rejection, migrates its pier offline, decrypts sealed correspondence and tests scope and membership revocation |
| Clean replacement client D | `~wes` | `operator-d/wes` | Boots empty after `~zod` is stopped and deleted, installs `%commonwealth` from `~nec`, runs tamper controls, syncs pre-founder state and publishes post-founder |

1. Verify that external IPv4 and IPv6 routes, conventional name resolution for `urbit.org` and external HTTP egress fail, and verify that a non-fake comet boot fails offline (`comet-stars.jam`).
2. Boot `~zod`, `~nec` and `~bud` concurrently with `-F` from the verified pill, merge `%base` into `%commonwealth` on `~zod`, copy [desk.bill](desk/desk.bill) and [hello.hoon](desk/app/hello.hoon), commit, install and run `|public %commonwealth`.
3. Have `~nec` and `~bud` install `%commonwealth` over loopback Ames (`|install ~zod %commonwealth`), run `|public %commonwealth` on `~nec`, confirm matching Clay `%cz` Merkle hashes and follow `~zod` in `%hello`.
4. Add `~nec` as co-steward, admit `~bud`, grant `%alpha` and `%control`, verify `%alpha` publication replicates to `~nec` and confirm `%beta` is rejected.
5. Send a sealed payload from `~zod` to `~bud` through intermediary `~nec` (`Curve25519` ECDH, `Ed25519` signature, `AES-256-CTR` and `HMAC-SHA256`), verify `~nec` fails decryption and holds zero plaintext in JSON state or `.urb` storage.
6. Shut down `~zod` cleanly and delete `operator-a/zod`, confirming `~nec` receives no `|hi ~zod` acknowledgement.
7. Stop `~bud`, confirm `~nec` gets no immediate `|hi ~bud` acknowledgement, move `operator-c/bud` to `operator-c-migrated/bud`, restart `~bud` offline, verify persisted identity, event count, queued `|hi` delivery and recipient decryption of `~zod`'s sealed envelope via `~nec`.
8. Boot clean `~wes` after `~zod`'s deletion, install `%commonwealth` directly from `~nec`, verify matching Clay `%cz` hash and SHA-256 digests, test 1-byte mutation failure under `sha256sum --check` and Clay `%cz` plus invalid-Hoon compilation rejection in a scratch `%tamper` desk and sync `~bud`'s pre-founder greeting from `~nec`.
9. Have surviving steward `~nec` revoke `%alpha` (confirming `~nec` and `~wes` reject `%alpha` retries while `%control` still succeeds), revoke `~bud`'s membership (confirming `~nec` and `~wes` reject writes while `~bud`'s `@p` identity persists via direct Ames `|hi ~wes`) and admit `~wes` to publish a verified post-founder greeting.

See the [sponsorship record](../../results/urbit/sponsorship.md) and the [Vere continuity record](../../results/urbit/README.md).

**Clay distribution and Gall state survival hold across founder deletion once runtime binaries, bootstrap pill and co-steward state are provisioned.**
