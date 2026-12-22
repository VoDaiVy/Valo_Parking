import type { MonitorSlot } from '@/services/api/parkingMonitor';
import { useLanguage } from '@/contexts/LanguageContext';
import { Ionicons } from '@expo/vector-icons';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { LayoutChangeEvent, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import Svg, { Defs, Ellipse, Pattern, Polygon, Rect } from 'react-native-svg';

import { SPACING } from '@/constants/theme';
import type { AvailableSlot, ParkingFloor } from '@/types/booking.types';
import type { SubscriptionSlotSelection } from '@/types/subscription.types';
import { parkingFloorService, type LiveParkingSlot } from '@/services/ParkingFloorService';
import { ParkingMapDecoration } from './ParkingMapDecoration';
import { parseParkingMapLayout, orderParkingMapElements, type ParkingMapElement } from '@/utils/parkingMapLayout';
import {
  isParkingSlotSelectable,
  isVipParkingSlotLayoutName,
  type ParkingSlotVisualStatus,
  resolveParkingSlotStatus,
  parkingStatusFromLiveReason,
  parkingSlotAppearance,
} from '@/utils/parkingSlotStatus';

export interface ParkingSlotInspection {
  slotCode: string;
  status: ParkingSlotVisualStatus;
  dbSlot?: {
    _id?: string;
    slotNumber?: string;
    status?: string;
    slotType?: string;
    reservedFor?: unknown;
    subscriptionType?: string | null;
    subscriptionDetail?: {
      expireAt?: string;
      user?: {
        username?: string;
        email?: string;
        phone?: string;
      } | null;
      ticketPackage?: {
        name?: string;
        type?: string;
      } | null;
    } | null;
    zoneID?: {
      zoneName?: string;
      zoneType?: string;
    } | string;
  };
  session?: {
    licensePlate?: string;
    phone?: string;
    vehicleType?: string;
    checkInTime?: string;
    expectedDurationHours?: number;
    userId?: {
      email?: string;
      username?: string;
    } | string;
  };
}

interface ParkingMap2DProps {
  floor: ParkingFloor;
  floorSlots: AvailableSlot[];
  selectedSlot: AvailableSlot | null;
  onSelectSlot: (slot: AvailableSlot | null) => void;
  dbSlots?: any[] | null;
  activeSessions?: any[];
  activeHolds?: any[];
  selectionMode?: 'booking' | 'membership';
  selectedSlots?: SubscriptionSlotSelection[];
  onToggleSlot?: (slot: SubscriptionSlotSelection) => void;
  monitorSlots?: MonitorSlot[];
  interactionMode?: 'selection' | 'monitor';
  inspectedSlotCode?: string | null;
  onInspectSlot?: (slot: ParkingSlotInspection) => void;
}

export const ParkingMap2D = ({
  floor,
  floorSlots,
  selectedSlot,
  onSelectSlot,
  dbSlots = [],
  activeSessions = [],
  activeHolds = [],
  selectionMode = 'booking',
  selectedSlots = [],
  onToggleSlot,
  monitorSlots,
  interactionMode = 'selection',
  inspectedSlotCode = null,
  onInspectSlot,
}: ParkingMap2DProps) => {
  const { t: translateUi } = useLanguage();
  const { width: windowWidth } = useWindowDimensions();
  const [viewportWidth, setViewportWidth] = useState(0);
  const [liveSlots, setLiveSlots] = useState<LiveParkingSlot[] | null>(null);
  const [liveError, setLiveError] = useState(false);
  useEffect(() => {
    if (interactionMode === 'monitor' && monitorSlots) return;
    let cancelled = false;
    let pending = false;
    const refresh = async () => {
      if (pending) return;
      pending = true;
      try {
        const slots = await parkingFloorService.getLiveMap();
        if (!cancelled) { setLiveSlots(slots); setLiveError(false); }
      } catch {
        if (!cancelled) setLiveError(true);
      } finally { pending = false; }
    };
    void refresh();
    const interval = setInterval(() => void refresh(), 15000);
    return () => { cancelled = true; clearInterval(interval); };
  }, [interactionMode, monitorSlots]);
  const liveSlotLookup = useMemo(() => liveSlots === null ? null : new Map(liveSlots.map(slot => [`${slot.floorId}:${String(slot.id).trim().toUpperCase()}`, slot])), [liveSlots]);

  const layout = useMemo(() => parseParkingMapLayout(floor.layoutData ?? floor.layout), [floor.layout, floor.layoutData]);

  // Create lookup for slots by name
  const slotLookup = useMemo(() => {
    const lookup: Record<string, AvailableSlot> = {};
    floorSlots.forEach((slot) => {
      // Assuming slotCode maps to the element name in layout
      if (slot.slotCode) {
        lookup[slot.slotCode.toUpperCase()] = slot;
      }
    });
    return lookup;
  }, [floorSlots]);

  const mapWidth = useMemo(
    () => Math.max(
      Number(layout.width) || 1000,
      ...layout.elements.map((element: any) => (Number(element.x) || 0) + (Number(element.w) || 0)),
    ),
    [layout.elements, layout.width],
  );
  const mapHeight = useMemo(
    () => Math.max(
      Number(layout.height) || 600,
      ...layout.elements.map((element: any) => (Number(element.y) || 0) + (Number(element.h) || 0)),
    ),
    [layout.elements, layout.height],
  );
  const availableWidth = viewportWidth || Math.max(1, windowWidth - SPACING.lg * 2);
  const scale = Math.min(1, availableWidth / mapWidth);
  const renderedWidth = mapWidth * scale;
  const renderedHeight = mapHeight * scale;
  const mapLeft = (availableWidth - renderedWidth) / 2 - (mapWidth - renderedWidth) / 2;
  const mapTop = -(mapHeight - renderedHeight) / 2;

  const handleViewportLayout = useCallback((event: LayoutChangeEvent) => {
    const nextWidth = Math.round(event.nativeEvent.layout.width);
    if (nextWidth > 0) setViewportWidth((current) => current === nextWidth ? current : nextWidth);
  }, []);

  const floorId = String(floor._id ?? floor.id ?? floor.floorNumber);
  const getSlotInteractionState = useCallback((slotName: string) => {
    if (interactionMode === 'monitor' && monitorSlots) {
      const item = monitorSlots.find(slot => slot.floorId === floorId && slot.slotCode === slotName.trim().toUpperCase());
      const dbSlot = dbSlots?.find(slot => String(slot.slotNumber).toUpperCase() === slotName.trim().toUpperCase());
      return { activeSession: item?.session || undefined, dbSlot, slotData: undefined,
        status: item?.operationalStatus || 'held' as const, isSelectable: Boolean(item) };
    }
    const normalizedSlotName = slotName.toUpperCase();
    const isVipLayoutSlot = isVipParkingSlotLayoutName(slotName);
    const bookingSlotData = slotLookup[normalizedSlotName];
    const dbSlot = dbSlots?.find(
      (slot: any) => String(slot.slotNumber ?? '').toUpperCase() === normalizedSlotName,
    );
    const isHeld = activeHolds.some((hold: any) => {
      const holdFloorId = String(hold.floorId?._id ?? hold.floorId ?? '');
      const holdSlotCode = String(hold.slotCode ?? hold.parkingSlot ?? '').toUpperCase();
      return holdFloorId === floorId && holdSlotCode === normalizedSlotName;
    });
    const isOccupied = activeSessions.some((session: any) => {
      const sessionFloorId = String(session.floorId?._id ?? session.floorId ?? '');
      const sessionSlotCode = String(session.slotCode ?? session.parkingSlot ?? '').toUpperCase();
      return sessionFloorId === floorId && sessionSlotCode === normalizedSlotName;
    });
    const activeSession = activeSessions.find((session: any) => {
      const sessionFloorId = String(session.floorId?._id ?? session.floorId ?? '');
      const sessionSlotCode = String(session.slotCode ?? session.parkingSlot ?? '').toUpperCase();
      return sessionFloorId === floorId && sessionSlotCode === normalizedSlotName;
    });
    const isMembershipMode = selectionMode === 'membership';
    const isDbOccupied = dbSlot?.status === 'occupied';
    const slotData = isMembershipMode && dbSlot
      ? {
          id: String(dbSlot._id ?? `${floorId}-${normalizedSlotName}`),
          slotCode: String(dbSlot.slotNumber ?? normalizedSlotName),
          floorId,
          status: dbSlot.status ?? 'available',
        } as AvailableSlot
      : bookingSlotData;
    const liveSlot = liveSlotLookup?.get(`${floorId}:${normalizedSlotName}`);
    const fallbackStatus = resolveParkingSlotStatus({
      hasAvailableSlot: interactionMode === 'monitor'
        ? true
        : isMembershipMode
          ? Boolean(dbSlot)
          : Boolean(bookingSlotData),
      isMaintenance: dbSlot?.status === 'maintenance',
      isOccupied: isOccupied || isDbOccupied,
      isHeld: isHeld || dbSlot?.status === 'booked',
      isReserved:
        Boolean(dbSlot?.subscriptionType)
        || (isMembershipMode ? false : isVipLayoutSlot)
        || Boolean(dbSlot?.reservedFor),
    });
    const status = liveSlotLookup !== null ? parkingStatusFromLiveReason(liveSlot?.availabilityReason || 'unknown') : fallbackStatus;
    const liveAvailable = liveSlotLookup === null || liveSlot?.availabilityReason === 'available';

    return {
      activeSession,
      dbSlot,
      slotData,
      status,
      isSelectable: interactionMode === 'monitor'
        ? true
        : isParkingSlotSelectable(status, Boolean(slotData)) && liveAvailable,
    };
  }, [monitorSlots, activeHolds, activeSessions, dbSlots, floorId, interactionMode, selectionMode, slotLookup, liveSlotLookup]);

  useEffect(() => {
    if (selectionMode === 'membership' || !selectedSlot || String(selectedSlot.floorId) !== floorId) return;
    const selectedLayoutElement = layout.elements.find(
      (element: any) => element.type?.startsWith('slot')
        && String(element.name ?? '').toUpperCase() === selectedSlot.slotCode.toUpperCase(),
    );
    const { isSelectable } = getSlotInteractionState(
      selectedLayoutElement?.name ?? selectedSlot.slotCode,
    );
    if (!isSelectable) onSelectSlot(null);
  }, [floorId, getSlotInteractionState, layout.elements, onSelectSlot, selectedSlot, selectionMode]);

  useEffect(() => {
    if (interactionMode !== 'monitor' || !inspectedSlotCode || !onInspectSlot) return;
    const {
      activeSession,
      dbSlot,
      status,
    } = getSlotInteractionState(inspectedSlotCode);
    onInspectSlot({
      slotCode: inspectedSlotCode.toUpperCase(),
      status,
      dbSlot,
      session: activeSession,
    });
  }, [
    getSlotInteractionState,
    inspectedSlotCode,
    interactionMode,
    onInspectSlot,
  ]);

  const renderElement = (el: ParkingMapElement): React.ReactNode => {
    const isSlot = el.type && el.type.startsWith('slot');
    const hasName = !!el.name && el.name.trim() !== '';

    const baseStyle = {
      position: 'absolute' as const,
      left: Number(el.x) || 0,
      top: Number(el.y) || 0,
      width: Number(el.w) || 0,
      height: Number(el.h) || 0,
      transform: [{ rotate: `${el.rot || 0}deg` }],
      justifyContent: 'center' as const,
      alignItems: 'center' as const,
    };

    if (isSlot) {
      if (!hasName) return null; // Ignore slots without names

      const layoutSlotName = String(el.name);
      const slotName = layoutSlotName.toUpperCase();
      const { activeSession, dbSlot, slotData, status, isSelectable } = getSlotInteractionState(layoutSlotName);
      const isSelected = selectionMode === 'membership'
        ? selectedSlots.some((slot) => String(slot.floorId) === floorId && slot.slotCode.toUpperCase() === slotName)
        : interactionMode === 'monitor'
          ? inspectedSlotCode?.toUpperCase() === slotName
          : selectedSlot?.slotCode?.toUpperCase() === slotName && String(selectedSlot?.floorId) === floorId;

      const appearance = parkingSlotAppearance(status, el.type, isSelected);
      const monitored = interactionMode === 'monitor' ? monitorSlots?.find(slot => slot.floorId === floorId && slot.slotCode === slotName) : null;
      const color = monitored?.observation.isViolation ? '#b91c1c' : appearance.text;

      return (
        <Pressable
          key={el.id}
          style={[
            baseStyle,
            styles.slotBox,
            {
              backgroundColor: appearance.background,
              borderColor: monitored?.observation.isViolation ? '#dc2626' : appearance.border,
              overflow: 'hidden',
            },
          ]}
          disabled={!isSelectable}
          accessibilityLabel={`${slotName}, ${status}${monitored?.observation.isViolation ? ", violation" : ""}`}
          accessibilityRole="button"
          accessibilityState={{ disabled: !isSelectable, selected: isSelected }}
          onPress={() => {
            if (!isSelectable) return;
            if (interactionMode === 'monitor') {
              onInspectSlot?.({
                slotCode: slotName,
                status,
                dbSlot,
                session: activeSession,
              });
              return;
            }
            if (!slotData) return;
            if (selectionMode === 'membership') {
              onToggleSlot?.({ floorId, slotCode: slotData.slotCode || slotName });
            } else {
              onSelectSlot(isSelected ? null : slotData);
            }
          }}
        >
          {status === 'maintenance' ? <Svg width="100%" height="100%" style={StyleSheet.absoluteFill} pointerEvents="none"><Defs><Pattern id={`maintenance-${el.id.replace(/[^a-zA-Z0-9]/g, '')}`} width={28} height={28} patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><Rect width={14} height={28} fill="rgba(239,68,68,0.2)"/><Rect x={14} width={14} height={28} fill="rgba(127,29,29,0.3)"/></Pattern></Defs><Rect width="100%" height="100%" fill={`url(#maintenance-${el.id.replace(/[^a-zA-Z0-9]/g, '')})`}/></Svg> : null}
          <Text style={[styles.slotBoxText, { color, fontSize: el.w < 40 ? 8 : 10, marginBottom: 4 }]}>{el.name}</Text>
            <Ionicons name={monitored?.observation.isViolation ? 'alert-circle' : status === 'occupied' ? 'car' : el.type === 'slot-ev' ? 'flash-outline' : el.type === 'slot-handicap' ? 'accessibility-outline' : el.type === 'slot-moto' ? 'bicycle-outline' : 'car-outline'} size={el.w < 40 ? 14 : 20} color={color} />
        </Pressable>
      );
    }

    if (el.type === 'zone') {
      const themeColor = el.color || 'purple';
      const borderColors: Record<string, string> = { purple: '#a855f7', emerald: '#10b981', blue: '#3b82f6', amber: '#f59e0b' };
      const bgColors: Record<string, string> = { purple: 'rgba(168,85,247,0.1)', emerald: 'rgba(16,185,129,0.1)', blue: 'rgba(59,130,246,0.1)', amber: 'rgba(245,158,11,0.1)' };
      const color = borderColors[themeColor] || '#a855f7';

      return (
        <View key={el.id} style={[baseStyle, { backgroundColor: el.shape === 'circle' || el.shape === 'triangle' ? 'transparent' : bgColors[themeColor] || 'rgba(168,85,247,0.1)', borderColor: color, borderWidth: el.shape === 'circle' || el.shape === 'triangle' ? 0 : 2, borderRadius: 12 }]} pointerEvents="none">
          {el.shape === 'circle' || el.shape === 'triangle' ? <Svg width="100%" height="100%" style={StyleSheet.absoluteFill}>
            {el.shape === 'circle'
              ? <Ellipse cx={el.w / 2} cy={el.h / 2} rx={Math.max(0, el.w / 2 - 1)} ry={Math.max(0, el.h / 2 - 1)} stroke={color} strokeWidth={2} fill={bgColors[themeColor] || bgColors.purple}/>
              : <Polygon points={`${el.w / 2},1 1,${el.h - 1} ${el.w - 1},${el.h - 1}`} stroke={color} strokeWidth={2} fill={bgColors[themeColor] || bgColors.purple}/>}
          </Svg> : null}
          {hasName && (
            <View style={{ position: 'absolute', top: -16, left: 16, backgroundColor: 'white', borderColor: color, borderWidth: 2, borderRadius: 12, paddingHorizontal: 8, paddingVertical: 2 }}>
              <Text style={{ color, fontSize: 10, fontWeight: '900', textTransform: 'uppercase' }}>{el.name}</Text>
            </View>
          )}
        </View>
      );
    }

    if (el.type === 'group') {
      return <View key={el.id} style={baseStyle} pointerEvents="box-none">
        {orderParkingMapElements(el.children || []).map(renderElement)}
      </View>;
    }
    return <ParkingMapDecoration key={el.id} element={el} translateLabel={translateUi} />;

  };

  return (
    <View
      testID="parking-map-viewport"
      onLayout={handleViewportLayout}
      style={[styles.viewport, { height: renderedHeight }]}
    >
      {liveError ? <Text accessibilityLiveRegion="polite" style={{ position: 'absolute', top: 6, left: 8, zIndex: 5, color: '#b45309', backgroundColor: '#fffbeb', padding: 4, fontSize: 11 }}>{translateUi('Live status update failed. Retrying...')}</Text> : null}
      <View
        testID="parking-map-floor"
        style={[
          styles.container,
          {
            left: mapLeft,
            top: mapTop,
            width: mapWidth,
            height: mapHeight,
            backgroundColor: '#f3f4f6',
            borderRadius: 32,
            overflow: 'hidden',
            transform: [{ scale }],
          }
        ]}
      >
        {/* Background Grid Pattern (Simulated with absolute views or just plain background for simplicity) */}
        <View style={StyleSheet.absoluteFill} pointerEvents="none">
          {/* React Native doesn't have a simple repeating linear gradient background like CSS.
              We'll stick to a solid color to maintain performance. */}
        </View>

        {orderParkingMapElements(layout.elements).map(renderElement)}
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    position: 'absolute',
  },
  viewport: {
    borderRadius: 12,
    alignSelf: 'stretch',
    overflow: 'hidden',
    width: '100%',
  },
  slotBox: {
    borderRadius: 6,
    borderWidth: 1,
  },
  slotBoxText: {
    fontWeight: '700',
    marginTop: 2,
  },
});
