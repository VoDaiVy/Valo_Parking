const User = require('../models/User');
const UserDetail = require('../models/UserDetail');
const TelegramLink = require('../models/TelegramLink');
const TelegramPhoneRecipient = require('../models/TelegramPhoneRecipient');
const telegramClient = require('./telegramClient');
const { createTransporter: createUnifiedTransporter, getActiveEmailTransportMode } = require('../utils/emailUtils');
const { getPrimaryClientUrl } = require('../utils/clientUrlUtils');

const hasConfiguredEmailSender = () => (
  getActiveEmailTransportMode() !== 'smtp'
    ? Boolean((process.env.EMAIL_FROM || process.env.EMAIL_USER || '').trim())
    : Boolean((process.env.EMAIL_USER || '').trim())
);

const LOGO_URL =
  'https://res.cloudinary.com/dlelhpfjn/image/upload/v1780239706/valo_parking/assets/xrgz2v4wkd84qyipa9p4.png';

/**
 * Create email transporter (HTTPS API when configured on Render, SMTP otherwise)
 */
function createTransporter(options = {}) {
  return createUnifiedTransporter(options);
}

/**
 * Find active Telegram chatId for a given user
 */
async function findUserTelegramChatId(userId) {
  if (!userId) return null;
  try {
    const link = await TelegramLink.findOne({
      userId,
      revokedAt: null,
      blockedAt: null,
    }).lean();

    if (link?.chatId) return link.chatId;

    const detail = await UserDetail.findOne({ userId }).select('+phone phone').lean();
    if (detail?.phone) {
      const phoneRecip = await TelegramPhoneRecipient.findOne({
        phone: detail.phone,
        revokedAt: null,
        blockedAt: null,
      }).lean();
      if (phoneRecip?.chatId) return phoneRecip.chatId;
    }
  } catch (err) {
    console.error('[BanNotify] Error looking up Telegram chat ID:', err.message);
  }
  return null;
}

/**
 * Format duration string
 */
function formatDurationText(durationDays, bannedUntil) {
  if (durationDays && Number(durationDays) > 0 && bannedUntil) {
    const formattedDate = new Date(bannedUntil).toLocaleString('en-US', {
      timeZone: 'Asia/Ho_Chi_Minh',
    });
    return `Temporary restriction for ${durationDays} days (until ${formattedDate})`;
  }
  return 'Permanent restriction (until unlocked by Administrator)';
}

/**
 * Send Gmail notification to user when banned
 */
async function sendBanEmail({ toEmail, userName, reason, durationText, banType = 'BOOKING_RESTRICTION' }) {
  if (!toEmail || !hasConfiguredEmailSender()) {
    console.warn('[BanNotify] Email recipient or sender config missing, skipping email.');
    return false;
  }

  const clientUrl = getPrimaryClientUrl();
  const isAccountLock = banType === 'ACCOUNT_LOCKED';
  const actionTitle = isAccountLock ? 'ACCOUNT LOCKED' : 'BOOKING PRIVILEGES RESTRICTED';
  const actionDesc = isAccountLock
    ? 'Your VALO Parking account has been locked by an administrator.'
    : 'Your booking privileges on VALO Parking have been temporarily restricted by an administrator.';

  const html = `
    <div style="font-family: 'Helvetica Neue', Helvetica, Arial, sans-serif; max-width: 600px; margin: 0 auto; background-color: #050505; color: #ffffff; border-radius: 16px; overflow: hidden; box-shadow: 0 10px 25px rgba(0,0,0,0.5); border: 1px solid #222;">
      <!-- Header Banner -->
      <div style="background: #000000; padding: 25px; text-align: center; border-bottom: 3px solid #ef4444;">
        <img src="${LOGO_URL}" alt="VALO PARKING" style="max-height: 48px; width: auto; margin: 0 auto; display: block;" />
      </div>

      <!-- Main Content -->
      <div style="padding: 36px 30px;">
        <div style="text-align: center; margin-bottom: 28px;">
          <span style="display: inline-block; background-color: rgba(239, 68, 68, 0.15); border: 1px solid #ef4444; color: #ef4444; font-size: 11px; font-weight: 800; letter-spacing: 1.5px; padding: 4px 14px; border-radius: 999px; text-transform: uppercase;">
            ${actionTitle}
          </span>
          <h2 style="color: #ffffff; margin: 16px 0 8px 0; font-size: 22px; font-weight: 700;">Important Notice</h2>
          <p style="color: #a3a3a3; font-size: 14px; line-height: 1.6; margin: 0;">Hello <strong>${userName}</strong>, ${actionDesc}</p>
        </div>

        <!-- Details Card -->
        <div style="background-color: #121212; border-radius: 12px; padding: 22px; border: 1px solid #262626; margin-bottom: 28px;">
          <table width="100%" cellpadding="0" cellspacing="0" style="font-size: 14px; line-height: 2;">
            <tr>
              <td style="color: #888; text-transform: uppercase; letter-spacing: 0.5px; font-size: 12px;">Account</td>
              <td style="color: #ffffff; font-weight: 600; text-align: right;">${toEmail}</td>
            </tr>
            <tr><td colspan="2"><hr style="border: 0; border-top: 1px dashed #2a2a2a; margin: 10px 0;"></td></tr>
            <tr>
              <td style="color: #888; text-transform: uppercase; letter-spacing: 0.5px; font-size: 12px;">Reason</td>
              <td style="color: #ef4444; font-weight: bold; text-align: right;">${reason}</td>
            </tr>
            <tr><td colspan="2"><hr style="border: 0; border-top: 1px dashed #2a2a2a; margin: 10px 0;"></td></tr>
            <tr>
              <td style="color: #888; text-transform: uppercase; letter-spacing: 0.5px; font-size: 12px;">Duration</td>
              <td style="color: #FFDF00; font-weight: bold; text-align: right;">${durationText}</td>
            </tr>
            <tr><td colspan="2"><hr style="border: 0; border-top: 1px dashed #2a2a2a; margin: 10px 0;"></td></tr>
            <tr>
              <td style="color: #888; text-transform: uppercase; letter-spacing: 0.5px; font-size: 12px;">Processed Time</td>
              <td style="color: #cccccc; text-align: right;">${new Date().toLocaleString('en-US', { timeZone: 'Asia/Ho_Chi_Minh' })}</td>
            </tr>
          </table>
        </div>

        <!-- Action / Support Section -->
        <div style="background: rgba(255, 223, 0, 0.05); border: 1px solid rgba(255, 223, 0, 0.2); border-radius: 10px; padding: 16px; margin-bottom: 28px; text-align: center;">
          <p style="color: #d4d4d4; font-size: 13px; line-height: 1.6; margin: 0;">
            If you believe this was an error or need further assistance, please contact VALO Parking Customer Support.
          </p>
        </div>

        <div style="text-align: center;">
          <a href="${clientUrl}" style="display: inline-block; background-color: #FFDF00; color: #000000; font-weight: bold; text-decoration: none; padding: 13px 32px; border-radius: 999px; letter-spacing: 0.5px; text-transform: uppercase; font-size: 13px;">Visit VALO Parking</a>
        </div>
      </div>

      <!-- Footer -->
      <div style="background-color: #000000; padding: 20px; text-align: center; border-top: 1px solid #1a1a1a;">
        <p style="color: #666; font-size: 12px; margin: 0;">© 2026 VALO Parking. All rights reserved.</p>
        <p style="color: #444; font-size: 11px; margin: 6px 0 0 0;">Automated notification from VALO Parking Administration System.</p>
      </div>
    </div>
  `;

  try {
    const transporter = module.exports.createTransporter();
    await transporter.sendMail({
      from: `"VALO Parking Support" <${process.env.EMAIL_USER}>`,
      to: toEmail,
      subject: `[VALO Parking] ${actionTitle} - ${userName}`,
      html,
    });
    console.log(`[BanNotify] Email sent successfully to ${toEmail}`);
    return true;
  } catch (err) {
    console.error(`[BanNotify] Failed to send email to ${toEmail}:`, err.message);
    return false;
  }
}

/**
 * Send Telegram message to user when banned
 */
async function sendBanTelegram({ chatId, userName, reason, durationText, banType = 'BOOKING_RESTRICTION' }) {
  if (!chatId) return false;
  if (!telegramClient.enabled()) {
    console.warn('[BanNotify] Telegram is disabled, skipping Telegram alert.');
    return false;
  }

  const isAccountLock = banType === 'ACCOUNT_LOCKED';
  const actionText = isAccountLock ? 'locked from accessing the system' : 'restricted from creating new bookings';
  const timeString = new Date().toLocaleString('en-US', { timeZone: 'Asia/Ho_Chi_Minh' });

  const message = [
    `🚨 <b>[VALO PARKING] RESTRICTION NOTICE</b>`,
    ``,
    `Hello <b>${userName}</b>,`,
    `Your account on VALO Parking has been <b>${actionText}</b> by an administrator.`,
    ``,
    `📋 <b>Reason:</b> ${reason}`,
    `⏰ <b>Duration:</b> ${durationText}`,
    `📅 <b>Time:</b> ${timeString}`,
    ``,
    `ℹ️ <i>If you need assistance or wish to appeal, please contact VALO Parking Customer Support.</i>`,
  ].join('\n');

  try {
    await telegramClient.sendMessage(chatId, message, null, { parseMode: 'HTML' });
    console.log(`[BanNotify] Telegram message sent successfully to chatId ${chatId}`);
    return true;
  } catch (err) {
    console.error(`[BanNotify] Failed to send Telegram message to ${chatId}:`, err.message);
    return false;
  }
}

/**
 * Main coordinator: sends both Email and Telegram to banned user
 */
async function notifyUserBan({
  userId,
  reason = 'Booking policy violation',
  durationDays = 0,
  bannedUntil = null,
  banType = 'BOOKING_RESTRICTION',
}) {
  if (!userId) return { emailSent: false, telegramSent: false };

  try {
    const user = await User.findById(userId).select('email username profile role').lean();
    if (!user) {
      console.warn(`[BanNotify] User not found: ${userId}`);
      return { emailSent: false, telegramSent: false };
    }

    const userName = user.username || user.email?.split('@')[0] || 'Quý khách';
    const durationText = formatDurationText(durationDays, bannedUntil);
    const chatId = await module.exports.findUserTelegramChatId(userId);

    const [emailResult, telegramResult] = await Promise.allSettled([
      module.exports.sendBanEmail({
        toEmail: user.email,
        userName,
        reason,
        durationText,
        banType,
      }),
      chatId
        ? module.exports.sendBanTelegram({
            chatId,
            userName,
            reason,
            durationText,
            banType,
          })
        : Promise.resolve(false),
    ]);

    const emailSent = emailResult.status === 'fulfilled' && emailResult.value === true;
    const telegramSent = telegramResult.status === 'fulfilled' && telegramResult.value === true;

    if (!chatId) {
      console.log(`[BanNotify] User ${userId} has not connected Telegram account.`);
    }

    return { emailSent, telegramSent, chatId: chatId || null };
  } catch (err) {
    console.error('[BanNotify] Unexpected error in notifyUserBan:', err.message);
    return { emailSent: false, telegramSent: false };
  }
}

/**
 * Send Gmail notification to user when unbanned / ban expires
 */
async function sendUnbanEmail({ toEmail, userName, reason, unbanType = 'ADMIN_UNBLOCK_BOOKING' }) {
  if (!toEmail || !hasConfiguredEmailSender()) {
    console.warn('[BanNotify] Email recipient or sender config missing, skipping email.');
    return false;
  }

  const clientUrl = getPrimaryClientUrl();
  const isAccountUnlock = unbanType === 'ADMIN_UNBLOCK_ACCOUNT';
  const isExpiredBan = unbanType === 'EXPIRED_TEMPORARY_BAN';

  let actionTitle = 'BOOKING PRIVILEGES RESTORED';
  let actionDesc = 'Your booking privileges on VALO Parking have been restored by an administrator. You can now create new bookings normally.';
  let subject = `[VALO Parking] Booking Privileges Restored - ${userName}`;

  if (isExpiredBan) {
    actionTitle = 'TEMPORARY RESTRICTION EXPIRED';
    actionDesc = 'Your temporary booking restriction has ended. Your booking privileges on VALO Parking have been automatically restored.';
    subject = `[VALO Parking] Temporary Restriction Expired - ${userName}`;
  } else if (isAccountUnlock) {
    actionTitle = 'ACCOUNT UNLOCKED';
    actionDesc = 'Your account on VALO Parking has been unlocked by an administrator. You may now log in and continue using all services.';
    subject = `[VALO Parking] Account Unlocked - ${userName}`;
  }

  const html = `
    <div style="font-family: 'Helvetica Neue', Helvetica, Arial, sans-serif; max-width: 600px; margin: 0 auto; background-color: #050505; color: #ffffff; border-radius: 16px; overflow: hidden; box-shadow: 0 10px 25px rgba(0,0,0,0.5); border: 1px solid #222;">
      <!-- Header Banner -->
      <div style="background: #000000; padding: 25px; text-align: center; border-bottom: 3px solid #22c55e;">
        <img src="${LOGO_URL}" alt="VALO PARKING" style="max-height: 48px; width: auto; margin: 0 auto; display: block;" />
      </div>

      <!-- Main Content -->
      <div style="padding: 36px 30px;">
        <div style="text-align: center; margin-bottom: 28px;">
          <span style="display: inline-block; background-color: rgba(34, 197, 94, 0.15); border: 1px solid #22c55e; color: #22c55e; font-size: 11px; font-weight: 800; letter-spacing: 1.5px; padding: 4px 14px; border-radius: 999px; text-transform: uppercase;">
            ${actionTitle}
          </span>
          <h2 style="color: #ffffff; margin: 16px 0 8px 0; font-size: 22px; font-weight: 700;">Account Ready</h2>
          <p style="color: #a3a3a3; font-size: 14px; line-height: 1.6; margin: 0;">Hello <strong>${userName}</strong>, ${actionDesc}</p>
        </div>

        <!-- Details Card -->
        <div style="background-color: #121212; border-radius: 12px; padding: 22px; border: 1px solid #262626; margin-bottom: 28px;">
          <table width="100%" cellpadding="0" cellspacing="0" style="font-size: 14px; line-height: 2;">
            <tr>
              <td style="color: #888; text-transform: uppercase; letter-spacing: 0.5px; font-size: 12px;">Account</td>
              <td style="color: #ffffff; font-weight: 600; text-align: right;">${toEmail}</td>
            </tr>
            <tr><td colspan="2"><hr style="border: 0; border-top: 1px dashed #2a2a2a; margin: 10px 0;"></td></tr>
            <tr>
              <td style="color: #888; text-transform: uppercase; letter-spacing: 0.5px; font-size: 12px;">Status</td>
              <td style="color: #22c55e; font-weight: bold; text-align: right;">Active / Normal</td>
            </tr>
            <tr><td colspan="2"><hr style="border: 0; border-top: 1px dashed #2a2a2a; margin: 10px 0;"></td></tr>
            <tr>
              <td style="color: #888; text-transform: uppercase; letter-spacing: 0.5px; font-size: 12px;">Details</td>
              <td style="color: #FFDF00; font-weight: 500; text-align: right;">${reason || 'Approved by Administrator'}</td>
            </tr>
            <tr><td colspan="2"><hr style="border: 0; border-top: 1px dashed #2a2a2a; margin: 10px 0;"></td></tr>
            <tr>
              <td style="color: #888; text-transform: uppercase; letter-spacing: 0.5px; font-size: 12px;">Timestamp</td>
              <td style="color: #cccccc; text-align: right;">${new Date().toLocaleString('en-US', { timeZone: 'Asia/Ho_Chi_Minh' })}</td>
            </tr>
          </table>
        </div>

        <div style="text-align: center;">
          <a href="${clientUrl}/customer/booking" style="display: inline-block; background-color: #FFDF00; color: #000000; font-weight: bold; text-decoration: none; padding: 13px 32px; border-radius: 999px; letter-spacing: 0.5px; text-transform: uppercase; font-size: 13px;">Book Parking Now</a>
        </div>
      </div>

      <!-- Footer -->
      <div style="background-color: #000000; padding: 20px; text-align: center; border-top: 1px solid #1a1a1a;">
        <p style="color: #666; font-size: 12px; margin: 0;">© 2026 VALO Parking. All rights reserved.</p>
        <p style="color: #444; font-size: 11px; margin: 6px 0 0 0;">Automated notification from VALO Parking Administration System.</p>
      </div>
    </div>
  `;

  try {
    const transporter = module.exports.createTransporter();
    await transporter.sendMail({
      from: `"VALO Parking Support" <${process.env.EMAIL_USER}>`,
      to: toEmail,
      subject,
      html,
    });
    console.log(`[BanNotify] Unban email sent successfully to ${toEmail}`);
    return true;
  } catch (err) {
    console.error(`[BanNotify] Failed to send unban email to ${toEmail}:`, err.message);
    return false;
  }
}

/**
 * Send Telegram message to user when unbanned / ban expires
 */
async function sendUnbanTelegram({ chatId, userName, reason, unbanType = 'ADMIN_UNBLOCK_BOOKING' }) {
  if (!chatId) return false;
  if (!telegramClient.enabled()) {
    console.warn('[BanNotify] Telegram is disabled, skipping Telegram alert.');
    return false;
  }

  const isAccountUnlock = unbanType === 'ADMIN_UNBLOCK_ACCOUNT';
  const isExpiredBan = unbanType === 'EXPIRED_TEMPORARY_BAN';

  let actionText = 'restored booking privileges';
  if (isExpiredBan) {
    actionText = 'ended temporary restriction and automatically restored booking privileges';
  } else if (isAccountUnlock) {
    actionText = 'unlocked account access';
  }

  const timeString = new Date().toLocaleString('en-US', { timeZone: 'Asia/Ho_Chi_Minh' });

  const message = [
    `✅ <b>[VALO PARKING] RESTORATION NOTICE</b>`,
    ``,
    `Hello <b>${userName}</b>,`,
    `Your account on VALO Parking has had its <b>${actionText}</b>.`,
    ``,
    `📋 <b>Details:</b> ${reason || 'Restriction expired / Approved by Administrator'}`,
    `📅 <b>Time:</b> ${timeString}`,
    ``,
    `🚗 <i>You can now create new parking reservations and use VALO Parking services normally!</i>`,
  ].join('\n');

  try {
    await telegramClient.sendMessage(chatId, message, null, { parseMode: 'HTML' });
    console.log(`[BanNotify] Telegram unban message sent successfully to chatId ${chatId}`);
    return true;
  } catch (err) {
    console.error(`[BanNotify] Failed to send Telegram unban message to ${chatId}:`, err.message);
    return false;
  }
}

/**
 * Main coordinator: sends both Email and Telegram when unbanned or ban expires
 */
async function notifyUserUnban({
  userId,
  reason = 'Unlocked by administrator',
  unbanType = 'ADMIN_UNBLOCK_BOOKING',
}) {
  if (!userId) return { emailSent: false, telegramSent: false };

  try {
    const user = await User.findById(userId).select('email username profile role').lean();
    if (!user) {
      console.warn(`[BanNotify] User not found: ${userId}`);
      return { emailSent: false, telegramSent: false };
    }

    const userName = user.username || user.email?.split('@')[0] || 'Quý khách';
    const chatId = await module.exports.findUserTelegramChatId(userId);

    const [emailResult, telegramResult] = await Promise.allSettled([
      module.exports.sendUnbanEmail({
        toEmail: user.email,
        userName,
        reason,
        unbanType,
      }),
      chatId
        ? module.exports.sendUnbanTelegram({
            chatId,
            userName,
            reason,
            unbanType,
          })
        : Promise.resolve(false),
    ]);

    const emailSent = emailResult.status === 'fulfilled' && emailResult.value === true;
    const telegramSent = telegramResult.status === 'fulfilled' && telegramResult.value === true;

    if (!chatId) {
      console.log(`[BanNotify] User ${userId} has not connected Telegram account.`);
    }

    return { emailSent, telegramSent, chatId: chatId || null };
  } catch (err) {
    console.error('[BanNotify] Unexpected error in notifyUserUnban:', err.message);
    return { emailSent: false, telegramSent: false };
  }
}

module.exports = {
  createTransporter,
  findUserTelegramChatId,
  formatDurationText,
  sendBanEmail,
  sendBanTelegram,
  notifyUserBan,
  sendUnbanEmail,
  sendUnbanTelegram,
  notifyUserUnban,
};
