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

export function adjacentIndex(index: number, length: number, direction: -1 | 1, repeat: boolean): number | undefined {
  if (index < 0 || index >= length) return;
  const target = index + direction;
  if (target >= 0 && target < length) return target;
  if (repeat) return direction === 1 ? 0 : length - 1;
}
