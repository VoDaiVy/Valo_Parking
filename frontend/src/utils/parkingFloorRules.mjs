export const isFirstFloorOnlyElement = type => ['gate', 'kiosk', 'entry', 'exit', 'door'].includes(type);

export function isDownRamp(element) {
  return element.type === 'ramp-down' || (element.type === 'ramp' && /\bDOWN\b/i.test(element.name || ''));
}

export function addOppositeDownRamp(elements, layoutWidth = 1000) {
  if (elements.some(isDownRamp)) return elements;
  const up = elements.find(el => el.type === 'ramp-up' || (el.type === 'ramp' && /\bUP\b/i.test(el.name || '')));
  if (!up) return elements;
  const width = Number(layoutWidth) || 1000;
  return [...elements, {
    ...up,
    id: `${up.id}-opposite-down`,
    type: 'ramp',
    name: 'RAMP DOWN',
    x: Math.max(0, width - Number(up.x) - Number(up.w)),
    parentId: null,
  }];
}

export function filterElementsForFloor(elements = [], floorNumber) {
  if (Number(floorNumber) === 1) return elements;
  const removed = new Set(elements.filter(el => isFirstFloorOnlyElement(el.type)).map(el => el.id));
  let changed = true;
  while (changed) {
    changed = false;
    for (const el of elements) {
      if (el.parentId && removed.has(el.parentId) && !removed.has(el.id)) {
        removed.add(el.id);
        changed = true;
      }
    }
  }
  return elements.filter(el => !isFirstFloorOnlyElement(el.type) && !removed.has(el.id))
    .map(el => Array.isArray(el.children) ? { ...el, children: filterElementsForFloor(el.children, floorNumber) } : el);
}
