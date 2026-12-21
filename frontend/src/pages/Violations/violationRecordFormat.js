export const recordMoney = (value, language = 'en') => value == null ? (language === "vi" ? "Chờ tính khi checkout" : "Calculated at checkout") : `${Number(value || 0).toLocaleString(language === 'vi' ? 'vi-VN' : 'en-US')} VND`;
export const recordDate = (value, language = 'en') => value && !Number.isNaN(new Date(value).getTime())
  ? new Date(value).toLocaleString(language === 'vi' ? 'vi-VN' : 'en-GB', { timeZone: 'Asia/Ho_Chi_Minh', dateStyle: 'medium', timeStyle: 'short' }) : '—';
export const recordTone = value => ['PAID', 'corrected'].includes(value) ? 'green'
  : ['PENDING', 'warned', 'awaiting_recheck', 'open'].includes(value) ? 'gold'
    : ['CANCELLED', 'dismissed'].includes(value) ? 'muted' : 'blue';
