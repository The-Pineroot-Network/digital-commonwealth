#!/usr/bin/env bash
# Provision upstream contract sources and a checked compiler, then run a local EVM.
set -euo pipefail

lab=$(cd "$(dirname "$0")" && pwd)
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
cd "$work"

checkout() {
    local repository=$1 revision=$2 directory=$3
    git init -q "$directory"
    git -C "$directory" fetch -q --depth 1 "https://github.com/$repository.git" "$revision"
    git -C "$directory" checkout -q --detach FETCH_HEAD
    test "$(git -C "$directory" rev-parse HEAD)" = "$revision"
}

checkout urbit/azimuth bcf1d7bcf64cd73a3688434feb786be39a116819 azimuth
checkout OpenZeppelin/openzeppelin-contracts 0e65947efbffc592cffea8c2ae9d3b8e11659854 openzeppelin-solidity
curl -fsSL --retry 3 'https://raw.githubusercontent.com/ethereum/solc-bin/gh-pages/linux-amd64/solc-linux-amd64-v0.4.24+commit.e67f0147' -o solc
echo '665675b9e0431c2572d59d6a7112afbdc752732ea0ce9aecf1a1855f28e02a09  solc' | sha256sum -c -
chmod +x solc
./solc --optimize --allow-paths "$work" --combined-json abi,bin \
    azimuth/contracts/{Azimuth,Claims,Ecliptic,Polls}.sol > contracts.json
python "$lab/sponsorship.py" contracts.json
