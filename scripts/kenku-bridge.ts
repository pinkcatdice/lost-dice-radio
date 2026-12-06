import { chromium } from 'playwright';
import { readFile, writeFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { importLibrary, exportKenku } from '../src/shared/library';
import { mergeKenkuStorage } from '../src/shared/kenku-storage';

const [mode, file] = process.argv.slice(2);
if (!['export', 'import'].includes(mode) || !file) {
  console.error('Использование: npm run kenku -- export|import путь.json\nСначала запустите Kenku с --remote-debugging-port=9224 (см. docs/KENKU.md).'); process.exit(1);
}
const target = path.resolve(file);
let browser: Awaited<ReturnType<typeof chromium.connectOverCDP>> | undefined;
try {
  browser = await chromium.connectOverCDP('http://127.0.0.1:9224', { timeout: 10000 });
  const candidates = [];
  for (const context of browser.contexts()) for (const page of context.pages()) {
    const url = page.url();
    // Never inspect external web tabs, even if they carry a spoofed Kenku title.
    if (!url.startsWith('file:') || !/kenku/i.test(url)) continue;
    candidates.push(page);
  }
  const sources = new Map<string, (typeof candidates)[number]>();
  const data: Record<string, string> = {};
  for (const page of candidates) {
    const slices = await page.evaluate(() => {
      const result: Record<string, string> = {};
      for (const [key, slice] of [['persist:player', 'playlists'], ['persist:root', 'bookmarks']]) {
        const raw = localStorage.getItem(key); if (!raw) continue;
        const parsed = JSON.parse(raw); if (!parsed[slice]) continue;
        result[key] = JSON.stringify({ [slice]: parsed[slice], _persist: parsed._persist });
      }
      return result; // No settings or tokens ever cross the debugger connection.
    });
    for (const [key, value] of Object.entries(slices)) if (!sources.has(key)) { sources.set(key, page); data[key] = value; }
  }
  if (!sources.size) throw Error('Локальные окна Kenku не найдены. Откройте Kenku Player; убедитесь, что путь установки содержит Kenku.');
  // Validate the snapshot, but retain the original allowed slices. Re-exporting through
  // our Kenku adapter would intentionally turn web tracks into bookmarks and is wrong
  // for a backup of Kenku's existing remote-audio URLs.
  importLibrary(data);
  const checkedBackup = data;
  if (mode === 'export') {
    await writeFile(target, JSON.stringify(checkedBackup, null, 2), { flag: 'wx' });
    console.log(`Срезы Kenku сохранены: ${target}. Найдены: ${[...sources.keys()].join(', ')}.`);
    if (sources.size < 2) console.log('Найден только один раздел. Откройте Kenku Player и повторите в новый файл, если нужны оба.');
  } else {
    if ((await stat(target)).size > 10 * 1024 * 1024) throw Error('Файл больше 10 МБ');
    const parsed = importLibrary(JSON.parse(await readFile(target, 'utf8')));
    const incoming = exportKenku(parsed.library);
    const required = [
      ...(parsed.library.playlists.length ? ['persist:player'] : []),
      ...(JSON.parse(JSON.parse(incoming.data['persist:root']).bookmarks).bookmarks.allIds.length ? ['persist:root'] : [])
    ];
    for (const key of required) if (!sources.has(key)) throw Error(`Не найден ${key}. Откройте оба локальных окна Kenku перед импортом.`);
    const backup = `${target}.kenku-before-${Date.now()}.json`;
    await writeFile(backup, JSON.stringify(checkedBackup, null, 2), { flag: 'wx' });
    for (const key of required) {
      const page = sources.get(key)!;
      // Serialize the tested pure function. Incoming data has been validated and stripped.
      const expression = `(() => { const key = ${JSON.stringify(key)}; const next = (${mergeKenkuStorage.toString()})(key, localStorage.getItem(key), ${JSON.stringify(incoming.data[key])}); localStorage.setItem(key, next); location.reload(); })()`;
      await page.evaluate(expression);
      await page.waitForLoadState('domcontentloaded');
    }
    console.log(`Добавлено в Kenku. Резервная копия медиатеки: ${backup}`);
    for (const warning of [...parsed.warnings, ...incoming.warnings]) console.log(warning);
  }
} catch (e) {
  // The bridge never reads the token slice into Node. Still keep unexpected CDP errors generic.
  console.error('Перенос не завершён. Проверьте запуск Kenku с отладочным портом 9224, наличие обоих локальных окон, корректность JSON и отсутствие файла назначения при экспорте. Исходные файлы не удаляются.');
  process.exitCode = 1;
} finally { await browser?.close(); }
