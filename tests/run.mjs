import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import { testOffline } from "./offline.mjs";

const chrome = process.env.CHROME_PATH || [process.env.ProgramFiles, process.env.LOCALAPPDATA]
  .filter(Boolean)
  .map((directory) => join(directory, "Google", "Chrome", "Application", "chrome.exe"))
  .find(existsSync) || "google-chrome";

const routes = new Map([
  ["/", ["../index.html", "text/html"]],
  ["/planner.js", ["../planner.js", "text/javascript"]],
  ["/planner.css", ["../planner.css", "text/css"]],
  ["/scenarios.js", ["scenarios.js", "text/javascript"]],
]);

const server = createServer(async (request, response) => {
  const path = new URL(request.url, "http://127.0.0.1").pathname;
  if (path === "/tests") {
    response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    response.end('<!doctype html><meta charset="utf-8"><iframe title="Планировщик" width="900" height="600"></iframe><script src="/scenarios.js" type="module"></script>');
    return;
  }
  const route = routes.get(path);
  if (!route) {
    response.writeHead(404).end();
    return;
  }
  try {
    const [file, type] = route;
    const content = await readFile(new URL(file, import.meta.url));
    response.writeHead(200, { "Content-Type": `${type}; charset=utf-8`, "Cache-Control": "no-store" });
    response.end(content);
  } catch {
    response.writeHead(500).end();
  }
});

await new Promise((resolve, reject) => {
  server.once("error", reject);
  server.listen(0, "127.0.0.1", resolve);
});

const base = `http://127.0.0.1:${server.address().port}`;
const started = performance.now();
const browser = spawn(chrome, ["--headless", "--disable-background-networking", "--dump-dom", "--virtual-time-budget=12000", `${base}/tests`]);
let output = "";
let diagnostics = "";
browser.stdout.on("data", (chunk) => { output += chunk; });
browser.stderr.on("data", (chunk) => { diagnostics += chunk; });

const timer = setTimeout(() => browser.kill(), 30_000);
let results;
try {
  const code = await new Promise((resolve, reject) => {
    browser.once("error", reject);
    browser.once("close", resolve);
  });
  const result = /<script id="test-results" type="application\/json">([^<]+)<\/script>/.exec(output);
  if (code !== 0 || !result) throw new Error(`Chrome не вернул результаты (код ${code}).\n${diagnostics.trim()}`);
  results = JSON.parse(result[1]);
} finally {
  clearTimeout(timer);
  server.closeAllConnections();
  server.close();
}

results.push(...await testOffline(chrome));
for (const { name, error } of results) console.log(error ? `✗ ${name}\n  ${error}` : `✓ ${name}`);
const failed = results.filter(({ error }) => error).length;
const seconds = ((performance.now() - started) / 1000).toFixed(1);
console.log(`Прошли ${results.length - failed} из ${results.length} сценариев за ${seconds} с.`);
if (failed) process.exitCode = 1;
