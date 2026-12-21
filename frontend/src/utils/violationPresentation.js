const labels = {
  WRONG_SLOT: ['Sai ô đỗ', 'Wrong parking space'], RESTRICTED_SLOT: ['Chiếm ô hạn chế', 'Restricted space'], DOUBLE_PARKING: ['Chiếm nhiều ô', 'Multiple spaces'], BLOCKED_ACCESS: ['Chặn lối đi', 'Blocked access'],
  detected: ['Chờ xác minh', 'Awaiting verification'], verified: ['Đã xác minh', 'Verified'], warned: ['Đã nhắc di chuyển', 'Move requested'], awaiting_recheck: ['Cần kiểm tra lại', 'Recheck required'], corrected: ['Đã khắc phục', 'Corrected'], dismissed: ['Đã bác bỏ', 'Dismissed'],
  PENDING: ['Chờ thanh toán', 'Payment pending'], PAID: ['Đã thanh toán', 'Paid'], CANCELLED: ['Đã hủy khoản thu', 'Charge cancelled'], NONE: ['Chưa lập khoản thu', 'No charge issued'], open: ['Đang xem xét', 'Under review'], upheld: ['Giữ nguyên khoản thu', 'Charge upheld'], cancelled: ['Đã chấp nhận giải trình', 'Explanation accepted'],
};
export const violationLabel = (value, language = 'en') => labels[value]?.[language === 'vi' ? 0 : 1] || value || '—';
