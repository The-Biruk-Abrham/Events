// lib/links.js
// Builds Telegram channel post URLs for public and private channels.

import { CHANNEL_ID, CHANNEL_USERNAME, BOT_USERNAME, isConfigured } from './config.js';

let cachedChannelUsername = undefined;
let cachedBotUsername = undefined;

/**
 * Resolves the bot's @username via api.getMe (cached per isolate) for channel deep-links.
 */
export async function resolveBotUsername(api, fallbackUsername = BOT_USERNAME) {
  if (cachedBotUsername) {
    return cachedBotUsername;
  }
  const cleanFallback = String(fallbackUsername || '').trim().replace(/^@/, '');
  if (cleanFallback && isConfigured(cleanFallback)) {
    cachedBotUsername = cleanFallback;
    return cachedBotUsername;
  }
  if (api && typeof api.getMe === 'function') {
    try {
      const me = await api.getMe();
      const username = me?.username ? String(me.username).trim().replace(/^@/, '') : '';
      if (username) {
        cachedBotUsername = username;
        return cachedBotUsername;
      }
    } catch (err) {
      // Do not cache transient getMe errors so the next call can retry
    }
  }
  return '';
}

/**
 * Resolves channel link options, auto-fetching the public @username via api.getChat
 * if CHANNEL_USERNAME is not set in config.js (cached per isolate).
 */
export async function resolveChannelLinkOpts(api, {
  channelUsername = CHANNEL_USERNAME,
  channelId = CHANNEL_ID,
} = {}) {
  const clean = String(channelUsername || '').trim().replace(/^@/, '');
  if (clean && isConfigured(clean)) {
    return { channelUsername: clean, channelId };
  }
  if (!isConfigured(channelId)) {
    return { channelUsername: '', channelId };
  }
  if (String(channelId).trim().startsWith('@')) {
    return { channelUsername: String(channelId).trim().slice(1), channelId };
  }
  if (cachedChannelUsername !== undefined) {
    return { channelUsername: cachedChannelUsername || '', channelId };
  }
  if (api && typeof api.getChat === 'function') {
    try {
      const chat = await api.getChat({ chat_id: channelId });
      cachedChannelUsername = chat?.username ? String(chat.username).trim() : null;
      return { channelUsername: cachedChannelUsername || '', channelId };
    } catch (err) {
      cachedChannelUsername = null;
    }
  }
  return { channelUsername: '', channelId };
}

export function resetChannelUsernameCache() {
  cachedChannelUsername = undefined;
}

export function resetBotUsernameCache() {
  cachedBotUsername = undefined;
}

/**
 * Builds a link to an event's post in the Telegram channel.
 * - Public channel (CHANNEL_USERNAME set): https://t.me/<username>/<channel_message_id>
 * - Private channel (no username, numeric CHANNEL_ID): https://t.me/c/<id without -100>/<channel_message_id>
 * - Returns null if channel_message_id is missing or channel is unconfigured.
 */
export function buildChannelPostUrl(event, {
  channelUsername = CHANNEL_USERNAME,
  channelId = CHANNEL_ID,
} = {}) {
  const msgId = event?.channelMessageId ?? event?.channel_message_id;
  if (!msgId || Number(msgId) <= 0) {
    return null;
  }

  const cleanUsername = String(channelUsername || '').trim().replace(/^@/, '');
  if (cleanUsername && isConfigured(cleanUsername)) {
    return `https://t.me/${cleanUsername}/${msgId}`;
  }

  if (!isConfigured(channelId)) {
    return null;
  }

  const idStr = String(channelId).trim();
  if (idStr.startsWith('@')) {
    return `https://t.me/${idStr.slice(1)}/${msgId}`;
  }

  const internalId = idStr.replace(/^-100/, '');
  if (/^\d+$/.test(internalId)) {
    return `https://t.me/c/${internalId}/${msgId}`;
  }

  return null;
}
