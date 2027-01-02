// Telegram Serverless Configuration for Addis Ababa Science and Technology University (AASTU) Events Hub
// Replace these placeholders with your actual Telegram IDs before production deployment.
// Tip: Use /whoami in DM to get your user ID, and /chatid in your group/channel to get their chat IDs.

export const OWNER_ID = 8137095123; // PLACEHOLDER: Replace with numeric Telegram User ID of the bot owner (e.g. 123456789)
export const ADMIN_GROUP_ID = -1003927460883; // PLACEHOLDER: Replace with numeric Chat ID of the Admin Review Group (e.g. -1001234567890)
export const CHANNEL_ID = -1004211514766; // PLACEHOLDER: Replace with channel username (e.g. '@aastu_events') or channel ID (e.g. -1009876543210)
// Public Telegram channel username WITHOUT '@' (leave as '' if the channel is private).
// Used by lib/links.js to build "Read more" links to channel posts.
export const CHANNEL_USERNAME = '';
// Optional bot username WITHOUT '@' as a fallback when api.getMe() is unavailable.
export const BOT_USERNAME = '';

// Attach an inline URL button (e.g. "🔗 Join online", "📝 Register") to channel posts when link_url is set.
export const ADD_LINK_BUTTON_TO_CHANNEL_POST = true;

/**
 * Checks if a config value is set and not a placeholder or default zero/empty.
 */
export function isConfigured(value) {
  if (value === undefined || value === null || value === false) return false;
  if (value === 0 || value === '0' || value === '') return false;
  if (typeof value === 'string') {
    const s = value.trim().toLowerCase();
    if (s === '@channel_placeholder' || s.includes('placeholder')) return false;
  }
  return true;
}

export const UNIVERSITY_NAME = 'Addis Ababa Science and Technology University (AASTU)';
export const BOT_NAME = 'AASTU Events Hub';

// Session duration: 1 hour of inactivity
export const SESSION_TTL_SECONDS = 3600;

// Maximum allowed length for custom club and custom category
export const MAX_CUSTOM_NAME_LENGTH = 50;

// Telegram limits
export const TELEGRAM_MEDIA_CAPTION_LIMIT = 1024;
export const TELEGRAM_TEXT_MESSAGE_LIMIT = 4096;

