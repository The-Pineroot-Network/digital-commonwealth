"""Exercise the pinned Urbit contracts using disposable local EVM accounts."""
import json
import sys

from web3 import EthereumTesterProvider, Web3


def main(artifact_path):
    with open(artifact_path) as stream:
        contracts = json.load(stream)["contracts"]
    web3 = Web3(EthereumTesterProvider())
    initiator, original, replacement, holder = web3.eth.accounts[:4]

    def transact(call, sender):
        receipt = web3.eth.wait_for_transaction_receipt(call.transact({"from": sender}))
        if receipt.status != 1:
            raise RuntimeError("Local transaction failed")
        return receipt

    def deploy(name, *args):
        artifact = contracts[f"azimuth/contracts/{name}.sol:{name}"]
        abi = json.loads(artifact["abi"])
        factory = web3.eth.contract(abi=abi, bytecode=artifact["bin"])
        receipt = transact(factory.constructor(*args), initiator)
        return web3.eth.contract(address=receipt.contractAddress, abi=abi)

    azimuth = deploy("Azimuth")
    polls = deploy("Polls", 432000, 432000)
    claims = deploy("Claims", azimuth.address)
    unused = "0x" + "00" * 20
    ecliptic = deploy("Ecliptic", unused, azimuth.address, polls.address, claims.address, unused)
    transact(azimuth.functions.transferOwnership(ecliptic.address), initiator)
    transact(polls.functions.transferOwnership(ecliptic.address), initiator)
    ledger, logic = azimuth.functions, ecliptic.functions
    for galaxy, owner in [(0, original), (1, replacement)]:
        transact(logic.createGalaxy(galaxy, owner), initiator)
        transact(logic.transferPoint(galaxy, owner, False), owner)
        transact(logic.configureKeys(galaxy, bytes([1 + galaxy]) * 32,
                                     bytes([3 + galaxy]) * 32, 1, False), owner)

    star = 256
    transact(logic.spawn(star, holder), original)
    transact(logic.transferPoint(star, holder, False), holder)
    assert ledger.isSponsor(star, 0).call() and ledger.isOwner(star, holder).call()
    print("Initial state: star 256 belongs to holder and is sponsored by galaxy 0")

    transact(logic.escape(star, 1), holder)
    assert ledger.isRequestingEscapeTo(star, 1).call() and ledger.isSponsor(star, 0).call()
    print("Holder requested galaxy 1; galaxy 0 remains sponsor while pending")
    transact(logic.reject(star), replacement)
    assert not ledger.isRequestingEscapeTo(star, 1).call() and ledger.isSponsor(star, 0).call()
    print("Galaxy 1 declined; original sponsor retained")

    transact(logic.escape(star, 1), holder)
    transact(logic.adopt(star), replacement)
    assert not ledger.isRequestingEscapeTo(star, 1).call()
    assert ledger.isSponsor(star, 1).call() and ledger.isOwner(star, holder).call()
    print("Galaxy 1 accepted; new sponsor verified, original star owner retained")


if __name__ == "__main__":
    main(sys.argv[1])
