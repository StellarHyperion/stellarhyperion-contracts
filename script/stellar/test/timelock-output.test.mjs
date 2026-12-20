import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

import { planProposals, readLiveFromCli } from "../propose.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FIXTURES = path.join(HERE, "fixtures");

function settled() {
  const dir = path.join(FIXTURES, "settled");
  return {
    manifest: JSON.parse(readFileSync(path.join(dir, "manifest.json"), "utf8")),
    live: JSON.parse(readFileSync(path.join(dir, "live.json"), "utf8")),
  };
}

function queueSnapshot({ queueCount, resolved = [], interrupted = null, queue = [] }) {
  const { manifest, live } = settled();
  const calls = [];
  const getQueuedIds = [];
  const execute = (command, args, options) => {
    calls.push(args);
    assert.equal(command, "stellar");
    assert.equal(options.timeout, 30000);
    if (args[0] === "network") {
      return JSON.stringify({ passphrase: live.networkPassphrase });
    }
    if (args[0] === "ledger") {
      return JSON.stringify(
        args[1] === "latest"
          ? { sequence: 1 }
          : { latestLedgerCloseTime: live.ledgerTimestamp },
      );
    }
    if (args[1] === "info") {
      const contract = args[args.indexOf("--contract-id") + 1];
      const slug = Object.keys(manifest.networks["stellar-testnet"].adapters).find(
        (key) => manifest.networks["stellar-testnet"].adapters[key] === contract,
      );
      return JSON.stringify(slug ? live.adapterCodeHashes[slug] : live.routerCodeHash);
    }
    assert.ok(args.includes("--send=no"));
    const fn = args[args.indexOf("--") + 1];
    const route = args[args.indexOf("--route") + 1];
    if (fn === "queue_count") {
      if (interrupted === "queue_count") throw readFailure("HTTP 503 unavailable");
      return JSON.stringify(queueCount);
    }
    if (fn === "get_queued") {
      const id = args[args.lastIndexOf("--id") + 1];
      getQueuedIds.push(id);
      if (interrupted === id) throw readFailure("HTTP 503 unavailable");
      if (resolved.includes(id)) throw readFailure("Error(Contract, #22)");
      const entry = queue.find((candidate) => String(candidate.id) === id);
      if (!entry) throw readFailure("Error(Contract, #22)");
      return JSON.stringify(entry);
    }
    const result = {
      get_config: live.config,
      get_token: Object.values(live.tokens)[0],
      get_adapter: live.routes[route]?.adapter ?? null,
      get_rail_receiver: live.routes[route]?.receiver ?? null,
      is_route_enabled: live.routes[route]?.enabled ?? false,
      get_route_config: live.routes[route]?.config ?? null,
    }[fn];
    return JSON.stringify(result);
  };
  const read = () =>
    readLiveFromCli(
      "testnet",
      manifest.networks["stellar-testnet"].router,
      manifest,
      execute,
    );
  return { manifest, live, calls, getQueuedIds, read };
}

function readFailure(message) {
  const error = new Error(message);
  error.stderr = message;
  return error;
}

test("initialized router with zero pending actions returns no placeholder action IDs", () => {
  const mock = queueSnapshot({ queueCount: 0 });
  const snapshot = mock.read();

  assert.equal(snapshot.queueCount, 0);
  assert.deepEqual(snapshot.queue, []);
  assert.deepEqual(mock.getQueuedIds, []);
  assert.ok(
    mock.calls.some(
      (args) => args.includes("--") && args[args.indexOf("--") + 1] === "queue_count",
    ),
  );
  assert.deepEqual(planProposals(mock.manifest, snapshot).proposals, []);
});

test("cleared queue is distinguishable from an initialized one and keeps no placeholder IDs", () => {
  const mock = queueSnapshot({
    queueCount: 3,
    resolved: ["1", "2", "3"],
  });
  const snapshot = mock.read();

  // The historical counter survives resolution while the pending list is empty.
  assert.equal(snapshot.queueCount, 3);
  assert.deepEqual(snapshot.queue, []);
  assert.deepEqual(mock.getQueuedIds, ["1", "2", "3"]);
  assert.deepEqual(planProposals(mock.manifest, snapshot).proposals, []);
});

test("pending actions are returned by their real IDs without adding resolved placeholders", () => {
  const mock = queueSnapshot({
    queueCount: 3,
    resolved: ["1", "2"],
    queue: [
      {
        id: 3,
        queued_at: "1700000000",
        eta: "1700003600",
        expires_at: "1700608400",
        action: { SetFeeBps: 31 },
      },
    ],
  });
  const snapshot = mock.read();

  assert.equal(snapshot.queueCount, 3);
  assert.deepEqual(
    snapshot.queue.map((entry) => entry.id),
    [3],
  );
  assert.deepEqual(mock.getQueuedIds, ["1", "2", "3"]);
});

test("interrupted queue enumeration aborts instead of returning an empty snapshot", () => {
  const mock = queueSnapshot({
    queueCount: 3,
    resolved: ["1", "3"],
    interrupted: "2",
  });

  assert.throws(() => mock.read(), /read failed for get_queued; no proposal generated/);
  assert.deepEqual(mock.getQueuedIds, ["1", "2"]);
});

test("interrupted queue count read aborts instead of looking cleared", () => {
  const mock = queueSnapshot({ queueCount: 0, interrupted: "queue_count" });

  assert.throws(() => mock.read(), /read failed for queue_count; no proposal generated/);
  assert.deepEqual(mock.getQueuedIds, []);
});
