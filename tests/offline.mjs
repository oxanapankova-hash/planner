import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const fileUrl = new URL("../planner-offline.html", import.meta.url).href;
const storage = "localStorage.getItem('personal-planner-v1')";

async function until(read, message) {
  for (let attempt = 0; attempt < 60; attempt++) {
    const result = await read();
    if (result) return result;
    await delay(50);
  }
  throw new Error(message);
}

async function inBrowser(chrome, run) {
  const profile = await mkdtemp(join(tmpdir(), "planner-offline-profile-"));
  const browser = spawn(chrome, [
    "--headless", "--disable-background-networking", "--remote-debugging-port=0",
    `--user-data-dir=${profile}`, "about:blank",
  ]);
  browser.stdout.resume();
  let diagnostics = "";
  let failure;
  let socket;
  browser.on("error", (error) => { failure = error; });
  browser.stderr.on("data", (chunk) => { diagnostics += chunk; });
  try {
    const endpoint = await until(() => {
      if (failure) throw failure;
      if (browser.exitCode !== null) throw new Error(`Chrome завершился. ${diagnostics.trim()}`);
      return /DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)/.exec(diagnostics)?.[1];
    }, "Chrome не открыл окно для проверки локального файла.");
    const [page] = await (await fetch(`http://127.0.0.1:${endpoint}/json/list`)).json();
    socket = new WebSocket(page.webSocketDebuggerUrl);
    await until(() => socket.readyState === WebSocket.OPEN, "Не удалось подключиться к окну Chrome.");
    let sequence = 0;
    function send(method, params = {}) {
      return new Promise((resolve, reject) => {
        const id = ++sequence;
        const listener = ({ data }) => {
          const response = JSON.parse(data);
          if (response.id !== id) return;
          clearTimeout(timer);
          socket.removeEventListener("message", listener);
          if (response.error) reject(new Error(`${method} — ${response.error.message}`));
          else resolve(response.result);
        };
        const timer = setTimeout(() => {
          socket.removeEventListener("message", listener);
          reject(new Error(`Chrome не ответил на ${method}.`));
        }, 4000);
        socket.addEventListener("message", listener);
        socket.send(JSON.stringify({ id, method, params }));
      });
    }
    async function evaluate(expression) {
      const { result, exceptionDetails } = await send("Runtime.evaluate", { expression, returnByValue: true });
      if (exceptionDetails) throw new Error(result.description || exceptionDetails.text);
      return result.value;
    }
    const wait = (expression) => until(() => evaluate(expression), `В офлайн-странице не выполнено условие ${expression}`);
    async function click(id) {
      const { x, y } = await evaluate(`(() => {
        const button = document.getElementById(${JSON.stringify(id)});
        button.scrollIntoView({ block: 'center' });
        const rect = button.getBoundingClientRect();
        return { x: Math.floor(rect.x + rect.width / 2), y: Math.floor(rect.y + rect.height / 2) };
      })()`);
      await send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", buttons: 1, clickCount: 1 });
      await send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", buttons: 0, clickCount: 1 });
    }
    async function openFile() {
      await send("Page.navigate", { url: fileUrl });
      await wait("document.querySelector('#add:enabled') !== null");
      assert.equal(await evaluate("location.protocol"), "file:");
    }
    await send("Page.enable");
    return await run({ send, evaluate, wait, click, openFile });
  } finally {
    socket?.close();
    browser.kill();
  }
}

async function addTask(page, title) {
  await page.click("add");
  await page.evaluate(`document.getElementById('title').value = ${JSON.stringify(title)}`);
  await page.click("save");
  await page.wait("!document.getElementById('editor').open");
  await showList(page);
  await page.wait(`document.getElementById('entries').textContent.includes(${JSON.stringify(title)})`);
}

async function showList(page) {
  await page.click("backup-summary");
  await page.click("show-list");
}

async function downloadFile(page) {
  const folder = await mkdtemp(join(tmpdir(), "planner-offline-test-"));
  const filename = await page.evaluate(`(() => {
    const now = new Date();
    const date = [now.getFullYear(), now.getMonth() + 1, now.getDate()]
      .map(value => String(value).padStart(2, '0')).join('-');
    return 'planner-backup-' + date + '.json';
  })()`);
  await page.send("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: folder, eventsEnabled: true });
  await page.click("backup-summary");
  await page.wait("document.querySelector('#backup-menu[open] #download-backup:enabled') !== null");
  await page.click("download-backup");
  const path = join(folder, filename);
  const data = await until(async () => {
    try { return await readFile(path, "utf8"); }
    catch (error) { if (error.code !== "ENOENT") throw error; }
  }, "Браузер не скачал JSON-копию локального планировщика.");
  return { path, data: JSON.parse(data) };
}

async function restoreFile(page, path) {
  await page.click("backup-summary");
  await page.click("restore-backup");
  const { root } = await page.send("DOM.getDocument");
  const { nodeId } = await page.send("DOM.querySelector", { nodeId: root.nodeId, selector: "#restore-file" });
  await page.send("DOM.setFileInputFiles", { nodeId, files: [path] });
  await page.wait("document.querySelector('#confirm-restore:enabled') !== null");
  await page.click("confirm-restore");
  await page.wait("!document.getElementById('restore-dialog').open");
}

export async function testOffline(chrome) {
  const scenarios = new Map([
    ["Офлайн-HTML сохраняет данные после открытия и переносит реальный JSON между профилями", async () => {
      const title = "Синтетическая офлайн-задача";
      const backup = await inBrowser(chrome, async (page) => {
        await page.openFile();
        await addTask(page, title);
        const record = JSON.parse(await page.evaluate(storage)).entries[0];
        await page.click(`action-${record.id}`);
        await page.wait(`JSON.parse(${storage}).entries[0].completed`);
        await page.send("Page.reload");
        await page.wait("document.querySelector('#add:enabled') && document.querySelector('#show-list')?.getAttribute('aria-pressed') === 'false'");
        await showList(page);
        await page.wait(`document.getElementById('action-${record.id}')?.checked`);
        const file = await downloadFile(page);
        assert.deepEqual(file.data, JSON.parse(await page.evaluate(storage)));
        return file;
      });
      await inBrowser(chrome, async (page) => {
        await page.openFile();
        assert.equal(await page.evaluate(storage), null);
        await restoreFile(page, backup.path);
        await showList(page);
        await page.wait(`document.getElementById('action-${backup.data.entries[0].id}')?.checked`);
        assert.deepEqual(JSON.parse(await page.evaluate(storage)), backup.data);
      });
    }],
    ["Офлайн-HTML открывает и скачивает JSON, даже если автосохранение запрещено", async () => {
      const folder = await mkdtemp(join(tmpdir(), "planner-offline-test-"));
      const incoming = join(folder, "input.json");
      const record = {
        id: "sample", type: "task", title: "Пробная задача из JSON", categoryId: null,
        date: null, startTime: null, endTime: null, note: "", repeat: "none", completed: false, completedDates: [],
      };
      const data = { format: "personal-planner-backup", version: 1, categories: [], entries: [record] };
      await writeFile(incoming, JSON.stringify(data), "utf8");
      await inBrowser(chrome, async (page) => {
        await page.send("Page.addScriptToEvaluateOnNewDocument", { source: `
          Object.defineProperty(window, 'localStorage', {
            get() { throw new DOMException('Пробный запрет', 'SecurityError'); }
          });
          Object.defineProperty(crypto, 'randomUUID', { value: undefined });
        ` });
        await page.openFile();
        assert.equal(await page.evaluate("document.getElementById('offline-notice').hidden"), false);
        await restoreFile(page, incoming);
        await addTask(page, "Вторая локальная задача");
        const backup = await downloadFile(page);
        assert.deepEqual(backup.data.entries[0], record);
        assert.equal(backup.data.entries[1].title, "Вторая локальная задача");
        assert.notEqual(backup.data.entries[1].id, "");
      });
    }],
  ]);
  const results = [];
  for (const [name, run] of scenarios) {
    try {
      await run();
      results.push({ name });
    } catch (error) {
      results.push({ name, error: error.message });
    }
  }
  return results;
}
