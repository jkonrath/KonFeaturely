// Captures the dashboard screenshots used in the docs.
//
//   npm run build && npm run screenshots
//
// It starts the built app on its own port with a fresh, throwaway SQLite
// database, creates a sandbox, signs in with emailed links (read from the
// server's log, since no email is sent locally), fills the organization with
// demo data through the dashboard and the API, and saves one PNG per page.
//
// Settings, all optional:
//   SCREENSHOTS_DIR  where the PNGs go (default: ./screenshots)
//   SCREENSHOTS_PORT the port the app runs on (default: 3200)
//   CHROMIUM_PATH    a Chromium binary, if Playwright's own isn't installed

import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright";

const ROOT = resolve(import.meta.dirname, "..");
const OUT = resolve(ROOT, process.env.SCREENSHOTS_DIR ?? "screenshots");
const PORT = Number(process.env.SCREENSHOTS_PORT ?? 3200);
const BASE = `http://localhost:${PORT}`;
const VIEWPORT = { width: 1440, height: 900 };

// The people in the screenshots. example.com never receives mail.
const OWNER = "dana@example.com";
const EDITOR = "lee@example.com";
const PENDING = "sam@example.com";

if (!existsSync(join(ROOT, ".next", "BUILD_ID"))) {
  console.error("No build found. Run `npm run build` first.");
  process.exit(1);
}

// A fresh database, so every run starts from the same state.
const tmp = mkdtempSync(join(tmpdir(), "konfeaturely-shots-"));
const env = {
  ...process.env,
  TURSO_DATABASE_URL: `file:${join(tmp, "shots.db")}`,
  BETTER_AUTH_URL: BASE,
  NODE_ENV: "production",
};
// Unset anything that would send real email, offer GitHub, or reach Turso.
for (const name of ["TURSO_AUTH_TOKEN", "RESEND_API_KEY", "GITHUB_CLIENT_ID", "GITHUB_CLIENT_SECRET", "VERCEL"]) delete env[name];

const migrate = spawnSync(join(ROOT, "node_modules/.bin/drizzle-kit"), ["migrate"], { cwd: ROOT, env, stdio: "inherit" });
if (migrate.status !== 0) process.exit(migrate.status ?? 1);

let serverLog = "";
const server = spawn(join(ROOT, "node_modules/.bin/next"), ["start", "-p", String(PORT)], { cwd: ROOT, env, stdio: ["ignore", "pipe", "pipe"] });
server.stdout.on("data", (d) => (serverLog += d));
server.stderr.on("data", (d) => (serverLog += d));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const step = (msg) => console.log(`• ${msg}`);

async function waitForServer() {
  for (let i = 0; i < 120; i++) {
    try {
      if ((await fetch(`${BASE}/v1/health`)).ok) return;
    } catch {}
    await sleep(500);
  }
  throw new Error(`The app didn't start on ${BASE}.\n${serverLog}`);
}

// The newest logged email to `to`, and the first link in it matching `pattern`.
async function emailedLink(to, pattern) {
  for (let i = 0; i < 60; i++) {
    const last = serverLog.split("[email] Not sent").filter((b) => b.includes(`To: ${to}`)).at(-1);
    const match = last?.match(pattern);
    if (match) return match[0];
    await sleep(250);
  }
  throw new Error(`No email to ${to} in the server log.`);
}

async function api(key, method, path, body) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) throw new Error(`${method} ${path} returned ${res.status}: ${await res.text()}`);
  return res.json();
}

async function shot(page, name, { fullPage = true } = {}) {
  await page.waitForLoadState("networkidle");
  await page.screenshot({ path: join(OUT, `${name}.png`), fullPage });
  step(`saved ${name}.png`);
}

async function newPage(browser) {
  const context = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: 2 });
  const page = await context.newPage();
  page.on("pageerror", (e) => console.error("Page error:", e.message));
  page.on("dialog", (d) => d.accept());
  return page;
}

async function signIn(page, email, next) {
  await page.goto(`${BASE}/sign-in?next=${encodeURIComponent(next)}`);
  await page.fill("#email", email);
  await page.click("button[type=submit]");
  await page.goto(await emailedLink(email, /http:\/\/localhost:\d+\/api\/auth\/magic-link\S+/));
}

async function run() {
  mkdirSync(OUT, { recursive: true });
  await waitForServer();
  const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  const page = await newPage(browser);

  step("public pages");
  await page.goto(BASE);
  await shot(page, "01-home");
  await page.goto(`${BASE}/sign-in`);
  await shot(page, "02-sign-in");

  step("create a sandbox and claim it");
  const sandbox = await (await fetch(`${BASE}/v1/sandbox`, { method: "POST" })).json();
  const key = sandbox.server_key.secret;
  await signIn(page, OWNER, "/welcome");
  await page.waitForURL(/\/welcome/);
  await page.fill("#server_key", key);
  await page.fill("#claim_name", "Acme");
  await shot(page, "03-welcome");
  await page.click("text=Claim this sandbox");
  await page.waitForURL(/\/app\/.+\/flags/, { timeout: 30000 });
  const org = new URL(page.url()).pathname.split("/")[2];
  const app = `${BASE}/app/${org}`;
  const flags = `${app}/projects/demo/flags`;

  step("a segment with keys and a condition");
  await page.goto(`${app}/projects/demo/segments`);
  await page.fill("#segment_name", "Early access");
  await page.fill("#segment_key", "early-access");
  await page.fill("#segment_description", "Customers who asked to try new features first.");
  await page.click("text=Create segment");
  await page.waitForURL(/segments\/early-access/, { timeout: 30000 });
  await page.fill("textarea >> nth=0", "acct-118\nacct-245\nacct-903");
  await page.selectOption("[aria-label=Match]", "any");
  await page.click("text=Add condition");
  await page.fill("[aria-label='Condition 1 attribute']", "plan");
  await page.fill("[aria-label='Condition 1 values']", "beta");
  await page.click("text=Add condition");
  await page.fill("[aria-label='Condition 2 attribute']", "email");
  await page.selectOption("[aria-label='Condition 2 operator']", "ends_with");
  await page.fill("[aria-label='Condition 2 values']", "@acme.example");
  await page.click("text=Save segment");
  await page.waitForSelector("text=Saved.");

  step("a new flag with rules and a rollout");
  await page.goto(flags);
  await page.click("text=New flag");
  await page.fill("#flag_name", "Button color");
  await page.fill("#flag_key", "button-color");
  await page.selectOption("#flag_type", "string");
  await page.fill("#flag_description", "The color of the checkout button.");
  await shot(page, "05-new-flag", { fullPage: false });
  await page.click("text=Create flag");
  await page.waitForURL(/flags\/button-color/, { timeout: 30000 });
  await page.goto(`${flags}/button-color?env=production`);
  await page.click("text=Add rule");
  await page.fill("[aria-label='Rule 1 attribute']", "country");
  await page.fill("[aria-label='Rule 1 values']", "US, CA");
  await page.selectOption("[aria-label='Rule 1 serves']", "blue");
  await page.click("text=Add rule");
  await page.selectOption("[aria-label='Rule 2 operator']", "in_segment");
  await page.selectOption("[aria-label='Rule 2 segment']", "early-access");
  await page.selectOption("[aria-label='Rule 2 serves']", "blue");
  await page.selectOption("[aria-label='Everyone else gets']", "__rollout");
  await page.fill("[aria-label='Rollout for everyone else: control percent']", "70");
  await page.fill("[aria-label='Rollout for everyone else: blue percent']", "30");
  await page.click("[aria-label='Flag on in Production']");
  await page.click("text=Save Production");
  await page.waitForSelector("text=Saved.");
  await page.reload();
  await shot(page, "06-flag-detail");

  await page.goto(`${app}/projects/demo/segments`);
  await shot(page, "17-segments");
  await page.goto(`${app}/projects/demo/segments/early-access`);
  await shot(page, "18-segment-detail");

  step("some changes through the API, so the audit log shows a key too");
  await api(key, "POST", "/v1/projects/demo/flags/button-color/environments/development/toggle", { enabled: true });
  await api(key, "POST", "/v1/projects/demo/flags/button-color/environments/staging/toggle", { enabled: true });

  await page.goto(flags);
  await shot(page, "04-flags");

  step("protect production");
  await page.goto(`${app}/projects/demo/environments`);
  const production = page.locator("section[aria-label=Production]");
  await production.locator("input[name=protected]").check();
  await production.locator("text=Save protection").click();
  await production.locator("text=protected").first().waitFor();
  await shot(page, "07-environments");

  step("a webhook endpoint with a test delivery");
  await page.goto(`${app}/projects/demo/webhooks`);
  await page.fill("#hook_url", "https://example.com/webhooks/konfeaturely");
  await page.fill("#hook_description", "Slack notifier");
  await page.click("text=Create endpoint");
  await page.waitForURL(/webhooks\/whk_/, { timeout: 30000 });
  const webhook = page.url();
  await page.click("text=Send test event");
  // Give the delivery a few seconds to finish, so it shows a result.
  for (let i = 0; i < 10; i++) {
    await sleep(1000);
    await page.reload();
    if (!(await page.locator("td", { hasText: "pending" }).count())) break;
  }
  await page.goto(`${app}/projects/demo/webhooks`);
  await shot(page, "08-webhooks");
  await page.goto(webhook);
  await shot(page, "09-webhook-detail");

  step("an API key, shown once");
  await page.goto(`${app}/api-keys`);
  await page.fill("#key_name", "CI pipeline");
  await page.click("text=Create key");
  await page.waitForSelector("[data-secret]");
  await shot(page, "10-api-keys");

  step("invite two people; one accepts");
  await page.goto(`${app}/members`);
  for (const email of [EDITOR, PENDING]) {
    await page.fill("#invite_email", email);
    await page.click("text=Send invitation");
    await page.locator("td", { hasText: email }).first().waitFor();
  }
  const editor = await newPage(browser);
  const invite = await emailedLink(EDITOR, /http:\/\/localhost:\d+\/invite\/\S+/);
  await signIn(editor, EDITOR, new URL(invite).pathname);
  await editor.waitForURL(/\/invite\//);
  await shot(editor, "11-accept-invitation");
  await editor.click("text=Accept invitation");
  await editor.waitForURL(/\/app\//, { timeout: 30000 });
  await page.reload();
  await shot(page, "12-members");

  step("what an editor sees on a protected environment");
  await editor.goto(`${flags}/button-color?env=production`);
  await editor.locator("text=is protected").first().waitFor();
  await shot(editor, "13-editor-protected");

  step("organization pages");
  await page.goto(`${app}/audit-log`);
  await shot(page, "14-audit-log");
  await page.goto(`${app}/settings`);
  await shot(page, "15-settings");
  await page.goto(`${app}/projects`);
  await shot(page, "16-projects");

  await browser.close();
}

let failed = false;
try {
  await run();
  console.log(`Screenshots are in ${OUT}`);
} catch (e) {
  failed = true;
  console.error(e);
  console.error("\nServer log:\n" + serverLog.slice(-4000));
} finally {
  server.kill();
  rmSync(tmp, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
