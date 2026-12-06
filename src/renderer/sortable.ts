import type { Edge } from '../shared/order';

type DragItem = { group: string; id: string; trackId?: string; playlistId?: string };
type Move = (source: DragItem, target: string, edge: Edge) => unknown;
type SortOptions = { accept?: (source: DragItem) => boolean; dropPlaylist?: (id: string) => unknown; onDrag?: (active: boolean) => void };
let dragging: DragItem | undefined;
let sourceRow: HTMLElement | undefined;
let marker: HTMLElement | undefined;
let onDragEnd: (() => void) | undefined;

function clearMarker() {
  marker?.removeAttribute('data-drop');
  marker = undefined;
}
function mark(row: HTMLElement, position: Edge | 'inside') {
  if (marker !== row) clearMarker();
  marker = row;
  row.dataset.drop = position;
}
function finishDrag() {
  clearMarker();
  sourceRow?.removeAttribute('data-dragging');
  sourceRow = undefined;
  dragging = undefined;
  onDragEnd?.();
  onDragEnd = undefined;
}
function enableTarget(row: HTMLElement, accept: (source: DragItem) => boolean, position: (event: DragEvent, item: DragItem) => Edge | 'inside', drop: (source: DragItem, position: Edge | 'inside') => unknown) {
  row.addEventListener('dragover', event => {
    if (!dragging || !accept(dragging)) return;
    event.preventDefault();
    event.stopPropagation();
    const edge = position(event, dragging);
    if (event.dataTransfer) event.dataTransfer.dropEffect = dragging.trackId && dragging.group !== row.dataset.sortGroup ? 'copy' : 'move';
    mark(row, edge);
  });
  row.addEventListener('dragleave', event => {
    if (marker === row && !(event.relatedTarget instanceof Node && row.contains(event.relatedTarget))) clearMarker();
  });
  row.addEventListener('drop', event => {
    if (!dragging || !accept(dragging)) return;
    event.preventDefault();
    event.stopPropagation();
    const source = dragging;
    const edge = position(event, source);
    finishDrag();
    void drop(source, edge);
  });
}

export function sortableRow(row: HTMLElement, handle: HTMLElement, item: DragItem, move: Move, options: SortOptions = {}) {
  const accept = options.accept ?? ((source: DragItem) => source.group === item.group && source.id !== item.id);
  row.dataset.sortGroup = item.group;
  row.dataset.sortId = item.id;
  handle.dataset.sortFocus = '';
  handle.setAttribute('aria-keyshortcuts', 'Alt+ArrowUp Alt+ArrowDown');
  row.draggable = true;
  row.addEventListener('dragstart', event => {
    if (!event.dataTransfer) return;
    finishDrag();
    dragging = item;
    sourceRow = row;
    event.dataTransfer.effectAllowed = item.trackId ? 'copyMove' : 'move';
    event.dataTransfer.setData('application/x-lost-dice-radio', 'reorder');
    row.dataset.dragging = '';
    options.onDrag?.(true);
    onDragEnd = () => options.onDrag?.(false);
  });
  row.addEventListener('dragend', finishDrag);
  handle.addEventListener('keydown', event => {
    if (!event.altKey || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return;
    const up = event.key === 'ArrowUp';
    const neighbor = up ? row.previousElementSibling : row.nextElementSibling;
    if (!(neighbor instanceof HTMLElement) || neighbor.dataset.sortGroup !== item.group || neighbor.dataset.sortId === undefined) return;
    event.preventDefault();
    void move(item, neighbor.dataset.sortId, up ? 'before' : 'after');
  });
  enableTarget(row, accept, (event, source) => {
    const bounds = row.getBoundingClientRect();
    const position = (event.clientY - bounds.top) / bounds.height;
    if (options.dropPlaylist && source.playlistId && position > .23 && position < .77) return 'inside';
    return position < .5 ? 'before' : 'after';
  }, (source, edge) => edge === 'inside' && source.playlistId ? options.dropPlaylist?.(source.playlistId) : move(source, item.id, edge === 'after' ? 'after' : 'before'));
}

export function trackDropZone(element: HTMLElement, append: (trackId: string) => unknown) {
  enableTarget(element, item => item.trackId !== undefined, () => 'inside', item => append(item.trackId!));
}
export function playlistDropZone(element: HTMLElement, move: (playlistId: string) => unknown) {
  enableTarget(element, item => Boolean(item.playlistId && item.group.startsWith('folder:')), () => 'inside', item => move(item.playlistId!));
}

export function focusSortedItem(group: string, id: string) {
  const row = document.querySelector<HTMLElement>(`[data-sort-group="${CSS.escape(group)}"][data-sort-id="${CSS.escape(id)}"]`);
  (row?.matches('[data-sort-focus]') ? row : row?.querySelector<HTMLElement>('[data-sort-focus]'))?.focus({ preventScroll: true });
}
