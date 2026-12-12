/*
 * Payloads de webhook de la documentación oficial de Meta (SOLO pruebas), con los marcadores
 * `<...>` sustituidos por valores de ejemplo. Estructura y nombres de campo tal cual:
 *  - Instagram: https://developers.facebook.com/documentation/instagram-platform/webhooks/examples
 *    (message, attachments, is_echo, reply_to.story, reaction, postback, quick_reply, is_deleted)
 *    y …/business-messaging/instagram-messaging/features/story-mention (story_mention).
 *  - Messenger: https://developers.facebook.com/documentation/business-messaging/messenger-platform/webhooks
 *    (webhook-events: messages, message-echoes, message-reactions, messaging_postbacks).
 */

export const IG_ACCOUNT = '17841400000000001'
export const IGSID = '1234567890123456'
export const PAGE_ID = '104000000000001'
export const PSID = '7000000000000001'
export const OUR_APP_ID = '1517776481860111'

const igEntry = (messaging: unknown[], account = IG_ACCOUNT) => ({
  object: 'instagram',
  entry: [{ id: account, time: 1762902671, messaging }],
})
const pageEntry = (messaging: unknown[], page = PAGE_ID) => ({
  object: 'page',
  entry: [{ id: page, time: 1458692752478, messaging }],
})

const igFrom = (ts = 1762902671000) => ({
  sender: { id: IGSID },
  recipient: { id: IG_ACCOUNT },
  timestamp: ts,
})

export const ig = {
  text: (
    text = 'Hola, ¿tienen apartamentos en Laureles?',
    mid = 'aWdfZAG1faXRlbToxOklHTWVzc2FnZAUlEOjE3ODQx',
    ts?: number,
  ) => igEntry([{ ...igFrom(ts), message: { mid, text } }]),
  image: (mid = 'aWdfZAG1faXRlbToxOklHTWVzc2FnZAUlEOjE3ODQyaW1n') =>
    igEntry([
      {
        ...igFrom(),
        message: {
          mid,
          attachments: [
            {
              type: 'image',
              payload: {
                url: 'https://lookaside.fbsbx.com/ig_messaging_cdn/?asset_id=1&signature=x',
              },
            },
          ],
        },
      },
    ]),
  audio: (mid = 'aWdfZAG1faXRlbToxOklHTWVzc2FnZAUlEOjE3ODQyYXVk') =>
    igEntry([
      {
        ...igFrom(),
        message: {
          mid,
          attachments: [
            {
              type: 'audio',
              payload: {
                url: 'https://lookaside.fbsbx.com/ig_messaging_cdn/?asset_id=2&signature=y',
              },
            },
          ],
        },
      },
    ]),
  /** Echo: enviado POR la cuenta (sender = cuenta, recipient = cliente). Sin `app_id` = app de Instagram. */
  echo: (text: string, mid = 'aWdfZAG1faXRlbToxOklHTWVzc2FnZAUlEOjE3ODQyZWNobw', appId?: string) =>
    igEntry([
      {
        sender: { id: IG_ACCOUNT },
        recipient: { id: IGSID },
        timestamp: 1762902672000,
        message: { mid, text, is_echo: true, ...(appId ? { app_id: Number(appId) } : {}) },
      },
    ]),
  storyReply: (text = '¡Qué bonito! ¿Cuánto cuesta?') =>
    igEntry([
      {
        ...igFrom(),
        message: {
          mid: 'aWdfZAG1faXRlbToxOklHTWVzc2FnZAUlEOjE3ODQyc3Rvcnk',
          text,
          reply_to: {
            story: {
              url: 'https://lookaside.fbsbx.com/ig_messaging_cdn/?asset_id=3',
              id: '17900000000000001',
            },
          },
        },
      },
    ]),
  storyMention: () =>
    igEntry([
      {
        ...igFrom(),
        message: {
          mid: 'aWdfZAG1faXRlbToxOklHTWVzc2FnZAUlEOjE3ODQybWVudA',
          attachments: [
            {
              type: 'story_mention',
              payload: { url: 'https://lookaside.fbsbx.com/ig_messaging_cdn/?asset_id=4' },
            },
          ],
        },
      },
    ]),
  reaction: (action: 'react' | 'unreact' = 'react') =>
    igEntry([
      {
        ...igFrom(),
        reaction:
          action === 'react'
            ? {
                mid: 'aWdfZAG1faXRlbToxOklHTWVzc2FnZAUlEOjE3ODQx',
                action: 'react',
                reaction: 'love',
                emoji: '❤️',
              }
            : { mid: 'aWdfZAG1faXRlbToxOklHTWVzc2FnZAUlEOjE3ODQx', action: 'unreact' },
      },
    ]),
  postback: () =>
    igEntry([
      {
        ...igFrom(),
        postback: {
          mid: 'aWdfZAG1faXRlbToxOklHTWVzc2FnZAUlEOjE3ODQycG9zdA',
          title: 'Ver apartamentos',
          payload: 'VER_APARTAMENTOS',
        },
      },
    ]),
  quickReply: () =>
    igEntry([
      {
        ...igFrom(),
        message: {
          quick_reply: { payload: 'ARRIENDO' },
          mid: 'aWdfZAG1faXRlbToxOklHTWVzc2FnZAUlEOjE3ODQycXVpY2s',
          text: 'Arriendo',
        },
      },
    ]),
  deleted: () =>
    igEntry([
      {
        ...igFrom(),
        message: { mid: 'aWdfZAG1faXRlbToxOklHTWVzc2FnZAUlEOjE3ODQx', is_deleted: true },
      },
    ]),
  read: () =>
    igEntry([{ ...igFrom(), read: { mid: 'aWdfZAG1faXRlbToxOklHTWVzc2FnZAUlEOjE3ODQx' } }]),
}

const pageFrom = (ts = 1458692752478) => ({
  sender: { id: PSID },
  recipient: { id: PAGE_ID },
  timestamp: ts,
})

export const messenger = {
  text: (text = 'hello, world!', mid = 'mid.1457764197618:41d102a3e1ae206a38') =>
    pageEntry([{ ...pageFrom(), message: { mid, text } }]),
  quickReply: () =>
    pageEntry([
      {
        ...pageFrom(),
        message: {
          mid: 'mid.1457764197618:41d102a3e1ae206a39',
          text: 'Compra',
          quick_reply: { payload: '<DEVELOPER_DEFINED_PAYLOAD>' },
        },
      },
    ]),
  image: () =>
    pageEntry([
      {
        ...pageFrom(),
        message: {
          mid: 'mid.$cAAJdkrCd2ORnva8ErFhjGm0X_Q_c',
          attachments: [
            {
              type: 'image',
              payload: { url: 'https://scontent.xx.fbcdn.net/v/t1.15752-9/imagen.jpg' },
            },
          ],
        },
      },
    ]),
  /** Echo de NUESTRA app (asistente): trae `app_id`. */
  echoOwnApp: (text = 'hello, world!') =>
    pageEntry([
      {
        sender: { id: PAGE_ID },
        recipient: { id: PSID },
        timestamp: 1458692752478,
        message: {
          is_echo: true,
          app_id: Number(OUR_APP_ID),
          metadata: '<DEVELOPER_DEFINED_METADATA_STRING>',
          mid: 'mid.1457764197618:41d102a3e1ae206a38',
          text,
        },
      },
    ]),
  /** Echo desde la bandeja de la página (Meta Business Suite): `app_id` 26390203743090. */
  echoInbox: (text = 'Hola, soy Carolina del equipo, te llamo en 5 minutos') =>
    pageEntry([
      {
        sender: { id: PAGE_ID },
        recipient: { id: PSID },
        timestamp: 1458692753478,
        message: {
          is_echo: true,
          app_id: 26390203743090,
          mid: 'mid.1457764197618:41d102a3e1ae206a40',
          text,
        },
      },
    ]),
  postback: () =>
    pageEntry([
      {
        ...pageFrom(),
        postback: {
          mid: 'm_MESSAGE-ID',
          title: 'TITLE-FOR-THE-CTA',
          payload: 'USER-DEFINED-PAYLOAD',
          referral: {
            ref: 'USER-DEFINED-REFERRAL-PARAM',
            source: 'SHORT-URL',
            type: 'OPEN_THREAD',
          },
        },
      },
    ]),
  reaction: () =>
    pageEntry([
      {
        ...pageFrom(),
        reaction: {
          reaction: 'love',
          emoji: '\u{2764}\u{FE0F}',
          action: 'react',
          mid: 'mid.1457764197618:41d102a3e1ae206a38',
        },
      },
    ]),
}
