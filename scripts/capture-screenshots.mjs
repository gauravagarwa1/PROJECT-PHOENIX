import { chromium } from "playwright";
import fs from "node:fs/promises";

const output = "docs/screenshots";
await fs.mkdir(output, { recursive: true });
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1 });
const pageErrors = [];
page.on("pageerror", (error) => pageErrors.push(error.message));
const base = "http://127.0.0.1:3000";

await page.goto(base, { waitUntil: "networkidle", timeout: 120000 });
await page.waitForTimeout(900);
await page.screenshot({ path: `${output}/01-phoenix-landing.png`, fullPage: true });

await page.goto(`${base}/explore`, { waitUntil: "networkidle", timeout: 120000 });
await page.waitForTimeout(500);
await page.screenshot({ path: `${output}/02-curriculum-explorer.png`, fullPage: true });

await page.goto(`${base}/login`, { waitUntil: "networkidle", timeout: 120000 });
await page.waitForTimeout(500);
await page.screenshot({ path: `${output}/03-demo-role-selector.png`, fullPage: true });

const instantEnter = page.getByRole("button", { name: "Instant Enter" }).first();
await instantEnter.click();
await page.waitForURL("**/student", { timeout: 30000 });
await page.waitForTimeout(1000);
await page.screenshot({ path: `${output}/04-student-dashboard-demo.png`, fullPage: true });

await browser.close();
console.log(JSON.stringify({ screenshots: 4, pageErrors }));
