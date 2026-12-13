import { readFile, writeFile } from "node:fs/promises";

async function source(name) {
  return (await readFile(new URL(name, import.meta.url), "utf8")).replaceAll("\r\n", "\n");
}

const [page, styles, script, flowers] = await Promise.all([
  source("index.html"), source("planner.css"), source("planner.js"), readFile(new URL("planner-lilac.png", import.meta.url)),
]);
const stylesheet = '  <link rel="stylesheet" href="planner.css">';
const externalScript = '  <script src="planner.js" defer></script>\n';
if (!page.includes(stylesheet) || !page.includes(externalScript) || !page.includes("</body>")) {
  throw new Error("В index.html изменились места подключения файлов.");
}
if (/<\/style[\s/>]/i.test(styles) || /<\/script[\s/>]/i.test(script)) {
  throw new Error("Встроенный файл содержит закрывающий тег HTML.");
}

const offline = page
  .replace(stylesheet, () => {
    const inlineStyles = styles.trimEnd().replaceAll('url("planner-lilac.png")', `url("data:image/png;base64,${flowers.toString("base64")}")`);
    return `  <style>\n${inlineStyles}\n  </style>`;
  })
  .replace(externalScript, "")
  .replace("</body>", () => `  <script>\n${script.trimEnd()}\n  </script>\n</body>`);

if (process.argv.includes("--check")) {
  if (await source("planner-offline.html") !== offline) {
    throw new Error("Обновите planner-offline.html командой node build-offline.mjs.");
  }
} else {
  await writeFile(new URL("planner-offline.html", import.meta.url), offline, "utf8");
  console.log("Готов planner-offline.html.");
}
