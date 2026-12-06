import type { AppUpdater } from 'electron-updater';
import type { UpdateStatus } from '../shared/api';

export function createUpdates(updater: AppUpdater, emit: (status: UpdateStatus) => void, setInstalling: (installing: boolean) => void) {
  let status: UpdateStatus = { state: 'idle' };
  let checking = false;
  let installing = false;

  const report = (next: UpdateStatus) => { status = next; emit(next); };
  updater.autoDownload = false;
  updater.autoInstallOnAppQuit = false;
  updater.allowDowngrade = false;
  updater.allowPrerelease = false;
  updater.disableWebInstaller = true;
  updater.logger = null;

  updater.on('error', () => {
    if (!installing || status.state !== 'ready') return;
    installing = false;
    setInstalling(false);
    report({ ...status, failed: true });
  });
  updater.on('download-progress', progress => {
    if (status.state !== 'downloading') return;
    report({ ...status, percent: Math.max(0, Math.min(100, Math.round(progress.percent))) });
  });

  return {
    current: () => status,
    async check() {
      if (checking || status.state !== 'idle') return;
      checking = true;
      try {
        const result = await updater.checkForUpdates();
        if (result?.isUpdateAvailable) report({ state: 'available', version: result.updateInfo.version });
      } catch { /* A failed background check doesn't interrupt the app. */ }
      finally { checking = false; }
    },
    async download() {
      if (status.state !== 'available') return;
      const { version } = status;
      report({ state: 'downloading', version, percent: 0 });
      try {
        await updater.downloadUpdate();
        report({ state: 'ready', version });
      } catch { report({ state: 'available', version, failed: true }); }
    },
    install() {
      if (installing || status.state !== 'ready') return;
      installing = true;
      setInstalling(true);
      try { updater.quitAndInstall(true, true); }
      catch {
        installing = false;
        setInstalling(false);
        report({ ...status, failed: true });
      }
    }
  };
}
