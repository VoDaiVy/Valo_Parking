import React, { useId } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { StyleSheet, Text, View } from 'react-native';
import Svg, { Defs, Line, Pattern, Polygon, Rect } from 'react-native-svg';
import { parkingStripeSegments, type ParkingMapElement } from '@/utils/parkingMapLayout';

/** Decorative layout elements never intercept slot selection or inspection. */
export function ParkingMapDecoration({ element: el, translateLabel = (label: string) => label }: { element: ParkingMapElement; translateLabel?: (label: string) => string }) {
  const patternId = `parking-${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  const paint = el.markingColor === 'yellow' ? '#facc15' : el.markingColor === 'white' ? '#ffffff' : '#111111';
  const base = { position: 'absolute' as const, left: el.x, top: el.y, width: el.w, height: el.h, transform: [{ rotate: `${el.rot}deg` }] };
  let content: React.ReactNode;
  let backgroundColor = 'transparent';
  let borderColor = 'transparent';
  let borderWidth = 0;
  let borderRadius = 0;
  let textColor = '#475569';
  let icon: React.ComponentProps<typeof Ionicons>['name'] | undefined;
  let label = el.name;
  switch (el.type) {
    case 'road-surface': backgroundColor = '#374151'; borderColor = '#64748b'; borderWidth = 1; break;
    case 'lane-solid': case 'stop-line': backgroundColor = paint; break;
    case 'lane-dashed': case 'crosswalk': {
      const crossing = el.type === 'crosswalk';
      const height = crossing ? Math.min(20, el.h) : el.h;
      const segments = parkingStripeSegments(el.w, crossing ? 7 : Math.max(20, el.dashLength || 30) / 0.6, crossing ? 0.5 : 0.6);
      content = <Svg width="100%" height="100%">{segments.map((segment, i) => <Rect key={i} x={segment.x} y={(el.h - height) / 2} width={segment.width} height={height} fill={paint} />)}</Svg>;
      break;
    }
    case 'lane-double':
      content = <Svg width="100%" height="100%"><Rect width={el.w} height={el.h * 0.3} fill={paint}/><Rect y={el.h * 0.7} width={el.w} height={el.h * 0.3} fill={paint}/></Svg>;
      break;
    case 'bump': case 'wall':
      content = <Svg width="100%" height="100%"><Defs><Pattern id={patternId} width={28} height={28} patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><Rect width={14} height={28} fill={el.type === 'bump' ? '#fbbf24' : '#475569'}/><Rect x={14} width={14} height={28} fill={el.type === 'bump' ? '#111111' : '#334155'}/></Pattern></Defs><Rect width="100%" height="100%" fill={`url(#${patternId})`}/></Svg>;
      break;
    case 'planter':
      backgroundColor = '#d1fae5'; borderColor = '#34d399'; borderWidth = 2; borderRadius = Math.min(el.w, el.h) / 2;
      content = <Svg width="100%" height="100%" viewBox="0 0 40 40"><Polygon points="20,5 11,18 15,18 9,27 31,27 25,18 29,18" fill="none" stroke="#059669" strokeWidth={1.8}/><Line x1={20} y1={27} x2={20} y2={34} stroke="#059669" strokeWidth={2}/></Svg>;
      break;
    case 'kiosk': backgroundColor = '#1e293b'; borderColor = '#0ea5e9'; borderWidth = 2; textColor = '#38bdf8'; icon = 'phone-portrait-outline'; label ||= 'KIOSK'; break;
    case 'elevator': backgroundColor = '#f8fafc'; borderColor = '#cbd5e1'; borderWidth = 4; icon = 'layers-outline'; label ||= 'ELEVATOR'; break;
    case 'pillar': backgroundColor = '#cbd5e1'; borderColor = '#94a3b8'; borderWidth = 2; break;
    case 'ramp': case 'ramp-up': case 'ramp-down': {
      backgroundColor = '#cbd5e1'; borderColor = '#64748b'; borderWidth = 2;
      const down = el.type === 'ramp-down' || /\bDOWN\b/i.test(el.name);
      label ||= down ? 'RAMP DOWN' : 'RAMP UP';
      content = <View style={styles.center}><Ionicons name="navigate-outline" size={22} color="#475569" style={down ? { transform: [{ rotate: '180deg' }] } : undefined}/><Text style={styles.label}>{translateLabel(label)}</Text></View>;
      break;
    }
    case 'gate': backgroundColor = '#dcfce7'; borderColor = '#22c55e'; borderWidth = 2; borderRadius = 4; textColor = '#15803d'; label ||= 'GATE'; break;
    case 'entry': case 'door': backgroundColor = '#dcfce7'; borderColor = '#34d399'; borderWidth = 1; textColor = '#15803d'; label ||= 'ENTRANCE'; break;
    case 'exit': backgroundColor = '#fee2e2'; borderColor = '#f87171'; borderWidth = 1; textColor = '#b91c1c'; label ||= 'EXIT'; break;
    case 'road': case 'lane':
      content = <View style={styles.road}><Ionicons name="arrow-forward" size={28} color="#f59e0b"/>{label ? <Text style={[styles.label, { color: '#b45309' }]}>{translateLabel(label)}</Text> : null}</View>;
      break;
    case 'sign': backgroundColor = '#ef4444'; borderColor = '#ffffff'; borderWidth = 3; borderRadius = Math.min(el.w, el.h) / 2; textColor = '#ffffff'; break;
    case 'label': case 'text': label = el.text || el.name; textColor = el.color || '#475569'; break;
    default: label = el.name || el.type;
  }
  return <View testID={`parking-decoration-${el.id}`} pointerEvents="none" accessible={false} style={[base, styles.center, { backgroundColor, borderColor, borderWidth, borderRadius }]}>
    {content ?? <>{icon ? <Ionicons name={icon} size={Math.min(24, Math.max(12, el.w * 0.3))} color={textColor}/> : null}{label && !['road-surface', 'lane-solid', 'stop-line'].includes(el.type) ? <Text style={[styles.label, { color: textColor, fontSize: el.type === 'kiosk' ? 8 : 10 }]}>{translateLabel(label)}</Text> : null}</>}
  </View>;
}

const styles = StyleSheet.create({
  center: { alignItems: 'center', justifyContent: 'center' },
  label: { color: '#475569', fontSize: 10, fontWeight: '800', textAlign: 'center', paddingHorizontal: 3, marginTop: 3, flexShrink: 1 },
  road: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 },
});
