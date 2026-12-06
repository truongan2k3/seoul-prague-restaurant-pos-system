const test = require("node:test");
const assert = require("node:assert/strict");
const net = require("node:net");
const path = require("node:path");
const { spawn } = require("node:child_process");

async function startFakePrinter() {
  const received = [];
  const server = net.createServer((socket) => {
    const chunks = [];
    socket.on("data", (chunk) => chunks.push(chunk));
    socket.on("end", () => received.push(Buffer.concat(chunks).toString("utf8")));
    socket.on("close", () => {
      if (chunks.length && !received.includes(Buffer.concat(chunks).toString("utf8"))) {
        received.push(Buffer.concat(chunks).toString("utf8"));
      }
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { server, port: server.address().port, received };
}

async function startBridge(port) {
  const child = spawn(process.execPath, [path.join(__dirname, "..", "print-bridge", "server.mjs")], {
    env: { ...process.env, PRINT_BRIDGE_PORT: String(port) },
    stdio: "ignore",
  });
  for (let i = 0; i < 50; i += 1) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/health`);
      if (res.ok) return child;
    } catch {
      /* not up yet */
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  child.kill();
  throw new Error("bridge did not start");
}

async function print(bridgePort, printerPort, text, jobId) {
  const res = await fetch(`http://127.0.0.1:${bridgePort}/print`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      host: "127.0.0.1",
      port: printerPort,
      dataBase64: Buffer.from(text, "utf8").toString("base64"),
      ...(jobId ? { jobId } : {}),
    }),
  });
  return res.json();
}

const FOOTER = "-".repeat(200) + "\n\n\n\x1dV\x00";

test("print bridge never drops different tickets that share length and footer", async (t) => {
  const printer = await startFakePrinter();
  const bridgePort = 39000 + Math.floor(Math.random() * 500);
  const bridge = await startBridge(bridgePort);
  t.after(() => {
    bridge.kill();
    printer.server.close();
  });

  // Same length, same tail — only the table differs (the old false positive).
  const a = await print(bridgePort, printer.port, `TABLE A1\n1x Coca Cola\n${FOOTER}`);
  const b = await print(bridgePort, printer.port, `TABLE A2\n1x Coca Cola\n${FOOTER}`);
  assert.equal(a.duplicate, undefined);
  assert.equal(b.duplicate, undefined);
  assert.equal(b.jobAware, true);

  // Identical bytes but separate jobs from the app are both printed.
  const c = await print(bridgePort, printer.port, `TABLE B1\n${FOOTER}`, "job-1");
  const d = await print(bridgePort, printer.port, `TABLE B1\n${FOOTER}`, "job-2");
  assert.equal(c.duplicate, undefined);
  assert.equal(d.duplicate, undefined);

  // A retry of the same job is still dropped.
  const e = await print(bridgePort, printer.port, `TABLE B1\n${FOOTER}`, "job-2");
  assert.equal(e.duplicate, true);

  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.equal(printer.received.length, 4);
});
