import { safeStorage } from 'electron';
import { readFile, writeFile, rename, mkdir, unlink, stat } from 'node:fs/promises';
import path from 'node:path';
import { emptyLibrary, librarySchema, type Library } from '../shared/library';
import type { LibraryLoadError } from '../shared/api';
export class Storage {
  library: Library = emptyLibrary();
  private queue = Promise.resolve();
  constructor(readonly directory: string) {}
  async init(): Promise<LibraryLoadError | null> {
    let data: string;
    try { await mkdir(this.directory, { recursive: true }); }
    catch { return 'data-unavailable'; }
    try {
      data = await readFile(path.join(this.directory, 'library.json'), 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      return 'data-unavailable';
    }
    try { this.library = librarySchema.parse(JSON.parse(data)); }
    catch { return 'invalid-library'; }
    return null;
  }
  async save(input: unknown) {
    const library = librarySchema.parse(input);
    const operation = this.queue.then(async () => {
      const target = path.join(this.directory, 'library.json');
      await writeFile(`${target}.tmp`, JSON.stringify(library, null, 2));
      await rename(`${target}.tmp`, target);
      this.library = library;
    });
    this.queue = operation.catch(() => {});
    return operation;
  }
  async hasToken() { try { await stat(path.join(this.directory, 'token.bin')); return true; } catch { return false; } }
  async readToken() {
    if (!safeStorage.isEncryptionAvailable()) throw Error('Системное шифрование недоступно');
    try { return safeStorage.decryptString(await readFile(path.join(this.directory, 'token.bin'))); }
    catch { throw Error('Сохранённый токен недоступен. Введите новый в приложении.'); }
  }
  async writeToken(token: string) {
    if (!safeStorage.isEncryptionAvailable()) throw Error('Системное шифрование недоступно. Используйте подключение без сохранения.');
    await writeFile(path.join(this.directory, 'token.bin'), safeStorage.encryptString(token));
  }
  async forgetToken() { await unlink(path.join(this.directory, 'token.bin')).catch((e: any) => { if (e.code !== 'ENOENT') throw e; }); }
}
