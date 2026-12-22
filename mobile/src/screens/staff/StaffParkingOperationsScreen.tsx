import { useLanguage } from '@/contexts/LanguageContext';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ErrorState, ScreenHeader } from '@/components/common';
import { WorkflowButton, WorkflowChip, workflowStyles as s } from '@/components/common/WorkflowUI';
import { COLORS } from '@/constants/theme';
import { useAppAlert } from '@/contexts/AppAlertContext';
import type { StaffManagementStackParamList } from '@/navigation/StaffNavigator';
import { operationsService, type SlotAuditLog } from '@/services/api/operations';
import parkingFloorService from '@/services/ParkingFloorService';
import type { ParkingFloor, Slot } from '@/types/booking.types';
import { formatDate } from '@/utils/formatters';
import { formatLicensePlateInput } from '@/utils/licensePlateInput';
import { StaffViolationDetailModal } from '@/components/staff/StaffViolationDetailModal';

export function StaffParkingOperationsScreen({
  navigation,
  route,
}: NativeStackScreenProps<StaffManagementStackParamList, 'ParkingOperations'>) {
  const { t: translateUi } = useLanguage();
  const [tab, setTab] = useState<'violations' | 'maintenance'>('violations');
  const [logs, setLogs] = useState<SlotAuditLog[]>([]);
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('PENDING');
  const [timeFilter, setTimeFilter] = useState<'today' | 'all' | 'range'>('today');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [dateRange, setDateRange] = useState<{ startDate: string; endDate: string } | null>(null);
  const [filterError, setFilterError] = useState('');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [selectedViolation, setSelectedViolation] = useState<SlotAuditLog | null>(null);
  const [targetError, setTargetError] = useState('');
  const [targetLoading, setTargetLoading] = useState(false);
  const [targetRetry, setTargetRetry] = useState(0);
  const targetLogId = route?.params?.logId;
  useEffect(() => {
    if (!targetLogId) return;
    let active = true;
    setTab('violations');
    setSelectedViolation(null);
    setTargetError('');
    setTargetLoading(true);
    void operationsService.getViolation(targetLogId).then(response => {
      if (!response.success || !response.data) throw new Error(response.message || 'Unable to open this violation.');
      if (active) {
        setSelectedViolation(response.data);
        setTargetLoading(false);
        navigation.setParams({ logId: undefined });
      }
    }).catch(cause => {
      if (active) setTargetError(cause instanceof Error ? cause.message : 'Unable to open this violation.');
    }).finally(() => { if (active) setTargetLoading(false); });
    return () => { active = false; };
  }, [targetLogId, targetRetry, navigation]);
  const closeViolation = useCallback(() => setSelectedViolation(null), []);
  const loadGeneration = useRef(0);
  const [floors, setFloors] = useState<ParkingFloor[]>([]);
  const [floorId, setFloorId] = useState('');
  const [slots, setSlots] = useState<Slot[]>([]);
  const [selected, setSelected] = useState<Slot | null>(null);
  const [slotLogs, setSlotLogs] = useState<SlotAuditLog[]>([]);
  const [reason, setReason] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const { alert } = useAppAlert();
  const load = useCallback(async () => {
    const generation = ++loadGeneration.current;
    setLoading(true);
    setError('');
    try {
      if (tab === 'violations') {
        if (timeFilter === 'range' && !dateRange) { setLogs([]); setPages(1); return; }
        const [response, floorData] = await Promise.all([operationsService.getViolations({
          page,
          search: query || undefined,
          status: statusFilter || undefined,
          floorId: floorId || undefined,
          quickRange: timeFilter === 'range' ? undefined : timeFilter,
          ...(timeFilter === 'range' ? dateRange : {}),
        }), parkingFloorService.getParkingFloors()]);
        if (generation !== loadGeneration.current) return;
        if (!response.success) throw new Error(response.message || 'Unable to load violations.');
        setLogs(response.data || []);
        setSelectedViolation(current => current
          ? response.data?.find(item => item._id === current._id) || current
          : null);
        setFloors(floorData);
        setPages(Math.max(1, response.totalPages ?? Math.ceil((response.total || 0) / (response.limit || 20))));
      } else {
        const [floorData, slotData] = await Promise.all([
          parkingFloorService.getParkingFloors(),
          floorId ? parkingFloorService.getSlotsByFloor(floorId) : Promise.resolve([]),
        ]);
        if (generation !== loadGeneration.current) return;
        setFloors(floorData);
        setSlots(slotData);
      }
    } catch (e) {
      if (generation === loadGeneration.current) setError(e instanceof Error ? e.message : 'Unable to load operational data.');
    } finally {
      if (generation === loadGeneration.current) setLoading(false);
    }
  }, [tab, page, query, statusFilter, floorId, timeFilter, dateRange]);
  useEffect(() => {
    void load();
    return () => { loadGeneration.current++; };
  }, [load]);
  const applyDates = () => {
    const valid = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value)
      && !Number.isNaN(Date.parse(`${value}T00:00:00Z`))
      && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
    if (!valid(startDate) || !valid(endDate) || startDate > endDate) {
      setFilterError('Enter a valid start and end date (YYYY-MM-DD), with start before end.'); return;
    }
    setFilterError(''); setPage(1); setDateRange({ startDate, endDate });
  };
  useEffect(() => {
    setSlotLogs([]);
    if (!selected || !floorId) return;
    let active = true;
    void operationsService
      .getSlotLogs(selected.slotNumber || selected.slotCode, floorId)
      .then((response) => {
        if (active) setSlotLogs(response.data || []);
      })
      .catch((e) => {
        if (active) setError(e instanceof Error ? e.message : 'Unable to load space history.');
      });
    return () => {
      active = false;
    };
  }, [selected, floorId]);
  const act = async (action: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await action();
      setSelected(null);
      setReason('');
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to update.');
    } finally {
      setBusy(false);
    }
  };
  const maintain = () => {
    const id = selected?._id || selected?.id;
    if (!id || !selected) return;
    const ending = selected.status === 'maintenance';
    alert(
      ending ? 'End maintenance?' : 'Start maintenance for this space?',
      `${selected.slotNumber || selected.slotCode}${ending ? '' : ` · ${reason}`}`,
      [
        { text: 'Back', style: 'cancel' },
        {
          text: 'Confirm',
          onPress: () =>
            act(() =>
              ending
                ? operationsService.endMaintenance(id)
                : operationsService.startMaintenance(id, reason.trim()),
            ),
        },
      ],
    );
  };
  const filterCount = Number(Boolean(floorId)) + Number(statusFilter !== 'PENDING') + Number(timeFilter !== 'today');
  const currentStatus = { PENDING: 'Pending', RESOLVED: 'Resolved', DISMISSED: 'Dismissed', ACTIVE_OCCUPIED: 'Still occupied', SELF_CORRECTED: 'Self-corrected', EMPTY_MOVED: 'Vehicle left' }[statusFilter] || 'All statuses';
  const filterSummary = [timeFilter === 'today' ? 'Today' : timeFilter === 'all' ? 'Full history' : dateRange ? `${dateRange.startDate} – ${dateRange.endDate}` : 'Date range', floors.find(floor => floor._id === floorId)?.name || 'All floors', currentStatus];
  const resetFilters = () => {
    setPage(1); setSearch(''); setQuery(''); setStatusFilter('PENDING'); setFloorId(''); setSelected(null); setSlots([]);
    setTimeFilter('today'); setStartDate(''); setEndDate(''); setDateRange(null); setFilterError('');
  };
  return (
    <SafeAreaView edges={['top']} style={s.safe}>
      <ScreenHeader
        title={translateUi("Monitoring & maintenance")}
        subtitle={translateUi("Violations, history and parking space status")}
        onBack={() => navigation.goBack()}
      />
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
      <ScrollView contentContainerStyle={[s.content, ui.content]} keyboardShouldPersistTaps="handled" keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
        refreshControl={<RefreshControl refreshing={loading} onRefresh={() => void load()} tintColor={COLORS.gold} colors={[COLORS.gold]} />}>
        <View style={ui.tabs}>
          <Pressable accessibilityRole="tab" accessibilityLabel={translateUi('Violations')} accessibilityState={{ selected: tab === 'violations' }}
            style={[ui.tab, tab === 'violations' && ui.tabActive]}
            onPress={() => !busy && setTab('violations')}
          >
            <Ionicons name="alert-circle-outline" size={17} color={tab === 'violations' ? COLORS.gold : COLORS.textMuted} />
            <Text style={[ui.tabText, tab === 'violations' && ui.tabTextActive]}>{translateUi('Violations')}</Text>
          </Pressable>
          <Pressable accessibilityRole="tab" accessibilityLabel={translateUi('Maintenance & space history')} accessibilityState={{ selected: tab === 'maintenance' }}
            style={[ui.tab, tab === 'maintenance' && ui.tabActive]}
            onPress={() => !busy && setTab('maintenance')}
          >
            <Ionicons name="construct-outline" size={16} color={tab === 'maintenance' ? COLORS.gold : COLORS.textMuted} />
            <Text style={[ui.tabText, tab === 'maintenance' && ui.tabTextActive]}>{translateUi('Maintenance')}</Text>
          </Pressable>
        </View>
        {error ? <ErrorState message={translateUi(error)} onRetry={load} /> : null}
        {targetLoading && targetLogId && <ActivityIndicator accessibilityLabel={translateUi('Opening violation…')} color={COLORS.gold} />}
        {!!targetError && <ErrorState message={translateUi(targetError)} onRetry={() => setTargetRetry(value => value + 1)} />}
        {tab === 'violations' ? (
          <>
            <View style={ui.toolbar}>
            <View style={ui.searchBox}>
              <Pressable accessibilityRole="button" accessibilityLabel={translateUi('Search')} style={ui.searchIcon} onPress={() => { setPage(1); setQuery(search.trim()); }}>
                <Ionicons name="search-outline" size={19} color={COLORS.textMuted} />
              </Pressable>
            <TextInput
              accessibilityLabel={translateUi("Search by license plate or space")}
              placeholder={translateUi("Search plates or spaces…")}
              placeholderTextColor={COLORS.textMuted}
              style={ui.searchInput}
              value={search}
              onChangeText={setSearch}
              returnKeyType="search"
              onSubmitEditing={() => {
                setPage(1);
                setQuery(search.trim());
              }}
            />
            </View>
              <Pressable accessibilityRole="button" accessibilityLabel={translateUi('Filters')} accessibilityState={{ expanded: filtersOpen }} style={[ui.filterButton, (filtersOpen || filterCount > 0) && ui.filterActive]} onPress={() => setFiltersOpen(!filtersOpen)}>
                <Ionicons name="options-outline" size={20} color={filtersOpen || filterCount ? COLORS.gold : COLORS.textSecondary} />
                {filterCount > 0 && <View style={ui.filterBadge}><Text style={ui.filterBadgeText}>{filterCount}</Text></View>}
              </Pressable>
            </View>
            <View style={ui.summaryRow}>
              <Text numberOfLines={1} style={ui.summary}>{filterSummary.map(label => translateUi(label)).join(' · ')}</Text>
              <Pressable accessibilityRole="button" accessibilityLabel={translateUi('Refresh')} disabled={loading} style={ui.refresh} onPress={() => void load()}>
                {loading ? <ActivityIndicator size="small" color={COLORS.gold} /> : <Ionicons name="refresh-outline" size={18} color={COLORS.textSecondary} />}
              </Pressable>
            </View>
            {filtersOpen && <View style={ui.filterPanel}>
              <Text style={ui.filterTitle}>{translateUi('Filters')}</Text>
              <Text style={ui.filterLabel}>{translateUi('Time period')}</Text>
            <View style={s.row}>
              {([['today', 'Today'], ['all', 'Full history'], ['range', 'Date range']] as const).map(([value, label]) => (
                <WorkflowChip key={value} selected={timeFilter === value} onPress={() => { setPage(1); setTimeFilter(value); }}>{translateUi(label)}</WorkflowChip>
              ))}
            </View>
            {timeFilter === 'range' && <View style={s.panel}>
              <TextInput accessibilityLabel="Start date (YYYY-MM-DD)" placeholder="Start date (YYYY-MM-DD)" placeholderTextColor={COLORS.textMuted} style={s.input} value={startDate} onChangeText={setStartDate} maxLength={10} />
              <TextInput accessibilityLabel="End date (YYYY-MM-DD)" placeholder="End date (YYYY-MM-DD)" placeholderTextColor={COLORS.textMuted} style={s.input} value={endDate} onChangeText={setEndDate} maxLength={10} />
              <WorkflowChip onPress={applyDates}>{translateUi('Apply dates')}</WorkflowChip>
              {filterError ? <Text style={s.error}>{translateUi(filterError)}</Text> : null}
            </View>}
            <Text style={ui.filterLabel}>{translateUi('Floor')}</Text>
            <View style={s.row}>
              {[['', 'All floors'], ...floors.map(floor => [floor._id, floor.name])].map(([value, label]) => (
                <WorkflowChip key={value} selected={floorId === value} onPress={() => { setPage(1); setFloorId(value); setSelected(null); setSlots([]); }}>{translateUi(label)}</WorkflowChip>
              ))}
            </View>
            <Text style={ui.filterLabel}>{translateUi('Status')}</Text>
            <View style={s.row}>
              {[['PENDING', 'Pending'], ['', 'All statuses'], ['RESOLVED', 'Resolved'], ['DISMISSED', 'Dismissed'], ['ACTIVE_OCCUPIED', 'Still occupied'], ['SELF_CORRECTED', 'Self-corrected'], ['EMPTY_MOVED', 'Vehicle left']].map(([value, label]) => (
                <WorkflowChip key={value} selected={statusFilter === value} onPress={() => { setPage(1); setStatusFilter(value); }}>{translateUi(label)}</WorkflowChip>
              ))}
            </View>
              <View style={ui.filterActions}>
                <Pressable accessibilityRole="button" accessibilityLabel={translateUi('Reset filters')} onPress={resetFilters} style={ui.reset}><Text style={ui.resetText}>{translateUi('Reset filters')}</Text></Pressable>
                <Pressable accessibilityRole="button" accessibilityLabel={translateUi('Done')} onPress={() => setFiltersOpen(false)} style={ui.done}><Text style={ui.doneText}>{translateUi('Done')}</Text><Ionicons name="checkmark" size={16} color={COLORS.textInverse} /></Pressable>
              </View>
            </View>}
            {logs.map((log) => (
              <Pressable key={log._id} accessibilityRole="button" accessibilityLabel={`${translateUi(log.status === 'PENDING' ? 'Review & handle' : 'View details')} · ${log.slotCode} · ${log.detectedPlate || ''}`} disabled={busy} onPress={() => setSelectedViolation(log)} style={({ pressed }) => [ui.logCard, pressed && { backgroundColor: COLORS.surfaceElevated }]}>
                <View style={ui.logTop}>
                  <Text style={ui.plate}>{log.detectedPlate ? formatLicensePlateInput(log.detectedPlate).replace(/\s+/g, '') : translateUi('Unidentified plate')}</Text>
                  <View style={[ui.statusBadge, { backgroundColor: log.status === 'PENDING' ? COLORS.warningTint : log.status === 'RESOLVED' ? COLORS.successTint : COLORS.surfaceElevated }]}>
                    <View style={[ui.statusDot, { backgroundColor: log.status === 'PENDING' ? COLORS.warning : log.status === 'RESOLVED' ? COLORS.success : COLORS.textMuted }]} />
                    <Text style={[ui.statusText, { color: log.status === 'PENDING' ? COLORS.warning : log.status === 'RESOLVED' ? COLORS.success : COLORS.textSecondary }]}>{translateUi(log.status === 'PENDING' ? 'Pending' : log.status === 'RESOLVED' ? 'Resolved' : 'Dismissed')}</Text>
                  </View>
                </View>
                <View style={ui.spaceRow}>
                  <View style={ui.spaceBadge}><Ionicons name="location-outline" size={13} color={COLORS.textSecondary} /><Text style={ui.spaceText}>{log.slotCode}</Text></View>
                  <Text style={ui.meta}>{[typeof log.floorId === 'object' ? log.floorId.name : '', formatDate(log.createdAt)].filter(Boolean).join(' · ')}</Text>
                  <Ionicons name="chevron-forward" size={17} color={COLORS.textMuted} style={{ marginLeft: 'auto' }} />
                </View>
                {log.expectedSlot && log.expectedSlot !== log.slotCode ? <Text style={ui.meta}>{translateUi('Assigned space')} {log.expectedSlot} → {log.slotCode}</Text> : null}
                {log.notificationSummary?.notifiedAt && log.status === 'PENDING' ? <Text numberOfLines={1} style={ui.notified}>{translateUi('Owner notified · Awaiting correction')}</Text> : null}
                {(log.plateViolationCount || 0) > 1 && <Text style={ui.count}>{translateUi('Violations')} ×{log.plateViolationCount}</Text>}
              </Pressable>
            ))}
            {!loading && !logs.length ? (
              <Text style={s.body}>{translateUi("No matching violations.")}</Text>
            ) : null}
            <View style={s.row}>
              {page > 1 ? (
                <WorkflowChip onPress={() => setPage(page - 1)}>{translateUi("Previous page")}</WorkflowChip>
              ) : null}
              <Text style={s.body}>
                {page}/{pages}
              </Text>
              {page < pages ? (
                <WorkflowChip onPress={() => setPage(page + 1)}>{translateUi("Next page")}</WorkflowChip>
              ) : null}
            </View>
          </>
        ) : (
          <>
            <View style={s.row}>
              {floors.map((floor) => (
                <WorkflowChip
                  key={floor._id}
                  selected={floorId === floor._id}
                  onPress={() => {
                    if (!busy) {
                      setFloorId(floor._id);
                      setSlots([]);
                      setSelected(null);
                    }
                  }}
                >
                  {floor.name}
                </WorkflowChip>
              ))}
            </View>
            <View style={s.row}>
              {slots.map((slot) => (
                <WorkflowChip
                  key={slot._id || slot.id}
                  selected={selected === slot}
                  onPress={() => !busy && setSelected(slot)}
                >
                  {slot.slotNumber || slot.slotCode} · {slot.status}
                </WorkflowChip>
              ))}
            </View>
            {selected ? (
              <View style={s.panel}>
                <Text style={s.title}>{translateUi("Space")}{" "}{selected.slotNumber || selected.slotCode}</Text>
                <Text style={s.body}>{selected.status}</Text>
                <TextInput
                  accessibilityLabel={translateUi("Reason for maintenance")}
                  placeholder={translateUi("Reason for maintenance")}
                  placeholderTextColor={COLORS.textMuted}
                  style={s.input}
                  value={reason}
                  onChangeText={setReason}
                />
                <WorkflowButton
                  title={selected.status === 'maintenance' ? translateUi("End maintenance") : translateUi("Start maintenance")}
                  disabled={
                    busy ||
                    (selected.status !== 'maintenance' &&
                      (selected.status !== 'available' || !reason.trim()))
                  }
                  onPress={maintain}
                />
                <Text style={s.title}>{translateUi("Space history")}</Text>
                {slotLogs.map((log) => (
                  <Text key={log._id} style={s.body}>
                    {formatDate(log.createdAt)} · {log.resolutionNote || log.changeType}
                  </Text>
                ))}
                {!slotLogs.length ? <Text style={s.body}>{translateUi("No history yet.")}</Text> : null}
              </View>
            ) : (
              <Text style={s.body}>{translateUi("Select a floor and space to view history or manage maintenance.")}</Text>
            )}
          </>
        )}
        {loading || busy ? <ActivityIndicator color={COLORS.gold} /> : null}
      </ScrollView>
      </KeyboardAvoidingView>
      {selectedViolation && <StaffViolationDetailModal key={selectedViolation._id} log={selectedViolation} onClose={closeViolation} onUpdated={load} />}
    </SafeAreaView>
  );
}

const ui = StyleSheet.create({
  content: { gap: 12, paddingTop: 10 },
  tabs: { flexDirection: 'row', gap: 4, padding: 4, borderRadius: 14, backgroundColor: COLORS.surface, marginBottom: 4 },
  tab: { flex: 1, minHeight: 44, paddingHorizontal: 10, paddingVertical: 10, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7, borderRadius: 10 },
  tabActive: { backgroundColor: COLORS.goldTint },
  tabText: { fontSize: 13, fontWeight: '600', color: COLORS.textMuted },
  tabTextActive: { color: COLORS.gold },
  toolbar: { flexDirection: 'row', gap: 10, alignItems: 'center' },
  searchBox: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: COLORS.border, borderRadius: 12, backgroundColor: COLORS.surface },
  searchIcon: { width: 44, height: 48, alignItems: 'center', justifyContent: 'center' },
  searchInput: { flex: 1, minWidth: 0, height: 48, paddingRight: 12, fontSize: 14, color: COLORS.textPrimary },
  filterButton: { width: 48, height: 48, borderRadius: 12, borderWidth: 1, borderColor: COLORS.border, backgroundColor: COLORS.surface, alignItems: 'center', justifyContent: 'center' },
  filterActive: { borderColor: COLORS.goldDark, backgroundColor: COLORS.goldTint },
  filterBadge: { position: 'absolute', right: -4, top: -5, minWidth: 18, height: 18, paddingHorizontal: 4, borderRadius: 9, alignItems: 'center', justifyContent: 'center', backgroundColor: COLORS.gold },
  filterBadgeText: { color: COLORS.textInverse, fontSize: 10, fontWeight: '700' },
  summaryRow: { flexDirection: 'row', alignItems: 'center', marginTop: -7, marginBottom: -2 },
  summary: { flex: 1, color: COLORS.textMuted, fontSize: 11, lineHeight: 16 },
  refresh: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  filterPanel: { padding: 16, gap: 10, borderWidth: 1, borderColor: COLORS.border, borderRadius: 16, backgroundColor: COLORS.surface },
  filterTitle: { color: COLORS.textPrimary, fontSize: 16, fontWeight: '700' },
  filterLabel: { color: COLORS.textMuted, fontSize: 11, fontWeight: '600', marginTop: 5 },
  filterActions: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 6, paddingTop: 12, borderTopWidth: 1, borderTopColor: COLORS.border },
  reset: { minHeight: 44, paddingHorizontal: 4, justifyContent: 'center' },
  resetText: { color: COLORS.textSecondary, fontSize: 13 },
  done: { minHeight: 44, minWidth: 100, paddingHorizontal: 16, borderRadius: 10, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, backgroundColor: COLORS.gold },
  doneText: { color: COLORS.textInverse, fontSize: 13, fontWeight: '700' },
  logCard: { padding: 16, gap: 10, borderRadius: 14, borderWidth: 1, borderColor: COLORS.border, backgroundColor: COLORS.surface },
  logTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  plate: { flex: 1, color: COLORS.textPrimary, fontSize: 17, fontWeight: '700', fontVariant: ['tabular-nums'] },
  statusBadge: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingVertical: 5, paddingHorizontal: 8, borderRadius: 6 },
  statusDot: { width: 5, height: 5, borderRadius: 3 },
  statusText: { fontSize: 10, fontWeight: '600' },
  spaceRow: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  spaceBadge: { flexDirection: 'row', alignItems: 'center', gap: 3, paddingHorizontal: 6, paddingVertical: 3, borderRadius: 5, backgroundColor: COLORS.surfaceElevated },
  spaceText: { fontSize: 11, fontWeight: '600', color: COLORS.textSecondary },
  meta: { color: COLORS.textMuted, fontSize: 12, lineHeight: 17 },
  notified: { color: COLORS.gold, fontSize: 11, lineHeight: 16 },
  count: { color: COLORS.textMuted, fontSize: 10, lineHeight: 14 },
});
