// Fallback for browsers without folder access (Safari, Firefox, phones):
// everything is kept in this browser's localStorage.
const KEY = 'notezz-v1';

export function createBrowserBackend() {
  return {
    kind: 'browser',
    label: 'This browser',

    async load() {
      try {
        const saved = JSON.parse(localStorage.getItem(KEY));
        if (saved && saved.notes) {
          return { notes: saved.notes, order: saved.order || Object.keys(saved.notes), sketches: saved.sketches || {} };
        }
      } catch {
        // unreadable data: start empty
      }
      return { notes: {}, order: [], sketches: {} };
    },

    // The whole state is small, so it is simply rewritten each time.
    async save(_batch, state) {
      const { notes, order, sketches } = state;
      localStorage.setItem(KEY, JSON.stringify({ notes, order, sketches }));
    },

    async rescan() {
      return null;
    },
  };
}
