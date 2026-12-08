// One-time move of data saved while the app was called "Margin".
// This file is the only place the old names appear. It can be removed once
// everyone has opened the app at least once since the rename.

const OLD = 'margin';
const NEW = 'notezz';

export const LEGACY_DRIVE_FILE = `${OLD}-data.json`;
export const LEGACY_BACKUP_APP = OLD;
export const LEGACY_WELCOME_TITLE = 'Welcome to Margin';

// localStorage: notes kept in this browser, the storage choice, UI settings, Drive cache.
// Must run before anything reads those keys.
export function migrateLocalStorage() {
  try {
    for (const suffix of ['storage', 'ui', 'v1', 'drive-v1']) {
      const old = localStorage.getItem(`${OLD}-${suffix}`);
      if (old === null) continue;
      if (localStorage.getItem(`${NEW}-${suffix}`) === null) localStorage.setItem(`${NEW}-${suffix}`, old);
      localStorage.removeItem(`${OLD}-${suffix}`);
    }
    sessionStorage.removeItem(`${OLD}-drive-token`); // just sign in again
  } catch {
    // storage blocked: nothing to move
  }
}

// IndexedDB: the remembered notes folder. Returns the saved folder handle, or null.
// Opening a database that doesn't exist would create it, so that is cancelled.
export function readLegacyFolderHandle() {
  return new Promise((resolve) => {
    let req;
    try {
      req = indexedDB.open(OLD, 1);
    } catch {
      return resolve(null);
    }
    req.onupgradeneeded = () => req.transaction.abort(); // no old database
    req.onerror = () => resolve(null);
    req.onsuccess = () => {
      const db = req.result;
      try {
        const get = db.transaction('kv', 'readonly').objectStore('kv').get('folder');
        get.onsuccess = () => {
          db.close();
          indexedDB.deleteDatabase(OLD);
          resolve(get.result || null);
        };
        get.onerror = () => (db.close(), resolve(null));
      } catch {
        db.close();
        resolve(null);
      }
    };
  });
}
