import type { ReactNode } from 'react';
import { Ionicons } from '@expo/vector-icons';
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { COLORS, CONTROL, RADIUS, SPACING } from '@/constants/theme';
import { useLanguage } from '@/contexts/LanguageContext';

interface AppSheetProps {
  visible: boolean;
  title: string;
  subtitle?: string;
  busy?: boolean;
  children: ReactNode;
  footer?: ReactNode;
  onClose: () => void;
  testID?: string;
}

/** A single accessible, keyboard-safe sheet for customer and staff workflows. */
export function AppSheet({
  visible,
  title,
  subtitle,
  busy = false,
  children,
  footer,
  onClose,
  testID,
}: AppSheetProps) {
  const { t } = useLanguage();
  const close = () => {
    if (!busy) onClose();
  };
  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={close}
      statusBarTranslucent
    >
      <SafeAreaView style={styles.safe}>
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          style={styles.overlay}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('Close')}
            disabled={busy}
            onPress={close}
            style={StyleSheet.absoluteFill}
          />
          <View accessibilityViewIsModal testID={testID} style={styles.sheet}>
            <View style={styles.handle} />
            <View style={styles.header}>
              <View style={styles.heading}>
                <Text accessibilityRole="header" style={styles.title}>
                  {t(title)}
                </Text>
                {subtitle ? <Text style={styles.subtitle}>{t(subtitle)}</Text> : null}
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('Close')}
                accessibilityState={{ disabled: busy }}
                disabled={busy}
                onPress={close}
                style={({ pressed }) => [styles.close, { opacity: busy ? 0.4 : pressed ? 0.7 : 1 }]}
              >
                <Ionicons name="close" size={22} color={COLORS.textPrimary} />
              </Pressable>
            </View>
            <ScrollView
              style={styles.scroll}
              contentContainerStyle={styles.content}
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="on-drag"
              showsVerticalScrollIndicator
            >
              {children}
            </ScrollView>
            {footer ? <View style={styles.footer}>{footer}</View> : null}
          </View>
        </KeyboardAvoidingView>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: 'rgba(0,0,0,0.72)' },
  overlay: { flex: 1, justifyContent: 'flex-end', alignItems: 'center' },
  sheet: {
    width: '100%',
    maxWidth: 640,
    maxHeight: '94%',
    flexShrink: 1,
    backgroundColor: COLORS.surface,
    borderTopLeftRadius: RADIUS.xl,
    borderTopRightRadius: RADIUS.xl,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  handle: {
    alignSelf: 'center',
    width: 40,
    height: 4,
    backgroundColor: COLORS.borderLight,
    borderRadius: 2,
    marginTop: 10,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: SPACING.sm,
    padding: SPACING.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: COLORS.border,
  },
  heading: { flex: 1, minWidth: 0, gap: 6 },
  title: { color: COLORS.textPrimary, fontSize: 22, lineHeight: 30, fontWeight: '700' },
  subtitle: { color: COLORS.textSecondary, fontSize: 14, lineHeight: 22 },
  close: {
    width: CONTROL.minTouchSize,
    height: CONTROL.minTouchSize,
    borderRadius: RADIUS.md,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: COLORS.surfaceElevated,
  },
  scroll: { flexGrow: 0, flexShrink: 1 },
  content: { padding: SPACING.md, gap: SPACING.md },
  footer: {
    padding: SPACING.md,
    gap: SPACING.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: COLORS.border,
    backgroundColor: COLORS.surfaceElevated,
  },
});
