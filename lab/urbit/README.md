# Urbit sponsorship

Test the Layer 1 sponsorship relationship in Urbit's Azimuth and Ecliptic contracts. The fixture runs an in-memory EVM with disposable accounts for the star holder, the old galaxy, the prospective sponsor and the initial contract deployer. All transactions use the local provider. No chain account or real Urbit point is needed.

On Linux x86-64 with Python 3.12, Git, curl and sha256sum, run from the repository root:

```sh
python3.12 -m venv /tmp/dc-urbit-venv
. /tmp/dc-urbit-venv/bin/activate
python -m pip install -r lab/urbit/requirements.txt
lab/urbit/run.sh
```

Provisioning retrieves two exact source commits and a checksum-pinned Solidity compiler. Once compiled, the Python experiment invokes the bytecode directly in memory. The treasury proxy is unused in this exercise. Network-key fields use disposable fixtures. The exercise ends before any ship boots.

See the [run record and independent infrastructure questions](../../results/urbit/sponsorship.md).

**A sponsor change requires the participation of a new sponsor.**
