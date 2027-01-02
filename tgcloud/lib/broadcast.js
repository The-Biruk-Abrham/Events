// lib/broadcast.js
// Telegram Channel broadcast engine with length-limit handling and in-place updates.
// Respects limits: 1024 for media captions, 4096 for text messages.

import { formatChannelPost, safeEscape } from './formatters.js';
import {
  TELEGRAM_MEDIA_CAPTION_LIMIT,
  TELEGRAM_TEXT_MESSAGE_LIMIT,
  ADD_LINK_BUTTON_TO_CHANNEL_POST,
} from './config.js';
import { t } from './i18n.js';
import { resolveBotUsername } from './links.js';

/**
 * Builds the optional inline URL button(s) for a channel post:
 * - External link button (when addButton is true and link_url is present)
 * - Deep-link "🔔 Notify Me" button (when botUsername and event.id are present)
 * Returns undefined when no buttons apply.
 */
export function buildChannelLinkReplyMarkup(event, {
  addButton = ADD_LINK_BUTTON_TO_CHANNEL_POST,
  botUsername = '',
  lang = 'en',
} = {}) {
  const row = [];
  const linkUrl = (event?.linkUrl ?? event?.link_url ?? '').trim();
  if (addButton && linkUrl) {
    const kind = event?.linkKind ?? event?.link_kind ?? 'info';
    const validKind = ['join', 'register', 'apply', 'info'].includes(kind) ? kind : 'info';
    row.push({ text: t(`link.btn.${validKind}`, lang), url: linkUrl });
  }

  const cleanBot = String(botUsername || '').trim().replace(/^@/, '');
  const hasRemindableTime = Boolean(event?.startDatetime ?? event?.start_datetime ?? event?.deadlineDatetime ?? event?.deadline_datetime);
  if (cleanBot && event?.id && hasRemindableTime) {
    row.push({
      text: t('events.notify_me_btn', lang),
      url: `https://t.me/${cleanBot}?start=rem_${event.id}`,
    });
  }

  if (row.length === 0) return undefined;
  return { inline_keyboard: [row] };
}

/**
 * Prepares the broadcast message payload and handles caption/text splitting without truncation.
 * Pure logic function for direct unit-testing.
 */
export function prepareBroadcastPayload(event, useMarkdown = true, opts = {}) {
  const raw = event.raw_content || event.rawContent || {};
  const mediaType = raw.media_type || raw.mediaType || 'text';
  const fileIds = raw.file_ids || raw.fileIds || [];
  const isForwarded = Boolean(raw.is_forwarded);
  const isMedia = ['photo', 'video', 'document', 'animation'].includes(mediaType) && fileIds.length > 0;
  const replyMarkup = buildChannelLinkReplyMarkup(event, opts);

  const rawPostText = formatChannelPost(event);
  const postText = useMarkdown
    ? rawPostText
    : rawPostText.replace(/[\\*_[\]`]/g, '');

  if (isMedia) {
    if (postText.length <= TELEGRAM_MEDIA_CAPTION_LIMIT) {
      return {
        isMedia: true,
        mediaType,
        fileId: fileIds[0],
        fileIds,
        mediaCaption: postText,
        followUpText: null,
        replyMarkup,
      };
    }

    // Long caption case (> 1024 chars):
    // For forwarded messages: send media with empty caption or first line, and full text as reply.
    // For manual submissions: send media with short title header and full text as reply.
    let mediaCaption = '';
    if (isForwarded) {
      // First line if short, or empty caption
      const firstLine = postText.split('\n')[0].trim();
      mediaCaption = firstLine.length <= 200 ? firstLine : '';
    } else {
      const title = event.title || 'Upcoming Event';
      mediaCaption = useMarkdown ? `📢 *${safeEscape(title)}*` : `📢 ${title}`;
    }

    return {
      isMedia: true,
      mediaType,
      fileId: fileIds[0],
      fileIds,
      mediaCaption,
      followUpText: postText,
      replyMarkup,
    };
  }

  // Text-only message
  if (postText.length <= TELEGRAM_TEXT_MESSAGE_LIMIT) {
    return {
      isMedia: false,
      mediaType: 'text',
      fileId: null,
      mainText: postText,
      followUpText: null,
      replyMarkup,
    };
  }

  // Very long text (> 4096 chars): split into chunks
  const mainText = postText.slice(0, TELEGRAM_TEXT_MESSAGE_LIMIT);
  const followUpText = postText.slice(TELEGRAM_TEXT_MESSAGE_LIMIT, TELEGRAM_TEXT_MESSAGE_LIMIT * 2);
  return {
    isMedia: false,
    mediaType: 'text',
    fileId: null,
    mainText,
    followUpText,
    replyMarkup,
  };
}

/**
 * Broadcasts an approved event to the public Telegram channel.
 * Returns { channelMessageId, channelExtraMessageId }
 */
export async function broadcastEventToChannel({ api, event, channelId }) {
  if (!channelId) {
    throw new Error('Public channel ID (CHANNEL_ID) is not configured.');
  }

  const botUsername = await resolveBotUsername(api);

  async function sendWithMode(useMarkdown) {
    const payload = prepareBroadcastPayload(event, useMarkdown, { botUsername });
    const parseMode = useMarkdown ? 'Markdown' : undefined;

    if (payload.isMedia) {
      let sentMsg = null;
      const baseParams = {
        chat_id: channelId,
        caption: payload.mediaCaption || undefined,
        parse_mode: parseMode,
        reply_markup: payload.replyMarkup,
      };

      const fileIds = Array.isArray(payload.fileIds) ? payload.fileIds : [payload.fileId];
      const isAlbum = fileIds.length > 1 && ['photo', 'video'].includes(payload.mediaType);
      if (isAlbum) {
        const media = fileIds.slice(0, 10).map((fid, idx) => ({
          type: payload.mediaType,
          media: fid,
          ...(idx === 0 && payload.mediaCaption ? { caption: payload.mediaCaption, parse_mode: parseMode } : {}),
        }));
        const groupRes = await api.sendMediaGroup({ chat_id: channelId, media });
        sentMsg = Array.isArray(groupRes) ? groupRes[0] : groupRes;
      } else if (payload.mediaType === 'photo') {
        sentMsg = await api.sendPhoto({ ...baseParams, photo: payload.fileId });
      } else if (payload.mediaType === 'video') {
        sentMsg = await api.sendVideo({ ...baseParams, video: payload.fileId });
      } else if (payload.mediaType === 'document') {
        sentMsg = await api.sendDocument({ ...baseParams, document: payload.fileId });
      } else if (payload.mediaType === 'animation') {
        sentMsg = await api.sendAnimation({ ...baseParams, animation: payload.fileId });
      }

      if (!sentMsg) {
        throw new Error(`Unsupported media type: ${payload.mediaType}`);
      }

      let extraMsgId = null;
      if (payload.followUpText) {
        try {
          const extra = await api.sendMessage({
            chat_id: channelId,
            text: payload.followUpText,
            reply_to_message_id: sentMsg.message_id,
            parse_mode: parseMode,
            link_preview_options: { is_disabled: true },
            ...(isAlbum && payload.replyMarkup ? { reply_markup: payload.replyMarkup } : {}),
          });
          extraMsgId = extra.message_id;
        } catch (e) {
          console.warn('[broadcast] Failed to send reply follow-up message:', e);
        }
      } else if (isAlbum && payload.replyMarkup) {
        try {
          const extra = await api.sendMessage({
            chat_id: channelId,
            text: t('broadcast.album_actions', 'en'),
            reply_to_message_id: sentMsg.message_id,
            parse_mode: 'HTML',
            reply_markup: payload.replyMarkup,
          });
          extraMsgId = extra.message_id;
        } catch (e) {
          console.warn('[broadcast] Failed to send album action buttons reply:', e);
        }
      }

      return {
        channelMessageId: sentMsg.message_id,
        channelExtraMessageId: extraMsgId,
      };
    }

    // Text-only message
    const mainMsg = await api.sendMessage({
      chat_id: channelId,
      text: payload.mainText,
      parse_mode: parseMode,
      link_preview_options: { is_disabled: true },
      reply_markup: payload.replyMarkup,
    });

    let extraMsgId = null;
    if (payload.followUpText) {
      try {
        const extra = await api.sendMessage({
          chat_id: channelId,
          text: payload.followUpText,
          reply_to_message_id: mainMsg.message_id,
          parse_mode: parseMode,
          link_preview_options: { is_disabled: true },
        });
        extraMsgId = extra.message_id;
      } catch (e) {
        console.warn('[broadcast] Failed to send text follow-up message:', e);
      }
    }

    return {
      channelMessageId: mainMsg.message_id,
      channelExtraMessageId: extraMsgId,
    };
  }

  try {
    return await sendWithMode(true);
  } catch (err) {
    console.warn('[broadcast] Markdown broadcast failed, retrying with plain text:', err);
    return await sendWithMode(false);
  }
}

/**
 * Updates an already broadcasted event in the public channel in place.
 */
export async function updateChannelMessageInPlace({ api, event, channelId, messageId, extraMessageId = null }) {
  if (!channelId || !messageId) return false;

  const raw = event.raw_content || event.rawContent || {};
  const isMedia = ['photo', 'video', 'document', 'animation'].includes(raw.media_type) && (raw.file_ids || []).length > 0;
  const postText = formatChannelPost(event);
  const botUsername = await resolveBotUsername(api);
  const linkMarkup = buildChannelLinkReplyMarkup(event, { botUsername }) || { inline_keyboard: [] };

  try {
    if (isMedia) {
      if (postText.length <= TELEGRAM_MEDIA_CAPTION_LIMIT) {
        await api.editMessageCaption({
          chat_id: channelId,
          message_id: messageId,
          caption: postText,
          parse_mode: 'Markdown',
          reply_markup: linkMarkup,
        });
      } else {
        const isForwarded = Boolean(raw.is_forwarded);
        let shortCaption = '';
        if (isForwarded) {
          const firstLine = postText.split('\n')[0].trim();
          shortCaption = firstLine.length <= 200 ? firstLine : '';
        } else {
          const title = event.title || 'Upcoming Event';
          shortCaption = `📢 *${safeEscape(title)}*`;
        }

        await api.editMessageCaption({
          chat_id: channelId,
          message_id: messageId,
          caption: shortCaption || undefined,
          parse_mode: 'Markdown',
          reply_markup: linkMarkup,
        });
        if (extraMessageId) {
          await api.editMessageText({
            chat_id: channelId,
            message_id: extraMessageId,
            text: postText,
            parse_mode: 'Markdown',
            link_preview_options: { is_disabled: true },
          });
        }
      }
    } else {
      await api.editMessageText({
        chat_id: channelId,
        message_id: messageId,
        text: postText.slice(0, TELEGRAM_TEXT_MESSAGE_LIMIT),
        parse_mode: 'Markdown',
        link_preview_options: { is_disabled: true },
        reply_markup: linkMarkup,
      });
    }
    return true;
  } catch (err) {
    console.warn('[broadcast] editMessage in place failed:', err);
    return false;
  }
}

/**
 * Deletes broadcasted message(s) from the public channel.
 * Swallows errors if the message was already deleted or >48h old.
 */
export async function deleteChannelMessages({ api, channelId, messageId, extraMessageId = null }) {
  if (!channelId || !messageId) return false;
  let ok = false;
  try {
    await api.deleteMessage({ chat_id: channelId, message_id: Number(messageId) });
    ok = true;
  } catch (err) {
    console.warn('[broadcast] deleteMessage failed:', err);
  }
  if (extraMessageId) {
    try {
      await api.deleteMessage({ chat_id: channelId, message_id: Number(extraMessageId) });
    } catch (err) {
      console.warn('[broadcast] deleteMessage (extra) failed:', err);
    }
  }
  return ok;
}

