import { useState } from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';
import { COLORS } from '@/constants/theme';

export function StaffAvatar({ name, uri, size = 48 }: { name: string; uri?: string; size?: number }) {
  const [failedUri, setFailedUri] = useState<string>();
  return (
    <View style={[styles.avatar, { width: size, height: size, borderRadius: size / 2 }]}>
      {uri && uri !== failedUri ? (
        <Image source={{ uri }} accessibilityLabel={name} onError={() => setFailedUri(uri)} style={StyleSheet.absoluteFill} />
      ) : (
        <Text style={[styles.initial, { fontSize: size * 0.38 }]}>{name.charAt(0).toUpperCase()}</Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  avatar: { alignItems: 'center', justifyContent: 'center', overflow: 'hidden', backgroundColor: '#E8D5A8', borderWidth: 1, borderColor: '#E8D5A850' },
  initial: { color: COLORS.textInverse, fontWeight: '700' },
});
