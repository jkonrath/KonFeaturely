import { execFile, execFileSync } from "node:child_process";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, expect, it } from "vitest";
import { app } from "@/api/app";
import { newSandbox } from "./helpers";

// Runs the Python SDK's tests (sdks/python/tests) against the real API, served
// over HTTP on localhost from this test file's database. Skipped when there's
// no python3.

function hasPython() {
  try {
    execFileSync("python3", ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

let server: Server;
let baseUrl = "";

beforeAll(async () => {
  server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const headers = new Headers();
    for (const [name, value] of Object.entries(req.headers)) {
      if (typeof value === "string") headers.set(name, value);
    }
    const response = await app.fetch(
      new Request(`http://127.0.0.1${req.url}`, {
        method: req.method,
        headers,
        body: chunks.length ? Buffer.concat(chunks) : undefined,
      }),
    );
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(Buffer.from(await response.arrayBuffer()));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

it.skipIf(!hasPython())("passes the Python SDK's tests against the API", async () => {
  const { client } = await newSandbox();
  const output = await new Promise<string>((resolve, reject) => {
    execFile(
      "python3",
      ["-m", "unittest", "discover", "-s", "sdks/python/tests", "-v"],
      { env: { ...process.env, KONFEATURELY_BASE_URL: baseUrl, KONFEATURELY_CLIENT_KEY: client }, timeout: 60_000 },
      (error, stdout, stderr) => (error ? reject(new Error(`${stdout}${stderr}`)) : resolve(`${stdout}${stderr}`)),
    );
  });
  expect(output).toContain("AgainstTheApi");
  expect(output).not.toContain("skipped 'set KONFEATURELY");
  expect(output).toMatch(/\nOK/);
}, 90_000);
