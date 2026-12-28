# Commonwealth JavaScript workspace

This workspace holds the `@commonwealth/*` packages and the `cw` CLI that run The Pineroot Network on Holepunch. The design is in [architecture](../docs/architecture.md) and [specifications](../docs/specifications.md).

## Workspace layout

| Path | Package | What it does |
|---|---|---|
| [packages/charter/](packages/charter/index.js) | `@commonwealth/charter` | Ed25519 and X25519 member keys, device subkeys, 2-of-3 Shamir friend recovery, single-use invites, the 1-of-1 or 2-of-3 steward ledger and `--fork-from` |
| [packages/mesh/](packages/mesh/index.js) | `@commonwealth/mesh` | Numeric HyperDHT bootstraps, Hyperswarm replication, blind offline mailboxes, signed contact bundles, `.cwbackup` archives and four survival drills |
| [packages/sdk/](packages/sdk/index.js) | `@commonwealth/sdk` | The eight sandboxed app capabilities of [capabilities-v0.json](../specs/capabilities-v0.json) (`identity`, `authorization`, `storage`, `communications`, `publishing`, `federation`, `event` and `applicationDiscovery`) and `pear://` verification |
| [cli/cw.js](cli/cw.js), [cli/operator_daemon.js](cli/operator_daemon.js), [cli/mail_bridge_daemon.js](cli/mail_bridge_daemon.js) and [cli/vpn_gateway_daemon.js](cli/vpn_gateway_daemon.js) | `cw` CLI and daemons | Member, steward and operator commands (`cw`), the raw-UDP operator node daemon, the inbound/outbound mail bridge daemon and the WireGuard VPN exit gateway daemon |
| [client/](client/index.js) | Member client | Persistent `MemberClientSession` over `@commonwealth/sdk` and a browser UI on `127.0.0.1` (`cw app`) with rooms, mail and WireGuard VPN setup |
| [services/](services/index.js) | Member services | End-to-end encrypted channels, opt-in public archives, blind-mirrored private mail and P2P `git bundle` repository sharing |
| [bridges/](bridges/index.js) | Optional bridges | Two-way Urbit ship attestations ([commonwealth-bridge.hoon](bridges/urbit/desk/app/commonwealth-bridge.hoon)), Nostr BIP-340 public event export, the Resend `pineroot.net` zero-plaintext mail bridge ([resend_mail_bridge.js](bridges/resend/resend_mail_bridge.js)) and the Charter-backed WireGuard VPN exit gateway ([wireguard_vpn_gateway.js](bridges/wireguard/wireguard_vpn_gateway.js) and [qr.js](bridges/wireguard/qr.js)) |
| [test/](test/vpn_gateway_daemon.test.js) | Daemon tests | Integration tests for [operator_daemon.test.js](test/operator_daemon.test.js), [mail_bridge_daemon.test.js](test/mail_bridge_daemon.test.js) and [vpn_gateway_daemon.test.js](test/vpn_gateway_daemon.test.js) |

## Locked dependencies and licenses

The manifest pins `hypercore@11.41.2`, `hyperdht@6.37.0` and `hyperswarm@4.17.2`. All 81 locked npm packages carry permissive Apache-2.0, MIT or ISC licenses.

## Test and drill commands

GitHub Actions runs the test suite in six shards through [run-shard.sh](../scripts/run-shard.sh). To check one layer locally, run its targeted suite or the survival drills from `commonwealth/`:

```bash
cd commonwealth

# Targeted layer suites (prefer single-file or targeted verification locally)
npm run test:charter
npm run test:mesh
npm run test:sdk
npm run test:cli
npm run test:client
npm run test:operator
npm run test:services
npm run test:bridges

# Single-file operator or VPN daemon check
node --test test/vpn_gateway_daemon.test.js

# Full workspace multi-node suite (executed in CI across parallel shards)
npm test

# Execute the four survival drills (founder loss, device loss, blind mirror and cold restore)
npm run drills
```

## CLI usage

Run `cw.js`, `operator_daemon.js`, `mail_bridge_daemon.js` and `vpn_gateway_daemon.js` with `node` from `commonwealth/`:

```bash
cd commonwealth

# 1. Initialize a 1-of-1 founder-steward ledger (pass --stewards 3 --threshold 2 for 2-of-3 co-stewards)
node cli/cw.js init-stewards --dir ./stewards --name "The Pineroot Network" --bootstrap 127.0.0.1:49737

# 2. Verify a DNS-free signed contact bundle
node cli/cw.js contact-verify --bundle ./stewards/contact-bundle.json

# 3. Issue a single-use zero-PII invitation
node cli/cw.js invite --dir ./stewards --ttl 86400 --hint founding-cohort

# 4. Onboard a member device and generate 2-of-3 Shamir recovery shares
node cli/cw.js onboard --dir ./alice --label alice --invite "cw-invite:v0:..." --passphrase "passphrase" --stewards-dir ./stewards

# 5. Recover member identity from any two Shamir shares
node cli/cw.js recover --share1 ./alice/shamir-share-1.json --share2 ./alice/shamir-share-3.json --label alice --out ./alice-recovered --passphrase "passphrase"

# 6. Create and restore an encrypted scrypt and ChaCha20-Poly1305 backup
node cli/cw.js backup --source ./stewards --out ./stewards.cwbackup --passphrase "backup-passphrase" --operator steward-b
node cli/cw.js restore --in ./stewards.cwbackup --target ./stewards-restored --passphrase "backup-passphrase"

# 7. Sanitize a consenting Test 12 usability observation
node cli/cw.js record-test12 --in ./raw-test12.json --out ./sanitized-test12.json

# 8. Run the four survival drills and print operator, mail-bridge and VPN daemon flags
node cli/cw.js drills --json
node cli/operator_daemon.js --help
node cli/mail_bridge_daemon.js --help
node cli/vpn_gateway_daemon.js --help

# 9. Fork a steward ledger onto a new operator while preserving active member identities
node cli/cw.js init-stewards --dir ./forked --name "Forked Pineroot Network" --bootstrap 203.0.113.50:49737 --fork-from ./stewards/charter-ledger.json

# 10. Daily member CLI commands, authenticated outbound mail relay and loopback 127.0.0.1 browser app
node cli/cw.js status --dir ./alice --passphrase "passphrase"
node cli/cw.js room create --dir ./alice --passphrase "passphrase" --slug general --title "General"
node cli/cw.js room post --dir ./alice --passphrase "passphrase" --slug general --text "Hello Pineroot"
node cli/cw.js mail send --dir ./alice --passphrase "passphrase" --to bob --subject "Greetings" --body "Encrypted peer mail"
node cli/cw.js mail send --dir ./alice --passphrase "passphrase" --to outsider@example.com --subject "Greetings" --body "External letter" --acknowledge-gateway --mail-relay-url https://mail.pineroot.net/v1/outbound
node cli/cw.js git publish --dir ./alice --passphrase "passphrase" --repo-dir ./my-repo --slug my-repo
node cli/cw.js git clone --dir ./alice --passphrase "passphrase" --feed <64-hex-feed-key> --target ./cloned-repo
node cli/cw.js app --dir ./alice --passphrase "passphrase" --host 127.0.0.1 --port 49740 --mail-relay-url https://mail.pineroot.net/v1/outbound

# 11. Charter-backed WireGuard VPN exit enrollment, config export and revocation
node cli/cw.js vpn gateway-add --dir ./alice --passphrase "passphrase" --name exit-a --gateway-pub <64-hex-gateway-pub> --feed <64-hex-gateway-feed-key>
node cli/cw.js vpn gateways --dir ./alice --passphrase "passphrase" --sync
node cli/cw.js vpn enroll --dir ./alice --passphrase "passphrase" --gateway exit-a --device laptop
node cli/cw.js vpn list --dir ./alice --passphrase "passphrase" --gateway exit-a
node cli/cw.js vpn config --dir ./alice --passphrase "passphrase" --gateway exit-a --device laptop --qr
node cli/cw.js vpn revoke --dir ./alice --passphrase "passphrase" --gateway exit-a --device laptop
```

**Root access to your own identity.**
