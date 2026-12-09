import assert from "node:assert/strict";
import { publicKeyOf } from "@filoz/keysmith";
import { getAddress } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { describe, it } from "vitest";
import { keyAgreementMessage, legacySetupPath, parseSetupLink, verifyKeyAgreementKey } from "./setupLink";

const LOWERCASE = "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266";
const CHECKSUMMED = getAddress(LOWERCASE);

const link = (query: string) => parseSetupLink(new URLSearchParams(query));
const keyLink = (extra = "") => link(`authorize=${LOWERCASE}&scopes=addPieces&network=calibration${extra}`);

describe("parseSetupLink", () => {
  it("reads a bare link as no request, on the wallet's own network", () => {
    assert.deepEqual(link(""), {
      network: null,
      sessionKey: null,
      keyAgreement: null,
      deposit: null,
      balance: null,
      approvalOnly: false,
      unlimitedApproval: false,
    });
    assert.deepEqual(link("foo=bar"), {
      network: null,
      sessionKey: null,
      keyAgreement: null,
      deposit: null,
      balance: null,
      approvalOnly: false,
      unlimitedApproval: false,
    });
  });

  it("reads a network-only link as the approval and funding steps for that network", () => {
    assert.deepEqual(link("network=mainnet"), {
      network: "mainnet",
      sessionKey: null,
      keyAgreement: null,
      deposit: null,
      balance: null,
      approvalOnly: false,
      unlimitedApproval: false,
    });
  });

  it("reads a complete session-key link", () => {
    assert.deepEqual(keyLink(), {
      network: "calibration",
      sessionKey: { address: CHECKSUMMED, scopes: ["addPieces"], name: null, days: null },
      keyAgreement: null,
      deposit: null,
      balance: null,
      approvalOnly: false,
      unlimitedApproval: false,
    });
  });

  it("reads the fil CLI's signer as the key to authorize", () => {
    assert.deepEqual(link(`signer=${LOWERCASE}&scopes=addPieces&network=mainnet`), {
      network: "mainnet",
      sessionKey: { address: CHECKSUMMED, scopes: ["addPieces"], name: null, days: null },
      keyAgreement: null,
      deposit: null,
      balance: null,
      approvalOnly: false,
      unlimitedApproval: false,
    });
  });

  it("reads a funding link, with and without a deposit", () => {
    assert.deepEqual(link("deposit=2&operator=fwss&network=calibration"), {
      network: "calibration",
      sessionKey: null,
      keyAgreement: null,
      deposit: "2",
      balance: null,
      approvalOnly: false,
      unlimitedApproval: false,
    });
    assert.deepEqual(link("operator=FWSS&network=mainnet"), {
      network: "mainnet",
      sessionKey: null,
      keyAgreement: null,
      deposit: null,
      balance: null,
      approvalOnly: true,
      unlimitedApproval: false,
    });
  });

  it("reads a key and a deposit in one link", () => {
    assert.deepEqual(keyLink("&deposit=1.5"), {
      network: "calibration",
      sessionKey: { address: CHECKSUMMED, scopes: ["addPieces"], name: null, days: null },
      keyAgreement: null,
      deposit: "1.5",
      balance: null,
      approvalOnly: false,
      unlimitedApproval: false,
    });
  });

  it("carries a suggested name, cleaned like any other key name, and treats an unusable one as none", () => {
    const name = (value: string) => {
      const result = keyLink(`&name=${encodeURIComponent(value)}`);
      return "sessionKey" in result ? result.sessionKey?.name : "refused";
    };
    assert.deepEqual(["  filecoin-cli  ", "ci‮vne.yek", "x".repeat(80), "", "‮"].map(name), [
      "filecoin-cli",
      "civne.yek",
      "x".repeat(64),
      null,
      null,
    ]);
  });

  it("carries suggested days, capped, and treats unusable days as none", () => {
    const days = (value: string) => {
      const result = keyLink(`&days=${value}`);
      return "sessionKey" in result ? result.sessionKey?.days : "refused";
    };
    assert.deepEqual(["7", "365", "366", "0", "1.5", "soon"].map(days), [7, 365, 365, null, null, null]);
  });

  it("refuses a key request with a bad or missing address, reporting the address first", () => {
    assert.deepEqual(link("scopes=addPieces&network=mainnet"), { error: "not-an-address" });
    assert.deepEqual(link("authorize=&scopes=addPieces&network=mainnet"), { error: "not-an-address" });
    assert.deepEqual(link("authorize=0xnope"), { error: "not-an-address" });
    assert.deepEqual(link(`authorize=0x${LOWERCASE.slice(2).toUpperCase()}&scopes=addPieces&network=mainnet`), {
      error: "bad-checksum",
    });
  });

  it("refuses a request whose network is missing or misspelled, so the wallet's chain can never stand in", () => {
    assert.deepEqual(link(`authorize=${LOWERCASE}&scopes=addPieces`), { error: "no-network" });
    assert.deepEqual(link(`authorize=${LOWERCASE}&network=calibraiton`), { error: "no-network" });
    assert.deepEqual(link("deposit=2&operator=fwss"), { error: "no-network" });
  });

  it("refuses a key request with no usable scopes", () => {
    assert.deepEqual(link(`authorize=${LOWERCASE}&network=calibration`), { error: "no-scopes" });
    assert.deepEqual(link(`authorize=${LOWERCASE}&scopes=nope&network=calibration`), { error: "no-scopes" });
  });

  it("refuses a deposit it names but cannot read, instead of setting up without one", () => {
    for (const deposit of ["", "0", "junk", "-1", "1e3"]) {
      assert.deepEqual(link(`deposit=${deposit}&network=mainnet`), { error: "bad-deposit" }, deposit);
    }
    assert.deepEqual(keyLink("&deposit=0"), { error: "bad-deposit" });
  });

  it("asks only for the approval when the link names the operator or the approval, but no deposit", () => {
    const approvalOnly = (query: string) => {
      const result = link(query);
      return "error" in result ? result.error : result.approvalOnly;
    };
    assert.deepEqual(
      [
        "operator=fwss&network=mainnet",
        "approval=unlimited&network=mainnet",
        "operator=fwss&deposit=2&network=mainnet",
        "operator=fwss&balance=2&network=mainnet",
        "network=mainnet",
        `authorize=${LOWERCASE}&scopes=addPieces&network=mainnet`,
        "",
      ].map(approvalOnly),
      [true, true, false, false, false, false, false],
    );
  });

  it("reads approval=unlimited as requiring Warm Storage without spending limits", () => {
    assert.deepEqual(link("operator=fwss&network=mainnet&approval=unlimited"), {
      network: "mainnet",
      sessionKey: null,
      keyAgreement: null,
      deposit: null,
      balance: null,
      approvalOnly: true,
      unlimitedApproval: true,
    });
    assert.deepEqual(link("approval=Unlimited&network=calibration"), {
      network: "calibration",
      sessionKey: null,
      keyAgreement: null,
      deposit: null,
      balance: null,
      approvalOnly: true,
      unlimitedApproval: true,
    });
  });

  it("refuses an approval it cannot read, instead of accepting any approval", () => {
    for (const approval of ["", "max", "limited", "true"]) {
      assert.deepEqual(link(`approval=${approval}&network=mainnet`), { error: "bad-approval" }, approval);
    }
    assert.deepEqual(link("approval=unlimited"), { error: "no-network" });
  });

  it("reads balance as the target the tool needs, beside the amount to add", () => {
    const result = link("deposit=10&balance=17.34&network=mainnet");
    assert.deepEqual("error" in result ? result : { deposit: result.deposit, balance: result.balance }, {
      deposit: "10",
      balance: "17.34",
    });
    for (const balance of ["", "0", "junk"]) {
      assert.deepEqual(link(`deposit=10&balance=${balance}&network=mainnet`), { error: "bad-balance" }, balance);
    }
  });

  it("refuses an operator other than Warm Storage", () => {
    assert.deepEqual(link("operator=0x8408502033c418e1bbc97ce9ac48e5528f371a9f&network=mainnet"), {
      error: "bad-operator",
    });
    assert.deepEqual(link("operator=&network=mainnet"), { error: "bad-operator" });
  });

  it("never throws on hostile input", () => {
    for (const input of ["%", "<script>", "a".repeat(10_000), "\u0000"]) {
      const query = `authorize=${encodeURIComponent(input)}&scopes=${encodeURIComponent(input)}&deposit=${encodeURIComponent(input)}`;
      assert.doesNotThrow(() => link(query), input);
    }
  });
});

// Anvil #1, a test key: the session key whose key-agreement key the links carry.
const SESSION = privateKeyToAccount("0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d");
const PUBKEY = publicKeyOf("0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d");
const PUBKEYSIG = await SESSION.signMessage({ message: keyAgreementMessage(PUBKEY) });
const sessionLink = (extra: string) =>
  link(`authorize=${SESSION.address}&scopes=addPieces&network=calibration${extra}`);

describe("parseSetupLink: pubkey and pubkeysig", () => {
  it("reads a session key's key-agreement key and its signature, in lowercase", () => {
    const result = sessionLink(
      `&pubkey=${PUBKEY.toUpperCase().replace("0X", "0x")}&pubkeysig=${PUBKEYSIG}&node=groupKey`,
    );
    assert.ok(!("error" in result));
    assert.deepEqual(result.keyAgreement, {
      pubkey: PUBKEY.toLowerCase(),
      pubkeysig: PUBKEYSIG.toLowerCase(),
      node: "groupKey",
      maxDepth: 7,
    });
    assert.equal(result.sessionKey?.address, SESSION.address);
  });

  it("refuses a pubkey or pubkeysig without a session key to give the Grant to", () => {
    assert.deepEqual(link(`network=calibration&pubkey=${PUBKEY}&pubkeysig=${PUBKEYSIG}`), {
      error: "pubkey-without-key",
    });
    assert.deepEqual(link(`network=calibration&pubkeysig=${PUBKEYSIG}`), { error: "pubkey-without-key" });
  });

  it("refuses a pubkey that is not an uncompressed secp256k1 point", () => {
    const compressed = `0x02${PUBKEY.slice(4, 68)}`;
    for (const pubkey of ["", "junk", compressed, PUBKEY.slice(0, -2), `${PUBKEY}00`]) {
      assert.deepEqual(sessionLink(`&pubkey=${pubkey}&pubkeysig=${PUBKEYSIG}`), { error: "bad-pubkey" }, pubkey);
    }
    // A key with pubkeysig alone names no key at all.
    assert.deepEqual(sessionLink(`&pubkeysig=${PUBKEYSIG}`), { error: "bad-pubkey" });
  });

  it("refuses a pubkey whose signature is missing or malformed", () => {
    for (const extra of ["", "&pubkeysig=", "&pubkeysig=junk", `&pubkeysig=${PUBKEYSIG.slice(0, -2)}`]) {
      assert.deepEqual(sessionLink(`&pubkey=${PUBKEY}${extra}`), { error: "bad-pubkeysig" }, extra);
    }
  });

  const keyLink = (extra: string) => sessionLink(`&pubkey=${PUBKEY}&pubkeysig=${PUBKEYSIG}${extra}`);
  const keyAgreementOf = (extra: string) => {
    const result = keyLink(extra);
    return "error" in result ? result : result.keyAgreement;
  };

  it("reads a group request, URL-encoded, in Keysmith's canonical form", () => {
    assert.deepEqual(keyAgreementOf(`&node=${encodeURIComponent("group:photos/2026")}`), {
      pubkey: PUBKEY.toLowerCase(),
      pubkeysig: PUBKEYSIG.toLowerCase(),
      node: "group:photos/2026",
      maxDepth: 7,
    });
    // An unencoded path reads the same; a decomposed name is stored composed (NFC), as Keysmith derives it.
    assert.equal((keyAgreementOf("&node=group:photos/2026") as { node: string }).node, "group:photos/2026");
    const decomposed = encodeURIComponent("group:cafe\u0301");
    assert.equal((keyAgreementOf(`&node=${decomposed}`) as { node: string }).node, "group:caf\u00e9");
  });

  it("refuses a malformed group path", () => {
    for (const path of ["", "/", "a/", "/a", "a//b", " a", "a /b", "a%2F%2Fb", "+a"]) {
      assert.deepEqual(keyLink(`&node=group:${path}`), { error: "bad-group" }, path);
    }
  });

  it("reads maxdepth from 0 to 7, and refuses anything else", () => {
    for (const depth of [0, 3, 7]) {
      assert.equal(
        (keyAgreementOf(`&node=groupKey&maxdepth=${depth}`) as { maxDepth: number }).maxDepth,
        depth,
        String(depth),
      );
    }
    for (const depth of ["", "8", "-1", "07", "7.0", " 7", "x", "1e0"]) {
      assert.deepEqual(
        keyLink(`&node=groupKey&maxdepth=${encodeURIComponent(depth)}`),
        { error: "bad-maxdepth" },
        depth,
      );
    }
    // maxdepth alone is still an encryption request, and names no key.
    assert.deepEqual(sessionLink("&maxdepth=3"), { error: "bad-pubkey" });
  });

  it("accepts an encryption request for a session key without addPieces", () => {
    const result = link(
      `authorize=${SESSION.address}&scopes=createDataSet&network=calibration&pubkey=${PUBKEY}&pubkeysig=${PUBKEYSIG}&node=groupKey`,
    );
    assert.ok(!("error" in result));
    assert.deepEqual(result.sessionKey, {
      address: SESSION.address,
      scopes: ["createDataSet"],
      name: null,
      days: null,
    });
    assert.equal(result.keyAgreement?.node, "groupKey");
  });

  it("accepts a Grant-only link without scopes (e.g. a read-only key)", () => {
    const result = link(
      `authorize=${SESSION.address}&network=calibration&days=14&pubkey=${PUBKEY}&pubkeysig=${PUBKEYSIG}&node=groupKey`,
    );
    assert.ok(!("error" in result));
    assert.deepEqual(result.sessionKey, { address: SESSION.address, scopes: [], name: null, days: 14 });
    assert.equal(result.keyAgreement?.node, "groupKey");
  });

  it("still refuses a malformed or empty scopes parameter on a Grant link", () => {
    for (const scopes of ["", "nope"]) {
      const query = `authorize=${SESSION.address}&scopes=${scopes}&network=calibration&pubkey=${PUBKEY}&pubkeysig=${PUBKEYSIG}&node=groupKey`;
      assert.deepEqual(link(query), { error: "no-scopes" }, scopes);
    }
  });

  it("reads the same encryption request once the session key has addPieces", () => {
    const result = link(
      `authorize=${SESSION.address}&scopes=createDataSet,addPieces&network=calibration&pubkey=${PUBKEY}&pubkeysig=${PUBKEYSIG}&node=groupKey`,
    );
    assert.ok(!("error" in result));
    assert.equal(result.keyAgreement?.node, "groupKey");
  });

  it("reports bad-pubkey for a group or depth request with no pubkey, even without addPieces", () => {
    const noAddPieces = (extra: string) =>
      link(`authorize=${SESSION.address}&scopes=createDataSet&network=calibration${extra}`);
    assert.deepEqual(noAddPieces("&node=group:photos"), { error: "bad-pubkey" });
    assert.deepEqual(noAddPieces("&maxdepth=3"), { error: "bad-pubkey" });
  });

  it("refuses a keyspace or scope node as a link from an older filecoin-pin", () => {
    for (const node of ["keyspace", "scope:a", "scope:photos/2026"]) {
      const extra = `&pubkey=${PUBKEY}&pubkeysig=${PUBKEYSIG}&node=${encodeURIComponent(node)}`;
      assert.deepEqual(sessionLink(extra), { error: "old-cli" }, node);
    }
  });

  it("refuses any node but the whole group key or a group", () => {
    const nodes = ["", "&node=", "&node=scope", "&node=KEYSPACE", "&node=groupKey/a", "&node=GROUPKEY", "&node=group"];
    for (const node of [...nodes, "&node=Group:a", "&node=keyspace/a", "&node=piece:0x01"]) {
      assert.deepEqual(sessionLink(`&pubkey=${PUBKEY}&pubkeysig=${PUBKEYSIG}${node}`), { error: "bad-node" }, node);
    }
    // A node alone still names no key to wrap the Grant to.
    assert.deepEqual(sessionLink("&node=groupKey"), { error: "bad-pubkey" });
  });
});

describe("verifyKeyAgreementKey", () => {
  it("accepts the session key's own signature over its key-agreement key", async () => {
    assert.equal(await verifyKeyAgreementKey(SESSION.address, { pubkey: PUBKEY, pubkeysig: PUBKEYSIG }), true);
  });

  it("refuses a signature by another key", async () => {
    const other = privateKeyToAccount("0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a");
    const pubkeysig = await other.signMessage({ message: keyAgreementMessage(PUBKEY) });
    assert.equal(await verifyKeyAgreementKey(SESSION.address, { pubkey: PUBKEY, pubkeysig }), false);
  });

  it("refuses a key-agreement key other than the one signed", async () => {
    const tampered = publicKeyOf("0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a");
    assert.equal(await verifyKeyAgreementKey(SESSION.address, { pubkey: tampered, pubkeysig: PUBKEYSIG }), false);
  });
});

describe("legacySetupPath", () => {
  const path = (pathname: string, query: string) => legacySetupPath(pathname, new URLSearchParams(query));

  it("moves a session keys authorize link to the setup page with its query intact", () => {
    assert.equal(
      path("/console/session-keys", `authorize=${LOWERCASE}&scopes=addPieces&network=mainnet&name=cli&days=7`),
      `/console/setup?authorize=${LOWERCASE}&scopes=addPieces&network=mainnet&name=cli&days=7`,
    );
    // A broken pairing request still lands where its error is explained.
    assert.equal(path("/console/session-keys", "scopes=addPieces"), "/console/setup?scopes=addPieces");
  });

  it("moves a dashboard funding link, with or without a deposit", () => {
    assert.equal(
      path("/console", "deposit=2&operator=fwss&network=mainnet"),
      "/console/setup?deposit=2&operator=fwss&network=mainnet",
    );
    assert.equal(path("/console", "operator=fwss&network=mainnet"), "/console/setup?operator=fwss&network=mainnet");
  });

  it("leaves revoke links, plain pages, and other console pages where they are", () => {
    assert.equal(path("/console/session-keys", `revoke=${LOWERCASE}&network=mainnet`), null);
    assert.equal(path("/console/session-keys", `authorize=${LOWERCASE}&revoke=${LOWERCASE}&network=mainnet`), null);
    assert.equal(path("/console/session-keys", ""), null);
    assert.equal(path("/console", ""), null);
    assert.equal(path("/console", "network=mainnet"), null);
    assert.equal(path("/console/notifications", "deposit=2"), null);
    assert.equal(path("/console/setup", "deposit=2&network=mainnet"), null);
  });
});
