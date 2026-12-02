const FIRST_FLOOR_ONLY_TYPES = new Set(['gate', 'kiosk', 'entry', 'exit', 'door']);

function hasInvalidFloorElements(layout, floorNumber) {
  if (Number(floorNumber) === 1) return false;
  const visit = elements => Array.isArray(elements) && elements.some(el =>
    FIRST_FLOOR_ONLY_TYPES.has(el.type) || visit(el.children)
  );
  return Boolean(visit(layout?.elements));
}

module.exports = { hasInvalidFloorElements };
