import { useEffect, useRef } from 'react';
import { Animated } from 'react-native';

export function useStaffAnimatedColor(color: string) {
  const value = useRef(new Animated.Color(color)).current;
  useEffect(() => {
    const animation = Animated.timing(value, { toValue: new Animated.Color(color), duration: 180, useNativeDriver: false });
    animation.start();
    return () => animation.stop();
  }, [color, value]);
  return value;
}
