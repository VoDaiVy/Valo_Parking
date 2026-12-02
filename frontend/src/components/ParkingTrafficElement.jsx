import { getTrafficTool } from './parkingTraffic.mjs';

export default function ParkingTrafficElement({ element }) {
  if (!getTrafficTool(element.type)) return null;
  const color = element.markingColor === 'yellow' ? '#facc15'
    : element.markingColor === 'white' ? '#ffffff' : '#111111';
  let style = {
    width: '100%',
    height: '100%',
    // Outline the painted portions so white markings remain visible on a white map.
    filter: element.type === 'road-surface' || element.type === 'crosswalk'
      ? undefined
      : 'drop-shadow(0 1px 0 #475569) drop-shadow(0 -1px 0 #475569) drop-shadow(1px 0 0 #475569) drop-shadow(-1px 0 0 #475569)',
  };
  switch (element.type) {
    case 'road-surface':
      style = { ...style, backgroundColor: '#374151', border: '1px solid #64748b' };
      break;
    case 'lane-dashed':
      style.backgroundImage = `linear-gradient(to right, transparent 0%, transparent 20%, ${color} 20%, ${color} 80%, transparent 80%, transparent 100%)`;
      style.backgroundSize = `${Math.max(20, Number(element.dashLength) || 30) / 0.6}px 100%`;
      style.backgroundRepeat = 'round no-repeat';
      style.filter = element.markingColor === 'white' ? style.filter : undefined;
      break;
    case 'lane-double':
      style.backgroundImage = `linear-gradient(to bottom, ${color} 0%, ${color} 30%, transparent 30%, transparent 70%, ${color} 70%, ${color} 100%)`;
      break;
    case 'crosswalk':
      style = {
        ...style,
        backgroundImage: `linear-gradient(to right, transparent 0%, transparent 25%, ${color} 25%, ${color} 75%, transparent 75%, transparent 100%)`,
        // Keep existing oversized crossings visually slim too; the outer editor
        // box still retains its saved dimensions and position.
        backgroundSize: '7px min(100%, 20px)',
        backgroundPosition: 'center',
        // Round adjusts the stripe count and spacing to fit the actual rendered width,
        // including while resizing. No partial stripes at either edge.
        backgroundRepeat: 'round no-repeat',
      };
      break;
    default:
      style.backgroundColor = color;
  }
  return <div aria-hidden="true" style={{ ...style, boxSizing: 'border-box' }} />;
}
