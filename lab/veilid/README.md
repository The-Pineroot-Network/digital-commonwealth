# Veilid signed bootstrap records

This component experiment runs two local native tests from the upstream v0.5.8 source. They exercise the configuration used to supply signed bootstrap records to another participant over UDP or TCP. One trial has an empty bootstrap list. The other supplies an unresolvable bootstrap hostname. In each case the upstream fixture creates a new signing key and compares the two received records with the expected signed record. [Pinned upstream fixture](https://gitlab.com/veilid/veilid/-/blob/759da70be95497cfaa2e0bb8c122b16c8cac449e/veilid-server/src/tests/bootstrap_records.rs)

Run `lab/veilid/run.sh` on x86-64 Linux with the Rust compiler, Cargo, a native build toolchain, Git, jq, iproute2 and unprivileged user and network namespaces. Provisioning fetches the pinned source and builds from its Cargo.lock. The exercise runs inside a new namespace with a dummy LAN interface and no external route. Upstream uses a non-loopback interface to assign a routing domain. The two tests start a temporary record generator and a serving node. Independent node admission and durable storage require different trials.

**A bootstrap response is one step in joining a network.**
