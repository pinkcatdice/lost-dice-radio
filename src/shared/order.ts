export type Edge = 'before' | 'after';

/** Move relative to the target in the reduced list, so direction cannot change the insertion edge. */
export function moveRelative<T>(items: readonly T[], key: (item: T) => string, from: string, to: string, edge: Edge): T[] | undefined {
  if (from === to) return;
  const source = items.findIndex(item => key(item) === from);
  if (source < 0) return;
  const result = [...items];
  const [item] = result.splice(source, 1);
  const target = result.findIndex(item => key(item) === to);
  if (target < 0) return;
  const position = target + Number(edge === 'after');
  if (position === source) return;
  result.splice(position, 0, item);
  return result;
}

export function adjacentIndex(index: number, length: number, direction: -1 | 1, repeat: boolean, accept: (index: number) => boolean = () => true): number | undefined {
  if (index < 0 || index >= length) return;
  for (let distance = 1; distance <= length; distance++) {
    const target = index + direction * distance;
    if (!repeat && (target < 0 || target >= length)) return;
    const candidate = (target + length) % length;
    if (accept(candidate)) return candidate;
  }
}
