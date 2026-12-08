// Google Drive sync.
//
// Notes are always saved in this browser first (so Notezz works offline and opens
// instantly), then mirrored to one file, notezz-data.json, in the app's private
// Drive folder (appDataFolder). Other devices signed in to the same Google account
// read that file and merge it with their own copy (see merge.js).
//
// Setup: create an OAuth "Web application" client in Google Cloud Console, add this
// site's origin to its Authorized JavaScript origins, and build with
// VITE_GOOGLE_CLIENT_ID=<client id>. Without it the Drive option is hidden.
import { mergeData, changesFor } from './merge';
import { LEGACY_DRIVE_FILE } from './legacy';

const CLIENT_ID = import.meta.env.VITE_GOOGLE_CLIENT_ID || '';
const SCOPE = 'https://www.googleapis.com/auth/drive.appdata';
const FILE_NAME = 'notezz-data.json';
const CACHE_KEY = 'notezz-drive-v1';
const TOKEN_KEY = 'notezz-drive-token';
const API = 'https://www.googleapis.com/drive/v3/files';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files';

export const driveConfigured = () => !!CLIENT_ID;

/* ---------------- sign-in (Google Identity Services, token model) ---------------- */

let gisLoading = null;
function loadGis() {
  if (window.google?.accounts?.oauth2) return Promise.resolve();
  return (gisLoading ||= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client';
    s.async = true;
    s.onload = resolve;
    s.onerror = () => {
      gisLoading = null;
      reject(new Error('Could not reach Google. Check your connection and try again.'));
    };
    document.head.appendChild(s);
  }));
}

function readToken() {
  try {
    return JSON.parse(sessionStorage.getItem(TOKEN_KEY));
  } catch {
    return null;
  }
}

let token = readToken();
const tokenValid = () => !!token && token.expiresAt > Date.now() + 60_000;

function signInNeeded() {
  const err = new Error('Sign in to Google Drive to sync.');
  err.name = 'SignInNeeded';
  return err;
}

// Opens Google's sign-in window. Call it from a click: browsers block pop-ups otherwise.
export async function signInToDrive() {
  if (!CLIENT_ID) throw new Error('Google Drive sync is not set up for this site.');
  await loadGis();
  const oauth2 = window.google.accounts.oauth2;
  const resp = await new Promise((resolve, reject) => {
    const client = oauth2.initTokenClient({
      client_id: CLIENT_ID,
      scope: SCOPE,
      callback: (r) => (r.error ? reject(new Error(r.error_description || r.error)) : resolve(r)),
      error_callback: (e) =>
        reject(new Error(e?.type === 'popup_closed' ? 'Google sign-in was closed before it finished.' : 'Could not open the Google sign-in window. Allow pop-ups for this site.')),
    });
    client.requestAccessToken({ prompt: '' });
  });
  if (!oauth2.hasGrantedAllScopes(resp, SCOPE)) {
    throw new Error('Notezz needs permission to keep its own data in your Google Drive. Please tick that box when signing in.');
  }
  token = { value: resp.access_token, expiresAt: Date.now() + Number(resp.expires_in) * 1000 };
  try {
    sessionStorage.setItem(TOKEN_KEY, JSON.stringify(token));
  } catch {
    // private mode: the token just won't survive a reload
  }
}

export function signOutOfDrive() {
  if (token && window.google?.accounts?.oauth2) window.google.accounts.oauth2.revoke(token.value, () => {});
  token = null;
  sessionStorage.removeItem(TOKEN_KEY);
}

async function api(url, options = {}) {
  if (!tokenValid()) throw signInNeeded();
  const res = await fetch(url, { ...options, headers: { Authorization: `Bearer ${token.value}`, ...options.headers } });
  if (res.status === 401) {
    token = null;
    sessionStorage.removeItem(TOKEN_KEY);
    throw signInNeeded();
  }
  if (!res.ok) throw new Error(`Google Drive answered ${res.status}`);
  return res;
}

/* ---------------- backend ---------------- */

function readCache() {
  try {
    const c = JSON.parse(localStorage.getItem(CACHE_KEY));
    if (c?.notes) return { notes: c.notes, sketches: c.sketches || {}, deleted: c.deleted || {} };
  } catch {
    // unreadable: start empty
  }
  return { notes: {}, sketches: {}, deleted: {} };
}

// onSync(status): 'pending' | 'syncing' | 'synced' | 'signin' | 'offline' | 'error'
// 'pending' = saved on this device, not yet in Drive.
export function createDriveBackend(onSync) {
  let fileId = null;
  let remoteVersion = null; // Drive's version number of the file we last read or wrote
  let deleted = readCache().deleted; // tombstones: id -> time deleted
  let unpushed = true; // this device may have edits Drive hasn't seen

  const writeCache = (notes, sketches) => localStorage.setItem(CACHE_KEY, JSON.stringify({ notes, sketches, deleted }));

  async function fileNamed(name) {
    const q = encodeURIComponent(`name='${name}' and trashed=false`);
    const res = await api(`${API}?spaces=appDataFolder&q=${q}&fields=files(id)&pageSize=1`);
    return (await res.json()).files?.[0]?.id || null;
  }

  async function findFile() {
    fileId = await fileNamed(FILE_NAME);
    if (fileId) return;
    // Synced before the rename: take over the old file and give it the new name.
    fileId = await fileNamed(LEGACY_DRIVE_FILE);
    if (fileId) {
      await api(`${API}/${fileId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: FILE_NAME }),
      });
    }
  }

  async function upload(data) {
    const body = JSON.stringify({ app: 'notezz', version: 2, ...data });
    if (fileId) {
      const res = await api(`${UPLOAD}/${fileId}?uploadType=media&fields=version`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body,
      });
      remoteVersion = (await res.json()).version;
      return;
    }
    const form = new FormData();
    form.append('metadata', new Blob([JSON.stringify({ name: FILE_NAME, parents: ['appDataFolder'] })], { type: 'application/json' }));
    form.append('file', new Blob([body], { type: 'application/json' }));
    const res = await api(`${UPLOAD}?uploadType=multipart&fields=id,version`, { method: 'POST', body: form });
    const json = await res.json();
    fileId = json.id;
    remoteVersion = json.version;
  }

  // Download Drive's copy if it changed since we last saw it; otherwise null.
  async function pullIfChanged() {
    if (!fileId) await findFile();
    if (!fileId) return null;
    const meta = await (await api(`${API}/${fileId}?fields=version`)).json();
    if (meta.version === remoteVersion) return null;
    const data = await (await api(`${API}/${fileId}?alt=media`)).json();
    remoteVersion = meta.version;
    return { notes: data.notes || {}, sketches: data.sketches || {}, deleted: data.deleted || {} };
  }

  // Bring this device and Drive together. Returns merged data, or null if Drive can't be reached.
  async function sync(local) {
    if (!tokenValid()) {
      onSync('signin');
      return null;
    }
    onSync('syncing');
    try {
      const remote = await pullIfChanged();
      let merged = { ...local, deleted };
      let needUpload = unpushed;
      if (remote) {
        const m = mergeData(merged, remote);
        merged = m.data;
        needUpload = m.remoteBehind;
      }
      deleted = merged.deleted;
      if (needUpload || !fileId) await upload(merged);
      unpushed = false;
      writeCache(merged.notes, merged.sketches);
      onSync('synced');
      return remote ? merged : null;
    } catch (err) {
      console.warn('Drive sync failed', err);
      onSync(err.name === 'SignInNeeded' ? 'signin' : navigator.onLine === false || err instanceof TypeError ? 'offline' : 'error');
      return null;
    }
  }

  const localOf = (state) => ({ notes: state.notes, sketches: state.sketches });

  return {
    kind: 'drive',
    label: 'Google Drive',

    async load() {
      const cache = readCache();
      const merged = (await sync({ notes: cache.notes, sketches: cache.sketches })) || cache;
      return { notes: merged.notes, sketches: merged.sketches, order: [] };
    },

    // Saves go to this device only. Drive is brought up to date by rescan(),
    // which the app runs every minute, on focus/hide, and from the Sync button.
    async save(batch, state) {
      const now = Date.now();
      for (const id of [...batch.deletedNotes, ...batch.deletedSketches]) deleted[id] = now;
      writeCache(state.notes, state.sketches);
      unpushed = true;
      onSync(tokenValid() ? 'pending' : 'signin');
    },

    // Sync: send this device's edits, fetch and merge other devices' edits.
    async rescan(state, isDirty) {
      const merged = await sync(localOf(state));
      return merged ? changesFor(merged, state, isDirty) : null;
    },
  };
}
