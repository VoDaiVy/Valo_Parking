// Slots use canvas coordinates even when they belong to a zone.
export function constrainSlotToZone(slot, zone) {
  const angle = (Number(slot.rot || 0) - Number(zone.rot || 0)) * Math.PI / 180;
  const cos = Math.abs(Math.cos(angle));
  const sin = Math.abs(Math.sin(angle));
  let w = Math.max(1, Number(slot.w) || 1);
  let h = Math.max(1, Number(slot.h) || 1);
  const zoneW = Math.max(1, Number(zone.w) || 1);
  const zoneH = Math.max(1, Number(zone.h) || 1);
  const fit = Math.min(1, zoneW / (w * cos + h * sin), zoneH / (w * sin + h * cos));
  w *= fit;
  h *= fit;
  const halfW = (w * cos + h * sin) / 2;
  const halfH = (w * sin + h * cos) / 2;
  const zoneAngle = Number(zone.rot || 0) * Math.PI / 180;
  const c = Math.cos(zoneAngle);
  const s = Math.sin(zoneAngle);
  const centerX = Number(zone.x) + zoneW / 2;
  const centerY = Number(zone.y) + zoneH / 2;
  const dx = Number(slot.x) + w / 2 - centerX;
  const dy = Number(slot.y) + h / 2 - centerY;
  const localX = Math.max(-zoneW / 2 + halfW, Math.min(zoneW / 2 - halfW, dx * c + dy * s));
  const localY = Math.max(-zoneH / 2 + halfH, Math.min(zoneH / 2 - halfH, -dx * s + dy * c));
  return { ...slot, w, h, x: centerX + localX * c - localY * s - w / 2, y: centerY + localX * s + localY * c - h / 2 };
}

export function constrainZoneSlots(elements) {
  const zones = new Map(elements.filter(el => el.type === 'zone').map(zone => [zone.id, zone]));
  return elements.map(el => {
    const zone = zones.get(el.parentId);
    return el.type.startsWith('slot') && zone ? constrainSlotToZone(el, zone) : el;
  });
}

// Layout coordinates describe the usable floor area; borders sit outside it.
export const MAP_BOUNDS = { x: 0, y: 0, w: 1000, h: 600, rot: 0 };

export function constrainMapElement(element) {
  const finite = (value, fallback) => Number.isFinite(Number(value)) ? Number(value) : fallback;
  // Legacy crossings had a large invisible box around their 20px painted strip.
  // Match the stored geometry to that strip while keeping its visual center.
  const originalHeight = Math.max(1, finite(element.h, 1));
  const height = element.type === 'crosswalk' ? Math.min(20, originalHeight) : originalHeight;
  return constrainSlotToZone({
    ...element,
    x: finite(element.x, 0),
    y: finite(element.y, 0) + (originalHeight - height) / 2,
    w: Math.max(1, Math.min(MAP_BOUNDS.w, finite(element.w, 1))),
    h: Math.min(MAP_BOUNDS.h, height),
    rot: finite(element.rot, 0),
  }, MAP_BOUNDS);
}

export function constrainLayoutElements(elements) {
  return constrainZoneSlots(elements.map(constrainMapElement));
}

function rectangleCorners(el) {
  const angle = Number(el.rot || 0) * Math.PI / 180;
  const c = Math.cos(angle), s = Math.sin(angle);
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sx, sy]) => {
    const x = sx * el.w / 2, y = sy * el.h / 2;
    return { x: el.x + el.w / 2 + x * c - y * s, y: el.y + el.h / 2 + x * s + y * c };
  });
}

export function getElementFrame(el) {
  const points = rectangleCorners(el);
  const x = Math.min(...points.map(p => p.x)), y = Math.min(...points.map(p => p.y));
  return { x, y, w: Math.max(...points.map(p => p.x)) - x, h: Math.max(...points.map(p => p.y)) - y };
}

export function resizeElementFromFrame(el, frame) {
  const angle = Number(el.rot || 0) * Math.PI / 180;
  const c = Math.abs(Math.cos(angle)), s = Math.abs(Math.sin(angle));
  const determinant = c * c - s * s;
  const old = getElementFrame(el);
  // At 45 degrees the frame axes are dependent; resize uniformly instead.
  const ratio = Math.min(frame.w / old.w, frame.h / old.h);
  const w = Math.max(1, Math.abs(determinant) < 1e-6 ? el.w * ratio : (c * frame.w - s * frame.h) / determinant);
  const h = Math.max(1, Math.abs(determinant) < 1e-6 ? el.h * ratio : (c * frame.h - s * frame.w) / determinant);
  return { ...el, w, h, x: frame.x + frame.w / 2 - w / 2, y: frame.y + frame.h / 2 - h / 2 };
}

export function rectanglesOverlap(a, b) {
  const first = rectangleCorners(a), second = rectangleCorners(b);
  for (const corners of [first, second]) {
    for (let i = 0; i < 2; i++) {
      const edge = { x: corners[i + 1].x - corners[i].x, y: corners[i + 1].y - corners[i].y };
      const axis = { x: -edge.y, y: edge.x };
      const project = points => points.map(p => p.x * axis.x + p.y * axis.y);
      const p = project(first), q = project(second);
      // Touching edges are allowed; only positive overlap is a collision.
      if (Math.max(...p) <= Math.min(...q) + 1e-7 || Math.max(...q) <= Math.min(...p) + 1e-7) return false;
    }
  }
  return true;
}

export function findZoneCollision(zone, elements) {
  const byId = new Map(elements.map(el => [el.id, el]));
  return elements.find(el => {
    if (el.id === zone.id || el.type === 'road-surface') return false;
    let parentId = el.parentId;
    const visited = new Set();
    while (parentId && !visited.has(parentId)) {
      if (parentId === zone.id) return false;
      visited.add(parentId);
      parentId = byId.get(parentId)?.parentId;
    }
    return rectanglesOverlap(zone, el);
  });
}

export function hasInvalidZoneChange(previous, next) {
  return next.some(zone => {
    if (zone.type !== 'zone') return false;
    const old = previous.find(el => el.id === zone.id);
    if (!old || ['x', 'y', 'w', 'h', 'rot'].every(key => (old[key] || 0) === (zone[key] || 0))) return false;
    // Allow an existing bad layout to be repaired by shrinking its zone.
    const shrinking = (old.rot || 0) === (zone.rot || 0) && !zone.rot &&
      zone.x >= old.x && zone.y >= old.y && zone.x + zone.w <= old.x + old.w && zone.y + zone.h <= old.y + old.h;
    return !shrinking && Boolean(findZoneCollision(zone, next));
  });
}
