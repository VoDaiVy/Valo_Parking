const mongoose = require('mongoose');
const service = require('../services/violationNotificationService');

function validLogId(req, res) {
  if (mongoose.isObjectIdOrHexString(req.params.id)) return true;
  res.status(400).json({ success: false, message: 'Mã bản ghi vi phạm không hợp lệ.' });
  return false;
}

function handleError(res, error) {
  if (!error.statusCode) console.error('[ViolationNotification]', error.message);
  return res.status(error.statusCode || 500).json({
    success: false,
    message: error.statusCode ? error.message : 'Không thể xử lý thông báo lúc này. Vui lòng thử lại.',
  });
}

exports.getRecipient = async (req, res) => {
  if (!validLogId(req, res)) return;
  try {
    return res.json({ success: true, data: await service.getRecipient(req.params.id) });
  } catch (error) { return handleError(res, error); }
};

exports.notify = async (req, res) => {
  if (!validLogId(req, res)) return;
  const key = req.body?.idempotencyKey;
  if (typeof key !== 'string' || !/^[a-zA-Z0-9:_-]{8,120}$/.test(key)) {
    return res.status(400).json({ success: false, message: 'Khóa gửi thông báo không hợp lệ.' });
  }
  try {
    const data = await service.notify(req.params.id, {
      idempotencyKey: key,
      ...(req.body.message !== undefined ? { message: req.body.message } : {}),
      ...(req.body.channels !== undefined ? { channels: req.body.channels } : {}),
      staffId: req.user._id,
      staffName: req.user.username || 'Staff',
      io: req.app.get('io'),
    });
    return res.json({ success: true, data });
  } catch (error) { return handleError(res, error); }
};
