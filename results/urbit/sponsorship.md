# Urbit sponsorship and independent infrastructure

**Status:** Layer 1 contract exercise completed on 2026-12-07 Mountain time. Network operations and a live sponsorship change remain untested. See the [Vere continuity and pier portability record](README.md) for separate isolated fake-ship (`-F`) runtime and loopback Ames observations.

## 1. Reproduce the contract observation

Use the [Urbit lab instructions](../../lab/urbit/README.md). The local run used Linux x86-64, Python 3.12.9, Py-EVM 0.12.1b1 and solc 0.4.24. The compiler checksum matched and the run exited 0. The fixture compiled the original contracts with optimization and deployed them to an empty in-memory ledger. The point holder and both sponsors used different accounts. [Azimuth source at the tested revision](https://github.com/urbit/azimuth/tree/bcf1d7bcf64cd73a3688434feb786be39a116819)

| Action | Observed state of star 256 |
|---|---|
| Galaxy 0 spawned a star and the intended holder accepted ownership | Galaxy 0 was the sponsor. The holder owned the star. |
| Holder requested galaxy 1 as sponsor | Escape request was pending. Galaxy 0 still sponsored the star. |
| Galaxy 1 rejected the request | The request cleared and galaxy 0 remained the sponsor. |
| Holder requested again and galaxy 1 adopted the star | The ledger reported galaxy 1 as sponsor and the same holder as owner. Galaxy 0 took no action during either request. |

This establishes the consent boundary for these contract revisions and the Layer 1 flow. It leaves every network acceptance test open. The simulation has one ledger, one host and no Vere, Ames, Bridge, rollup processor or membership issuer. The Round 2 technical score remains provisional.

## 2. Dependencies beyond the contract

| Operational question | Published behavior and follow-up |
|---|---|
| Can another sponsor replace the original operator? | The Bridge procedure requires the new sponsor to accept and discusses changing the source of software updates separately. Test routing and software updates independently after the sponsorship change. [Bridge instructions](https://docs.urbit.org/user-manual/id/using-bridge) |
| Can a new ship join using only independently operated infrastructure? | Jael's boot documentation describes initial PKI data and galaxy naming. Ames documents use of peer keys and relaying. Exercise empty-state onboarding separately from an already-connected exchange. [Jael tasks](https://docs.urbit.org/urbit-os/kernel/jael/tasks) · [Ames](https://docs.urbit.org/urbit-os/kernel/ames) |
| What must a star operator maintain? | The operations manual describes the star's network and software-update duties for dependent planets. Measure these after a star outage with fresh and existing ships. [Star and galaxy operations](https://docs.urbit.org/user-manual/os/stars-and-galaxies) |
| Does the same observation cover Layer 2 or a fake ship? | Layer 2 has its own sponsorship transitions. Development ships use deterministic fake keys and can communicate without a realistic sponsor chain. Each configuration needs a separate trial. [Layer 2 actions](https://docs.urbit.org/urbit-id/l2/l2-actions) · [Fake ship networking](https://docs.urbit.org/build-on-urbit/environment) |

**Ownership survived the local change of sponsor. Live onboarding remains an open question.**
