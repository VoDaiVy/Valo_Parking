import { useLanguage } from '@/contexts/LanguageContext';
import { Ionicons } from '@expo/vector-icons';
import { useBottomTabBarHeight } from '@react-navigation/bottom-tabs';
import { useFocusEffect } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Easing,
  FlatList,
  Image,
  Modal,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { EmptyState, ErrorState } from '@/components/common';
import { AnimatedPressable, FadeInView, MetricStrip, StatusBadge } from '@/components/staff';
import { COLORS, FONT_SIZES, RADIUS, SPACING } from '@/constants/theme';
import { useAppAlert } from '@/contexts/AppAlertContext';
import { useToast } from '@/hooks/useToast';
import type { StaffManagementStackParamList } from '@/navigation/StaffNavigator';
import { staffService, type StaffCustomer } from '@/services/api/staff';

type Props = NativeStackScreenProps<StaffManagementStackParamList, 'Customers'>;
const FILTERS = ['all', 'active', 'blocked'] as const;
const PAGE_SIZE = 5;
const FILTER_COLORS = { all: COLORS.goldLight, active: COLORS.staffBlue, blocked: COLORS.error };

const customerName = (customer: StaffCustomer) =>
  customer.profile?.fullName ||
  [customer.profile?.firstName, customer.profile?.lastName].filter(Boolean).join(' ') ||
  customer.username ||
  '';

const isCustomerActive = (customer: StaffCustomer) => customer.status === true;
const isCustomerBlocked = (customer: StaffCustomer) => customer.status === false;

const formatDate = (value?: string) => {
  if (!value) return 'Not available';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'Not available';
  return date.toLocaleDateString('en-US', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
};

export function CustomerManagementScreen({ navigation }: Props) {
  const { t: translateUi } = useLanguage();
  const tabBarHeight = useBottomTabBarHeight();
  const { alert } = useAppAlert();
  const toast = useToast();
  const [customers, setCustomers] = useState<StaffCustomer[]>([]);
  const [query, setQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>('all');
  const [page, setPage] = useState(1);
  const [tabsWidth, setTabsWidth] = useState(0);
  const tabPosition = useRef(new Animated.Value(0)).current;
  const tabColor = useRef(new Animated.Color(FILTER_COLORS.all)).current;
  const tabWidth = Math.max(0, (tabsWidth - 12) / 3);
  const listRef = useRef<FlatList<StaffCustomer>>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [selectedCustomer, setSelectedCustomer] = useState<StaffCustomer | null>(null);
  const [isEditing, setIsEditing] = useState(false);
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [phone, setPhone] = useState('');
  const [saving, setSaving] = useState(false);
  const [statusSaving, setStatusSaving] = useState(false);
  const mutationLock = useRef(false);

  const load = useCallback(async () => {
    setError('');
    try {
      const response = await staffService.getCustomers();
      if (!response.success || !Array.isArray(response.data)) {
        throw new Error('Unable to load customers.');
      }
      setCustomers(response.data);
    } catch (loadError) {
      setCustomers([]);
      setError(loadError instanceof Error ? loadError.message : 'Unable to load customers.');
    } finally {
      setLoading(false);
    }
  }, []);

  useFocusEffect(useCallback(() => {
    setLoading(true);
    void load();
  }, [load]));

  const filtered = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    return customers.filter(
      (customer) =>
        (filter === 'all' ||
          (filter === 'active' ? isCustomerActive(customer) : isCustomerBlocked(customer))) &&
        (!normalized ||
          [customerName(customer), customer.email, customer.profile?.phone]
            .filter(Boolean)
            .some((value) => value?.toLowerCase().includes(normalized))),
    );
  }, [customers, query, filter]);
  const activeCount = customers.filter(isCustomerActive).length;
  const blockedCount = customers.filter(isCustomerBlocked).length;
  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const pageItems = filtered.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);
  const firstPage = Math.max(1, Math.min(currentPage - 2, totalPages - 4));
  const pages = Array.from({ length: Math.min(5, totalPages) }, (_, index) => firstPage + index);
  useEffect(() => {
    setPage(1);
  }, [query, filter]);

  useEffect(() => {
    const animation = Animated.parallel([
      Animated.timing(tabPosition, {
        toValue: FILTERS.indexOf(filter),
        duration: 230,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: false,
      }),
      Animated.timing(tabColor, {
        toValue: new Animated.Color(FILTER_COLORS[filter]),
        duration: 230,
        useNativeDriver: false,
      }),
    ]);
    animation.start();
    return () => animation.stop();
  }, [filter, tabPosition, tabColor]);
  useEffect(() => {
    listRef.current?.scrollToOffset({ offset: 0, animated: false });
  }, [query, filter, currentPage]);

  const fillEditor = (customer: StaffCustomer) => {
    setFirstName(customer.profile?.firstName ?? '');
    setLastName(customer.profile?.lastName ?? '');
    setPhone(customer.profile?.phone ?? '');
  };

  const openCustomer = (customer: StaffCustomer) => {
    setSelectedCustomer(customer);
    setIsEditing(false);
    fillEditor(customer);
  };

  const closeCustomer = () => {
    if (saving || statusSaving) return;
    setSelectedCustomer(null);
    setIsEditing(false);
  };

  const updateCustomerLocally = (updated: StaffCustomer) => {
    setCustomers((current) => current.map((item) => (item._id === updated._id ? updated : item)));
    setSelectedCustomer(updated);
  };

  const saveCustomer = async () => {
    if (!selectedCustomer || mutationLock.current) return;

    const cleanedFirstName = firstName.trim();
    const cleanedLastName = lastName.trim();
    const cleanedPhone = phone.replace(/[\s-]/g, '');

    if (`${cleanedFirstName}${cleanedLastName}`.length > 50) {
      toast.showError('Name is too long', 'Use no more than 50 characters.');
      return;
    }
    if (cleanedPhone && !/^(03|05|07|08|09)\d{8}$/.test(cleanedPhone)) {
      toast.showError('Invalid phone number', 'Enter a valid Vietnamese phone number.');
      return;
    }

    mutationLock.current = true;
    setSaving(true);
    try {
      const response = await staffService.updateCustomer(selectedCustomer._id, {
        firstName: cleanedFirstName,
        lastName: cleanedLastName,
        phone: cleanedPhone,
      });
      if (response.data) {
        updateCustomerLocally(response.data);
      } else {
        await load();
      }
      setIsEditing(false);
      toast.showSuccess('Customer updated');
    } catch (saveError) {
      toast.showError('Update failed', saveError instanceof Error ? saveError.message : undefined);
    } finally {
      mutationLock.current = false;
      setSaving(false);
    }
  };

  const toggleStatus = (customer: StaffCustomer) => {
    const active = isCustomerActive(customer);
    const nextStatus = !active;
    alert(
      active ? 'Block customer access?' : 'Restore customer access?',
      active
        ? `${customerName(customer)} will no longer be able to access the account.`
        : `${customerName(customer)} will regain access to the account.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: active ? 'Block' : 'Restore',
          style: active ? 'destructive' : 'default',
          onPress: async () => {
            if (mutationLock.current) return;
            mutationLock.current = true;
            setStatusSaving(true);
            try {
              const response = await staffService.updateCustomerStatus(customer._id, nextStatus);
              if (response.data) {
                const updated = { ...customer, ...response.data };
                setCustomers((current) =>
                  current.map((item) => (item._id === updated._id ? updated : item)),
                );
                setSelectedCustomer((current) =>
                  current?._id === updated._id ? updated : current,
                );
              } else {
                await load();
              }
              toast.showSuccess(nextStatus ? 'Customer restored' : 'Customer blocked');
            } catch (statusError) {
              toast.showError(
                'Status update failed',
                statusError instanceof Error ? statusError.message : undefined,
              );
            } finally {
              mutationLock.current = false;
              setStatusSaving(false);
            }
          },
        },
      ],
    );
  };

  return (
    <SafeAreaView edges={['top']} style={styles.safe}>
      <StatusBar barStyle="light-content" />
      <View style={styles.header}>
        <Text style={styles.eyebrow}>{translateUi('manage')}</Text>
        <View style={styles.headerLine}>
          <AnimatedPressable
            accessibilityLabel={translateUi('Go back')}
            onPress={() => navigation.navigate('ManagementHome')}
          >
            <View style={styles.iconButton}>
              <Ionicons name="arrow-back" size={22} color={COLORS.textSecondary} />
            </View>
          </AnimatedPressable>
          <Text style={styles.headerTitle}>{translateUi('Customers')}</Text>
          <AnimatedPressable
            accessibilityLabel={translateUi('Search customers')}
            onPress={() => {
              if (searchOpen) setQuery('');
              setSearchOpen((open) => !open);
            }}
          >
            <View style={styles.iconButton}>
              <Ionicons name="search-outline" size={21} color={COLORS.goldLight} />
            </View>
          </AnimatedPressable>
        </View>
        {searchOpen ? (
          <FadeInView style={styles.searchWrap}>
            <Ionicons name="search-outline" size={19} color={COLORS.textMuted} />
            <TextInput
              autoFocus
              autoCorrect={false}
              returnKeyType="search"
              accessibilityLabel={translateUi('Search customers')}
              onChangeText={setQuery}
              placeholder={translateUi('Search name, email or phone')}
              placeholderTextColor={COLORS.textMuted}
              style={styles.searchInput}
              value={query}
            />
            {query ? (
              <AnimatedPressable
                accessibilityLabel={translateUi('Clear search')}
                accessibilityRole="button"
                onPress={() => setQuery('')}
              >
                <View style={styles.iconButton}>
                  <Ionicons name="close-circle-outline" size={19} color={COLORS.textMuted} />
                </View>
              </AnimatedPressable>
            ) : null}
            <AnimatedPressable
              accessibilityLabel={translateUi('Close')}
              onPress={() => {
                setSearchOpen(false);
                setQuery('');
              }}
            >
              <View style={styles.iconButton}>
                <Ionicons name="close-outline" size={21} color={COLORS.textSecondary} />
              </View>
            </AnimatedPressable>
          </FadeInView>
        ) : null}
      </View>
      <MetricStrip style={styles.metrics}>
        {[
          {
            label: 'Total',
            value: customers.length,
            icon: 'people-outline' as const,
            color: COLORS.goldLight,
          },
          {
            label: 'Active',
            value: activeCount,
            icon: 'checkmark-circle-outline' as const,
            color: COLORS.staffBlue,
          },
          {
            label: 'Blocked',
            value: blockedCount,
            icon: 'ban-outline' as const,
            color: COLORS.error,
          },
        ].map((metric) => (
          <View key={metric.label} style={styles.metric}>
            <View style={styles.metricLabelRow}>
              <Ionicons name={metric.icon} size={14} color={metric.color} />
              <Text style={styles.metricLabel}>{translateUi(metric.label)}</Text>
            </View>
            {loading ? (
              <ActivityIndicator color={metric.color} size="small" />
            ) : (
              <Text
                adjustsFontSizeToFit
                numberOfLines={1}
                style={[styles.metricValue, { color: metric.color }]}
              >
                {error && customers.length === 0 ? '—' : metric.value}
              </Text>
            )}
          </View>
        ))}
      </MetricStrip>
      <View
        style={styles.filters}
        onLayout={(event) => setTabsWidth(event.nativeEvent.layout.width)}
      >
        <Animated.View
          pointerEvents="none"
          style={[
            styles.tabIndicator,
            {
              width: tabWidth,
              opacity: tabsWidth ? 1 : 0,
              transform: [{ translateX: Animated.multiply(tabPosition, tabWidth + 2) }],
              borderColor: tabColor,
              shadowColor: tabColor,
            },
          ]}
        >
          <Animated.View
            style={[StyleSheet.absoluteFill, styles.tabTint, { backgroundColor: tabColor }]}
          />
        </Animated.View>
        {FILTERS.map((item) => (
          <AnimatedPressable
            key={item}
            accessibilityRole="tab"
            accessibilityState={{ selected: filter === item }}
            onPress={() => setFilter(item)}
            style={styles.filterWrap}
          >
            <View style={styles.filterButton}>
              <Text style={[styles.filterLabel, filter === item && { color: FILTER_COLORS[item] }]}>
                {translateUi(item === 'all' ? 'All' : item === 'active' ? 'Active' : 'Blocked')}
              </Text>
            </View>
          </AnimatedPressable>
        ))}
      </View>

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator color={COLORS.gold} size="large" />
        </View>
      ) : error ? (
        <ErrorState message={translateUi(error)} onRetry={load} />
      ) : (
        <FlatList
          ref={listRef}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          contentContainerStyle={[styles.list, { paddingBottom: tabBarHeight + SPACING.lg }]}
          data={pageItems}
          keyExtractor={(item) => item._id}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              tintColor={COLORS.gold}
              onRefresh={async () => {
                setRefreshing(true);
                await load();
                setRefreshing(false);
              }}
            />
          }
          renderItem={({ item, index }) => {
            const active = isCustomerActive(item);
            const blocked = isCustomerBlocked(item);
            return (
              <FadeInView delay={Math.min(index * 28, 180)}>
                <AnimatedPressable
                  accessibilityLabel={`View ${customerName(item)} details`}
                  row
                  onPress={() => openCustomer(item)}
                >
                  <View style={styles.customerRow}>
                    <CustomerAvatar customer={item} size={46} />
                    <View style={styles.cardCopy}>
                      <Text numberOfLines={1} style={styles.name}>
                        {customerName(item) || translateUi('Not available')}
                      </Text>
                      <Text numberOfLines={1} style={styles.email}>
                        {item.email || item.profile?.phone || translateUi('Not available')}
                      </Text>
                    </View>
                    <StatusBadge
                      label={translateUi(active ? 'Active' : blocked ? 'Blocked' : 'Not available')}
                      tone={active ? 'info' : blocked ? 'danger' : 'muted'}
                    />
                    <Ionicons name="chevron-forward" size={18} color={COLORS.textMuted} />
                  </View>
                </AnimatedPressable>
              </FadeInView>
            );
          }}
          ListEmptyComponent={
            <EmptyState
              icon="people-outline"
              title={translateUi(filter === 'blocked' && blockedCount === 0 ? 'No blocked customers' : 'No customers found')}
              message={translateUi('Try a different search term.')}
            />
          }
          ListFooterComponent={
            filtered.length > 0 ? (
              <View style={styles.pagination}>
                <View style={styles.pageNavigation}>
                  <AnimatedPressable
                    disabled={currentPage === 1}
                    accessibilityLabel={translateUi('Previous page')}
                    onPress={() => setPage(currentPage - 1)}
                  >
                    <View style={styles.pageButton}>
                      <Ionicons name="chevron-back" size={16} color={COLORS.textSecondary} />
                      <Text style={styles.pageText}>{translateUi('Previous')}</Text>
                    </View>
                  </AnimatedPressable>
                  <Text style={styles.pageText}>
                    {translateUi('Page')} <Text style={styles.currentPage}>{currentPage}</Text> /{' '}
                    {totalPages}
                  </Text>
                  <AnimatedPressable
                    disabled={currentPage === totalPages}
                    accessibilityLabel={translateUi('Next page')}
                    onPress={() => setPage(currentPage + 1)}
                  >
                    <View style={styles.pageButton}>
                      <Text style={styles.pageText}>{translateUi('Next')}</Text>
                      <Ionicons name="chevron-forward" size={16} color={COLORS.textSecondary} />
                    </View>
                  </AnimatedPressable>
                </View>
                <View style={styles.pageNumbers}>
                  {pages.map((number) => (
                    <AnimatedPressable
                      key={number}
                      accessibilityLabel={`${translateUi('Page')} ${number}`}
                      accessibilityState={{ selected: currentPage === number }}
                      onPress={() => setPage(number)}
                    >
                      <View
                        style={[styles.pageNumber, currentPage === number && styles.pageSelected]}
                      >
                        <Text
                          style={[styles.pageText, currentPage === number && styles.currentPage]}
                        >
                          {number}
                        </Text>
                      </View>
                    </AnimatedPressable>
                  ))}
                </View>
              </View>
            ) : undefined
          }
        />
      )}

      <CustomerDetailSheet
        customer={selectedCustomer}
        firstName={firstName}
        isEditing={isEditing}
        lastName={lastName}
        phone={phone}
        saving={saving}
        statusSaving={statusSaving}
        onChangeFirstName={setFirstName}
        onChangeLastName={setLastName}
        onChangePhone={setPhone}
        onClose={closeCustomer}
        onEdit={() => {
          if (!selectedCustomer || mutationLock.current) return;
          fillEditor(selectedCustomer);
          setIsEditing(true);
        }}
        onCancelEdit={() => setIsEditing(false)}
        onSave={() => {
          void saveCustomer();
        }}
        onToggleStatus={() => {
          if (selectedCustomer) toggleStatus(selectedCustomer);
        }}
      />
    </SafeAreaView>
  );
}

function CustomerDetailSheet({
  customer,
  firstName,
  isEditing,
  lastName,
  phone,
  saving,
  statusSaving,
  onChangeFirstName,
  onChangeLastName,
  onChangePhone,
  onClose,
  onEdit,
  onCancelEdit,
  onSave,
  onToggleStatus,
}: {
  customer: StaffCustomer | null;
  firstName: string;
  isEditing: boolean;
  lastName: string;
  phone: string;
  saving: boolean;
  statusSaving: boolean;
  onChangeFirstName: (value: string) => void;
  onChangeLastName: (value: string) => void;
  onChangePhone: (value: string) => void;
  onClose: () => void;
  onEdit: () => void;
  onCancelEdit: () => void;
  onSave: () => void;
  onToggleStatus: () => void;
}) {
  const { t: translateUi } = useLanguage();
  const active = customer ? isCustomerActive(customer) : false;
  const blocked = customer ? isCustomerBlocked(customer) : false;
  const statusKnown = active || blocked;
  const username = customer?.username;

  return (
    <Modal
      animationType="slide"
      onRequestClose={() => {
        if (!saving && !statusSaving) onClose();
      }}
      statusBarTranslucent
      transparent
      visible={Boolean(customer)}
    >
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        style={styles.overlay}
      >
        <Pressable
          accessibilityLabel={translateUi('Close customer details')}
          accessibilityRole="button"
          onPress={() => {
            if (!saving && !statusSaving) onClose();
          }}
          style={StyleSheet.absoluteFill}
        />
        <SafeAreaView accessibilityViewIsModal edges={['bottom']} style={styles.sheet}>
          <View style={styles.sheetHandle} />
          <View style={styles.sheetHeader}>
            <Text style={styles.sheetTitle}>
              {translateUi(isEditing ? 'Edit customer' : 'Customer detail')}
            </Text>
            <TouchableOpacity
              disabled={saving || statusSaving}
              accessibilityLabel={translateUi('Close customer details')}
              accessibilityRole="button"
              onPress={() => {
                if (!saving && !statusSaving) onClose();
              }}
              style={styles.closeButton}
            >
              <Ionicons name="close" size={21} color={COLORS.textSecondary} />
            </TouchableOpacity>
          </View>

          {customer ? (
            <>
              <ScrollView
                contentContainerStyle={styles.sheetBody}
                keyboardShouldPersistTaps="handled"
                showsVerticalScrollIndicator={false}
              >
                {!isEditing ? (
                  <>
                    <View style={styles.profileHero}>
                      <View style={styles.avatarWrap}>
                        <CustomerAvatar customer={customer} size={82} />
                        <View
                          style={[
                            styles.presenceDot,
                            blocked && styles.presenceDotBlocked,
                            !statusKnown && styles.unknownDot,
                          ]}
                        />
                      </View>
                      <Text style={styles.profileName}>
                        {customerName(customer) || translateUi('Not available')}
                      </Text>
                      <Text style={styles.username}>
                        {username ? `@${username}` : translateUi('Not available')}
                      </Text>
                      <View style={styles.badges}>
                        <View style={styles.roleBadge}>
                          <View style={styles.roleDot} />
                          <Text style={styles.roleText}>{translateUi('Customer')}</Text>
                        </View>
                        <View
                          style={[
                            styles.activeBadge,
                            blocked && styles.blockedBadge,
                            !statusKnown && styles.unknownBadge,
                          ]}
                        >
                          <View
                            style={[
                              styles.activeDot,
                              blocked && styles.blockedDot,
                              !statusKnown && styles.unknownDot,
                            ]}
                          />
                          <Text
                            style={[
                              styles.activeText,
                              blocked && styles.blockedText,
                              !statusKnown && styles.unknownText,
                            ]}
                          >
                            {translateUi(active ? 'Active' : blocked ? 'Blocked' : 'Not available')}
                          </Text>
                        </View>
                      </View>
                    </View>

                    <View style={styles.infoCard}>
                      <Text style={styles.cardTitle}>{translateUi('Basic info')}</Text>
                      <CustomerInfoRow
                        icon="mail-outline"
                        label={translateUi('Email address')}
                        value={customer.email || 'Not available'}
                      />
                      <CustomerInfoRow
                        icon="call-outline"
                        label={translateUi('Phone number')}
                        value={customer.profile?.phone || 'Not available'}
                      />
                      <CustomerInfoRow
                        icon="calendar-outline"
                        label={translateUi('Join date')}
                        value={formatDate(customer.createdAt)}
                      />
                    </View>

                    <View style={styles.infoCard}>
                      <Text style={styles.cardTitle}>{translateUi('Account activity')}</Text>
                      <ActivityItem
                        color="#34D399"
                        label={translateUi('Account created')}
                        value={formatDate(customer.createdAt)}
                      />
                      <ActivityItem
                        color={COLORS.gold}
                        label={translateUi('Last updated')}
                        value={formatDate(customer.updatedAt)}
                        last
                      />
                    </View>
                  </>
                ) : (
                  <View style={styles.editSection}>
                    <View style={styles.editCustomerHeader}>
                      <CustomerAvatar customer={customer} size={54} />
                      <View style={styles.editCustomerCopy}>
                        <Text style={styles.editCustomerName}>
                          {customerName(customer) || translateUi('Not available')}
                        </Text>
                        <Text numberOfLines={1} style={styles.editCustomerEmail}>
                          {customer.email || translateUi('Not available')}
                        </Text>
                      </View>
                    </View>
                    <Text style={styles.cardTitle}>{translateUi('Edit basic info')}</Text>
                    <Text style={styles.label}>{translateUi('First name')}</Text>
                    <TextInput
                      editable={!saving && !statusSaving}
                      value={firstName}
                      onChangeText={onChangeFirstName}
                      style={styles.input}
                      placeholder={translateUi('First name')}
                      placeholderTextColor={COLORS.textMuted}
                    />
                    <Text style={styles.label}>{translateUi('Last name')}</Text>
                    <TextInput
                      editable={!saving && !statusSaving}
                      value={lastName}
                      onChangeText={onChangeLastName}
                      style={styles.input}
                      placeholder={translateUi('Last name')}
                      placeholderTextColor={COLORS.textMuted}
                    />
                    <Text style={styles.label}>{translateUi('Phone number')}</Text>
                    <TextInput
                      editable={!saving && !statusSaving}
                      value={phone}
                      onChangeText={onChangePhone}
                      style={styles.input}
                      keyboardType="phone-pad"
                      placeholder="0901234567"
                      placeholderTextColor={COLORS.textMuted}
                    />
                    <View style={styles.roleLock}>
                      <Ionicons name="shield-checkmark-outline" size={18} color={COLORS.gold} />
                      <View style={styles.roleLockCopy}>
                        <Text style={styles.roleLockLabel}>{translateUi('Customer role')}</Text>
                        <Text style={styles.roleLockHint}>
                          {' '}
                          {translateUi('Staff cannot change account roles.')}{' '}
                        </Text>
                      </View>
                      <Ionicons name="lock-closed" size={15} color={COLORS.textMuted} />
                    </View>
                  </View>
                )}
              </ScrollView>

              <View style={styles.sheetFooter}>
                {isEditing ? (
                  <>
                    <TouchableOpacity
                      disabled={saving}
                      onPress={onCancelEdit}
                      style={[styles.footerButton, styles.cancelButton]}
                    >
                      <Text style={styles.cancelText}>{translateUi('Cancel')}</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      disabled={saving}
                      onPress={onSave}
                      style={[styles.footerButton, styles.saveButton, saving && styles.disabled]}
                    >
                      {saving ? (
                        <ActivityIndicator color={COLORS.textInverse} />
                      ) : (
                        <Text style={styles.saveText}>{translateUi('Save changes')}</Text>
                      )}
                    </TouchableOpacity>
                  </>
                ) : (
                  <>
                    <TouchableOpacity
                      disabled={statusSaving}
                      onPress={onEdit}
                      style={[styles.footerButton, styles.editButton]}
                    >
                      <Text style={styles.editButtonText}>{translateUi('Edit customer')}</Text>
                    </TouchableOpacity>
                    {blocked ? (
                      <TouchableOpacity
                        disabled={statusSaving}
                        onPress={onToggleStatus}
                        style={[
                          styles.footerButton,
                          styles.blockButton,
                          !active && styles.restoreButton,
                          statusSaving && styles.disabled,
                        ]}
                      >
                        {statusSaving ? (
                          <ActivityIndicator color={active ? COLORS.error : COLORS.success} />
                        ) : (
                          <Text
                            style={[styles.blockButtonText, !active && styles.restoreButtonText]}
                          >
                            {translateUi(active ? 'Block customer' : 'Unblock customer')}
                          </Text>
                        )}
                      </TouchableOpacity>
                    ) : null}
                  </>
                )}
              </View>
            </>
          ) : null}
        </SafeAreaView>
      </KeyboardAvoidingView>
    </Modal>
  );
}

function CustomerAvatar({ customer, size }: { customer: StaffCustomer; size: number }) {
  const avatar = customer.profile?.avatar;
  if (avatar) {
    return (
      <Image
        accessibilityLabel={`${customerName(customer)} avatar`}
        source={{ uri: avatar }}
        style={{ borderRadius: size / 2, height: size, width: size }}
      />
    );
  }
  return (
    <View
      style={[
        styles.avatar,
        {
          borderRadius: size / 2,
          height: size,
          width: size,
        },
      ]}
    >
      {customerName(customer) ? (
        <Text style={[styles.avatarText, { fontSize: Math.max(17, size * 0.36) }]}>
          {customerName(customer).charAt(0).toUpperCase()}
        </Text>
      ) : (
        <Ionicons name="person-outline" size={size * 0.45} color={COLORS.textMuted} />
      )}
    </View>
  );
}

function CustomerInfoRow({
  icon,
  label,
  value,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  value: string;
}) {
  const { t: translateUi } = useLanguage();
  return (
    <View style={styles.infoRow}>
      <View style={styles.infoIcon}>
        <Ionicons name={icon} size={17} color={COLORS.textMuted} />
      </View>
      <View style={styles.infoCopy}>
        <Text style={styles.infoLabel}>{translateUi(label)}</Text>
        <Text numberOfLines={2} style={styles.infoValue}>
          {translateUi(value || 'Not available')}
        </Text>
      </View>
    </View>
  );
}

function ActivityItem({
  color,
  label,
  value,
  last = false,
}: {
  color: string;
  label: string;
  value: string;
  last?: boolean;
}) {
  const { t: translateUi } = useLanguage();
  return (
    <View style={styles.activityRow}>
      <View style={styles.activityRail}>
        <View style={[styles.activityRing, { backgroundColor: `${color}18` }]}>
          <View style={[styles.activityDot, { backgroundColor: color }]} />
        </View>
        {!last ? <View style={styles.activityLine} /> : null}
      </View>
      <View style={styles.activityCopy}>
        <Text style={styles.activityLabel}>{translateUi(label)}</Text>
        <Text style={styles.activityDate}>{translateUi(value || 'Not available')}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  safe: { backgroundColor: COLORS.background, flex: 1 },
  header: {
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.sm,
    paddingBottom: SPACING.md,
    gap: SPACING.xs,
  },
  eyebrow: { color: COLORS.goldLight, fontSize: FONT_SIZES.xs, fontWeight: '700' },
  headerLine: { flexDirection: 'row', alignItems: 'center', gap: SPACING.sm },
  headerTitle: {
    flex: 1,
    color: COLORS.textPrimary,
    fontSize: FONT_SIZES.xxl,
    lineHeight: 30,
    fontWeight: '700',
  },
  iconButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  metrics: { marginHorizontal: SPACING.lg, marginBottom: SPACING.sm },
  metric: {
    flex: 1,
    minWidth: 0,
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: SPACING.xs,
    paddingVertical: SPACING.sm,
  },
  metricLabelRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4 },
  metricLabel: {
    flexShrink: 1,
    color: COLORS.textMuted,
    fontSize: 10,
    lineHeight: 14,
    fontWeight: '600',
    textAlign: 'center',
  },
  metricValue: { fontSize: FONT_SIZES.xl, lineHeight: 24, fontWeight: '700' },
  filters: {
    flexDirection: 'row',
    gap: 2,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.round,
    minHeight: 46,
    padding: 3,
    marginHorizontal: SPACING.lg,
    marginBottom: SPACING.sm,
  },
  filterWrap: { flex: 1 },
  filterButton: {
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: SPACING.xs,
    paddingVertical: SPACING.sm,
  },
  filterLabel: {
    color: COLORS.textMuted,
    fontSize: FONT_SIZES.xs,
    fontWeight: '700',
    textAlign: 'center',
  },
  tabIndicator: {
    position: 'absolute',
    left: 4,
    top: 4,
    bottom: 4,
    borderRadius: RADIUS.round,
    borderWidth: 1,
    shadowOpacity: 0.16,
    shadowRadius: 5,
    shadowOffset: { width: 0, height: 0 },
  },
  tabTint: { borderRadius: RADIUS.round, opacity: 0.12 },
  center: { alignItems: 'center', flex: 1, justifyContent: 'center' },
  searchWrap: {
    alignItems: 'center',
    borderColor: COLORS.border,
    borderBottomWidth: 1,
    flexDirection: 'row',
    gap: SPACING.xs,
    marginTop: SPACING.xs,
    minHeight: 44,
  },
  searchInput: {
    color: COLORS.textPrimary,
    flex: 1,
    minWidth: 0,
    minHeight: 44,
    fontSize: FONT_SIZES.sm,
  },
  list: { paddingHorizontal: SPACING.lg, paddingTop: SPACING.md },
  pagination: { gap: SPACING.sm, paddingTop: SPACING.md },
  pageNavigation: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.xs,
  },
  pageButton: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.xs,
    paddingHorizontal: SPACING.xs,
  },
  pageText: { color: COLORS.textSecondary, fontSize: FONT_SIZES.xs },
  currentPage: { color: COLORS.goldLight, fontWeight: '700' },
  pageNumbers: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: SPACING.xs,
  },
  pageNumber: {
    minWidth: 44,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: 'transparent',
  },
  pageSelected: { backgroundColor: COLORS.goldTint, borderColor: COLORS.goldLight },
  unknownDot: { backgroundColor: COLORS.textMuted },
  unknownText: { color: COLORS.textMuted },
  unknownBadge: { backgroundColor: COLORS.surfaceElevated, borderColor: COLORS.borderLight },
  customerRow: {
    alignItems: 'center',
    borderBottomColor: COLORS.border,
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: SPACING.md,
    minHeight: 78,
    paddingVertical: SPACING.sm,
  },
  card: {
    alignItems: 'center',
    backgroundColor: COLORS.surface,
    borderColor: COLORS.border,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    flexDirection: 'row',
    gap: SPACING.md,
    padding: SPACING.md,
  },
  pressed: { backgroundColor: COLORS.surfaceElevated, transform: [{ scale: 0.99 }] },
  avatar: {
    alignItems: 'center',
    backgroundColor: 'rgba(226,186,75,0.14)',
    justifyContent: 'center',
  },
  avatarText: { color: COLORS.gold, fontWeight: '800' },
  cardCopy: { flex: 1, minWidth: 0 },
  name: { color: COLORS.textPrimary, fontSize: FONT_SIZES.md, fontWeight: '700' },
  email: { color: COLORS.textSecondary, fontSize: FONT_SIZES.xs, marginTop: 2 },
  phone: { color: COLORS.textMuted, fontSize: FONT_SIZES.xs, marginTop: 2 },
  status: {
    backgroundColor: 'rgba(76,175,80,0.12)',
    borderRadius: RADIUS.round,
    paddingHorizontal: SPACING.sm,
    paddingVertical: 6,
  },
  statusBlocked: { backgroundColor: 'rgba(255,77,77,0.12)' },
  statusText: { color: COLORS.success, fontSize: FONT_SIZES.xs, fontWeight: '700' },
  statusTextBlocked: { color: COLORS.error },
  overlay: {
    backgroundColor: 'rgba(2,5,9,0.72)',
    flex: 1,
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: '#1B2027',
    borderColor: COLORS.border,
    borderTopLeftRadius: RADIUS.xl,
    borderTopRightRadius: RADIUS.xl,
    borderWidth: 1,
    maxHeight: '92%',
    overflow: 'hidden',
  },
  sheetHandle: {
    alignSelf: 'center',
    backgroundColor: COLORS.borderLight,
    borderRadius: 2,
    height: 4,
    marginTop: SPACING.sm,
    width: 38,
  },
  sheetHeader: {
    alignItems: 'center',
    borderBottomColor: COLORS.border,
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.sm,
  },
  sheetTitle: {
    flex: 1,
    minWidth: 0,
    color: COLORS.textPrimary,
    fontSize: FONT_SIZES.md,
    fontWeight: '800',
    letterSpacing: 0.2,
  },
  closeButton: {
    alignItems: 'center',
    backgroundColor: 'rgba(255,255,255,0.05)',
    borderRadius: RADIUS.round,
    height: 44,
    justifyContent: 'center',
    width: 44,
  },
  sheetBody: { padding: SPACING.lg, paddingBottom: SPACING.xl },
  profileHero: { alignItems: 'center', paddingBottom: SPACING.lg },
  avatarWrap: { marginBottom: SPACING.sm, position: 'relative' },
  presenceDot: {
    backgroundColor: '#34D399',
    borderColor: '#1B2027',
    borderRadius: 9,
    borderWidth: 3,
    bottom: 2,
    height: 18,
    position: 'absolute',
    right: 2,
    width: 18,
  },
  presenceDotBlocked: { backgroundColor: COLORS.error },
  profileName: {
    color: COLORS.textPrimary,
    fontSize: FONT_SIZES.xl,
    fontWeight: '800',
  },
  username: { color: COLORS.textMuted, fontSize: FONT_SIZES.sm, marginTop: 2 },
  badges: { flexDirection: 'row', gap: SPACING.sm, marginTop: SPACING.sm },
  roleBadge: {
    alignItems: 'center',
    backgroundColor: 'rgba(226,186,75,0.1)',
    borderColor: 'rgba(226,186,75,0.35)',
    borderRadius: RADIUS.round,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  roleDot: { backgroundColor: COLORS.gold, borderRadius: 3, height: 6, width: 6 },
  roleText: { color: COLORS.goldLight, fontSize: FONT_SIZES.xs, fontWeight: '700' },
  activeBadge: {
    alignItems: 'center',
    backgroundColor: 'rgba(52,211,153,0.1)',
    borderColor: 'rgba(52,211,153,0.3)',
    borderRadius: RADIUS.round,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  blockedBadge: {
    backgroundColor: 'rgba(255,77,77,0.1)',
    borderColor: 'rgba(255,77,77,0.3)',
  },
  activeDot: { backgroundColor: '#34D399', borderRadius: 3, height: 6, width: 6 },
  blockedDot: { backgroundColor: COLORS.error },
  activeText: { color: '#34D399', fontSize: FONT_SIZES.xs, fontWeight: '700' },
  blockedText: { color: COLORS.error },
  infoCard: {
    backgroundColor: '#171B20',
    borderColor: 'rgba(255,255,255,0.04)',
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    marginBottom: SPACING.md,
    padding: SPACING.md,
  },
  cardTitle: {
    color: COLORS.gold,
    fontSize: FONT_SIZES.xs,
    fontWeight: '800',
    letterSpacing: 0.8,
    marginBottom: SPACING.sm,
    textTransform: 'uppercase',
  },
  infoRow: { alignItems: 'center', flexDirection: 'row', marginTop: SPACING.sm },
  infoIcon: {
    alignItems: 'center',
    backgroundColor: 'rgba(255,255,255,0.04)',
    borderRadius: RADIUS.sm,
    height: 38,
    justifyContent: 'center',
    marginRight: SPACING.sm,
    width: 38,
  },
  infoCopy: { flex: 1 },
  infoLabel: {
    color: COLORS.textMuted,
    fontSize: FONT_SIZES.xs,
    letterSpacing: 0.5,
    textTransform: 'uppercase',
  },
  infoValue: {
    color: COLORS.textPrimary,
    fontSize: FONT_SIZES.sm,
    lineHeight: 20,
    marginTop: 1,
  },
  activityRow: { flexDirection: 'row', minHeight: 62 },
  activityRail: { alignItems: 'center', width: 28 },
  activityRing: {
    alignItems: 'center',
    borderRadius: 12,
    height: 24,
    justifyContent: 'center',
    width: 24,
  },
  activityDot: { borderRadius: 3, height: 6, width: 6 },
  activityLine: {
    backgroundColor: COLORS.borderLight,
    flex: 1,
    marginVertical: 3,
    width: 1,
  },
  activityCopy: { paddingLeft: SPACING.sm, paddingTop: 2 },
  activityLabel: { color: COLORS.textPrimary, fontSize: FONT_SIZES.sm, fontWeight: '600' },
  activityDate: { color: COLORS.textMuted, fontSize: FONT_SIZES.xs, marginTop: 3 },
  editSection: { paddingBottom: SPACING.sm },
  editCustomerHeader: {
    alignItems: 'center',
    borderBottomColor: COLORS.border,
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    marginBottom: SPACING.lg,
    paddingBottom: SPACING.md,
  },
  editCustomerCopy: { flex: 1, marginLeft: SPACING.md },
  editCustomerName: { color: COLORS.textPrimary, fontSize: FONT_SIZES.md, fontWeight: '700' },
  editCustomerEmail: { color: COLORS.textMuted, fontSize: FONT_SIZES.xs, marginTop: 2 },
  label: {
    color: COLORS.textSecondary,
    fontSize: FONT_SIZES.xs,
    fontWeight: '600',
    marginBottom: 6,
    marginTop: SPACING.sm,
  },
  input: {
    fontSize: FONT_SIZES.md,
    paddingVertical: 12,
    backgroundColor: COLORS.surfaceElevated,
    borderColor: COLORS.border,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    color: COLORS.textPrimary,
    minHeight: 50,
    paddingHorizontal: SPACING.md,
  },
  roleLock: {
    alignItems: 'center',
    backgroundColor: 'rgba(255,255,255,0.025)',
    borderColor: COLORS.border,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    flexDirection: 'row',
    marginTop: SPACING.lg,
    padding: SPACING.md,
  },
  roleLockCopy: { flex: 1, marginLeft: SPACING.sm },
  roleLockLabel: { color: COLORS.textSecondary, fontSize: FONT_SIZES.sm, fontWeight: '600' },
  roleLockHint: { color: COLORS.textMuted, fontSize: FONT_SIZES.xs, marginTop: 2 },
  sheetFooter: {
    backgroundColor: 'rgba(23,27,32,0.98)',
    borderTopColor: COLORS.border,
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: SPACING.sm,
    padding: SPACING.md,
  },
  footerButton: {
    paddingVertical: 12,
    alignItems: 'center',
    borderRadius: RADIUS.md,
    borderWidth: 1,
    flex: 1,
    justifyContent: 'center',
    minHeight: 50,
    paddingHorizontal: SPACING.sm,
  },
  editButton: {
    backgroundColor: 'rgba(226,186,75,0.06)',
    borderColor: 'rgba(226,186,75,0.4)',
  },
  editButtonText: { color: COLORS.goldLight, fontSize: FONT_SIZES.sm, fontWeight: '700' },
  blockButton: {
    backgroundColor: 'rgba(255,77,77,0.05)',
    borderColor: 'rgba(255,77,77,0.4)',
  },
  blockButtonText: { color: COLORS.error, fontSize: FONT_SIZES.sm, fontWeight: '700' },
  restoreButton: {
    backgroundColor: 'rgba(76,175,80,0.06)',
    borderColor: 'rgba(76,175,80,0.4)',
  },
  restoreButtonText: { color: COLORS.success },
  cancelButton: { borderColor: COLORS.borderLight },
  cancelText: { color: COLORS.textSecondary, fontSize: FONT_SIZES.sm, fontWeight: '700' },
  saveButton: { backgroundColor: COLORS.gold, borderColor: COLORS.gold },
  saveText: { color: COLORS.textInverse, fontSize: FONT_SIZES.sm, fontWeight: '800' },
  disabled: { opacity: 0.55 },
});
