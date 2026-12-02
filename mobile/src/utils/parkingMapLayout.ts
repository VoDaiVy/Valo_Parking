export interface ParkingMapElement {
  id: string;
  type: string;
  x: number;
  y: number;
  w: number;
  h: number;
  rot: number;
  name: string;
  text?: string;
  color?: string;
  shape?: string;
  markingColor?: string;
  dashLength?: number;
  children?: ParkingMapElement[];
}

const finite = (value: unknown, fallback = 0) => Number.isFinite(Number(value)) ? Number(value) : fallback;

export function parseParkingMapLayout(input: unknown): { width: number; height: number; elements: ParkingMapElement[] } {
  let value = input;
  try { if (typeof value === 'string') value = JSON.parse(value); } catch { value = null; }
  const layout = value && typeof value === 'object' ? value as Record<string, unknown> : {};
  const normalize = (items: unknown, prefix = ''): ParkingMapElement[] => !Array.isArray(items) ? [] : items.flatMap((item, index) => {
    if (!item || typeof item !== 'object' || typeof item.type !== 'string') return [];
    return [{
      id: String(item.id ?? `${prefix}element-${index}`), type: item.type,
      x: finite(item.x), y: finite(item.y),
      w: Math.max(0, finite(item.w ?? item.width)), h: Math.max(0, finite(item.h ?? item.height)),
      rot: finite(item.rot), name: typeof item.name === 'string' ? item.name : '',
      text: typeof item.text === 'string' ? item.text : undefined,
      color: typeof item.color === 'string' ? item.color : undefined,
      shape: typeof item.shape === 'string' ? item.shape : undefined,
      markingColor: typeof item.markingColor === 'string' ? item.markingColor : undefined,
      dashLength: Math.max(20, finite(item.dashLength, 30)),
      children: Array.isArray(item.children) ? normalize(item.children, `${prefix}${index}-`) : undefined,
    }];
  });
  return { width: Math.max(1, finite(layout.width, 1000)), height: Math.max(1, finite(layout.height, 600)), elements: normalize(layout.elements) };
}

export function orderParkingMapElements(elements: ParkingMapElement[]) {
  const layer = (el: ParkingMapElement) => el.type === 'road-surface' ? 0 : el.type === 'zone' ? 1 : el.type.startsWith('slot') ? 3 : 2;
  return [...elements].sort((a, b) => layer(a) - layer(b));
}

export function parkingStripeSegments(width: number, pitch: number, fraction: number) {
  const count = Math.max(1, Math.min(2000, Math.round(width / pitch)));
  const cell = width / count;
  return Array.from({ length: count }, (_, index) => ({ x: index * cell + cell * (1 - fraction) / 2, width: cell * fraction }));
}
