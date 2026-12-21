import { validDate, validTime } from './aiBookingValidation.js';
import { isValidLicensePlate, normalizeLicensePlate } from './licensePlate.js';
import { localizeAiBookingMessage } from './aiBookingMessages.js';
import { findNextBookingForPrepend, findPreviousBookingForExtension } from './bookingContinuation.js';
import { MIN_BOOKING_DURATION_MINUTES, addBookingCalendarDays } from './bookingTimePolicy.js';

export const MAX_AI_BOOKING_ITEMS = 5;
const activeStatus = new Set(['PAID', 'ACTIVE', 'PAUSED']);
const normalize = (value) => String(value || '').trim().toUpperCase();
const normalizePlate = normalizeLicensePlate;
const suppliedDraftPlates = (draft) => [...new Set([
  ...(Array.isArray(draft?.licensePlates) ? draft.licensePlates : []),
  ...(Array.isArray(draft?.reservationItems) ? draft.reservationItems.map((item) => item?.licensePlate) : []),
  draft?.licensePlate,
].map(normalizePlate).filter(Boolean))];
const draftPlates = (draft) => suppliedDraftPlates(draft).filter(isValidLicensePlate);
const draftReservationItems = (draft) => (Array.isArray(draft?.reservationItems)
  ? draft.reservationItems.filter((item) => item && typeof item === 'object').slice(0, MAX_AI_BOOKING_ITEMS)
  : []);
const isRejectedVoucherQuote = (error) => /^(?:VOUCHER_|BOOKING_VOUCHER_EXISTS$)/.test(String(error?.code || ''));

export function removeAiBookingVouchers(draft = {}, indexes = []) {
  const rejected = new Set(indexes.filter(Number.isInteger));
  if (!rejected.size) return draft;
  const next = { ...draft };
  if (rejected.has(0)) {
    delete next.voucherId;
    delete next.voucherName;
  }
  if (Array.isArray(draft.reservationItems)) {
    next.reservationItems = draft.reservationItems.map((item, index) => {
      if (!rejected.has(index) || !item || typeof item !== 'object') return item;
      const clean = { ...item };
      delete clean.voucherId;
      delete clean.voucherName;
      return clean;
    });
  }
  return next;
}
const keyOf = (slot) => `${slot.floorId}:${normalize(slot.slotCode)}`;
const isCompatibleSlot = (slot, vehicleType) => {
  const type = normalize(slot.slotType);
  // A dedicated VIP space is used directly through the active package. It must
  // not be turned into an hourly booking, otherwise the backend correctly
  // waives its parking fee and the quote can appear to contain services only.
  if (slot.isDedicatedToCurrentUser) return false;
  return type === 'SLOT' || (vehicleType === 'electric_car' && type === 'SLOT-EV');
};
const stableHash = (value) => {
  let hash = 2166136261;
  for (const character of value) hash = Math.imul(hash ^ character.charCodeAt(0), 16777619);
  hash ^= hash >>> 16;
  hash = Math.imul(hash, 0x7feb352d);
  hash ^= hash >>> 15;
  hash = Math.imul(hash, 0x846ca68b);
  return (hash ^ (hash >>> 16)) >>> 0;
};
const chooseAutoSlot = (slots, seed, vehicleType) => {
  const preferredType = vehicleType === 'electric_car' ? 'SLOT-EV' : 'SLOT';
  const preferred = slots.filter((slot) => normalize(slot.slotType) === preferredType);
  const eligible = preferred.length ? preferred : slots.filter((slot) => normalize(slot.slotType) === 'SLOT');
  if (!eligible.length) return null;
  const sorted = [...eligible].sort((a, b) => keyOf(a).localeCompare(keyOf(b)));
  return sorted[stableHash(seed) % sorted.length];
};
const floorMatches = (slot, requested) => {
  if (!requested) return true;
  const name = normalize(slot.floorName);
  const target = normalize(requested);
  const floorCode = (value) => value.replace(/^(?:TẦNG|FLOOR)\s*/u, '');
  if (name === target || floorCode(name) === floorCode(target)) return true;
  const code = floorCode(target);
  return /^\d+$/.test(code) && normalize(slot.floorNumber) === String(Number(code));
};
const zoneMatches = (slot, requested) => {
  if (!requested) return true;
  const zone = normalize(slot.zoneName).replace(/^ZONE\s+/, '');
  const target = normalize(requested).replace(/^ZONE\s+/, '');
  return zone === target;
};
const dayLabel = (date) => date.split('-').reverse().join('/');
const rangeLabel = (request) => `${dayLabel(request.date)} ${request.startTime} đến ${dayLabel(request.endDate)} ${request.endTime}`;
const rangeInLanguage = (request, language) => language === 'en'
  ? `${dayLabel(request.date)} ${request.startTime} to ${dayLabel(request.endDate)} ${request.endTime}` : rangeLabel(request);
const slotLabel = slot => [slot.floorName, slot.slotCode].filter(Boolean).join(' · ');
const scopeMatches = (slot, scope) => floorMatches(slot, scope.floorName)
  && (!scope.zoneName || zoneMatches(slot, scope.zoneName) || normalize(slot.slotCode) === normalize(scope.zoneName));

function slotUnavailableReason(slots, scope, vehicleType) {
  const candidates = slots.filter(slot => normalize(slot.slotCode) === normalize(scope.slotCode) && scopeMatches(slot, scope));
  if (candidates.length !== 1) return '';
  const slot = candidates[0];
  return slot.reason || (isCompatibleSlot(slot, vehicleType) ? '' : 'INCOMPATIBLE');
}

function slotReasonText(reason, language) {
  const messages = {
    MAINTENANCE: ['đang bảo trì', 'is under maintenance'],
    OCCUPIED: ['đang có xe và chưa ghi nhận xe sẽ rời trước giờ bạn chọn', 'is occupied and has no recorded departure before your start time'],
    BOOKED: ['đã có lượt đặt trùng giờ', 'has an overlapping booking'],
    HELD: ['đang được giữ tạm trong khung giờ này', 'is temporarily held for this time'],
    VIP_PACKAGE_REQUIRED: ['là ô dành riêng theo gói và không thể đặt theo giờ', 'is a dedicated space and cannot be booked by the hour'],
    INCOMPATIBLE: ['không phù hợp với loại xe', 'is incompatible with the vehicle type'],
    IN_CURRENT_REQUEST: ['đã được chọn cho xe khác có giờ đỗ trùng trong cùng yêu cầu', 'is assigned to another vehicle in this request for an overlapping period'],
  };
  return messages[reason]?.[language === 'en' ? 1 : 0] || '';
}

const knownParkingSlots = ({ slots = [], unavailableSlots = [], restrictedSlots = [] }) => [
  ...slots, ...unavailableSlots, ...restrictedSlots.filter(slot => !unavailableSlots.some(item => keyOf(item) === keyOf(slot))),
];

export function aiAvailabilityReply(results, language) {
  return results.map(result => {
    const range = rangeInLanguage(result, language);
    const reason = slotReasonText(result.reason, language);
    const options = result.suggestions.map(slotLabel).join(', ');
    const scope = result.slotCode || [result.floorName, result.zoneName].filter(Boolean).join(' · ');
    if (language === 'en') {
      if (reason) return `Space ${result.slotCode} ${reason} for ${range}. ${options ? `Available alternatives: ${options}.` : 'Try another time or space.'}`;
      if (!result.count) return `${scope ? `No suitable space in ${scope}` : 'No suitable spaces remain'} for the full period ${range}. ${options ? `Available elsewhere: ${options}.` : 'Try another time or floor.'}`;
      return `${result.count} suitable ${result.count === 1 ? 'space is' : 'spaces are'} available${scope ? ` in ${scope}` : ''} for ${range}.${options ? ` ${options}.` : ''}`;
    }
    if (reason) return `Ô ${result.slotCode} ${reason} trong khoảng ${range}. ${options ? `Có thể chọn: ${options}.` : 'Bạn có thể đổi giờ hoặc chọn ô khác.'}`;
    if (!result.count) return `${scope ? `${scope} không còn chỗ phù hợp` : 'Bãi không còn chỗ phù hợp'} trong toàn bộ khoảng ${range}. ${options ? `Còn chỗ khác: ${options}.` : 'Bạn có thể thử giờ hoặc tầng khác.'}`;
    return `Có ${result.count} chỗ phù hợp${scope ? ` tại ${scope}` : ''} trong khoảng ${range}.${options ? ` ${options}.` : ''}`;
  }).join('\n');
}
const vietnamDate = (now = Date.now()) => new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Bangkok', year: 'numeric', month: '2-digit', day: '2-digit',
}).format(new Date(now));
const resultError = (result, fallback) => Object.assign(new Error(localizeAiBookingMessage(result?.data?.message || fallback)), {
  responseData: result?.data, status: result?.status,
});

export const isVipBookingRestriction = (error) => {
  if (error?.code === 'VIP_BOOKING_RESTRICTED') return true;
  const message = String(error?.message || '');
  return /already in a VIP subscription|please use your VIP parking slot instead of making a new booking|đang có gói VIP|thuộc xe VIP của tài khoản khác/i.test(message);
};

export function bookingDateSchedules(draft = {}) {
  return [{
    date: draft.startDate || '',
    endDate: draft.endDate || draft.startDate || '',
    startTime: draft.startTime || '',
    endTime: draft.endTime || '',
    bookingMode: 'CONTINUOUS',
  }];
}

export function getMissingBookingFields(draft, vehicles = [], now = Date.now()) {
  const missing = [];
  const suppliedPlates = suppliedDraftPlates(draft);
  const plates = draftPlates(draft);
  const invalidPlates = suppliedPlates.filter((plate) => !isValidLicensePlate(plate));
  const requestedCount = Number(draft.requestedVehicleCount || 0);
  const reservationItems = draftReservationItems(draft);
  if (requestedCount > MAX_AI_BOOKING_ITEMS || suppliedPlates.length > MAX_AI_BOOKING_ITEMS
    || (Array.isArray(draft.reservationItems) && draft.reservationItems.length > MAX_AI_BOOKING_ITEMS)) {
    return [`Mỗi lần đặt tối đa ${MAX_AI_BOOKING_ITEMS} xe. Vui lòng giảm số xe rồi thử lại.`];
  }
  if (requestedCount > 0 && (plates.length > requestedCount || reservationItems.length > requestedCount)) {
    return [`Bạn yêu cầu ${requestedCount} xe nhưng đã cung cấp nhiều hơn số xe đó. Vui lòng xác nhận lại số xe và danh sách biển số; mình chưa bỏ xe nào khỏi yêu cầu.`];
  }
  const approved = vehicles.filter((vehicle) => vehicle.status === 'approved'
    && (!draft.vehicleType || vehicle.vehicleType === draft.vehicleType));
  const today = vietnamDate(now);
  const schedules = reservationItems.length ? reservationItems.map((item, index) => ({
    label: `Xe ${index + 1}: `,
    date: item.startDate || draft.startDate,
    time: item.startTime || draft.startTime,
  })) : [{ label: '', date: draft.startDate, time: draft.startTime }];
  const elapsed = schedules.find(({ date, time }) => (
    validDate(date) && (date < today || (date === today && validTime(time)
      && new Date(`${date}T${time}:00+07:00`).getTime() <= now))
  ));
  if (elapsed) {
    return [`${elapsed.label}${elapsed.time && elapsed.date === today ? `giờ ${elapsed.time} hôm nay` : `ngày ${dayLabel(elapsed.date)}`} đã qua. Vui lòng chọn thời gian trong tương lai.`];
  }
  if (reservationItems.length) {
    const count = requestedCount || reservationItems.length;
    for (let index = 0; index < count; index += 1) {
      const item = reservationItems[index] || {};
      if (!(item.startDate || draft.startDate)) {
        missing.push(`Xe ${index + 1} đỗ ngày nào?`);
        break;
      }
      if (!(item.startTime || draft.startTime)) {
        missing.push(`Xe ${index + 1} bắt đầu đỗ lúc mấy giờ?`);
        break;
      }
      if (!(item.endTime || draft.endTime)) {
        missing.push(`Xe ${index + 1} muốn đỗ đến mấy giờ?`);
        break;
      }
    }
  } else {
    if (!draft.startDate) missing.push('Bạn muốn bắt đầu đỗ ngày nào?');
    else if (!draft.endDate) missing.push('Bạn muốn kết thúc đỗ ngày nào?');
    if (!draft.startTime) missing.push(`Bạn muốn bắt đầu lúc mấy giờ${draft.startDate ? ` ngày ${dayLabel(draft.startDate)}` : ''}?`);
    else if (!draft.endTime) missing.push(`Bạn muốn kết thúc lúc mấy giờ${draft.endDate ? ` ngày ${dayLabel(draft.endDate)}` : ''}?`);
  }
  if (invalidPlates.length) {
    missing.push(`Biển số ${invalidPlates.join(', ')} không hợp lệ. Hãy dùng biển ô tô gồm 2 số tỉnh, 1 đến 2 chữ cái và 4 đến 5 số cuối, ví dụ 43A12345.`);
  } else if (draft.blockedVipPlate && (!plates.length || plates.includes(normalizePlate(draft.blockedVipPlate)))) {
    missing.push(`Xe ${draft.blockedVipPlate} đang có gói VIP. Vui lòng đọc hoặc nhập biển số xe khác để đặt chỗ theo giờ.`);
  } else if (requestedCount > plates.length) {
    missing.push(`Bạn muốn đặt ${requestedCount} xe. Vui lòng cung cấp thêm ${requestedCount - plates.length} biển số xe.`);
  } else if (!plates.length && !draft.vehicleId && approved.length !== 1) {
    missing.push(draft.vehicleType && !approved.length
      ? `Bạn chưa có xe ${draft.vehicleType === 'electric_car' ? 'điện' : 'ô tô'} đã duyệt. Hãy đăng ký xe trước khi đặt.`
      : 'Bạn muốn dùng xe nào? Hãy chọn xe hoặc cho biết biển số.');
  }
  return missing;
}

export function getAwaitingBookingField(draft = {}, vehicles = [], now = Date.now()) {
  const reservationItems = draftReservationItems(draft);
  const today = vietnamDate(now);
  const schedules = reservationItems.length ? reservationItems.map((item) => ({
    date: item.startDate || draft.startDate,
    time: item.startTime || draft.startTime,
  })) : [{ date: draft.startDate, time: draft.startTime }];
  const elapsed = schedules.find(({ date, time }) => validDate(date)
    && (date < today || (date === today && validTime(time)
      && new Date(`${date}T${time}:00+07:00`).getTime() <= now)));
  if (elapsed) return elapsed.date < today ? 'startDate' : 'startTime';
  if (reservationItems.length) {
    const count = Number(draft.requestedVehicleCount || 0) || reservationItems.length;
    for (let index = 0; index < count; index += 1) {
      const item = reservationItems[index] || {};
      if (!(item.startDate || draft.startDate)) return 'startDate';
      if (!(item.startTime || draft.startTime)) return 'startTime';
      if (!(item.endTime || draft.endTime)) return 'endTime';
      if (!item.licensePlate) return 'licensePlate';
    }
    return '';
  }
  if (!draft.startDate) return 'startDate';
  if (!draft.endDate) return 'endDate';
  if (!draft.startTime) return 'startTime';
  if (!draft.endTime) return 'endTime';
  const plates = draftPlates(draft);
  const requestedCount = Number(draft.requestedVehicleCount || 0);
  const approved = vehicles.filter((vehicle) => vehicle.status === 'approved'
    && (!draft.vehicleType || vehicle.vehicleType === draft.vehicleType));
  if (requestedCount > plates.length
    || (!plates.length && !draft.vehicleId && approved.length !== 1)) return 'licensePlate';
  return '';
}

export function resolveBookingVehicle(draft, vehicles = []) {
  const approved = vehicles.filter((vehicle) => vehicle.status === 'approved');
  const eligible = approved.filter((vehicle) => !draft.vehicleType || vehicle.vehicleType === draft.vehicleType);
  const selected = eligible.find((vehicle) => String(vehicle._id) === String(draft.vehicleId)
      && (!draft.licensePlate || normalizePlate(vehicle.licensePlate) === normalizePlate(draft.licensePlate)))
    || eligible.find((vehicle) => normalizePlate(vehicle.licensePlate) === normalizePlate(draft.licensePlate))
    || (!draft.licensePlate && eligible.length === 1 ? eligible[0] : null);
  if (selected) {
    const selectedPlate = normalizePlate(selected.licensePlate);
    if (!isValidLicensePlate(selectedPlate)) throw new Error(`Biển số ${selectedPlate} của xe đã đăng ký không hợp lệ. Vui lòng cập nhật lại thông tin xe.`);
    return { vehicleId: selected._id, licensePlate: selectedPlate };
  }
  if (draft.vehicleType) throw new Error(`Vui lòng chọn xe ${draft.vehicleType === 'electric_car' ? 'điện' : 'ô tô'} đã được duyệt hoặc sửa lại loại xe trong yêu cầu.`);
  const manualPlate = normalizePlate(draft.licensePlate);
  if (isValidLicensePlate(manualPlate)) return { licensePlate: manualPlate };
  throw new Error('Vui lòng chọn xe đã duyệt hoặc nhập biển ô tô hợp lệ, ví dụ 43A12345.');
}

export function resolveBookingVehicles(draft, vehicles = []) {
  const plates = draftPlates(draft);
  if (!plates.length) return [resolveBookingVehicle(draft, vehicles)];
  return plates.map((licensePlate) => resolveBookingVehicle({ ...draft, vehicleId: '', licensePlate }, vehicles));
}

export async function checkAiAvailability(draft, gateway, now = Date.now()) {
  const missing = getMissingBookingFields({ ...draft, licensePlate: '43A12345' }, [{
    _id: 'availability-only', licensePlate: '43A12345', status: 'approved', vehicleType: draft.vehicleType || 'car',
  }], now).filter((message) => !/xe nào|biển số/i.test(message));
  if (missing.length) return { missing };
  const schedules = bookingDateSchedules(draft);
  const results = [];
  for (const schedule of schedules) {
    if (!validDate(schedule.date) || !validDate(schedule.endDate)
      || !validTime(schedule.startTime) || !validTime(schedule.endTime)) {
      throw new Error('Khoảng thời gian chưa hợp lệ.');
    }
    const startTime = new Date(`${schedule.date}T${schedule.startTime}:00+07:00`);
    const endTime = new Date(`${schedule.endDate}T${schedule.endTime}:00+07:00`);
    if (endTime <= startTime) throw new Error('Khoảng thời gian chưa hợp lệ.');
    if (startTime.getTime() <= now) throw new Error(`Giờ bắt đầu ngày ${dayLabel(schedule.date)} đã qua.`);
    const response = await gateway.getAvailableBookingSlots({
      startTime: startTime.toISOString(),
      endTime: endTime.toISOString(),
      bookingSource: 'AI_QUICK',
    });
    if (!response.ok) throw resultError(response, `Không thể kiểm tra khoảng từ ngày ${dayLabel(schedule.date)} đến ${dayLabel(schedule.endDate)}.`);
    const data = response.data?.data;
    if (!Array.isArray(data?.slots)) throw new Error(draft.__language === 'en' ? 'Availability data is unavailable. Please try again.' : 'Chưa tải được dữ liệu chỗ trống. Bạn vui lòng thử lại.');
    const vehicleType = draft.vehicleType || 'car';
    const allCompatible = data.slots.filter(slot => isCompatibleSlot(slot, vehicleType));
    const compatible = allCompatible.filter(slot => floorMatches(slot, draft.floorName));
    const zoneMatchesOnly = draft.zoneName ? compatible.filter((slot) => zoneMatches(slot, draft.zoneName)) : compatible;
    const scoped = draft.zoneName && !zoneMatchesOnly.length
      ? compatible.filter((slot) => normalize(slot.slotCode) === normalize(draft.zoneName))
      : zoneMatchesOnly;
    const matching = scoped.filter((slot) => !draft.slotCode || normalize(slot.slotCode) === normalize(draft.slotCode));
    results.push({
      ...schedule, floorName: draft.floorName, zoneName: draft.zoneName, slotCode: draft.slotCode,
      count: matching.length,
      reason: !matching.length && draft.slotCode ? slotUnavailableReason(knownParkingSlots(data), draft, vehicleType) : '',
      suggestions: (matching.length ? matching : allCompatible).slice(0, 3),
    });
  }
  return { availability: results };
}

export async function findAiActionBookings(intent, draft, gateway) {
  const response = await gateway.getMyBookings();
  if (!response.ok) throw resultError(response, 'Không thể tải booking hiện tại.');
  let bookings = response.data?.data || [];
  if (intent === 'CANCEL_BOOKING') bookings = bookings.filter((item) => item.status === 'PAID');
  else if (intent !== 'VIEW_BOOKING') bookings = bookings.filter((item) => activeStatus.has(normalize(item.status)));
  if (draft.bookingId) bookings = bookings.filter((item) => String(item._id) === draft.bookingId);
  if (draft.licensePlate) bookings = bookings.filter((item) => normalize(item.licensePlate).replace(/[^A-Z0-9]/g, '') === normalize(draft.licensePlate).replace(/[^A-Z0-9]/g, ''));
  if (intent !== 'MODIFY_BOOKING' && draft.startDate) bookings = bookings.filter((item) =>
    new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Bangkok', year: 'numeric', month: '2-digit', day: '2-digit' })
      .format(new Date(item.scheduledStart || item.startTime)) === draft.startDate);
  return bookings;
}

const bookingModificationPayload = (booking, edit) => {
  if (!validDate(edit?.startDate) || !validDate(edit?.endDate) || !validTime(edit?.startTime) || !validTime(edit?.endTime)) {
    throw new Error('Thời gian sửa booking chưa hợp lệ.');
  }
  const start = new Date(`${edit.startDate}T${edit.startTime}:00+07:00`);
  const end = new Date(`${edit.endDate}T${edit.endTime}:00+07:00`);
  if (start >= end) throw new Error('Thời gian sửa booking chưa hợp lệ.');
  return {
    bookingId: booking._id,
    newStart: start.toISOString(),
    newEnd: end.toISOString(),
    bookingSource: 'AI_QUICK',
    ...(edit?.expectedPreviousStart ? { expectedPreviousStart: edit.expectedPreviousStart } : {}),
    ...(edit?.expectedPreviousEnd ? { expectedPreviousEnd: edit.expectedPreviousEnd } : {}),
    ...(edit?.operation ? { operation: edit.operation } : {}),
    ...(edit?.adjacentStart ? { adjacentStart: edit.adjacentStart } : {}),
    ...(edit?.adjacentEnd ? { adjacentEnd: edit.adjacentEnd } : {}),
  };
};

export async function prepareAiExistingAction(intent, booking, gateway, edit = null) {
  const payload = intent === 'MODIFY_BOOKING' ? bookingModificationPayload(booking, edit) : null;
  const idempotencyKey = payload?.expectedPreviousEnd
    ? (globalThis.crypto?.randomUUID?.() || `extension-${booking._id}-${Date.now()}`)
    : null;
  const response = intent === 'MODIFY_BOOKING'
    ? payload.expectedPreviousEnd && typeof gateway.quoteBookingExtension === 'function'
      ? await gateway.quoteBookingExtension(booking._id, payload)
      : await gateway.quoteBookingTimeModification(booking._id, payload)
    : await gateway.getBookingCancellationQuote(booking._id);
  if (!response.ok) throw resultError(response, intent === 'MODIFY_BOOKING'
    ? 'Không thể tính chi phí sửa booking.' : 'Không thể tính tiền hoàn khi hủy.');
  return { ...(response.data?.data || {}), ...(idempotencyKey ? { idempotencyKey } : {}) };
}

export async function confirmAiExistingAction(intent, booking, edit, gateway, quote = null) {
  let response;
  if (intent === 'CANCEL_BOOKING') {
    response = await gateway.cancelBooking(booking._id);
  } else if (intent === 'MODIFY_BOOKING') {
    const payload = bookingModificationPayload(booking, edit);
    response = payload.expectedPreviousEnd
      ? await gateway.extendBooking(booking._id, {
        newStart: payload.newStart,
        newEnd: payload.newEnd,
        expectedPreviousStart: payload.expectedPreviousStart,
        expectedPreviousEnd: payload.expectedPreviousEnd,
        operation: payload.operation,
        adjacentStart: payload.adjacentStart,
        adjacentEnd: payload.adjacentEnd,
        expectedExtraAmount: quote?.extraAmount,
        idempotencyKey: quote?.idempotencyKey,
      })
      : await gateway.modifyBookingTime(booking._id, {
        ...payload,
        ...(quote?.newPrice !== undefined ? { expectedNewPrice: quote.newPrice } : {}),
      });
  } else {
    throw new Error('Thao tác booking không hợp lệ.');
  }
  if (!response.ok) throw resultError(response, 'Không thể cập nhật booking.');
  return response.data?.data || {};
}

function rangesOverlap(startA, endA, startB, endB) {
  return startA < endB && endA > startB;
}

export async function prepareAiBooking(draft, gateway, vehicles, now = Date.now(), { offerContinuation = false } = {}) {
  const missing = getMissingBookingFields(draft, vehicles, now);
  if (missing.length) return { missing, awaitingField: getAwaitingBookingField(draft, vehicles, now) };
  const explicitItems = draftReservationItems(draft);
  const requestedCount = Number(draft.requestedVehicleCount || 0);
  const bookingVehicles = explicitItems.length ? [] : resolveBookingVehicles(draft, vehicles);
  const requestSpecs = [];
  if (explicitItems.length) {
    const count = requestedCount || explicitItems.length;
    for (let index = 0; index < count; index += 1) {
      const source = explicitItems[index] || {};
      const vehicle = resolveBookingVehicle({
        ...draft,
        vehicleId: source.vehicleId || '',
        licensePlate: source.licensePlate || draftPlates(draft)[index] || '',
      }, vehicles);
      const startDate = source.startDate || draft.startDate;
      const endDate = source.endDate || draft.endDate || startDate;
      requestSpecs.push({
        sourceIndex: index, vehicle, date: startDate, endDate, bookingMode: 'CONTINUOUS',
        startTime: source.startTime || draft.startTime,
        endTime: source.endTime || draft.endTime,
        floorName: source.floorName || draft.floorName || '',
        zoneName: source.zoneName || draft.zoneName || '',
        slotCode: source.slotCode || draft.slotCode || '',
        serviceIds: Array.isArray(source.serviceIds) ? source.serviceIds : null,
        voucherId: source.voucherId || '',
      });
    }
  } else {
    for (const vehicle of bookingVehicles) {
      requestSpecs.push({
        sourceIndex: requestSpecs.length, vehicle,
        date: draft.startDate, endDate: draft.endDate || draft.startDate,
        bookingMode: 'CONTINUOUS',
        startTime: draft.startTime, endTime: draft.endTime,
        floorName: draft.floorName || '', zoneName: draft.zoneName || '', slotCode: draft.slotCode || '',
        serviceIds: null, voucherId: '',
      });
    }
  }
  if (requestSpecs.length > MAX_AI_BOOKING_ITEMS) {
    throw new Error(`Mỗi lần xác nhận tối đa ${MAX_AI_BOOKING_ITEMS} chỗ. Vui lòng giảm số xe rồi thử lại.`);
  }
  const voucherIds = requestSpecs.map((request, index) => String(request.voucherId || (index === 0 ? draft.voucherId || '' : ''))).filter(Boolean);
  if (new Set(voucherIds).size !== voucherIds.length) return {
    conflicts: ['Mỗi mã giảm giá chỉ dùng cho một lượt đặt xe. Vui lòng chọn mã khác nhau cho từng xe hoặc bỏ mã bị trùng.'],
  };
  const days = [...new Set(requestSpecs.map((request) => request.date))].sort();
  for (const request of requestSpecs) {
    if (!validDate(request.date) || !validDate(request.endDate)
      || !validTime(request.startTime) || !validTime(request.endTime)) {
      throw new Error(`Thời gian của xe ${request.vehicle.licensePlate} chưa hợp lệ.`);
    }
    const start = new Date(`${request.date}T${request.startTime}:00+07:00`);
    const end = new Date(`${request.endDate}T${request.endTime}:00+07:00`);
    const durationMinutes = (end.getTime() - start.getTime()) / 60000;
    if (end <= start) throw new Error(`Giờ kết thúc của xe ${request.vehicle.licensePlate} phải sau giờ bắt đầu.`);
    if (durationMinutes < MIN_BOOKING_DURATION_MINUTES) {
      const [hour, minute] = request.startTime.split(':').map(Number);
      const earliestMinute = hour * 60 + minute + MIN_BOOKING_DURATION_MINUTES;
      const earliestDate = addBookingCalendarDays(request.date, Math.floor(earliestMinute / (24 * 60)));
      const earliestTime = `${String(Math.floor(earliestMinute / 60) % 24).padStart(2, '0')}:${String(earliestMinute % 60).padStart(2, '0')}`;
      throw new Error(draft.__language === 'en'
        ? `Vehicle ${request.vehicle.licensePlate}: ${request.startTime} to ${request.endTime} is only ${durationMinutes} minutes. The minimum is ${MIN_BOOKING_DURATION_MINUTES} minutes. The earliest departure is ${earliestTime} on ${dayLabel(earliestDate)}. Please provide a later departure time.`
        : `Xe ${request.vehicle.licensePlate}: từ ${request.startTime} đến ${request.endTime} chỉ có ${durationMinutes} phút, chưa đủ tối thiểu ${MIN_BOOKING_DURATION_MINUTES} phút. Giờ kết thúc sớm nhất là ${earliestTime} ngày ${dayLabel(earliestDate)}. Vui lòng nói lại giờ kết thúc.`);
    }
  }
  const preflightBySourceIndex = new Map();
  for (const request of requestSpecs) {
    if (typeof gateway.validateBookingVehicleAvailability !== 'function') {
      preflightBySourceIndex.set(request.sourceIndex, {});
      continue;
    }
    const startTime = new Date(`${request.date}T${request.startTime}:00+07:00`).toISOString();
    const endTime = new Date(`${request.endDate}T${request.endTime}:00+07:00`).toISOString();
    const response = await gateway.validateBookingVehicleAvailability({
      ...(request.vehicle.vehicleId
        ? { vehicleId: request.vehicle.vehicleId }
        : { licensePlate: request.vehicle.licensePlate }),
      startTime,
      endTime,
    });
    if (!response.ok) throw resultError(response, `Không thể kiểm tra lịch của xe ${request.vehicle.licensePlate}.`);
    preflightBySourceIndex.set(request.sourceIndex, response.data?.data || {});
  }
  if (!explicitItems.length && bookingVehicles.length > 1 && draft.slotCode) {
    return { conflicts: ['Không thể dùng cùng một ô cho nhiều xe. Vui lòng để trống ô đỗ để hệ thống xếp một ô riêng cho mỗi xe.'], days };
  }
  const checkContinuation = offerContinuation;
  const bookingResult = await gateway.getMyBookings(checkContinuation ? { includeParkingStatus: true } : undefined);
  if (!bookingResult.ok) throw resultError(bookingResult, 'Không thể kiểm tra booking hiện tại.');
  const existing = bookingResult.data?.data || [];
  if (checkContinuation) {
    const multiVehicleContinuations = [];
    for (const request of requestSpecs) {
    // The new slot and floor are preferences for a separate booking. The
    // preceding booking is identified by the plate and its actual end time.
    const start = new Date(`${request.date}T${request.startTime}:00+07:00`).toISOString();
    const end = new Date(`${request.endDate}T${request.endTime}:00+07:00`).toISOString();
    const sameVehicle = existing.filter((booking) => activeStatus.has(normalize(booking.status))
      && normalizePlate(booking.licensePlate) === normalizePlate(request.vehicle.licensePlate));
    const duplicate = sameVehicle.find((booking) => Date.parse(booking.scheduledStart) === Date.parse(start)
      && Date.parse(booking.scheduledEnd) === Date.parse(end));
    if (duplicate) {
      if (requestSpecs.length === 1) return { existingBooking: duplicate };
      multiVehicleContinuations.push({ request, duplicate });
      continue;
    }
    const adjacentNotice = preflightBySourceIndex.get(request.sourceIndex)?.adjacentBookingNotice;
    const eligiblePrevious = findPreviousBookingForExtension(
      sameVehicle, request.vehicle.licensePlate, start, now
    );
    const eligibleNext = findNextBookingForPrepend(
      sameVehicle, request.vehicle.licensePlate, end, now
    );
    const eligibleAdjacent = adjacentNotice?.relation === 'BEFORE_EXISTING'
      ? eligibleNext
      : eligiblePrevious;
    const current = adjacentNotice?.gapMinutes === 0
      && String(eligibleAdjacent?._id) === String(adjacentNotice.existingBookingId)
      ? eligibleAdjacent
      : (!adjacentNotice ? eligiblePrevious : null);
    if (current) {
      const key = JSON.stringify([current._id, normalizePlate(current.licensePlate), start, end]);
      if (draft.assistantContext?.newBookingContinuationKey !== key) {
        if (requestSpecs.length > 1) {
          multiVehicleContinuations.push({ request, current });
          continue;
        }
        return { parkingContinuation: {
          booking: current, key, start, end,
          direction: adjacentNotice?.relation === 'BEFORE_EXISTING' ? 'PREPEND' : 'APPEND',
          previousStart: current.scheduledStart,
          previousEnd: current.scheduledEnd,
        } };
      }
    }
    }
    if (multiVehicleContinuations.length) {
      const plates = [...new Set(multiVehicleContinuations.map(({ request }) => request.vehicle.licensePlate))].join(', ');
      return {
        conflicts: [draft.__language === 'en'
          ? `Vehicle ${plates} has an existing or adjacent booking. Handle this vehicle separately first so you can explicitly choose to extend it or create a separate booking; the other vehicles have not been booked.`
          : `Xe ${plates} đã có booking trùng hoặc liền kề. Hãy xử lý riêng xe này trước để chọn rõ nối giờ hay tạo booking riêng; các xe còn lại chưa được đặt.`],
        days,
      };
    }
  }
  const candidates = [];
  const conflicts = [];
  const bookingConflicts = [];
  const suggestions = [];
  const availabilityCache = new Map();
  const shortageRanges = new Set();

  for (const request of requestSpecs) {
    const startTime = new Date(`${request.date}T${request.startTime}:00+07:00`);
    const endTime = new Date(`${request.endDate}T${request.endTime}:00+07:00`);
    if (startTime.getTime() <= now) throw new Error(`Ngày ${dayLabel(request.date)} đã qua hoặc giờ bắt đầu không còn hợp lệ.`);
    const rangeKey = `${startTime.toISOString()}|${endTime.toISOString()}`;
    if (!availabilityCache.has(rangeKey)) {
      const response = await gateway.getAvailableBookingSlots({
        startTime: startTime.toISOString(),
        endTime: endTime.toISOString(),
        bookingSource: 'AI_QUICK',
      });
      if (!response.ok) throw resultError(response, `Không thể kiểm tra chỗ ngày ${dayLabel(request.date)}.`);
      const data = response.data?.data;
      if (!Array.isArray(data?.slots)) throw new Error(draft.__language === 'en' ? 'Availability data is unavailable. Please try again.' : 'Chưa tải được dữ liệu chỗ trống. Bạn vui lòng thử lại.');
      availabilityCache.set(rangeKey, data);
    }
    const vehicle = request.vehicle;
    const selectedVehicle = vehicles.find((item) => String(item._id) === String(vehicle.vehicleId)
      || normalizePlate(item.licensePlate) === normalizePlate(vehicle.licensePlate));
    const vehicleType = draft.vehicleType || selectedVehicle?.vehicleType || 'car';
    const ownOverlap = existing.find((booking) => activeStatus.has(normalize(booking.status))
      && ((vehicle.vehicleId && booking.vehicleId && String(booking.vehicleId?._id || booking.vehicleId) === String(vehicle.vehicleId))
        || normalizePlate(booking.licensePlate) === normalizePlate(vehicle.licensePlate))
      && rangesOverlap(startTime, endTime, new Date(booking.scheduledStart || booking.startTime), new Date(booking.scheduledEnd || booking.endTime)));
    const requestedOverlap = candidates.find((candidate) => normalizePlate(candidate.vehicle.licensePlate) === normalizePlate(vehicle.licensePlate)
      && rangesOverlap(startTime, endTime, new Date(candidate.startTime), new Date(candidate.endTime)));
    if (ownOverlap || requestedOverlap) {
      if (ownOverlap) bookingConflicts.push({
        code: 'VEHICLE_BOOKING_OVERLAP', licensePlate: vehicle.licensePlate, ownership: 'self',
        conflictBooking: {
          bookingId: String(ownOverlap._id || ''),
          scheduledStart: ownOverlap.scheduledStart || ownOverlap.startTime,
          scheduledEnd: ownOverlap.scheduledEnd || ownOverlap.endTime,
          parkingSlot: ownOverlap.parkingSlot || ownOverlap.slotCode || '', status: ownOverlap.status,
        },
      });
      conflicts.push(`Xe ${vehicle.licensePlate} đã có booking trùng thời gian trong khoảng ${rangeLabel(request)}. Hãy chọn khoảng thời gian khác.`);
      continue;
    }
    const occupiedSlots = new Set(candidates.filter((candidate) =>
      rangesOverlap(startTime, endTime, new Date(candidate.startTime), new Date(candidate.endTime)))
      .map((candidate) => keyOf(candidate.slot)));
    const rangeData = availabilityCache.get(rangeKey);
    const allCompatibleSlots = rangeData.slots.filter((slot) => isCompatibleSlot(slot, vehicleType));
    const compatibleSlots = allCompatibleSlots.filter((slot) => !occupiedSlots.has(keyOf(slot)));
    const preferredFloor = normalize(request.floorName);
    const preferredZone = normalize(request.zoneName);
    const preferredSlot = normalize(request.slotCode);
    const adjacentNotice = preflightBySourceIndex.get(request.sourceIndex)?.adjacentBookingNotice || null;
    const matchingZoneSlots = preferredZone ? compatibleSlots.filter((slot) => zoneMatches(slot, preferredZone)) : [];
    const zoneSlots = preferredZone
      ? (matchingZoneSlots.length
        ? matchingZoneSlots
        : compatibleSlots.filter((slot) => normalize(slot.slotCode) === preferredZone))
      : compatibleSlots;
    const floorSlots = preferredFloor ? zoneSlots.filter((slot) => floorMatches(slot, preferredFloor)) : zoneSlots;
    const exactMatches = preferredSlot ? floorSlots.filter((slot) => normalize(slot.slotCode) === preferredSlot) : [];
    const exactFloors = new Set(exactMatches.map((slot) => String(slot.floorId || slot.floorName || '')));
    if (preferredSlot && !preferredFloor && exactFloors.size > 1) {
      const floorNames = [...new Set(exactMatches.map((slot) => slot.floorName).filter(Boolean))].join(', ');
      conflicts.push(`Ô ${preferredSlot} tồn tại ở nhiều tầng${floorNames ? ` (${floorNames})` : ''}. Hãy chọn tầng cụ thể.`);
      continue;
    }
    const exact = exactMatches[0] || null;
    const seed = `${vehicle.licensePlate}:${request.date}:${request.startTime}:${request.endTime}`;
    const autoSlots = floorSlots.filter((slot) => !requestSpecs.some((other) => {
      if (other === request || !other.slotCode || normalize(other.slotCode) !== normalize(slot.slotCode)) return false;
      if (other.floorName && !floorMatches(slot, other.floorName)) return false;
      return rangesOverlap(startTime, endTime,
        new Date(`${other.date}T${other.startTime}:00+07:00`),
        new Date(`${other.endDate}T${other.endTime}:00+07:00`));
    }));
    const adjacentSlot = !preferredSlot && adjacentNotice?.isSameSlotAvailable
      ? autoSlots.find((slot) => String(slot.floorId) === String(adjacentNotice.existingFloorId)
        && normalize(slot.slotCode) === normalize(adjacentNotice.existingSlot))
      : null;
    const chosen = exact || adjacentSlot || (!preferredSlot ? chooseAutoSlot(autoSlots, seed, vehicleType) : null);
    if (!chosen) {
      const language = draft.__language;
      const range = rangeInLanguage(request, language);
      const sameRangeRequests = requestSpecs.filter((item) => item.date === request.date && item.endDate === request.endDate
        && item.startTime === request.startTime && item.endTime === request.endTime);
      if (!rangeData.slots.some(slot => isCompatibleSlot(slot, 'electric_car'))) {
        if (!shortageRanges.has(rangeKey)) {
          shortageRanges.add(rangeKey);
          conflicts.push(language === 'en'
            ? `The car park has no spaces open for hourly booking for the full period ${range}. Try another time.`
            : `Bãi đã hết chỗ có thể đặt theo giờ trong toàn bộ khoảng ${range}. Bạn muốn thử khung giờ khác không?`);
        }
        if (!preferredSlot) continue;
      }
      const sharedScope = sameRangeRequests.every(item => !item.slotCode
        && normalize(item.floorName) === preferredFloor && normalize(item.zoneName) === preferredZone
        && (draft.vehicleType || vehicles.find(car => normalizePlate(car.licensePlate) === normalizePlate(item.vehicle.licensePlate))?.vehicleType || 'car') === vehicleType);
      const scopedCapacity = allCompatibleSlots.filter(slot => scopeMatches(slot, request)).length;
      if (sharedScope && sameRangeRequests.length > 1
        && sameRangeRequests.length > scopedCapacity && !shortageRanges.has(rangeKey)) {
        shortageRanges.add(rangeKey);
        const scope = [request.floorName, request.zoneName].filter(Boolean).join(' · ');
        conflicts.push(language === 'en'
          ? `Only ${scopedCapacity} suitable spaces${scope ? ` in ${scope}` : ''} are available for ${sameRangeRequests.length} vehicles for ${range}. Try fewer vehicles, another floor or another time.`
          : `Chỉ còn ${scopedCapacity} chỗ phù hợp${scope ? ` tại ${scope}` : ''} trong khoảng ${range}, chưa đủ cho ${sameRangeRequests.length} xe. Bạn có thể giảm số xe, đổi tầng hoặc đổi giờ.`);
      } else if (preferredSlot || !shortageRanges.has(rangeKey)) {
        const isReservedByAnotherRequest = (slot) => requestSpecs.some((other) => {
          if (other === request || !other.slotCode || normalize(other.slotCode) !== normalize(slot.slotCode)) return false;
          if (other.floorName && !floorMatches(slot, other.floorName)) return false;
          const otherStart = new Date(`${other.date}T${other.startTime}:00+07:00`);
          const otherEnd = new Date(`${other.endDate}T${other.endTime}:00+07:00`);
          return rangesOverlap(startTime, endTime, otherStart, otherEnd);
        });
        const suggestionFloorSlots = floorSlots.filter((slot) => !isReservedByAnotherRequest(slot));
        const suggestionCompatibleSlots = compatibleSlots.filter((slot) => !isReservedByAnotherRequest(slot));
        const suggestion = chooseAutoSlot(suggestionFloorSlots, seed, vehicleType)
          || chooseAutoSlot(suggestionCompatibleSlots, seed, vehicleType);
        if (suggestion) suggestions.push({
          sourceIndex: request.sourceIndex,
          licensePlate: vehicle.licensePlate,
          floorId: suggestion.floorId,
          floorName: suggestion.floorName,
          slotCode: suggestion.slotCode,
        });
        const scope = preferredSlot ? (language === 'en' ? `space ${preferredSlot}` : `ô ${preferredSlot}`)
          : [request.floorName, request.zoneName].filter(Boolean).join(' · ');
        const takenByOtherVehicle = preferredSlot && allCompatibleSlots.some(slot => normalize(slot.slotCode) === preferredSlot
          && scopeMatches(slot, request) && occupiedSlots.has(keyOf(slot)));
        const reasonCode = takenByOtherVehicle ? 'IN_CURRENT_REQUEST'
          : preferredSlot ? slotUnavailableReason(knownParkingSlots(rangeData), request, vehicleType) : '';
        const reason = slotReasonText(reasonCode, language);
        conflicts.push(language === 'en'
          ? `Vehicle ${vehicle.licensePlate}: ${reason ? `space ${preferredSlot} ${reason}` : `no suitable space is available${scope ? ` for ${scope}` : ''}`} for ${range}.${suggestion ? ` Suggested space: ${slotLabel(suggestion)}.` : ' Try another time or floor.'}`
          : `Xe ${vehicle.licensePlate}: ${reason ? `ô ${preferredSlot} ${reason}` : `không có chỗ phù hợp${scope ? ` tại ${scope}` : ''}`} trong khoảng ${range}.${suggestion ? ` Gợi ý: ${slotLabel(suggestion)}.` : ' Bạn có thể thử giờ hoặc tầng khác.'}`);
      }
      continue;
    }
    candidates.push({
      ...request, vehicle, vehicleType,
      startTime: startTime.toISOString(), endTime: endTime.toISOString(),
      slot: chosen, availableSlots: floorSlots,
      adjacentBookingNotice: adjacentNotice,
      earlyArrivalPolicy: preflightBySourceIndex.get(request.sourceIndex)?.earlyArrivalPolicy || null,
    });
  }
  if (conflicts.length || candidates.length !== requestSpecs.length) return { conflicts, bookingConflicts, suggestions, days };

  let items = candidates.map((candidate, index) => ({
    clientItemId: `ai-${index}-${candidate.date}-${candidate.vehicle.licensePlate}`,
    ...candidate.vehicle,
    floorId: candidate.slot.floorId,
    slotCode: candidate.slot.slotCode,
    startTime: candidate.startTime,
    endTime: candidate.endTime,
    serviceIds: Array.isArray(candidate.serviceIds)
      ? candidate.serviceIds
      : (Array.isArray(draft.serviceIds) ? draft.serviceIds : []),
    ...((candidate.voucherId || (index === 0 && draft.voucherId))
      ? { voucherId: candidate.voucherId || draft.voucherId } : {}),
    date: candidate.date,
    endDate: candidate.endDate,
    bookingMode: candidate.bookingMode,
    floorName: candidate.slot.floorName,
    ...(candidate.adjacentBookingNotice ? {
      adjacentBookingAcknowledgement: {
        existingBookingId: candidate.adjacentBookingNotice.existingBookingId,
        relation: candidate.adjacentBookingNotice.relation,
        selectedSameSlot: String(candidate.slot.floorId) === String(candidate.adjacentBookingNotice.existingFloorId)
          && normalize(candidate.slot.slotCode) === normalize(candidate.adjacentBookingNotice.existingSlot),
        acknowledgedMoveRequired: false,
      },
    } : {}),
  }));
  let quote = await gateway.quoteBulkBooking({ bookingSource: 'AI_QUICK', items });
  let itemErrors = quote.data?.data?.itemErrors || [];
  let removedVoucherIndexes = [];
  if (quote.ok && itemErrors.length) {
    removedVoucherIndexes = [...new Set(itemErrors.filter(isRejectedVoucherQuote).map((error) => (
      items.findIndex((item) => item.voucherId && item.clientItemId === error.clientItemId)
    )).filter((index) => index >= 0))];
    if (removedVoucherIndexes.length) {
      const rejected = new Set(removedVoucherIndexes);
      items = items.map((item, index) => {
        if (!rejected.has(index)) return item;
        const clean = { ...item };
        delete clean.voucherId;
        return clean;
      });
      quote = await gateway.quoteBulkBooking({ bookingSource: 'AI_QUICK', items });
      itemErrors = quote.data?.data?.itemErrors || [];
    }
  }
  const vipError = itemErrors.find(isVipBookingRestriction);
  if (vipError) {
    const vipItem = items.find((item) => item.clientItemId === vipError.clientItemId);
    const messagePlate = String(vipError.message || '').match(/(?:Vehicle|Xe|Biển số)\s+([A-Z0-9.-]{4,15})/i)?.[1];
    return { vipPlateRequired: normalizePlate(vipItem?.licensePlate || messagePlate || bookingVehicles[0].licensePlate), days };
  }
  if (!quote.ok) {
    if (isVipBookingRestriction(quote.data)) {
      const messagePlate = String(quote.data?.message || '').match(/(?:Vehicle|Xe|Biển số)\s+([A-Z0-9.-]{4,15})/i)?.[1];
      return { vipPlateRequired: normalizePlate(messagePlate || bookingVehicles[0].licensePlate), days };
    }
    throw resultError(quote, 'Không thể tính giá booking.');
  }
  if (itemErrors.length) {
    const bookingConflicts = itemErrors
      .filter((error) => ['VEHICLE_BOOKING_OVERLAP', 'LICENSE_PLATE_BOOKING_CONFLICT'].includes(error.code))
      .map((error) => ({
        code: error.code,
        licensePlate: normalizePlate(error.data?.licensePlate
          || items.find((item) => item.clientItemId === error.clientItemId)?.licensePlate),
        ownership: error.data?.ownership || '',
        conflictBooking: error.data?.conflictBooking || null,
      }));
    return {
      conflicts: itemErrors.map((error) => localizeAiBookingMessage(error.message)),
      bookingConflicts,
      itemErrors,
      days,
    };
  }
  if ((quote.data?.data?.items || []).length !== items.length) throw new Error('Báo giá chưa đầy đủ cho tất cả chỗ.');
  const wallet = await gateway.getWalletInfo();
  if (!wallet.ok) throw resultError(wallet, 'Không thể kiểm tra số dư ví.');
  const total = Number(quote.data.data.grandTotal);
  if (!Number.isFinite(total) || total < 0) throw new Error('Báo giá không hợp lệ.');
  const durations = requestSpecs.map((request) => (
    new Date(`${request.endDate}T${request.endTime}:00+07:00`).getTime()
      - new Date(`${request.date}T${request.startTime}:00+07:00`).getTime()
  ) / 60000);
  const durationMinutes = durations.every((duration) => duration === durations[0]) ? durations[0] : null;
  const suggestVipPackage = durations.some((duration) => duration > 7 * 24 * 60);
  return { items, days, bookingMode: 'CONTINUOUS', suggestVipPackage,
    adjacentBookingNotices: candidates.map((candidate) => candidate.adjacentBookingNotice).filter(Boolean),
    earlyArrivalPolicies: candidates.map((candidate) => candidate.earlyArrivalPolicy).filter(Boolean),
    durationMinutes, total, walletBalance: Number(wallet.data?.data?.balance || 0), quotes: quote.data.data.items,
    removedVoucherIndexes };
}

export async function confirmAiBooking(preview, draft, gateway, vehicles, idempotencyKey) {
  const fresh = await prepareAiBooking(draft, gateway, vehicles, undefined, { offerContinuation: true });
  if (!fresh.items) return { refreshed: fresh };
  const same = fresh.total === preview.total && JSON.stringify(fresh.items) === JSON.stringify(preview.items);
  if (!same) return { refreshed: fresh };
  if (fresh.walletBalance < fresh.total) {
    const walletShortfall = fresh.total - fresh.walletBalance;
    throw Object.assign(new Error(`Số dư ví chưa đủ. Cần thêm ${walletShortfall.toLocaleString('vi-VN')} VND.`), { walletShortfall });
  }
  const holds = [];
  try {
    for (const item of fresh.items) {
      const held = await gateway.createBookingHold({ ...item, bookingSource: 'AI_QUICK' });
      if (!held.ok || !held.data?.data?._id) throw resultError(held, `Không thể giữ ô ${item.slotCode} ngày ${dayLabel(item.date)}.`);
      holds.push(held.data.data._id);
    }
    const result = await gateway.createBulkBooking({
      idempotencyKey,
      bookingSource: 'AI_QUICK',
      expectedTotal: fresh.total,
      items: fresh.items.map((item, index) => ({
        ...item,
        holdId: holds[index],
        ...(item.adjacentBookingAcknowledgement ? {
          adjacentBookingAcknowledgement: {
            ...item.adjacentBookingAcknowledgement,
            // The customer has now confirmed the preview that explicitly says
            // a different space requires moving the vehicle on time.
            acknowledgedMoveRequired: !item.adjacentBookingAcknowledgement.selectedSameSlot,
          },
        } : {}),
      })),
    });
    if (!result.ok) throw resultError(result, 'Không thể tạo booking.');
    return { success: result.data?.data };
  } catch (error) {
    if (error.status === 0) {
      const current = await gateway.getMyBookings();
      if (current.ok) {
        const bookings = current.data?.data || [];
        const allCreated = fresh.items.every((item) => bookings.some((booking) =>
          activeStatus.has(normalize(booking.status))
          && normalize(booking.licensePlate) === normalize(item.licensePlate)
          && String(booking.floorId?._id || booking.floorId) === String(item.floorId)
          && normalize(booking.parkingSlot) === normalize(item.slotCode)
          && new Date(booking.scheduledStart).toISOString() === item.startTime
          && new Date(booking.scheduledEnd).toISOString() === item.endTime));
        if (allCreated) return { success: { bookings, reconciled: true } };
      }
    }
    await Promise.allSettled(holds.map((holdId) => gateway.releaseBookingHold(holdId)));
    throw error;
  }
}
