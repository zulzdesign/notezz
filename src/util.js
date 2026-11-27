export const uid = () => Math.random().toString(36).slice(2, 10);

// Walk a TipTap JSON doc and collect ids of sketch blocks placed in it.
export function sketchIdsIn(doc) {
  const ids = new Set();
  const walk = (node) => {
    if (!node) return;
    if (node.type === 'sketch' && node.attrs?.id) ids.add(node.attrs.id);
    node.content?.forEach(walk);
  };
  walk(doc);
  return ids;
}

export function textOf(doc) {
  let out = '';
  const walk = (node) => {
    if (!node) return;
    if (node.text) out += node.text + ' ';
    node.content?.forEach(walk);
  };
  walk(doc);
  return out;
}
