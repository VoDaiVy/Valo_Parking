import { useEffect, useRef, useState } from 'react';
import { Animated, Keyboard, PanResponder, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ValoAIMascot } from '@/components/staff/ValoAIMascot';
import { COLORS } from '@/constants/theme';
import { useLanguage } from '@/contexts/LanguageContext';

// Presentation only: open the existing Customer Booking Assistant route.
export function BookingAssistantLauncher({
  visible,
  onPress,
}: {
  visible: boolean;
  onPress: () => void;
}) {
  const { t } = useLanguage();
  const insets = useSafeAreaInsets();
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  const offset = useRef(new Animated.ValueXY()).current;
  const point = useRef({ x: 0, y: 0 });
  const start = useRef(point.current);
  const dragged = useRef(false);
  const bounds = useRef({ minX: 0, maxX: 0, minY: 0, maxY: 0 });
  const pan = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (_, gesture) =>
        Math.abs(gesture.dx) > 6 || Math.abs(gesture.dy) > 6,
      onPanResponderGrant: () => {
        dragged.current = true;
        start.current = { ...point.current };
      },
      onPanResponderMove: (_, gesture) => {
        const next = {
          x: Math.min(
            bounds.current.maxX,
            Math.max(bounds.current.minX, start.current.x + gesture.dx),
          ),
          y: Math.min(
            bounds.current.maxY,
            Math.max(bounds.current.minY, start.current.y + gesture.dy),
          ),
        };
        point.current = next;
        offset.setValue(next);
      },
      onPanResponderTerminationRequest: () => false,
    }),
  ).current;

  useEffect(() => {
    const show = Keyboard.addListener('keyboardDidShow', () => setKeyboardOpen(true));
    const hide = Keyboard.addListener('keyboardDidHide', () => setKeyboardOpen(false));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);

  if (!visible || keyboardOpen) return null;
  return (
    <View
      pointerEvents="box-none"
      style={StyleSheet.absoluteFill}
      onLayout={({ nativeEvent: { layout } }) => {
        // The booking stack already ends above the bottom navigation.
        bounds.current = {
          minX: Math.min(0, insets.left + 8 - (layout.width - 106)),
          maxX: Math.max(0, 10 - insets.right),
          minY: Math.min(0, insets.top + 8 - (layout.height - 112)),
          maxY: 8,
        };
        const next = {
          x: Math.min(bounds.current.maxX, Math.max(bounds.current.minX, point.current.x)),
          y: Math.min(bounds.current.maxY, Math.max(bounds.current.minY, point.current.y)),
        };
        point.current = next;
        offset.setValue(next);
      }}
    >
      <Animated.View
        {...pan.panHandlers}
        onTouchStart={() => {
          dragged.current = false;
        }}
        style={[styles.position, { transform: offset.getTranslateTransform() }]}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('Open VALO AI chat')}
          onPress={() => {
            if (!dragged.current) onPress();
          }}
          style={({ pressed }) => [styles.launcher, { opacity: pressed ? 0.8 : 1 }]}
        >
          <View pointerEvents="none" style={styles.glow} />
          <ValoAIMascot />
          <Text style={styles.label}>VALO AI</Text>
        </Pressable>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  position: { position: 'absolute', right: 18, bottom: 16, width: 88, height: 96 },
  launcher: {
    width: 88,
    height: 96,
    alignItems: 'center',
    justifyContent: 'center',
    paddingTop: 8,
    borderRadius: 24,
  },
  label: { color: COLORS.gold, fontSize: 13, fontWeight: '900', letterSpacing: 0.7, marginTop: -2 },
  glow: {
    position: 'absolute',
    top: 18,
    width: 62,
    height: 58,
    borderRadius: 30,
    backgroundColor: 'rgba(226,186,75,0.12)',
    shadowColor: COLORS.gold,
    shadowOpacity: 0.35,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 0 },
  },
});
