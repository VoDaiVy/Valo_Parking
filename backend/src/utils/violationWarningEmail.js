const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, character => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[character]);

// Shared by the legacy Send Warning Email endpoint and incident notifications.
function buildViolationWarningEmail({ plate, actualSlot, expectedSlot, floorName, detectedAt,
  isVipSlot = false, customNote, correctionWindowMinutes = null } = {}) {
  const cleanPlate = String(plate || 'N/A').replace(/[\r\n]/g, ' ').toUpperCase();
  const cleanSlot = String(actualSlot || 'N/A').replace(/[\r\n]/g, ' ').toUpperCase();
  const hasWindow = Number.isInteger(correctionWindowMinutes) && correctionWindowMinutes >= 0;
  const request = hasWindow
    ? `Vui lòng di dời xe trong vòng ${correctionWindowMinutes} phút kể từ khi nhận thông báo.`
    : 'Vui lòng di dời xe về đúng vị trí và liên hệ nhân viên nếu cần hỗ trợ.';
  const followUp = hasWindow
    ? 'Sau thời hạn khắc phục, nhân viên sẽ kiểm tra lại và xử lý theo chính sách đã công bố. Thông báo này chưa phải biên bản thu tiền.'
    : 'Đây là thông báo nhắc nhở. Chưa áp dụng thời hạn khắc phục hoặc khoản thu theo chính sách cho cảnh báo này.';
  const timestamp = new Date(detectedAt || Date.now()).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' });
  const subject = `${isVipSlot ? '🚨 [KHẨN CẤP]' : '⚠️ [CẢNH BÁO]'} Xe ${cleanPlate} đỗ không đúng vị trí tại ô ${cleanSlot} - Valo Parking`;
  const details = [
    ['Biển số xe', cleanPlate], ['Vị trí đang đỗ', cleanSlot],
    ...(expectedSlot ? [['Ô được phân', expectedSlot]] : []),
    ...(floorName ? [['Tầng', floorName]] : []), ['Thời điểm phát hiện', timestamp],
  ];
  const html = `<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;max-width:600px;margin:0 auto;background:#0f172a;color:#f8fafc;border-radius:16px;overflow:hidden;border:1px solid #334155">
    <div style="background:linear-gradient(135deg,#b91c1c,#dc2626);padding:24px;text-align:center">
      <h1 style="color:#fff;margin:0;font-size:20px;text-transform:uppercase;letter-spacing:2px">🚨 THÔNG BÁO VI PHẠM ĐỖ XE</h1>
      <p style="color:#fecaca;margin:6px 0 0;font-size:13px">Hệ Thống Giám Sát Bãi Xe Tự Động Valo Parking</p>
    </div>
    <div style="padding:24px;background:#1e293b">
      <p style="font-size:15px;line-height:1.6;margin-top:0">Kính gửi Quý khách chủ phương tiện biển kiểm soát <strong>${escapeHtml(cleanPlate)}</strong>,</p>
      <p style="font-size:14px;line-height:1.6;color:#cbd5e1">Camera AI ghi nhận xe của Quý khách đang đỗ tại <strong style="color:#f87171">ô ${escapeHtml(cleanSlot)}</strong> không đúng vị trí quy định.${isVipSlot ? ' Đây là ô VIP dành riêng.' : ''}</p>
      <div style="background:#0f172a;border-left:4px solid #ef4444;border-radius:8px;padding:16px;margin:20px 0">
        <p style="margin:0 0 8px;font-size:13px;color:#94a3b8;font-weight:bold">CHI TIẾT VI PHẠM</p>
        ${details.map(([label, value]) => `<p style="margin:4px 0;font-size:14px"><strong>${escapeHtml(label)}:</strong> ${escapeHtml(value)}</p>`).join('')}
        ${customNote ? `<p style="margin:12px 0 0;font-size:14px;color:#fbbf24;white-space:pre-wrap"><strong>Ghi chú:</strong> ${escapeHtml(customNote)}</p>` : ''}
      </div>
      <div style="background:#0f172a;border:1px dashed #ef4444;border-radius:8px;padding:14px;text-align:center;margin:20px 0">
        <p style="margin:0;font-size:14px;color:#fca5a5;font-weight:bold">${escapeHtml(request)}</p>
        <p style="margin:8px 0 0;font-size:12px;color:#94a3b8">${escapeHtml(followUp)}</p>
      </div>
      <p style="font-size:13px;color:#94a3b8;margin-bottom:0">Vui lòng liên hệ trực tiếp nhân viên bãi xe nếu cần hỗ trợ tìm vị trí đỗ phù hợp.</p>
    </div>
    <div style="background:#0f172a;padding:16px 24px;text-align:center;font-size:12px;color:#64748b;border-top:1px solid #334155">VALO PARKING SYSTEM • Smart AI Management</div>
  </div>`;
  const text = `VALO PARKING — THÔNG BÁO VI PHẠM ĐỖ XE\n${details.map(([label, value]) => `${label}: ${value}`).join('\n')}\n${customNote || ''}\n\n${request}\n${followUp}`;
  return { subject, html, text };
}
module.exports = { buildViolationWarningEmail };
