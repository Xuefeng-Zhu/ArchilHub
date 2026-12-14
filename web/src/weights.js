export const weights = tree => tree.filter(file =>
  file.type === "blob" && /\.(safetensors|bin|gguf)$/i.test(file.path));

export function compareWeights(parent, child) {
  const index = tree => new Map(weights(tree).map(file => [file.path, file.oid]));
  const before = index(parent), after = index(child);
  return [...new Set([...before.keys(), ...after.keys()])].sort().map(path => ({
    path, original: before.get(path), fork: after.get(path),
    status: !before.has(path) ? "added" : !after.has(path) ? "removed"
      : before.get(path) === after.get(path) ? "same" : "changed",
  }));
}
