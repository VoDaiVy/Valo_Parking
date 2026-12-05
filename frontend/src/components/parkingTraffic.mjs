export const trafficTools = [
  { type: 'road-surface', label: 'Road Surface', w: 300, h: 100 },
  { type: 'lane-solid', label: 'Solid Lane Line', w: 200, h: 6 },
  { type: 'lane-dashed', label: 'Dashed Lane Line', w: 240, h: 3 },
  { type: 'lane-double', label: 'Double Lane Line', w: 200, h: 14 },
  { type: 'stop-line', label: 'Stop Line', w: 100, h: 10 },
  { type: 'crosswalk', label: 'Pedestrian Crossing', w: 120, h: 20 },
];

export const getTrafficTool = type => trafficTools.find(tool => tool.type === type);

// Road surfaces always sit below zones, slots and markings, even when added last.
export const orderMapElements = elements => [...elements].sort((a, b) =>
  Number(b.type === 'road-surface') - Number(a.type === 'road-surface')
);
