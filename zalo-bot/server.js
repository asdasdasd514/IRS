const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const { Zalo, ThreadType, LoginQRCallbackEventType } = require('zca-js');

const PORT = Number(process.env.PORT || process.env.ZALO_BOT_PORT || 3100);
const HOST = process.env.HOST || '0.0.0.0';
const BACKEND_WEBHOOK_URL = process.env.BACKEND_WEBHOOK_URL || 'http://127.0.0.1:8000/api/zalo/webhook/incoming';
const SESSIONS_DIR = path.join(__dirname, 'sessions');
if (!fs.existsSync(SESSIONS_DIR)) {
  fs.mkdirSync(SESSIONS_DIR, { recursive: true });
}

const app = express();
app.use(express.json({ limit: '30mb' }));

// Map accountId -> { account_id, status, display_name, avatar, uid, phone, error, qr_image, api, abortQr, updated_at }
const accounts = new Map();

function getImageDimensions(buf) {
  try {
    // PNG
    if (buf.length >= 24 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
      return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
    }
    // GIF
    if (buf.length >= 10 && buf.toString('ascii', 0, 3) === 'GIF') {
      return { width: buf.readUInt16LE(6), height: buf.readUInt16LE(8) };
    }
    // WEBP
    if (buf.length >= 30 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') {
      const chunk = buf.toString('ascii', 12, 16);
      if (chunk === 'VP8X') {
        return { width: 1 + buf.readUIntLE(24, 3), height: 1 + buf.readUIntLE(27, 3) };
      }
      if (chunk === 'VP8 ') {
        return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff };
      }
    }
    // JPEG
    if (buf.length >= 4 && buf[0] === 0xff && buf[1] === 0xd8) {
      let i = 2;
      while (i + 9 < buf.length) {
        if (buf[i] !== 0xff) { i++; continue; }
        const marker = buf[i + 1];
        if (marker >= 0xc0 && marker <= 0xc3) {
          return { width: buf.readUInt16BE(i + 7), height: buf.readUInt16BE(i + 5) };
        }
        const len = buf.readUInt16BE(i + 2);
        if (len < 2) break;
        i += 2 + len;
      }
    }
  } catch {}
  return { width: 800, height: 600 };
}

async function imageMetadataGetter(filePath) {
  const buf = fs.readFileSync(filePath);
  const { width, height } = getImageDimensions(buf);
  return { width, height, size: buf.length };
}

function normalizePhone(raw) {
  let digits = String(raw || '').replace(/[^\d]/g, '');
  if (!digits) return '';
  if (digits.startsWith('84') && digits.length >= 11) {
    digits = '0' + digits.slice(2);
  } else if (!digits.startsWith('0') && digits.length === 9) {
    digits = '0' + digits;
  }
  return digits;
}

function getSessionPath(accountId) {
  const safeId = String(accountId).replace(/[^a-zA-Z0-9_-]/g, '');
  return path.join(SESSIONS_DIR, `${safeId}.json`);
}

function saveCredentials(accountId, creds) {
  fs.writeFileSync(getSessionPath(accountId), JSON.stringify(creds, null, 2), 'utf-8');
}

function deleteCredentials(accountId) {
  const p = getSessionPath(accountId);
  if (fs.existsSync(p)) {
    fs.unlinkSync(p);
  }
}

function serializeAccount(acc) {
  return {
    account_id: acc.account_id,
    status: acc.status, // 'connected' | 'waiting_qr' | 'scanned' | 'qr_expired' | 'disconnected' | 'error'
    display_name: acc.display_name || '',
    avatar: acc.avatar || '',
    uid: acc.uid || '',
    phone: acc.phone || '',
    error: acc.error || '',
    qr_image: acc.qr_image || '',
    updated_at: acc.updated_at || new Date().toISOString(),
  };
}

async function hydrateAccountProfile(acc, api) {
  acc.api = api;
  acc.status = 'connected';
  acc.qr_image = '';
  acc.error = '';
  acc.updated_at = new Date().toISOString();
  try {
    const info = await api.fetchAccountInfo();
    const prof = info?.profile || info || {};
    acc.display_name = prof.displayName || prof.zaloName || acc.display_name || 'Zalo Account';
    acc.avatar = prof.avatar || acc.avatar || '';
    acc.uid = String(prof.userId || prof.uid || acc.uid || '');
    acc.phone = prof.phoneNumber || acc.phone || '';
  } catch (e) {
    // Profile fetch failure is non-fatal if api is usable
    acc.display_name = acc.display_name || 'Zalo Account';
  }
  try {
    const sessPath = getSessionPath(acc.account_id);
    if (fs.existsSync(sessPath)) {
      const existingCreds = JSON.parse(fs.readFileSync(sessPath, 'utf-8'));
      saveCredentials(acc.account_id, {
        ...existingCreds,
        display_name: acc.display_name || existingCreds.display_name || '',
        avatar: acc.avatar || existingCreds.avatar || '',
        uid: acc.uid || existingCreds.uid || '',
        phone: acc.phone || existingCreds.phone || '',
      });
    }
  } catch {}
  if (acc.uid) {
    for (const [otherId, otherAcc] of accounts.entries()) {
      if (otherId !== acc.account_id && String(otherAcc.uid || '') === acc.uid && otherAcc.status !== 'connected') {
        try { if (otherAcc.api?.listener) otherAcc.api.listener.stop(); } catch {}
        deleteCredentials(otherId);
        accounts.delete(otherId);
      }
    }
  }
  startAccountListener(acc, api);
}

function startAccountListener(acc, api) {
  if (!api || !api.listener || acc._listening) return;
  acc._listening = true;
  try {
    api.listener.on('message', async (msg) => {
      try {
        if (!msg || msg.type !== ThreadType.User) return;
        const threadId = String(msg.threadId || '');
        if (!threadId) return;
        const data = msg.data || {};
        const msgType = String(data.msgType || 'webchat');
        const rawContent = data.content;
        let text = '';
        let mediaUrl = '';
        let thumbUrl = '';

        if (typeof rawContent === 'string') {
          text = rawContent;
        } else if (rawContent && typeof rawContent === 'object') {
          text = String(rawContent.title || rawContent.description || '').trim();
          mediaUrl = String(rawContent.href || '');
          thumbUrl = String(rawContent.thumb || '');
          let parsedParams = null;
          if (rawContent.params && typeof rawContent.params === 'string') {
            try {
              parsedParams = JSON.parse(rawContent.params);
              mediaUrl = mediaUrl || String(parsedParams.hd || parsedParams.rawUrl || parsedParams.video_url || parsedParams.url || '');
              thumbUrl = thumbUrl || String(parsedParams.thumb || parsedParams.thumbUrl || '');
            } catch {}
          }
          if (msgType.includes('sticker')) {
            const stId = Number(rawContent.id || rawContent.stickerId || parsedParams?.id || parsedParams?.stickerId || 0);
            if (stId) {
              try {
                const details = await api.getStickersDetail(stId);
                const d0 = Array.isArray(details) ? details[0] : details;
                const stUrl = d0?.stickerWebpUrl || d0?.stickerUrl || '';
                if (stUrl) {
                  mediaUrl = stUrl;
                  thumbUrl = stUrl;
                }
              } catch (stErr) {
                console.warn('[ZaloBot] getStickersDetail error:', stErr?.message || stErr);
              }
            }
          }
          if (!text) {
            if (msgType.includes('sticker')) text = '[Sticker]';
            else if (msgType.includes('photo')) text = '[Hình ảnh]';
            else if (msgType.includes('video')) text = '[Video]';
            else if (msgType.includes('voice')) text = '[Tin nhắn thoại]';
            else text = '[Tệp đính kèm]';
          }
        }

        const webhookHeaders = { 'Content-Type': 'application/json' };
        if (process.env.ZALO_WEBHOOK_SECRET) {
          webhookHeaders['x-zalo-webhook-secret'] = process.env.ZALO_WEBHOOK_SECRET.trim();
        }
        await fetch(BACKEND_WEBHOOK_URL, {
          method: 'POST',
          headers: webhookHeaders,
          body: JSON.stringify({
            account_id: acc.account_id,
            account_uid: String(acc.uid || ''),
            account_name: acc.display_name || acc.account_id,
            thread_id: threadId,
            is_self: Boolean(msg.isSelf),
            msg_id: String(data.msgId || data.cliMsgId || ''),
            msg_type: msgType,
            sender_name: String(data.dName || ''),
            text,
            media_url: mediaUrl,
            thumb_url: thumbUrl,
            timestamp_ms: Number(data.ts || Date.now()),
            seen_meta: !msg.isSelf
              ? {
                  msgId: String(data.msgId || ''),
                  cliMsgId: String(data.cliMsgId || ''),
                  uidFrom: String(data.uidFrom || threadId),
                  idTo: String(data.idTo || acc.uid || ''),
                  msgType: String(data.msgType || 'webchat'),
                  st: Number(data.st || 0),
                  at: Number(data.at || 0),
                  cmd: Number(data.cmd || 0),
                  ts: data.ts || Date.now(),
                }
              : null,
            zalo_meta: {
              msgId: String(data.msgId || ''),
              cliMsgId: String(data.cliMsgId || ''),
              uidFrom: String(data.uidFrom || (msg.isSelf ? acc.uid : threadId) || ''),
              msgType: String(data.msgType || 'webchat'),
              propertyExt: data.propertyExt || {},
              ttl: Number(data.ttl || 0),
              ts: String(data.ts || Date.now()),
              content: data.content ?? text,
            },
            quote: data.quote
              ? {
                  msg_id: String(data.quote.globalMsgId || data.quote.msgId || ''),
                  sender_name: String(data.quote.fromD || ''),
                  text: String(data.quote.msg || ''),
                }
              : null,
          }),
        });
      } catch (err) {
        console.warn('[ZaloBot] Listener message forward error:', err?.message || err);
      }
    });

    api.listener.on('error', (err) => {
      const msg = err?.message || String(err || '');
      console.warn(`[ZaloBot] Listener error (${acc.account_id}):`, msg);
      if (/session|login|auth|expired|401|kicked|logout|banned/i.test(msg)) {
        acc.status = 'disconnected';
        acc.error = `Phiên Zalo đã bị đăng xuất hoặc hết hạn (${msg})`;
        acc.api = null;
        acc._listening = false;
        acc.updated_at = new Date().toISOString();
      }
    });

    api.listener.on('closed', () => {
      if (acc.status === 'connected') {
        acc.status = 'disconnected';
        acc.error = 'Kết nối lắng nghe Zalo đã bị đóng. Hãy bấm Kiểm tra hoặc Quét lại QR.';
        acc._listening = false;
        acc.updated_at = new Date().toISOString();
      }
    });

    api.listener.start({ retryOnError: true });
    console.log(`[ZaloBot] Listener started for ${acc.account_id}`);
  } catch (err) {
    acc._listening = false;
    console.warn(`[ZaloBot] Failed to start listener for ${acc.account_id}:`, err?.message || err);
  }
}

async function restoreSavedSessions() {
  const files = fs.readdirSync(SESSIONS_DIR).filter((f) => f.endsWith('.json'));
  for (const file of files) {
    const accountId = file.replace(/\.json$/, '');
    try {
      const creds = JSON.parse(fs.readFileSync(path.join(SESSIONS_DIR, file), 'utf-8'));
      const acc = {
        account_id: accountId,
        status: 'connecting',
        display_name: creds.display_name || accountId,
        avatar: creds.avatar || '',
        uid: creds.uid || '',
        phone: creds.phone || '',
        error: '',
        qr_image: '',
        api: null,
        abortQr: null,
        updated_at: new Date().toISOString(),
      };
      accounts.set(accountId, acc);

      const zalo = new Zalo({ logging: false, selfListen: true, imageMetadataGetter });
      const api = await zalo.login({
        imei: creds.imei,
        cookie: creds.cookie,
        userAgent: creds.userAgent,
        language: creds.language || 'vi',
      });
      await hydrateAccountProfile(acc, api);
      console.log(`[ZaloBot] Restored session: ${accountId} (${acc.display_name})`);
    } catch (err) {
      const acc = accounts.get(accountId) || { account_id: accountId };
      acc.status = 'error';
      acc.error = `Phiên đăng nhập đã hết hạn, vui lòng quét lại mã QR (${err?.message || err})`;
      acc.api = null;
      acc.updated_at = new Date().toISOString();
      accounts.set(accountId, acc);
      console.warn(`[ZaloBot] Failed to restore ${accountId}:`, err?.message || err);
    }
  }
}

app.get('/health', (req, res) => {
  res.json({ ok: true, accounts: accounts.size });
});

app.get('/accounts', (req, res) => {
  const list = Array.from(accounts.values()).map(serializeAccount);
  res.json({ success: true, accounts: list });
});

app.post('/accounts/login-qr', async (req, res) => {
  const accountId = (req.body?.account_id || `zalo_${crypto.randomBytes(3).toString('hex')}`).trim();
  const prev = accounts.get(accountId);
  if (prev?.abortQr) {
    try { prev.abortQr(); } catch {}
  }
  if (prev?.api?.listener) {
    try { prev.api.listener.stop(); } catch {}
  }

  const acc = {
    account_id: accountId,
    status: 'waiting_qr',
    display_name: prev?.display_name || '',
    avatar: prev?.avatar || '',
    uid: prev?.uid || '',
    phone: prev?.phone || '',
    error: '',
    qr_image: '',
    api: null,
    abortQr: null,
    updated_at: new Date().toISOString(),
  };
  accounts.set(accountId, acc);

  let responded = false;
  let qrResolve;
  const qrPromise = new Promise((resolve) => { qrResolve = resolve; });
  const timeout = setTimeout(() => {
    if (!responded) {
      responded = true;
      try { acc.abortQr?.(); } catch {}
      acc.status = 'qr_expired';
      acc.updated_at = new Date().toISOString();
      qrResolve({ ok: false, error: 'Hết thời gian chờ sinh mã QR từ Zalo.' });
    }
  }, 15000);

  const zalo = new Zalo({ logging: false, selfListen: true, imageMetadataGetter });
  zalo.loginQR({ language: 'vi' }, (event) => {
    if (event?.actions?.abort) {
      acc.abortQr = event.actions.abort;
    }
    if (event.type === LoginQRCallbackEventType.QRCodeGenerated) {
      const rawImg = event.data?.image || '';
      const dataUrl = rawImg.startsWith('data:image') ? rawImg : `data:image/png;base64,${rawImg}`;
      acc.status = 'waiting_qr';
      acc.qr_image = dataUrl;
      acc.error = '';
      acc.updated_at = new Date().toISOString();
      if (!responded) {
        responded = true;
        clearTimeout(timeout);
        qrResolve({ ok: true, qr_image: dataUrl });
      }
    } else if (event.type === LoginQRCallbackEventType.QRCodeScanned) {
      acc.status = 'scanned';
      acc.display_name = event.data?.display_name || acc.display_name;
      acc.avatar = event.data?.avatar || acc.avatar;
      acc.updated_at = new Date().toISOString();
    } else if (event.type === LoginQRCallbackEventType.QRCodeExpired) {
      acc.status = 'qr_expired';
      acc.error = 'Mã QR đã hết hạn. Vui lòng bấm lấy mã QR mới.';
      acc.updated_at = new Date().toISOString();
    } else if (event.type === LoginQRCallbackEventType.QRCodeDeclined) {
      acc.status = 'disconnected';
      acc.error = 'Bạn đã từ chối đăng nhập trên điện thoại.';
      acc.updated_at = new Date().toISOString();
    } else if (event.type === LoginQRCallbackEventType.GotLoginInfo) {
      if (event.data) {
        saveCredentials(accountId, {
          imei: event.data.imei,
          cookie: event.data.cookie,
          userAgent: event.data.userAgent,
          language: 'vi',
        });
      }
    }
  }).then(async (api) => {
    acc.abortQr = null;
    await hydrateAccountProfile(acc, api);
    console.log(`[ZaloBot] QR login success: ${accountId} (${acc.display_name})`);
  }).catch((err) => {
    acc.abortQr = null;
    if (acc.status !== 'connected') {
      acc.status = 'error';
      acc.error = err?.message || 'Đăng nhập QR thất bại hoặc bị hủy.';
      acc.updated_at = new Date().toISOString();
    }
    if (!responded) {
      responded = true;
      clearTimeout(timeout);
      qrResolve({ ok: false, error: acc.error });
    }
  });

  const result = await qrPromise;
  if (result.ok) {
    return res.json({ success: true, account: serializeAccount(acc) });
  }
  return res.status(500).json({ success: false, detail: result.error });
});

app.post('/accounts/:accountId/logout', (req, res) => {
  const { accountId } = req.params;
  const acc = accounts.get(accountId);
  if (acc?.abortQr) {
    try { acc.abortQr(); } catch {}
  }
  if (acc?.api?.listener) {
    try { acc.api.listener.stop(); } catch {}
  }
  deleteCredentials(accountId);
  accounts.delete(accountId);
  res.json({ success: true, message: 'Đã đăng xuất tài khoản Zalo.' });
});

app.post('/accounts/:accountId/check-status', async (req, res) => {
  const { accountId } = req.params;
  const acc = accounts.get(accountId);
  if (!acc) {
    return res.status(404).json({ success: false, detail: 'Không tìm thấy tài khoản Zalo.' });
  }
  if (!acc.api || acc.status !== 'connected') {
    return res.json({
      success: true,
      alive: false,
      account: serializeAccount(acc),
      detail: acc.error || 'Tài khoản đang mất kết nối hoặc chưa đăng nhập.',
    });
  }
  try {
    const info = await acc.api.fetchAccountInfo();
    const prof = info?.profile || info || {};
    if (prof.displayName || prof.zaloName) {
      acc.display_name = prof.displayName || prof.zaloName;
    }
    if (prof.avatar) acc.avatar = prof.avatar;
    if (prof.userId || prof.uid) acc.uid = String(prof.userId || prof.uid);
    acc.status = 'connected';
    acc.error = '';
    acc.updated_at = new Date().toISOString();
    return res.json({
      success: true,
      alive: true,
      account: serializeAccount(acc),
      detail: 'Phiên Zalo vẫn đang hoạt động bình thường.',
    });
  } catch (err) {
    const errMsg = err?.message || String(err);
    acc.status = 'disconnected';
    acc.error = `Phiên Zalo đã hết hạn hoặc bị đăng xuất (${errMsg})`;
    acc.api = null;
    acc._listening = false;
    acc.updated_at = new Date().toISOString();
    return res.json({
      success: true,
      alive: false,
      account: serializeAccount(acc),
      detail: acc.error,
    });
  }
});

function isUserNotFoundError(msg) {
  return /không tìm thấy|not found|không tồn tại|chưa đăng ký|không cho phép tìm kiếm|user not found|account not found/i.test(
    String(msg || '')
  );
}

app.post('/find-user', async (req, res) => {
  const { account_id, phone } = req.body || {};
  let acc = account_id ? accounts.get(account_id) : null;
  if (!acc || acc.status !== 'connected' || !acc.api) {
    acc = Array.from(accounts.values()).find((a) => a.status === 'connected' && a.api) || null;
  }
  if (!acc) {
    return res.status(400).json({
      success: false,
      detail: 'Không có nick Zalo nào đang kết nối để tìm kiếm.',
    });
  }
  const normPhone = normalizePhone(phone);
  if (!normPhone || normPhone.length < 9) {
    return res.status(400).json({
      success: false,
      detail: 'Số điện thoại không hợp lệ (cần ít nhất 9 chữ số).',
    });
  }
  try {
    const user = await acc.api.findUser(normPhone);
    if (!user || !user.uid) {
      return res.json({
        success: true,
        found: false,
        account_id: acc.account_id,
        account_name: acc.display_name || acc.account_id,
        phone: normPhone,
      });
    }
    return res.json({
      success: true,
      found: true,
      account_id: acc.account_id,
      account_name: acc.display_name || acc.account_id,
      phone: normPhone,
      user: {
        uid: String(user.uid),
        display_name: user.display_name || user.zalo_name || user.username || normPhone,
        avatar: user.avatar || '',
        phone: normPhone,
      },
    });
  } catch (err) {
    const errMsg = err?.message || String(err);
    if (isUserNotFoundError(errMsg)) {
      return res.json({
        success: true,
        found: false,
        account_id: acc.account_id,
        account_name: acc.display_name || acc.account_id,
        phone: normPhone,
      });
    }
    return res.status(400).json({
      success: false,
      detail: errMsg,
    });
  }
});

app.post('/send', async (req, res) => {
  const { account_id, phone, recipient_uid, message, file_base64, file_name, sticker, quote } = req.body || {};
  const acc = accounts.get(account_id);
  if (!acc || acc.status !== 'connected' || !acc.api) {
    return res.status(400).json({
      success: false,
      error_code: 'ACCOUNT_NOT_READY',
      detail: 'Tài khoản Zalo chưa kết nối hoặc đã mất phiên.',
    });
  }

  let targetUid = recipient_uid ? String(recipient_uid) : '';
  let resolvedPhone = normalizePhone(phone);
  let resolvedName = '';
  let resolvedAvatar = '';
  let resolvedIsFriend = true;

  if (!targetUid) {
    if (!resolvedPhone || resolvedPhone.length < 9) {
      return res.status(400).json({
        success: false,
        error_code: 'INVALID_PHONE',
        detail: 'Số điện thoại không hợp lệ.',
      });
    }
    try {
      const user = await acc.api.findUser(resolvedPhone);
      if (!user || !user.uid) {
        return res.status(404).json({
          success: false,
          error_code: 'USER_NOT_FOUND',
          detail: `Không tìm thấy tài khoản Zalo cho SĐT ${resolvedPhone}.`,
        });
      }
      targetUid = String(user.uid);
      resolvedName = user.display_name || user.zalo_name || '';
      resolvedAvatar = user.avatar || '';
      resolvedIsFriend = user.isFr === 1;
    } catch (err) {
      const errMsg = err?.message || String(err);
      if (isUserNotFoundError(errMsg)) {
        return res.status(404).json({
          success: false,
          error_code: 'USER_NOT_FOUND',
          detail: `Không tìm thấy tài khoản Zalo cho SĐT ${resolvedPhone}.`,
        });
      }
      return res.status(400).json({
        success: false,
        error_code: 'FIND_USER_FAILED',
        detail: errMsg,
      });
    }
  }

  let tmpPath = '';
  try {
    if (sticker && sticker.id) {
      const stRes = await acc.api.sendSticker(
        { id: Number(sticker.id), cateId: Number(sticker.cateId || 0), type: Number(sticker.type || 0) },
        targetUid,
        ThreadType.User
      );
      return res.json({
        success: true,
        account_id,
        phone: resolvedPhone,
        recipient_uid: targetUid,
        recipient_name: resolvedName,
        recipient_avatar: resolvedAvatar,
        is_friend: resolvedIsFriend,
        message_id: stRes?.msgId ? String(stRes.msgId) : null,
      });
    }

    let sendRes;
    const validQuote = quote && quote.msgId && quote.cliMsgId ? quote : undefined;
    if (file_base64 && file_name) {
      const cleanName = path.basename(String(file_name)).replace(/[^a-zA-Z0-9._-]/g, '_');
      tmpPath = path.join(os.tmpdir(), `zalo_${Date.now()}_${cleanName}`);
      fs.writeFileSync(tmpPath, Buffer.from(String(file_base64), 'base64'));
      const attachPayload = { msg: String(message || ''), attachments: [tmpPath] };
      if (validQuote) attachPayload.quote = validQuote;
      sendRes = await acc.api.sendMessage(
        attachPayload,
        targetUid,
        ThreadType.User
      );
    } else if (validQuote) {
      sendRes = await acc.api.sendMessage(
        { msg: String(message || ''), quote: validQuote },
        targetUid,
        ThreadType.User
      );
    } else {
      sendRes = await acc.api.sendMessage(String(message || ''), targetUid, ThreadType.User);
    }
    const sentMsgId = sendRes?.message?.msgId || sendRes?.attachment?.[0]?.msgId || null;
    return res.json({
      success: true,
      account_id,
      phone: resolvedPhone,
      recipient_uid: targetUid,
      recipient_name: resolvedName,
      recipient_avatar: resolvedAvatar,
      is_friend: resolvedIsFriend,
      message_id: sentMsgId ? String(sentMsgId) : null,
    });
  } catch (err) {
    const errMsg = err?.message || String(err);
    const lower = errMsg.toLowerCase();
    // Nếu lỗi phiên đăng nhập -> cập nhật trạng thái để backend failover sang nick khác
    if (lower.includes('cookie') || lower.includes('login') || lower.includes('session') || lower.includes('unauthorized')) {
      acc.status = 'error';
      acc.error = `Phiên đăng nhập hết hạn: ${errMsg}`;
      acc.api = null;
      acc.updated_at = new Date().toISOString();
    }
    return res.status(400).json({
      success: false,
      error_code: 'SEND_FAILED',
      detail: errMsg,
    });
  } finally {
    if (tmpPath && fs.existsSync(tmpPath)) {
      try { fs.unlinkSync(tmpPath); } catch {}
    }
  }
});

app.post('/seen', async (req, res) => {
  const { account_id, messages } = req.body || {};
  const acc = accounts.get(account_id);
  if (!acc || acc.status !== 'connected' || !acc.api) {
    return res.status(400).json({ success: false, detail: 'Tài khoản Zalo chưa kết nối.' });
  }
  const list = Array.isArray(messages) ? messages.filter((m) => m && m.msgId) : [];
  if (list.length === 0) {
    return res.json({ success: true, count: 0 });
  }
  try {
    await acc.api.sendSeenEvent(list, ThreadType.User);
    return res.json({ success: true, count: list.length });
  } catch (err) {
    return res.status(400).json({ success: false, detail: err?.message || String(err) });
  }
});

app.post('/undo', async (req, res) => {
  const { account_id, thread_id, msg_id, cli_msg_id } = req.body || {};
  const acc = accounts.get(account_id);
  if (!acc || acc.status !== 'connected' || !acc.api) {
    return res.status(400).json({ success: false, detail: 'Tài khoản Zalo chưa kết nối.' });
  }
  if (!thread_id || !msg_id || !cli_msg_id) {
    return res.status(400).json({ success: false, detail: 'Thiếu thông tin msgId/cliMsgId để thu hồi.' });
  }
  try {
    await acc.api.undo(
      { msgId: String(msg_id), cliMsgId: String(cli_msg_id) },
      String(thread_id),
      ThreadType.User
    );
    return res.json({ success: true });
  } catch (err) {
    return res.status(400).json({ success: false, detail: err?.message || String(err) });
  }
});

app.post('/friends/alias', async (req, res) => {
  const { account_id, friend_id, alias } = req.body || {};
  const acc = accounts.get(account_id);
  if (!acc || acc.status !== 'connected' || !acc.api) {
    return res.status(400).json({ success: false, detail: 'Tài khoản Zalo chưa kết nối.' });
  }
  if (!friend_id || !alias) {
    return res.status(400).json({ success: false, detail: 'Thiếu friend_id hoặc tên mới.' });
  }
  try {
    if (typeof acc.api.changeFriendAlias === 'function') {
      await acc.api.changeFriendAlias(String(alias).trim(), String(friend_id));
      return res.json({ success: true });
    }
    return res.status(400).json({ success: false, detail: 'Phiên bản zca-js không hỗ trợ đổi tên gợi nhớ.' });
  } catch (err) {
    return res.status(400).json({ success: false, detail: err?.message || String(err) });
  }
});

app.get('/stickers', async (req, res) => {
  const accountId = String(req.query.account_id || '');
  const keyword = String(req.query.keyword || 'chào').trim() || 'chào';
  let acc = accountId ? accounts.get(accountId) : null;
  if (!acc || acc.status !== 'connected' || !acc.api) {
    acc = Array.from(accounts.values()).find((a) => a.status === 'connected' && a.api) || null;
  }
  if (!acc || !acc.api) {
    return res.status(400).json({ success: false, detail: 'Chưa có tài khoản Zalo nào kết nối.' });
  }
  try {
    const ids = await acc.api.getStickers(keyword);
    const sliceIds = (Array.isArray(ids) ? ids : []).slice(0, 16);
    if (sliceIds.length === 0) {
      return res.json({ success: true, stickers: [] });
    }
    const details = await acc.api.getStickersDetail(sliceIds);
    const list = (Array.isArray(details) ? details : [details]).filter(Boolean).map((s) => ({
      id: s.id,
      cateId: s.cateId,
      type: s.type,
      url: s.stickerWebpUrl || s.stickerUrl || '',
    }));
    return res.json({ success: true, stickers: list });
  } catch (err) {
    return res.status(400).json({ success: false, detail: err?.message || 'Không tải được sticker.' });
  }
});

app.listen(PORT, HOST, async () => {
  console.log(`[ZaloBot] Service listening on http://${HOST}:${PORT}`);
  await restoreSavedSessions();
});
