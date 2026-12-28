import { useState, useEffect, useCallback, useRef } from 'react';
import { createPortal } from 'react-dom';
import {
  MessageCircle,
  QrCode,
  RefreshCw,
  Plus,
  Trash2,
  Check,
  CheckCircle2,
  AlertTriangle,
  Clock,
  Save,
  ShieldAlert,
  RotateCcw,
  X,
  Settings2,
  History,
  Search,
  Inbox,
  Send,
  Paperclip,
  Smile,
  Download,
  FileText,
  Zap,
  Image as ImageIcon,
  Reply,
  ArrowLeft,
  Pencil,
} from 'lucide-react';
import { zaloApi } from '../../../services/api';
import { formatDateTime } from '../../../utils/formatters';
import { MobileAccordionList } from '../../../components/MobileAccordionList/MobileAccordionList';
import { useAppStore } from '../../../store/useAppStore';

export function AdminZaloBotPage() {
  const setZaloUnreadCount = useAppStore((state) => state.setZaloUnreadCount);
  const [loading, setLoading] = useState(true);
  const [isRenamingThread, setIsRenamingThread] = useState(false);
  const [renameValue, setRenameValue] = useState('');
  const [savingRename, setSavingRename] = useState(false);
  const [activeTab, setActiveTab] = useState<'config' | 'history' | 'inbox'>('config');
  const [overview, setOverview] = useState<any>(null);
  const [logs, setLogs] = useState<any[]>([]);
  const [templates, setTemplates] = useState<string[]>([]);
  const [delayMin, setDelayMin] = useState(25);
  const [delayMax, setDelayMax] = useState(55);
  const [hourlyLimit, setHourlyLimit] = useState(12);
  const [dailyLimit, setDailyLimit] = useState(40);
  const [savingConfig, setSavingConfig] = useState(false);

  // Quick replies state
  const [faqs, setFaqs] = useState<Array<{
    id: string;
    shortcut: string;
    title: string;
    keywords: string;
    answer: string;
    auto_reply: boolean;
    image_url?: string;
    image_public_id?: string;
    image_data?: string;
    image_name?: string;
  }>>([]);
  const [uploadingFaqIds, setUploadingFaqIds] = useState<Record<string, boolean>>({});
  const [faqUploadErrors, setFaqUploadErrors] = useState<Record<string, string>>({});
  const savedFaqPublicIdsRef = useRef<Set<string>>(new Set());
  const [showQuickReplies, setShowQuickReplies] = useState(false);
  const [quickReplyIndex, setQuickReplyIndex] = useState(0);
  const [selectedFaqIdx, setSelectedFaqIdx] = useState(0);
  const [confirmDeleteFaq, setConfirmDeleteFaq] = useState(false);

  // QR Modal state
  const [qrModal, setQrModal] = useState<{ accountId: string; qrImage: string; status: string } | null>(null);
  const [qrLoading, setQrLoading] = useState(false);

  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [statusToast, setStatusToast] = useState<{ type: 'amber' | 'red'; title: string; text: string } | null>(null);
  const lastStatusWarnRef = useRef<string>('');

  // History filters
  const [logSearch, setLogSearch] = useState('');
  const [logStatus, setLogStatus] = useState<'all' | 'sent' | 'failed'>('all');
  const [logAccount, setLogAccount] = useState('all');
  const [logDate, setLogDate] = useState('');

  // Inbox state
  const [threads, setThreads] = useState<any[]>([]);
  const [inboxSearch, setInboxSearch] = useState('');
  const [inboxAccountFilter, setInboxAccountFilter] = useState<string>('all');
  const [selectedThread, setSelectedThread] = useState<{ account_id: string; thread_id: string } | null>(null);
  const [threadMessages, setThreadMessages] = useState<any[]>([]);
  const [replyText, setReplyText] = useState('');
  const [sendingReply, setSendingReply] = useState(false);
  const [showStickers, setShowStickers] = useState(false);
  const [stickerKeyword, setStickerKeyword] = useState('');
  const [stickers, setStickers] = useState<Array<{ id: number; cateId: number; type: number; url: string }>>([]);
  const [loadingStickers, setLoadingStickers] = useState(false);
  const [pendingAttachment, setPendingAttachment] = useState<{
    file: File;
    previewUrl: string;
    isImage: boolean;
    isVideo: boolean;
    sendSeparately?: boolean;
  } | null>(null);
  const [replyingTo, setReplyingTo] = useState<any | null>(null);
  const [recallingMsgId, setRecallingMsgId] = useState<string | null>(null);
  const [checkingAllAccounts, setCheckingAllAccounts] = useState(false);
  const [zaloLookup, setZaloLookup] = useState<{
    loading: boolean;
    found: boolean;
    account_id?: string;
    account_name?: string;
    user?: { uid: string; display_name: string; avatar: string; phone: string };
    error?: string;
  } | null>(null);
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);
  const [inboxHeight, setInboxHeight] = useState<number>(480);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const inboxContainerRef = useRef<HTMLDivElement | null>(null);
  const chatContainerRef = useRef<HTMLDivElement | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const selectedThreadRef = useRef<{ account_id: string; thread_id: string } | null>(null);
  const quickReplyItemRefs = useRef<Array<HTMLButtonElement | null>>([]);

  useEffect(() => {
    if (!showQuickReplies) return;
    const el = quickReplyItemRefs.current[quickReplyIndex];
    if (el) {
      el.scrollIntoView({ block: 'nearest' });
    }
  }, [quickReplyIndex, showQuickReplies]);

  useEffect(() => {
    selectedThreadRef.current = selectedThread;
  }, [selectedThread]);

  useEffect(() => {
    if (activeTab !== 'inbox') return;
    const updateHeight = () => {
      const el = inboxContainerRef.current;
      if (!el) return;
      const top = el.getBoundingClientRect().top;
      const bottomPad = window.innerWidth < 1024 ? 76 : 24;
      const available = Math.floor(window.innerHeight - top - bottomPad);
      setInboxHeight(Math.max(380, available));
    };
    const raf = requestAnimationFrame(updateHeight);
    window.addEventListener('resize', updateHeight);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', updateHeight);
    };
  }, [activeTab, notice, overview]);

  const loadData = useCallback(async (silent = false) => {
    try {
      if (!silent) setLoading(true);
      const [ovRes, logRes] = await Promise.allSettled([
        zaloApi.getOverview(),
        zaloApi.getLogs(50),
      ]);
      if (ovRes.status === 'fulfilled') {
        const ov = ovRes.value;
        setOverview(ov);
        if (!silent) {
          setTemplates(ov.templates || []);
          setDelayMin(ov.delay_min ?? 25);
          setDelayMax(ov.delay_max ?? 55);
          setHourlyLimit(ov.hourly_limit_per_account ?? 12);
          setDailyLimit(ov.daily_limit_per_account ?? 40);
          setFaqs(ov.faqs || []);
          savedFaqPublicIdsRef.current = new Set(
            (ov.faqs || []).map((f: any) => f.image_public_id).filter(Boolean)
          );
        }
      } else if (!silent) {
        const err: any = ovRes.reason;
        setNotice({ type: 'error', text: err?.response?.data?.detail || 'Không thể tải trạng thái Zalo Bot.' });
      }
      if (logRes.status === 'fulfilled') {
        setLogs(logRes.value.logs || []);
      }
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    loadData(false).then(() => {
      // Nếu vừa mở trang mà dịch vụ bot chưa kịp lên, tự kiểm tra lại 1 lần sau 2.5s
      setTimeout(() => {
        if (!cancelled) loadData(true);
      }, 2500);
    });
    return () => {
      cancelled = true;
    };
  }, [loadData]);

  const loadInboxThreads = useCallback(async () => {
    try {
      const res = await zaloApi.getInboxThreads(100);
      const serverThreads = res.threads || [];
      if (typeof res.unread_total === 'number') {
        setZaloUnreadCount(res.unread_total);
      }
      setThreads((prev) => {
        const cur = selectedThreadRef.current;
        const activeDraft = cur
          ? prev.find((t) => t.isDraft && t.account_id === cur.account_id && t.thread_id === cur.thread_id)
          : null;
        if (
          activeDraft &&
          !serverThreads.some(
            (t: any) => t.account_id === activeDraft.account_id && t.thread_id === activeDraft.thread_id
          )
        ) {
          return [activeDraft, ...serverThreads];
        }
        return serverThreads;
      });
    } catch {
      // ignore
    }
  }, []);

  const mergeOrAppendMessage = useCallback((prev: any[], incoming: any) => {
    if (!incoming) return prev;
    const incomingMsgId = incoming.msg_id ? String(incoming.msg_id) : '';
    const idx = prev.findIndex(
      (m) => m.id === incoming.id || (incomingMsgId && m.msg_id && String(m.msg_id) === incomingMsgId)
    );
    if (idx === -1) {
      return [...prev, incoming];
    }
    const existing = prev[idx];
    const merged = {
      ...existing,
      zalo_meta: existing.zalo_meta || incoming.zalo_meta,
      media_url: existing.media_url || incoming.media_url,
      thumb_url: existing.thumb_url || incoming.thumb_url,
      quote: existing.quote || incoming.quote,
      msg_id: existing.msg_id || incoming.msg_id,
    };
    const next = [...prev];
    next[idx] = merged;
    return next;
  }, []);

  const loadThreadMessages = useCallback(async (accountId: string, threadId: string, markRead = true) => {
    try {
      const res = await zaloApi.getThreadMessages(accountId, threadId, 200, markRead);
      const rawList = Array.isArray(res.messages) ? res.messages : [];
      const deduped = rawList.reduce((acc: any[], m: any) => mergeOrAppendMessage(acc, m), []);
      setThreadMessages(deduped);
      if (markRead) {
        setThreads((prev) =>
          prev.map((t) => (t.account_id === accountId && t.thread_id === threadId ? { ...t, unread_count: 0 } : t))
        );
      }
    } catch {
      // ignore
    }
  }, [mergeOrAppendMessage]);

  // Load inbox threads ngay khi mở trang để đồng bộ badge & danh sách
  useEffect(() => {
    loadInboxThreads();
  }, [loadInboxThreads]);

  useEffect(() => {
    if (activeTab !== 'inbox') return;
    loadInboxThreads();
    const timer = setInterval(() => {
      loadInboxThreads();
      if (selectedThread) {
        loadThreadMessages(selectedThread.account_id, selectedThread.thread_id, false);
      }
    }, 20000);
    return () => clearInterval(timer);
  }, [activeTab, selectedThread, loadInboxThreads, loadThreadMessages]);

  // Real-time SSE stream for instant incoming & outgoing messages
  useEffect(() => {
    const es = new EventSource(zaloApi.getInboxStreamUrl());
    es.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data);
        if (data?.type === 'new_message') {
          loadInboxThreads();
          const cur = selectedThreadRef.current;
          if (cur && data.account_id === cur.account_id && data.thread_id === cur.thread_id && data.message) {
            setThreadMessages((prev) => mergeOrAppendMessage(prev, data.message));
          }
        } else if (data?.type === 'thread_updated') {
          loadInboxThreads();
        } else if (data?.type === 'thread_removed') {
          const cur = selectedThreadRef.current;
          if (cur && data.thread_id && cur.thread_id === data.thread_id) {
            setSelectedThread(null);
            setThreadMessages([]);
          }
          loadInboxThreads();
        } else if (data?.type === 'thread_renamed') {
          setThreads((prev) =>
            prev.map((t) =>
              t.account_id === data.account_id && t.thread_id === data.thread_id
                ? { ...t, student_name: data.student_name }
                : t
            )
          );
        } else if (data?.type === 'message_updated') {
          const cur = selectedThreadRef.current;
          if (cur && data.account_id === cur.account_id && data.thread_id === cur.thread_id && (data.message_id || data.msg_id)) {
            setThreadMessages((prev) =>
              prev.map((m) =>
                m.id === data.message_id || (data.msg_id && m.msg_id && String(m.msg_id) === String(data.msg_id))
                  ? {
                      ...m,
                      zalo_meta: data.zalo_meta || m.zalo_meta,
                      media_url: data.media_url || m.media_url,
                      thumb_url: data.thumb_url || m.thumb_url,
                      quote: data.quote || m.quote,
                    }
                  : m
              )
            );
          }
        } else if (data?.type === 'message_recalled') {
          loadInboxThreads();
          const cur = selectedThreadRef.current;
          if (cur && data.account_id === cur.account_id && data.thread_id === cur.thread_id && data.message_id) {
            setThreadMessages((prev) =>
              prev.map((m) =>
                m.id === data.message_id
                  ? { ...m, is_recalled: true, text: data.text || 'Tin nhắn đã được thu hồi', media_url: '', thumb_url: '' }
                  : m
              )
            );
          }
        }
      } catch {
        // ignore parse error
      }
    };
    return () => es.close();
  }, [loadInboxThreads, mergeOrAppendMessage]);

  const scrollToBottom = useCallback(() => {
    const doScroll = () => {
      const el = chatContainerRef.current;
      if (el) {
        el.scrollTop = el.scrollHeight;
      }
    };
    requestAnimationFrame(doScroll);
    setTimeout(doScroll, 80);
  }, []);

  useEffect(() => {
    scrollToBottom();
  }, [threadMessages, selectedThread, replyingTo, pendingAttachment, scrollToBottom]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), 6000);
    return () => clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    if (!overview) return;
    let warnKey = '';
    if (!overview.service_online) {
      warnKey = 'offline';
      if (lastStatusWarnRef.current !== warnKey) {
        setStatusToast({
          type: 'amber',
          title: 'Dịch vụ Zalo Bot chưa kết nối',
          text: 'Service Node.js zalo-bot hiện chưa phản hồi. Hãy kiểm tra lại dịch vụ rồi bấm Làm mới.',
        });
      }
    } else if (overview.enabled && (overview.ready_accounts_count ?? 0) === 0) {
      warnKey = 'no_ready';
      if (lastStatusWarnRef.current !== warnKey) {
        setStatusToast({
          type: 'red',
          title: 'Bot đang BẬT nhưng chưa có nick sẵn sàng gửi',
          text: 'Các tài khoản đang tắt, mất phiên, tạm nghỉ cooldown hoặc đạt giới hạn giờ/ngày. Tin nhắn mới sẽ tạm chờ trong hàng đợi.',
        });
      }
    } else {
      setStatusToast(null);
    }
    lastStatusWarnRef.current = warnKey;
  }, [overview]);

  useEffect(() => {
    if (!statusToast) return;
    const timer = setTimeout(() => setStatusToast(null), 8000);
    return () => clearTimeout(timer);
  }, [statusToast]);

  useEffect(() => {
    if (!lightboxUrl) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLightboxUrl(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [lightboxUrl]);

  const clearPendingAttachment = useCallback(() => {
    setPendingAttachment((prev) => {
      if (prev?.previewUrl) URL.revokeObjectURL(prev.previewUrl);
      return null;
    });
  }, []);

  const attachFile = useCallback((file: File, sendSeparately = false) => {
    const isImage = file.type.startsWith('image/');
    const isVideo = file.type.startsWith('video/');
    const previewUrl = isImage || isVideo ? URL.createObjectURL(file) : '';
    setPendingAttachment((prev) => {
      if (prev?.previewUrl) URL.revokeObjectURL(prev.previewUrl);
      return { file, previewUrl, isImage, isVideo, sendSeparately };
    });
  }, []);

  const handleSelectThread = async (t: any) => {
    setThreads((prev) =>
      prev.filter(
        (item) => !item.isDraft || (item.account_id === t.account_id && item.thread_id === t.thread_id)
      )
    );
    setSelectedThread({ account_id: t.account_id, thread_id: t.thread_id });
    setShowStickers(false);
    setReplyingTo(null);
    clearPendingAttachment();
    if (t.isDraft) {
      setThreadMessages([]);
      return;
    }
    await loadThreadMessages(t.account_id, t.thread_id, true);
  };

  const handleRecallMessage = async (msg: any) => {
    if (!selectedThread || !msg?.id) return;
    if (!window.confirm('Thu hồi tin nhắn này trên Zalo?')) return;
    setRecallingMsgId(msg.id);
    try {
      await zaloApi.recallMessage(selectedThread.account_id, selectedThread.thread_id, msg.id);
      setThreadMessages((prev) =>
        prev.map((m) =>
          m.id === msg.id
            ? { ...m, is_recalled: true, text: 'Tin nhắn đã được thu hồi', media_url: '', thumb_url: '' }
            : m
        )
      );
      await loadInboxThreads();
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.response?.data?.detail || 'Không thể thu hồi tin nhắn.' });
    } finally {
      setRecallingMsgId(null);
    }
  };

  const handleSendReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedThread || (!replyText.trim() && !pendingAttachment)) return;
    setSendingReply(true);
    const appendMessage = (msg: any) => {
      if (!msg) return;
      setThreadMessages((prev) => mergeOrAppendMessage(prev, msg));
    };
    const quoteId = replyingTo?.id || undefined;
    try {
      const draftObj = threads.find(
        (t) => t.isDraft && t.account_id === selectedThread.account_id && t.thread_id === selectedThread.thread_id
      );
      if (draftObj) {
        await zaloApi.openInboxThread({
          account_id: draftObj.account_id,
          thread_id: draftObj.thread_id,
          student_name: draftObj.student_name || '',
          phone: draftObj.phone || '',
          avatar: draftObj.avatar || '',
        });
        setThreads((prev) =>
          prev.map((t) =>
            t.account_id === draftObj.account_id && t.thread_id === draftObj.thread_id
              ? { ...t, isDraft: false }
              : t
          )
        );
      }
      let latestRes: any = null;
      const textToSend = replyText.trim();
      if (pendingAttachment) {
        if (pendingAttachment.sendSeparately && textToSend) {
          const textRes = await zaloApi.replyThread(
            selectedThread.account_id,
            selectedThread.thread_id,
            textToSend,
            undefined,
            quoteId
          );
          latestRes = textRes;
          appendMessage(textRes?.message);
          setReplyText('');
          setReplyingTo(null);
          const nextAccId = textRes?.account_id || selectedThread.account_id;
          const nextThId = textRes?.thread_id || selectedThread.thread_id;
          const mediaRes = await zaloApi.replyThreadMedia(
            nextAccId,
            nextThId,
            pendingAttachment.file,
            ''
          );
          latestRes = mediaRes || latestRes;
          appendMessage(mediaRes?.message);
        } else {
          const mediaRes = await zaloApi.replyThreadMedia(
            selectedThread.account_id,
            selectedThread.thread_id,
            pendingAttachment.file,
            textToSend,
            quoteId
          );
          latestRes = mediaRes;
          appendMessage(mediaRes?.message);
          setReplyText('');
          setReplyingTo(null);
        }
        clearPendingAttachment();
      } else {
        const textRes = await zaloApi.replyThread(
          selectedThread.account_id,
          selectedThread.thread_id,
          textToSend,
          undefined,
          quoteId
        );
        latestRes = textRes;
        appendMessage(textRes?.message);
        setReplyText('');
        setReplyingTo(null);
      }
      // Nếu thread pending/phone:* vừa được chuyển sang account_id & recipient_uid thật -> cập nhật selectedThread để không bị đóng khung chat
      if (
        latestRes &&
        ((latestRes.account_id && latestRes.account_id !== selectedThread.account_id) ||
          (latestRes.thread_id && latestRes.thread_id !== selectedThread.thread_id))
      ) {
        setSelectedThread({
          account_id: latestRes.account_id || selectedThread.account_id,
          thread_id: latestRes.thread_id || selectedThread.thread_id,
        });
      }
      await loadInboxThreads();
    } catch (err: any) {
      const detail = err?.response?.data?.detail || 'Không thể gửi tin nhắn trả lời.';
      setNotice({ type: 'error', text: detail });
      if (/không tìm thấy|not found|không tồn tại/i.test(String(detail))) {
        if (selectedThread?.thread_id?.startsWith('phone:')) {
          setSelectedThread(null);
          setThreadMessages([]);
        }
        loadInboxThreads();
      }
    } finally {
      setSendingReply(false);
    }
  };

  const handleUploadMedia = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !selectedThread) return;
    attachFile(file);
  };

  const handlePasteReply = (e: React.ClipboardEvent<HTMLInputElement>) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (item.kind === 'file') {
        const file = item.getAsFile();
        if (file) {
          e.preventDefault();
          const namedFile = file.name && file.name !== 'image.png'
            ? file
            : new File([file], `pasted_${Date.now()}.png`, { type: file.type || 'image/png' });
          attachFile(namedFile);
          break;
        }
      }
    }
  };

  const loadStickersList = async (kw: string) => {
    setLoadingStickers(true);
    try {
      const res = await zaloApi.getStickers(selectedThread?.account_id || '', kw.trim() || 'chào');
      setStickers(res.stickers || []);
    } catch {
      setStickers([]);
    } finally {
      setLoadingStickers(false);
    }
  };

  const handleToggleStickers = () => {
    const next = !showStickers;
    setShowStickers(next);
    if (next && stickers.length === 0) {
      loadStickersList(stickerKeyword);
    }
  };

  const handleSendSticker = async (st: { id: number; cateId: number; type: number; url: string }) => {
    if (!selectedThread) return;
    setShowStickers(false);
    setSendingReply(true);
    try {
      const draftObj = threads.find(
        (t) => t.isDraft && t.account_id === selectedThread.account_id && t.thread_id === selectedThread.thread_id
      );
      if (draftObj) {
        await zaloApi.openInboxThread({
          account_id: draftObj.account_id,
          thread_id: draftObj.thread_id,
          student_name: draftObj.student_name || '',
          phone: draftObj.phone || '',
          avatar: draftObj.avatar || '',
        });
        setThreads((prev) =>
          prev.map((t) =>
            t.account_id === draftObj.account_id && t.thread_id === draftObj.thread_id
              ? { ...t, isDraft: false }
              : t
          )
        );
      }
      const res: any = await zaloApi.replyThread(selectedThread.account_id, selectedThread.thread_id, '', st);
      if (res.message) {
        setThreadMessages((prev) => mergeOrAppendMessage(prev, res.message));
      }
      if (
        res &&
        ((res.account_id && res.account_id !== selectedThread.account_id) ||
          (res.thread_id && res.thread_id !== selectedThread.thread_id))
      ) {
        setSelectedThread({
          account_id: res.account_id || selectedThread.account_id,
          thread_id: res.thread_id || selectedThread.thread_id,
        });
      }
      await loadInboxThreads();
    } catch (err: any) {
      const detail = err?.response?.data?.detail || 'Không thể gửi sticker.';
      setNotice({ type: 'error', text: detail });
      if (/không tìm thấy|not found|không tồn tại/i.test(String(detail))) {
        if (selectedThread?.thread_id?.startsWith('phone:')) {
          setSelectedThread(null);
          setThreadMessages([]);
        }
        loadInboxThreads();
      }
    } finally {
      setSendingReply(false);
    }
  };

  // Poll QR status while QR modal is open
  useEffect(() => {
    if (!qrModal) return;
    const timer = setInterval(async () => {
      try {
        const ov = await zaloApi.getOverview();
        setOverview(ov);
        const matched = (ov.accounts || []).find((a: any) => a.account_id === qrModal.accountId);
        if (matched) {
          if (matched.status === 'connected') {
            setQrModal(null);
            setNotice({ type: 'success', text: `Đã đăng nhập Zalo thành công: ${matched.display_name}` });
          } else if (matched.status !== qrModal.status || matched.qr_image) {
            setQrModal({
              accountId: matched.account_id,
              qrImage: matched.qr_image || qrModal.qrImage,
              status: matched.status,
            });
          }
        }
      } catch {
        // ignore polling error
      }
    }, 2500);
    return () => clearInterval(timer);
  }, [qrModal]);

  const handleToggleBot = async () => {
    if (!overview) return;
    const nextVal = !overview.enabled;
    try {
      await zaloApi.updateConfig({ enabled: nextVal });
      setOverview((prev: any) => ({ ...prev, enabled: nextVal }));
      setNotice({
        type: 'success',
        text: nextVal ? 'Đã BẬT tự động nhắn tin Zalo Bot!' : 'Đã TẮT tự động nhắn tin Zalo Bot.',
      });
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.response?.data?.detail || 'Không thể thay đổi trạng thái Bot.' });
    }
  };

  const handleOpenLoginQr = async (existingAccountId?: string) => {
    setQrLoading(true);
    setNotice(null);
    try {
      const res = await zaloApi.loginQr(existingAccountId);
      const acc = res.account;
      setQrModal({
        accountId: acc.account_id,
        qrImage: acc.qr_image,
        status: acc.status,
      });
      await loadData(true);
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.response?.data?.detail || 'Không thể tạo mã QR đăng nhập Zalo.' });
    } finally {
      setQrLoading(false);
    }
  };

  const handleToggleAccount = async (accountId: string, currentEnabled: boolean) => {
    const nextEnabled = !currentEnabled;
    setOverview((prev: any) => {
      if (!prev) return prev;
      return {
        ...prev,
        accounts: (prev.accounts || []).map((a: any) =>
          a.account_id === accountId ? { ...a, enabled: nextEnabled } : a
        ),
      };
    });
    try {
      await zaloApi.toggleAccount(accountId, nextEnabled);
      await loadData(true);
    } catch (err: any) {
      setOverview((prev: any) => {
        if (!prev) return prev;
        return {
          ...prev,
          accounts: (prev.accounts || []).map((a: any) =>
            a.account_id === accountId ? { ...a, enabled: currentEnabled } : a
          ),
        };
      });
      setNotice({ type: 'error', text: err?.response?.data?.detail || 'Lỗi cập nhật tài khoản.' });
    }
  };

  const handleLogoutAccount = async (accountId: string, name: string) => {
    if (!window.confirm(`Đăng xuất và xóa phiên Zalo "${name || accountId}"?`)) return;
    try {
      await zaloApi.logoutAccount(accountId);
      setNotice({ type: 'success', text: `Đã đăng xuất tài khoản ${name || accountId}.` });
      await loadData(true);
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.response?.data?.detail || 'Lỗi đăng xuất tài khoản.' });
    }
  };

  const handleCheckAllAccountsStatus = async () => {
    if (accounts.length === 0) return;
    setCheckingAllAccounts(true);
    try {
      const results = await Promise.all(
        accounts.map(async (acc: any) => {
          try {
            const res = await zaloApi.checkAccountStatus(acc.account_id);
            return { name: acc.display_name || acc.account_id, alive: Boolean(res.alive), detail: res.detail };
          } catch (err: any) {
            return {
              name: acc.display_name || acc.account_id,
              alive: false,
              detail: err?.response?.data?.detail || 'Lỗi kiểm tra',
            };
          }
        })
      );
      const aliveCount = results.filter((r) => r.alive).length;
      const deadNames = results.filter((r) => !r.alive).map((r) => r.name);
      if (deadNames.length === 0) {
        setNotice({
          type: 'success',
          text: `Đã kiểm tra ${results.length} tài khoản: tất cả đều đang hoạt động bình thường.`,
        });
      } else {
        setNotice({
          type: 'error',
          text: `Đã kiểm tra ${results.length} tài khoản: ${aliveCount} hoạt động, ${deadNames.length} mất phiên (${deadNames.join(', ')}).`,
        });
      }
      await loadData(true);
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.response?.data?.detail || 'Không thể kiểm tra trạng thái tài khoản.' });
    } finally {
      setCheckingAllAccounts(false);
    }
  };

  const handleSaveConfig = async () => {
    setSavingConfig(true);
    setNotice(null);
    try {
      const res = await zaloApi.updateConfig({
        templates: templates.filter((t) => t.trim()),
        delay_min: delayMin,
        delay_max: delayMax,
        hourly_limit_per_account: hourlyLimit,
        daily_limit_per_account: dailyLimit,
        faqs,
      });
      if (Array.isArray(res?.faqs)) {
        setFaqs(res.faqs);
        savedFaqPublicIdsRef.current = new Set(
          res.faqs.map((f: any) => f.image_public_id).filter(Boolean)
        );
      }
      setNotice({ type: 'success', text: 'Đã lưu cấu hình Zalo Bot & Kho Trả lời nhanh!' });
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.response?.data?.detail || 'Không thể lưu cấu hình.' });
    } finally {
      setSavingConfig(false);
    }
  };

  const handleClearCooldown = async (accountId: string, name: string) => {
    try {
      await zaloApi.clearAccountCooldown(accountId);
      setNotice({ type: 'success', text: `Đã mở lại tài khoản ${name || accountId} ngay lập tức.` });
      await loadData(true);
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.response?.data?.detail || 'Không thể mở lại tài khoản.' });
    }
  };

  const handleRetryLog = async (logId: string) => {
    try {
      await zaloApi.retryLog(logId);
      setNotice({ type: 'success', text: 'Đã gửi lại tin nhắn thành công!' });
      await loadData(true);
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.response?.data?.detail || 'Gửi lại thất bại.' });
      await loadData(true);
    }
  };

  const accounts = overview?.accounts || [];
  const connectedCount = accounts.filter((a: any) => a.status === 'connected' && a.enabled).length;

  const logAccountOptions = Array.from(
    new Set(logs.map((l) => l.account_name).filter((n): n is string => Boolean(n)))
  );

  const filteredLogs = logs.filter((l) => {
    if (logStatus === 'sent' && l.status !== 'sent') return false;
    if (logStatus === 'failed' && l.status === 'sent') return false;
    if (logAccount !== 'all' && l.account_name !== logAccount) return false;
    if (logDate) {
      const itemDate = l.date_vn || (l.created_at ? String(l.created_at).slice(0, 10) : '');
      if (itemDate !== logDate) return false;
    }
    if (logSearch.trim()) {
      const q = logSearch.trim().toLowerCase();
      const hay = `${l.student_name || ''} ${l.phone || ''} ${l.message || ''} ${l.account_name || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const hasActiveLogFilter = Boolean(logSearch.trim() || logStatus !== 'all' || logAccount !== 'all' || logDate);
  const inboxUnreadTotal =
    threads.length > 0
      ? threads.reduce((acc, t) => acc + (t.unread_count || 0), 0)
      : overview?.inbox_unread_total || 0;
  const filteredThreads = threads.filter((t) => {
    if (inboxAccountFilter !== 'all' && t.account_id !== inboxAccountFilter) return false;
    if (!inboxSearch.trim()) return true;
    const q = inboxSearch.trim().toLowerCase();
    const majorsStr = Array.isArray(t.interested_majors) ? t.interested_majors.join(' ') : '';
    return `${t.student_name || ''} ${t.phone || ''} ${t.last_message || ''} ${majorsStr}`.toLowerCase().includes(q);
  });
  const activeThreadObj = selectedThread
    ? threads.find((t) => t.account_id === selectedThread.account_id && t.thread_id === selectedThread.thread_id)
    : null;

  useEffect(() => {
    if (activeTab !== 'inbox') {
      setZaloLookup(null);
      return;
    }
    const digits = inboxSearch.replace(/\D/g, '');
    if (digits.length < 9 || digits.length > 11) {
      setZaloLookup(null);
      return;
    }
    let cancelled = false;
    setZaloLookup({ loading: true, found: false });
    const timer = setTimeout(async () => {
      try {
        const res = await zaloApi.findZaloUser(
          digits,
          inboxAccountFilter !== 'all' ? inboxAccountFilter : undefined
        );
        if (cancelled) return;
        setZaloLookup({
          loading: false,
          found: Boolean(res.found && res.user),
          account_id: res.account_id,
          account_name: res.account_name,
          user: res.user,
        });
      } catch (err: any) {
        if (cancelled) return;
        setZaloLookup({
          loading: false,
          found: false,
          error: err?.response?.data?.detail || 'Không thể tìm trên Zalo.',
        });
      }
    }, 450);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [inboxSearch, inboxAccountFilter, activeTab]);

  const handleOpenFoundZaloUser = async () => {
    if (!zaloLookup?.found || !zaloLookup.user || !zaloLookup.account_id) return;
    const accId = zaloLookup.account_id;
    const uid = zaloLookup.user.uid;
    const existing = threads.find((t) => t.account_id === accId && t.thread_id === uid);
    setInboxSearch('');
    setZaloLookup(null);
    if (existing) {
      await handleSelectThread(existing);
      return;
    }
    const draftThread = {
      account_id: accId,
      account_name: zaloLookup.account_name || accId,
      thread_id: uid,
      student_name: zaloLookup.user.display_name || zaloLookup.user.phone,
      phone: zaloLookup.user.phone,
      avatar: zaloLookup.user.avatar || '',
      last_message: '',
      unread_count: 0,
      isDraft: true,
    };
    setThreads((prev) => [draftThread, ...prev.filter((t) => !t.isDraft)]);
    setSelectedThread({ account_id: accId, thread_id: uid });
    setThreadMessages([]);
    setShowStickers(false);
    setReplyingTo(null);
    clearPendingAttachment();
  };

  const filteredQuickReplies = faqs.filter((f) => {
    if (!replyText.startsWith('/') || replyText.length <= 1) return true;
    const q = replyText.slice(1).toLowerCase();
    return (
      f.shortcut.toLowerCase().includes(q) ||
      f.title.toLowerCase().includes(q)
    );
  });

  const dataUrlToFile = (dataUrl: string, filename: string): File | null => {
    try {
      const [header, b64] = dataUrl.split(',');
      if (!header || !b64) return null;
      const mimeMatch = header.match(/data:([^;]+);base64/);
      const mime = mimeMatch ? mimeMatch[1] : 'image/png';
      const bin = atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) {
        bytes[i] = bin.charCodeAt(i);
      }
      return new File([bytes], filename || 'quick_reply.png', { type: mime });
    } catch {
      return null;
    }
  };

  const applyQuickReply = async (faq: (typeof faqs)[number]) => {
    const studentName = activeThreadObj?.student_name || 'bạn';
    setReplyText(faq.answer.replace(/\{name\}/g, studentName));
    setShowQuickReplies(false);
    setQuickReplyIndex(0);
    if (faq.image_url) {
      try {
        const resp = await fetch(faq.image_url);
        if (!resp.ok) {
          throw new Error(`HTTP ${resp.status}`);
        }
        const blob = await resp.blob();
        const mime = blob.type && blob.type.startsWith('image/') ? blob.type : 'image/jpeg';
        const file = new File([blob], faq.image_name || 'quick_reply.jpg', { type: mime });
        attachFile(file, true);
      } catch {
        setNotice({ type: 'error', text: 'Không thể tải ảnh đính kèm của mẫu câu.' });
      }
    } else if (faq.image_data) {
      const file = dataUrlToFile(faq.image_data, faq.image_name || 'quick_reply.png');
      if (file) {
        attachFile(file, true);
      }
    }
  };

  const cleanupUnsavedFaqImage = (publicId?: string) => {
    if (publicId && !savedFaqPublicIdsRef.current.has(publicId)) {
      zaloApi.deleteQuickReplyImage(publicId).catch(() => {});
    }
  };

  const prepareFaqImageForUpload = (file: File): Promise<File> =>
    new Promise((resolve) => {
      if (file.size <= 1.2 * 1024 * 1024) {
        resolve(file);
        return;
      }
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        try {
          const maxDim = 1400;
          let { width, height } = img;
          if (width > maxDim || height > maxDim) {
            const scale = Math.min(maxDim / width, maxDim / height);
            width = Math.round(width * scale);
            height = Math.round(height * scale);
          }
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          if (!ctx) throw new Error('no-ctx');
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, width, height);
          ctx.drawImage(img, 0, 0, width, height);
          canvas.toBlob(
            (blob) => {
              URL.revokeObjectURL(url);
              if (blob && blob.size < file.size) {
                const outName = file.name.replace(/\.[^.]+$/, '') + '.jpg';
                resolve(new File([blob], outName, { type: 'image/jpeg' }));
              } else {
                resolve(file);
              }
            },
            'image/jpeg',
            0.85
          );
        } catch {
          URL.revokeObjectURL(url);
          resolve(file);
        }
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        resolve(file);
      };
      img.src = url;
    });

  const handleFaqImageUpload = async (faqKey: string, idx: number, file: File | undefined) => {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      const msg = 'Vui lòng chọn tệp hình ảnh (PNG, JPG, WebP...).';
      setFaqUploadErrors((prev) => ({ ...prev, [faqKey]: msg }));
      setNotice({ type: 'error', text: msg });
      return;
    }
    if (file.size > 15 * 1024 * 1024) {
      const msg = 'Ảnh gốc tối đa 15MB.';
      setFaqUploadErrors((prev) => ({ ...prev, [faqKey]: msg }));
      setNotice({ type: 'error', text: msg });
      return;
    }
    const prevPublicId = faqs[idx]?.image_public_id;
    setFaqUploadErrors((prev) => {
      const next = { ...prev };
      delete next[faqKey];
      return next;
    });
    setUploadingFaqIds((prev) => ({ ...prev, [faqKey]: true }));
    try {
      const uploadFile = await prepareFaqImageForUpload(file);
      const res = await zaloApi.uploadQuickReplyImage(uploadFile);
      cleanupUnsavedFaqImage(prevPublicId);
      setFaqs((prev) =>
        prev.map((it, i) =>
          (it.id || String(i)) === faqKey
            ? {
                ...it,
                image_url: res.image_url,
                image_public_id: res.image_public_id,
                image_name: res.image_name,
                image_data: '',
              }
            : it
        )
      );
    } catch (err: any) {
      const msg = err?.response?.data?.detail || 'Không thể tải ảnh lên Cloudinary.';
      setFaqUploadErrors((prev) => ({ ...prev, [faqKey]: msg }));
      setNotice({ type: 'error', text: msg });
    } finally {
      setUploadingFaqIds((prev) => {
        const next = { ...prev };
        delete next[faqKey];
        return next;
      });
    }
  };

  return (
    <div className={`space-y-5 ${activeTab === 'inbox' ? 'pb-2' : 'pb-10'}`}>
      {/* Header */}
      <div className="bg-white px-3 py-2.5 sm:px-5 sm:py-4 rounded-lg border border-slate-200/80 shadow-xs flex items-center justify-between gap-2.5 sm:gap-4">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-lg bg-[#0f3b7d] text-white flex items-center justify-center shadow-xs shrink-0">
            <MessageCircle className="w-4 h-4 sm:w-5 sm:h-5" />
          </div>
          <div className="min-w-0">
            <h1 className="text-[15px] sm:text-xl font-bold text-slate-900 tracking-tight leading-snug">
              Quản lý Zalo Bot
            </h1>
          </div>
        </div>

        <div className="flex items-center gap-2 sm:gap-3 shrink-0">
          <button
            type="button"
            onClick={() => loadData(false)}
            disabled={loading}
            className="p-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 transition cursor-pointer"
            title="Làm mới trạng thái"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>

          <label className="inline-flex items-center gap-2 px-2.5 py-1.5 sm:px-3.5 sm:py-2 rounded-lg border border-slate-200 bg-white shadow-xs select-none cursor-pointer">
            <span className={`text-xs sm:text-sm font-bold ${overview?.enabled ? 'text-emerald-700' : 'text-slate-500'}`}>
              {overview?.enabled ? 'Đang bật' : 'Đang tắt'}
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={Boolean(overview?.enabled)}
              onClick={handleToggleBot}
              disabled={!overview}
              title={overview?.enabled ? 'Nhấn để tắt Bot' : 'Nhấn để bật Bot'}
              className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors duration-200 focus:outline-none disabled:opacity-50 cursor-pointer ${
                overview?.enabled ? 'bg-emerald-600' : 'bg-slate-300'
              }`}
            >
              <span
                className={`inline-block h-4 w-4 transform rounded-full bg-white shadow-xs transition-transform duration-200 ${
                  overview?.enabled ? 'translate-x-6' : 'translate-x-1'
                }`}
              />
            </button>
          </label>
        </div>
      </div>

      {(notice || statusToast) &&
        createPortal(
          <div className="fixed top-4 right-4 z-[9999] flex flex-col gap-2.5 w-[calc(100vw-2rem)] max-w-md pointer-events-none">
            {notice && (
              <div
                className={`pointer-events-auto p-3.5 rounded-[8px] text-xs font-semibold flex items-start justify-between gap-2.5 border shadow-lg backdrop-blur-xs animate-fade-in ${
                  notice.type === 'success'
                    ? 'bg-emerald-50/95 text-emerald-900 border-emerald-200'
                    : 'bg-red-50/95 text-red-900 border-red-200'
                }`}
              >
                <div className="flex items-start gap-2.5 min-w-0">
                  {notice.type === 'success' ? (
                    <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600 mt-0.5" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 shrink-0 text-red-600 mt-0.5" />
                  )}
                  <span className="leading-relaxed">{notice.text}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setNotice(null)}
                  className="p-0.5 rounded hover:bg-black/5 text-slate-500 shrink-0 cursor-pointer"
                  aria-label="Đóng thông báo"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {statusToast && (
              <div
                className={`pointer-events-auto p-3.5 rounded-[8px] text-xs flex items-start justify-between gap-2.5 border shadow-lg backdrop-blur-xs animate-fade-in ${
                  statusToast.type === 'amber'
                    ? 'bg-amber-50/95 text-amber-900 border-amber-200'
                    : 'bg-red-50/95 text-red-900 border-red-200'
                }`}
              >
                <div className="flex items-start gap-2.5 min-w-0">
                  {statusToast.type === 'amber' ? (
                    <ShieldAlert className="w-4 h-4 shrink-0 text-amber-600 mt-0.5" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 shrink-0 text-red-600 mt-0.5" />
                  )}
                  <div className="space-y-0.5">
                    <div className="font-bold">{statusToast.title}</div>
                    <div className="text-[11px] opacity-90 leading-relaxed">{statusToast.text}</div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setStatusToast(null)}
                  className="p-0.5 rounded hover:bg-black/5 text-slate-500 shrink-0 cursor-pointer"
                  aria-label="Đóng cảnh báo"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>,
          document.body
        )}

      {/* KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white rounded-[6px] border border-slate-200 p-4 shadow-xs">
          <div className="text-[11px] font-bold uppercase text-slate-400">Dịch vụ Bot</div>
          <div className="mt-1.5 flex items-center gap-2">
            <span className={`w-2.5 h-2.5 rounded-full ${overview?.service_online ? 'bg-emerald-500' : 'bg-red-500'}`} />
            <span className="text-sm font-bold text-slate-900">
              {overview?.service_online ? 'Đang chạy (Online)' : 'Ngắt kết nối'}
            </span>
          </div>
        </div>

        <div className="bg-white rounded-[6px] border border-slate-200 p-4 shadow-xs">
          <div className="text-[11px] font-bold uppercase text-slate-400">Nick Zalo hoạt động</div>
          <div className="mt-1 text-xl font-black text-[#0f3b7d]">
            {connectedCount} / {accounts.length}
          </div>
        </div>

        <div className="bg-white rounded-[6px] border border-slate-200 p-4 shadow-xs">
          <div className="text-[11px] font-bold uppercase text-slate-400">Đã gửi hôm nay</div>
          <div className="mt-1 text-xl font-black text-emerald-600">{overview?.sent_today_total || 0} tin</div>
        </div>

        <div className="bg-white rounded-[6px] border border-slate-200 p-4 shadow-xs">
          <div className="text-[11px] font-bold uppercase text-slate-400">Đang chờ hàng đợi</div>
          <div className="mt-1 text-xl font-black text-amber-600">{overview?.pending_queue || 0} tin</div>
        </div>
      </div>

      {/* Thanh chuyển Tab */}
      <div className="flex items-center gap-1.5 border-b border-slate-200">
        <button
          type="button"
          onClick={() => {
            setActiveTab('config');
            setThreads((prev) => prev.filter((t) => !t.isDraft));
            setSelectedThread(null);
          }}
          className={`px-4 py-2.5 text-xs sm:text-sm font-bold flex items-center gap-2 border-b-2 transition cursor-pointer -mb-px ${
            activeTab === 'config'
              ? 'border-[#0f3b7d] text-[#0f3b7d]'
              : 'border-transparent text-slate-500 hover:text-slate-800'
          }`}
        >
          <Settings2 className="w-4 h-4" />
          <span>Cấu hình</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setActiveTab('history');
            setThreads((prev) => prev.filter((t) => !t.isDraft));
            setSelectedThread(null);
          }}
          className={`px-4 py-2.5 text-xs sm:text-sm font-bold flex items-center gap-2 border-b-2 transition cursor-pointer -mb-px ${
            activeTab === 'history'
              ? 'border-[#0f3b7d] text-[#0f3b7d]'
              : 'border-transparent text-slate-500 hover:text-slate-800'
          }`}
        >
          <History className="w-4 h-4" />
          <span>Lịch sử</span>
          <span
            className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold ${
              activeTab === 'history' ? 'bg-blue-100 text-[#0f3b7d]' : 'bg-slate-100 text-slate-600'
            }`}
          >
            {logs.length}
          </span>
        </button>

        <button
          type="button"
          onClick={() => {
            setActiveTab('inbox');
            setSelectedThread(null);
            setShowStickers(false);
          }}
          className={`px-4 py-2.5 text-xs sm:text-sm font-bold flex items-center gap-2 border-b-2 transition cursor-pointer -mb-px ${
            activeTab === 'inbox'
              ? 'border-[#0f3b7d] text-[#0f3b7d]'
              : 'border-transparent text-slate-500 hover:text-slate-800'
          }`}
        >
          <Inbox className="w-4 h-4" />
          <span>Hộp thư</span>
          {inboxUnreadTotal > 0 && (
            <span className="px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-red-500 text-white">
              {inboxUnreadTotal}
            </span>
          )}
        </button>
      </div>

      {/* Tab 1: Cấu hình (Tài khoản & Mẫu tin nhắn) */}
      {activeTab === 'config' && (
      <>
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Khối 1: Quản lý đa tài khoản Zalo */}
        <div className="lg:col-span-5 bg-white rounded-[6px] border border-slate-200 p-5 shadow-xs space-y-4">
          <div className="flex items-center justify-between gap-3 pb-3 border-b border-slate-100">
            <h2 className="text-sm font-bold text-slate-900">Tài khoản Zalo Bot</h2>
            <div className="flex items-center gap-2 shrink-0">
              {accounts.length > 0 && (
                <button
                  type="button"
                  onClick={handleCheckAllAccountsStatus}
                  disabled={checkingAllAccounts || !overview?.service_online}
                  className="px-2.5 py-1.5 rounded-[5px] border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-50 text-slate-700 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                  title="Kiểm tra tất cả tài khoản Zalo còn sống hay đã mất phiên"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${checkingAllAccounts ? 'animate-spin' : ''}`} />
                  <span>{checkingAllAccounts ? 'Đang kiểm tra...' : 'Kiểm tra'}</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => handleOpenLoginQr()}
                disabled={qrLoading || !overview?.service_online}
                className="px-3 py-1.5 rounded-[5px] bg-[#0f3b7d] hover:bg-[#0c2f64] disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <QrCode className="w-3.5 h-3.5" />
                <span>{qrLoading ? 'Đang tạo QR...' : '+ Thêm tài khoản'}</span>
              </button>
            </div>
          </div>

          {accounts.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-400">
              Chưa có tài khoản Zalo nào. Bấm <strong>+ Thêm tài khoản</strong> để quét QR đăng nhập.
            </div>
          ) : (
            <div className="space-y-2.5">
              {accounts.map((acc: any) => {
                const isConnected = acc.status === 'connected';
                const isEnabled = acc.enabled !== false;
                const warnLevel = acc.warning_level || 'none';
                const cardBorder =
                  warnLevel === 'danger'
                    ? 'border-red-200 bg-red-50/40'
                    : warnLevel === 'warning'
                    ? 'border-amber-200 bg-amber-50/40'
                    : 'border-slate-200 bg-slate-50/50';
                return (
                  <div
                    key={acc.account_id}
                    className={`p-3 rounded-[6px] border space-y-2 ${cardBorder}`}
                  >
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-2.5 min-w-0">
                        {acc.avatar ? (
                          <img src={acc.avatar} alt={acc.display_name} className="w-9 h-9 rounded-full object-cover border shrink-0" />
                        ) : (
                          <div className="w-9 h-9 rounded-full bg-blue-100 text-[#0f3b7d] flex items-center justify-center font-bold text-sm shrink-0">
                            {(acc.display_name || 'Z')[0]}
                          </div>
                        )}
                        <div className="min-w-0">
                          <div className="font-bold text-xs text-slate-900 truncate">{acc.display_name || acc.account_id}</div>
                          <div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
                            <span
                              className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                                isConnected
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : acc.status === 'error' || acc.status === 'qr_expired'
                                  ? 'bg-red-100 text-red-700'
                                  : 'bg-amber-100 text-amber-800'
                              }`}
                            >
                              {isConnected
                                ? 'Đang hoạt động'
                                : acc.status === 'waiting_qr'
                                ? 'Chờ quét QR'
                                : acc.status === 'scanned'
                                ? 'Đã quét, chờ xác nhận'
                                : 'Mất phiên / Lỗi'}
                            </span>
                            <span className="text-[11px] text-slate-500 font-medium">
                              Giờ: <strong>{acc.sent_this_hour ?? 0}</strong>/{acc.hourly_limit ?? hourlyLimit}
                            </span>
                            <span className="text-[11px] text-slate-500 font-medium">
                              Ngày: <strong>{acc.sent_today}</strong>/{acc.daily_limit}
                            </span>
                          </div>
                          {acc.error && <p className="text-[11px] text-red-600 mt-1 truncate">{acc.error}</p>}
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          role="switch"
                          aria-checked={isEnabled}
                          onClick={() => handleToggleAccount(acc.account_id, isEnabled)}
                          title={isEnabled ? 'Đang bật (Nhấn để tắt)' : 'Đã tắt (Nhấn để bật)'}
                          className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors duration-200 focus:outline-none cursor-pointer ${
                            isEnabled ? 'bg-emerald-600' : 'bg-slate-300'
                          }`}
                        >
                          <span
                            className={`inline-block h-4 w-4 transform rounded-full bg-white shadow-xs transition-transform duration-200 ${
                              isEnabled ? 'translate-x-4' : 'translate-x-0.5'
                            }`}
                          />
                        </button>

                        {!isConnected && (
                          <button
                            type="button"
                            onClick={() => handleOpenLoginQr(acc.account_id)}
                            className="p-1.5 rounded-[5px] bg-blue-50 text-[#0f3b7d] hover:bg-blue-100 cursor-pointer"
                            title="Quét lại QR"
                          >
                            <QrCode className="w-3.5 h-3.5" />
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => handleLogoutAccount(acc.account_id, acc.display_name)}
                          className="p-1.5 rounded-[5px] text-slate-400 hover:text-red-600 hover:bg-red-50 cursor-pointer"
                          title="Đăng xuất & xóa"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    {acc.warning_message && (
                      <div
                        className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-[5px] text-[11px] font-semibold ${
                          warnLevel === 'danger'
                            ? 'bg-red-100/80 text-red-800'
                            : 'bg-amber-100/80 text-amber-900'
                        }`}
                      >
                        <span className="flex items-center gap-1.5 min-w-0">
                          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                          <span className="truncate">{acc.warning_message}</span>
                        </span>
                        {acc.cooldown_until && (
                          <button
                            type="button"
                            onClick={() => handleClearCooldown(acc.account_id, acc.display_name)}
                            className="px-2 py-0.5 rounded bg-white border border-red-200 text-red-700 hover:bg-red-50 text-[10px] font-bold shrink-0 cursor-pointer"
                          >
                            Mở lại ngay
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Khối 2: Mẫu tin nhắn & Chống quét spam */}
        <div className="lg:col-span-7 bg-white rounded-[6px] border border-slate-200 p-5 shadow-xs space-y-4">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <h2 className="text-sm font-bold text-slate-900">Mẫu tin nhắn &amp; Chống quét spam</h2>
            <button
              type="button"
              onClick={() => setTemplates((prev) => [...prev, '{Chào|Xin chào} {name}, cảm ơn bạn đã điền phiếu khảo sát!'])}
              className="px-2.5 py-1.5 rounded-[5px] bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold flex items-center gap-1 cursor-pointer shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Thêm mẫu</span>
            </button>
          </div>

          <div className="space-y-2.5">
            {templates.map((tpl, idx) => (
              <div key={idx} className="flex gap-2 items-start">
                <span className="text-[11px] font-bold text-slate-400 pt-2 w-11 shrink-0">Mẫu {idx + 1}</span>
                <textarea
                  rows={2}
                  value={tpl}
                  onChange={(e) => {
                    const next = [...templates];
                    next[idx] = e.target.value;
                    setTemplates(next);
                  }}
                  className="flex-1 text-xs border border-slate-200 rounded-[5px] p-2.5 focus:outline-none focus:border-[#0f3b7d]"
                />
                {templates.length > 1 && (
                  <button
                    type="button"
                    onClick={() => setTemplates((prev) => prev.filter((_, i) => i !== idx))}
                    className="p-2 text-slate-400 hover:text-red-600 cursor-pointer"
                    title="Xóa mẫu"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-3 border-t border-slate-100 text-xs">
            <div>
              <label className="block font-bold text-slate-700 mb-1">Giãn cách tối thiểu (giây)</label>
              <input
                type="number"
                min={5}
                value={delayMin}
                onChange={(e) => setDelayMin(Number(e.target.value))}
                className="w-full border border-slate-200 rounded-[5px] px-3 py-1.5"
              />
            </div>
            <div>
              <label className="block font-bold text-slate-700 mb-1">Giãn cách tối đa (giây)</label>
              <input
                type="number"
                min={5}
                value={delayMax}
                onChange={(e) => setDelayMax(Number(e.target.value))}
                className="w-full border border-slate-200 rounded-[5px] px-3 py-1.5"
              />
            </div>
            <div>
              <label className="block font-bold text-slate-700 mb-1">Giới hạn / giờ / 1 nick</label>
              <input
                type="number"
                min={1}
                max={60}
                value={hourlyLimit}
                onChange={(e) => setHourlyLimit(Number(e.target.value))}
                className="w-full border border-slate-200 rounded-[5px] px-3 py-1.5"
              />
            </div>
            <div>
              <label className="block font-bold text-slate-700 mb-1">Giới hạn / ngày / 1 nick</label>
              <input
                type="number"
                min={1}
                max={300}
                value={dailyLimit}
                onChange={(e) => setDailyLimit(Number(e.target.value))}
                className="w-full border border-slate-200 rounded-[5px] px-3 py-1.5"
              />
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="button"
              onClick={handleSaveConfig}
              disabled={savingConfig}
              className="px-4 py-2 rounded-[5px] bg-[#0f3b7d] hover:bg-[#0c2f64] disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{savingConfig ? 'Đang lưu...' : 'Lưu cấu hình'}</span>
            </button>
          </div>
        </div>
      </div>

      {/* Khối 3: Kho Trả lời nhanh (/lệnh) - Bố cục 2 khung kiểu Discord */}
      <div className="bg-white rounded-[6px] border border-slate-200 p-5 shadow-xs space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Zap className="w-4 h-4 text-amber-500" />
            <h2 className="text-sm font-bold text-slate-900">Kho Trả lời nhanh trong Hộp thư</h2>
            <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-slate-100 text-slate-600">
              {faqs.length} mẫu
            </span>
          </div>
        </div>

        {(() => {
          const activeIdx = faqs.length > 0 ? Math.min(selectedFaqIdx, faqs.length - 1) : -1;
          const activeFaq = activeIdx >= 0 ? faqs[activeIdx] : null;
          const addNewFaq = () => {
            setFaqs((prev) => {
              const next = [
                ...prev,
                {
                  id: `faq-${Date.now()}`,
                  shortcut: `/mau${prev.length + 1}`,
                  title: 'Mẫu câu mới',
                  keywords: '',
                  answer: '',
                  auto_reply: false,
                  image_url: '',
                  image_public_id: '',
                  image_data: '',
                  image_name: '',
                },
              ];
              setSelectedFaqIdx(next.length - 1);
              return next;
            });
          };

          return (
            <div className="flex flex-col md:flex-row border border-slate-200 rounded-[6px] overflow-hidden bg-white md:h-[470px]">
              {/* Khung trái: Danh sách chat nhanh (hiển thị 7 mẫu, cuộn khi nhiều hơn) */}
              <div className="w-full md:w-[270px] shrink-0 bg-slate-50/80 border-b md:border-b-0 md:border-r border-slate-200 flex flex-col">
                <div className="px-3 py-2.5 border-b border-slate-200 bg-slate-100/80 flex items-center justify-between gap-2 shrink-0">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    Danh sách mẫu
                  </span>
                  <button
                    type="button"
                    onClick={addNewFaq}
                    title="Thêm mẫu trả lời nhanh"
                    className="w-7 h-7 rounded-[5px] bg-[#0f3b7d] hover:bg-[#0c2f64] text-white flex items-center justify-center transition cursor-pointer shadow-2xs"
                  >
                    <Plus className="w-4 h-4" />
                  </button>
                </div>

                <div className="flex-1 overflow-y-auto max-h-[220px] md:max-h-none p-2 space-y-1">
                  {faqs.length === 0 ? (
                    <div className="text-center py-8 px-3 text-xs text-slate-400">
                      Chưa có mẫu nào. Bấm <span className="font-bold text-slate-600">+</span> để thêm.
                    </div>
                  ) : (
                    faqs.map((faq, idx) => {
                      const isSelected = idx === activeIdx;
                      return (
                        <button
                          key={faq.id || idx}
                          type="button"
                          onClick={() => {
                            setSelectedFaqIdx(idx);
                            setConfirmDeleteFaq(false);
                          }}
                          className={`w-full text-left px-2.5 py-2 rounded-[5px] transition flex flex-col gap-0.5 cursor-pointer border ${
                            isSelected
                              ? 'bg-[#0f3b7d]/10 border-[#0f3b7d]/30 text-[#0f3b7d]'
                              : 'bg-transparent border-transparent hover:bg-slate-200/60 text-slate-700'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1.5">
                            <span
                              className={`font-mono text-[11px] font-bold truncate ${
                                isSelected ? 'text-[#0f3b7d]' : 'text-slate-500'
                              }`}
                            >
                              {faq.shortcut || `/mau${idx + 1}`}
                            </span>
                            {(faq.image_url || faq.image_data) && (
                              <ImageIcon className="w-3 h-3 shrink-0 opacity-70" />
                            )}
                          </div>
                          <span className="text-xs font-semibold truncate">
                            {faq.title || 'Mẫu chưa đặt tên'}
                          </span>
                        </button>
                      );
                    })
                  )}
                </div>
              </div>

              {/* Khung phải: Nội dung chi tiết mẫu đang chọn */}
              <div className="flex-1 min-w-0 min-h-0 p-4 flex flex-col justify-between gap-3 bg-white">
                {!activeFaq ? (
                  <div className="flex-1 flex flex-col items-center justify-center text-center py-12 text-slate-400 gap-2">
                    <Zap className="w-7 h-7 text-slate-300" />
                    <p className="text-xs font-semibold text-slate-500">
                      Chưa có mẫu trả lời nhanh nào được chọn
                    </p>
                    <button
                      type="button"
                      onClick={addNewFaq}
                      className="mt-1 px-3 py-1.5 rounded-[5px] bg-[#0f3b7d] hover:bg-[#0c2f64] text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Thêm mẫu đầu tiên</span>
                    </button>
                  </div>
                ) : (
                  <>
                    <div className="flex flex-col gap-3 flex-1 min-h-0">
                      <div className="flex flex-wrap sm:flex-nowrap items-center gap-2">
                        <input
                          type="text"
                          value={activeFaq.shortcut}
                          onChange={(e) =>
                            setFaqs((prev) =>
                              prev.map((it, i) => (i === activeIdx ? { ...it, shortcut: e.target.value } : it))
                            )
                          }
                          placeholder="/lenh"
                          className="w-32 shrink-0 border border-slate-200 rounded-[5px] px-2.5 py-1.5 font-mono text-xs bg-slate-50/50 focus:bg-white focus:outline-none focus:border-[#0f3b7d]"
                        />
                        <input
                          type="text"
                          value={activeFaq.title}
                          onChange={(e) =>
                            setFaqs((prev) =>
                              prev.map((it, i) => (i === activeIdx ? { ...it, title: e.target.value } : it))
                            )
                          }
                          placeholder="Tiêu đề mẫu câu"
                          className="flex-1 min-w-0 border border-slate-200 rounded-[5px] px-2.5 py-1.5 text-xs font-semibold bg-white focus:outline-none focus:border-[#0f3b7d]"
                        />
                        <span className="text-[11px] text-slate-400 font-mono shrink-0">#{activeIdx + 1}</span>
                        {confirmDeleteFaq ? (
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => {
                                cleanupUnsavedFaqImage(activeFaq.image_public_id);
                                setFaqs((prev) => {
                                  const next = prev.filter((_, i) => i !== activeIdx);
                                  setSelectedFaqIdx((cur) =>
                                    next.length === 0 ? 0 : Math.min(cur, next.length - 1)
                                  );
                                  return next;
                                });
                                setConfirmDeleteFaq(false);
                              }}
                              className="p-1.5 text-emerald-600 bg-emerald-50 hover:bg-emerald-100 rounded-[5px] transition cursor-pointer"
                              title="Xác nhận xóa"
                            >
                              <Check className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteFaq(false)}
                              className="p-1.5 text-slate-500 bg-slate-100 hover:bg-slate-200 hover:text-slate-700 rounded-[5px] transition cursor-pointer"
                              title="Hủy xóa"
                            >
                              <X className="w-4 h-4" />
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteFaq(true)}
                            className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-[5px] transition cursor-pointer shrink-0"
                            title="Xóa mẫu"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>

                      {(() => {
                        const hasImage = Boolean(activeFaq.image_url || activeFaq.image_data);
                        const faqKey = activeFaq.id || String(activeIdx);
                        const isUploading = Boolean(uploadingFaqIds[faqKey]);
                        return (
                          <div className="flex-1 min-h-0 flex flex-col gap-3">
                            <div className={`flex-1 min-h-0 flex flex-col ${hasImage ? 'lg:flex-row gap-3' : ''}`}>
                              <textarea
                                rows={11}
                                value={activeFaq.answer}
                                onChange={(e) =>
                                  setFaqs((prev) =>
                                    prev.map((it, i) => (i === activeIdx ? { ...it, answer: e.target.value } : it))
                                  )
                                }
                                placeholder="Nội dung trả lời nhanh..."
                                className="w-full flex-1 min-h-[220px] border border-slate-200 rounded-[5px] p-3 bg-white text-xs leading-relaxed resize-none focus:outline-none focus:border-[#0f3b7d]"
                              />

                              {hasImage && (
                                <div className="w-full lg:w-[340px] xl:w-[380px] shrink-0 min-h-0 border border-slate-200 rounded-[5px] bg-slate-50/70 p-2 flex flex-col justify-between gap-2">
                                  <button
                                    type="button"
                                    onClick={() => setLightboxUrl(activeFaq.image_url || activeFaq.image_data || '')}
                                    className="relative flex-1 min-h-[200px] md:min-h-0 w-full bg-white rounded-[4px] border border-slate-200/80 flex items-center justify-center overflow-hidden cursor-zoom-in"
                                  >
                                    <img
                                      src={activeFaq.image_url || activeFaq.image_data}
                                      alt={activeFaq.image_name || 'Ảnh đính kèm'}
                                      className="md:absolute md:inset-0 w-full h-full max-h-[260px] md:max-h-none object-contain p-1"
                                    />
                                  </button>
                                  <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-200/70 shrink-0">
                                    <span className="text-[11px] text-slate-600 truncate flex-1">
                                      {activeFaq.image_name || 'ảnh-đính-kèm.jpg'}
                                    </span>
                                    <div className="flex items-center gap-1 shrink-0">
                                      <label
                                        className={`inline-flex items-center gap-1 px-2 py-1 rounded-[4px] border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 text-[11px] font-semibold cursor-pointer transition ${
                                          isUploading ? 'opacity-60 pointer-events-none' : ''
                                        }`}
                                      >
                                        <ImageIcon className="w-3 h-3 text-slate-500" />
                                        <span>{isUploading ? 'Đang tải...' : 'Đổi ảnh'}</span>
                                        <input
                                          type="file"
                                          accept="image/*"
                                          disabled={isUploading}
                                          className="hidden"
                                          onChange={(e) => {
                                            handleFaqImageUpload(faqKey, activeIdx, e.target.files?.[0]);
                                            e.target.value = '';
                                          }}
                                        />
                                      </label>
                                      <button
                                        type="button"
                                        onClick={() => {
                                          cleanupUnsavedFaqImage(activeFaq.image_public_id);
                                          setFaqs((prev) =>
                                            prev.map((it, i) =>
                                              i === activeIdx
                                                ? { ...it, image_url: '', image_public_id: '', image_data: '', image_name: '' }
                                                : it
                                            )
                                          );
                                        }}
                                        className="p-1 rounded-[4px] text-slate-400 hover:text-red-600 hover:bg-red-50 cursor-pointer transition"
                                        title="Gỡ ảnh"
                                      >
                                        <X className="w-3.5 h-3.5" />
                                      </button>
                                    </div>
                                  </div>
                                </div>
                              )}
                            </div>

                            {!hasImage && (
                              <div className="pt-2 border-t border-slate-100 flex items-center gap-2 shrink-0">
                                <label
                                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-[5px] border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 text-xs font-semibold cursor-pointer transition ${
                                    isUploading ? 'opacity-60 pointer-events-none' : ''
                                  }`}
                                >
                                  <ImageIcon className="w-3.5 h-3.5 text-slate-500" />
                                  <span>{isUploading ? 'Đang tải lên...' : 'Đính kèm ảnh'}</span>
                                  <input
                                    type="file"
                                    accept="image/*"
                                    disabled={isUploading}
                                    className="hidden"
                                    onChange={(e) => {
                                      handleFaqImageUpload(faqKey, activeIdx, e.target.files?.[0]);
                                      e.target.value = '';
                                    }}
                                  />
                                </label>
                              </div>
                            )}

                            {faqUploadErrors[faqKey] && (
                              <div className="text-[11px] text-red-600 font-medium shrink-0">
                                {faqUploadErrors[faqKey]}
                              </div>
                            )}
                          </div>
                        );
                      })()}
                    </div>
                  </>
                )}
              </div>
            </div>
          );
        })()}

        <div className="flex justify-end pt-1">
          <button
            type="button"
            onClick={handleSaveConfig}
            disabled={savingConfig || Object.keys(uploadingFaqIds).length > 0}
            className="px-4 py-2 rounded-[5px] bg-[#0f3b7d] hover:bg-[#0c2f64] disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
          >
            <Save className="w-3.5 h-3.5" />
            <span>
              {Object.keys(uploadingFaqIds).length > 0
                ? 'Đang tải ảnh lên...'
                : savingConfig
                  ? 'Đang lưu...'
                  : 'Lưu mẫu trả lời nhanh'}
            </span>
          </button>
        </div>
      </div>
      </>
      )}

      {/* Tab 2: Lịch sử gửi tin */}
      {activeTab === 'history' && (
      <div className="bg-white rounded-[6px] border border-slate-200 shadow-xs overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-100 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-900">Nhật ký gửi tin Zalo gần đây</h2>
            <span className="text-xs text-slate-400">
              {hasActiveLogFilter ? `${filteredLogs.length} / ${logs.length}` : logs.length} bản ghi
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-2.5 text-xs">
            <div className="lg:col-span-5 relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={logSearch}
                onChange={(e) => setLogSearch(e.target.value)}
                placeholder="Tìm theo tên học sinh, SĐT, nội dung..."
                className="w-full pl-8 pr-3 py-1.5 border border-slate-200 rounded-[5px] focus:outline-none focus:border-[#0f3b7d]"
              />
            </div>

            <div className="lg:col-span-2">
              <select
                value={logStatus}
                onChange={(e) => setLogStatus(e.target.value as 'all' | 'sent' | 'failed')}
                className="w-full px-2.5 py-1.5 border border-slate-200 rounded-[5px] bg-white focus:outline-none focus:border-[#0f3b7d]"
              >
                <option value="all">Tất cả trạng thái</option>
                <option value="sent">Đã gửi</option>
                <option value="failed">Lỗi</option>
              </select>
            </div>

            <div className="lg:col-span-2">
              <select
                value={logAccount}
                onChange={(e) => setLogAccount(e.target.value)}
                className="w-full px-2.5 py-1.5 border border-slate-200 rounded-[5px] bg-white focus:outline-none focus:border-[#0f3b7d]"
              >
                <option value="all">Tất cả nick gửi</option>
                {logAccountOptions.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
            </div>

            <div className="lg:col-span-2">
              <input
                type="date"
                value={logDate}
                onChange={(e) => setLogDate(e.target.value)}
                className="w-full px-2.5 py-1.5 border border-slate-200 rounded-[5px] bg-white focus:outline-none focus:border-[#0f3b7d]"
              />
            </div>

            {hasActiveLogFilter && (
              <div className="lg:col-span-1 flex items-center">
                <button
                  type="button"
                  onClick={() => {
                    setLogSearch('');
                    setLogStatus('all');
                    setLogAccount('all');
                    setLogDate('');
                  }}
                  className="w-full py-1.5 px-2 rounded-[5px] bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold cursor-pointer"
                >
                  Xóa lọc
                </button>
              </div>
            )}
          </div>
        </div>
        <MobileAccordionList
          items={filteredLogs}
          getKey={(l: any) => l.id}
          emptyText={
            logs.length === 0
              ? 'Chưa có tin nhắn Zalo nào được gửi.'
              : 'Không tìm thấy bản ghi nào khớp với bộ lọc.'
          }
          className="border-0 rounded-none"
          renderSummary={(l: any) => ({
            title: l.student_name || l.phone || 'Học sinh',
            subtitle: `${l.phone || ''} • ${l.created_at ? formatDateTime(l.created_at) : ''}`,
            badge:
              l.status === 'sent' ? (
                <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-bold">
                  Đã gửi
                </span>
              ) : (
                <span className="px-2 py-0.5 rounded-full bg-red-100 text-red-700 text-[10px] font-bold">
                  Lỗi
                </span>
              ),
          })}
          renderDetails={(l: any) => (
            <div className="space-y-1.5">
              <div>
                <span className="text-slate-500">Nick gửi:</span> {l.account_name || '—'}
              </div>
              <div>
                <span className="text-slate-500">Nội dung:</span> {l.message || '—'}
              </div>
              {l.error && (
                <div className="text-red-600 text-[11px]">
                  <span className="font-semibold">Lỗi:</span> {l.error}
                </div>
              )}
              {l.status !== 'sent' && (
                <button
                  type="button"
                  onClick={() => handleRetryLog(l.id)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-semibold cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" /> Gửi lại
                </button>
              )}
            </div>
          )}
        />
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase text-[10px] font-bold">
              <tr>
                <th className="py-2.5 px-4">Thời gian</th>
                <th className="py-2.5 px-4">Học sinh</th>
                <th className="py-2.5 px-4">SĐT</th>
                <th className="py-2.5 px-4">Nick gửi</th>
                <th className="py-2.5 px-4">Nội dung</th>
                <th className="py-2.5 px-4">Trạng thái</th>
                <th className="py-2.5 px-4 text-right">Thao tác</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredLogs.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-slate-400">
                    {logs.length === 0
                      ? 'Chưa có tin nhắn Zalo nào được gửi.'
                      : 'Không tìm thấy bản ghi nào khớp với bộ lọc.'}
                  </td>
                </tr>
              ) : (
                filteredLogs.map((l) => (
                  <tr key={l.id} className="hover:bg-slate-50/70">
                    <td className="py-2.5 px-4 whitespace-nowrap text-slate-500">
                      {l.created_at ? formatDateTime(l.created_at) : ''}
                    </td>
                    <td className="py-2.5 px-4 font-bold text-slate-800">{l.student_name}</td>
                    <td className="py-2.5 px-4 font-mono text-slate-700">{l.phone}</td>
                    <td className="py-2.5 px-4 text-slate-700">{l.account_name}</td>
                    <td className="py-2.5 px-4 max-w-xs truncate text-slate-600" title={l.message}>
                      {l.message}
                    </td>
                    <td className="py-2.5 px-4">
                      {l.status === 'sent' ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-bold">
                          <CheckCircle2 className="w-3 h-3" /> Đã gửi
                        </span>
                      ) : (
                        <span
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-red-100 text-red-700 text-[10px] font-bold"
                          title={l.error}
                        >
                          <AlertTriangle className="w-3 h-3" /> {l.error ? l.error.slice(0, 40) : 'Lỗi'}
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-4 text-right">
                      {l.status !== 'sent' && (
                        <button
                          type="button"
                          onClick={() => handleRetryLog(l.id)}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-semibold cursor-pointer"
                        >
                          <RotateCcw className="w-3 h-3" /> Gửi lại
                        </button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
      )}

      {/* Tab 3: Hộp thư học sinh */}
      {activeTab === 'inbox' && (
      <div
        ref={inboxContainerRef}
        style={{ height: `${inboxHeight}px` }}
        className="bg-white rounded-[6px] border border-slate-200 shadow-xs overflow-hidden grid grid-cols-1 lg:grid-cols-12"
      >
        {/* Danh sách hội thoại học sinh (ẩn trên mobile khi đang mở khung chat) */}
        <div className={`${selectedThread ? 'hidden lg:flex' : 'flex'} lg:col-span-4 border-b lg:border-b-0 lg:border-r border-slate-200 flex-col min-h-0 h-full`}>
          <div className="p-3 border-b border-slate-100 space-y-2.5">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={inboxSearch}
                onChange={(e) => setInboxSearch(e.target.value)}
                placeholder="Tìm học sinh, SĐT..."
                className="w-full pl-8 pr-3 py-1.5 text-xs border border-slate-200 rounded-[5px] focus:outline-none focus:border-[#0f3b7d]"
              />
            </div>

            {accounts.length > 0 && (
              <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                <button
                  type="button"
                  onClick={() => setInboxAccountFilter('all')}
                  className={`px-2.5 py-1 rounded-full text-[11px] font-bold shrink-0 border transition cursor-pointer flex items-center gap-1 ${
                    inboxAccountFilter === 'all'
                      ? 'bg-[#0f3b7d] text-white border-[#0f3b7d]'
                      : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  <span>Tất cả</span>
                  {inboxUnreadTotal > 0 && (
                    <span
                      className={`px-1 rounded-full text-[10px] ${
                        inboxAccountFilter === 'all' ? 'bg-white text-[#0f3b7d]' : 'bg-red-500 text-white'
                      }`}
                    >
                      {inboxUnreadTotal}
                    </span>
                  )}
                </button>

                {accounts.map((acc: any) => {
                  const accUnread = threads
                    .filter((t) => t.account_id === acc.account_id)
                    .reduce((sum, t) => sum + (t.unread_count || 0), 0);
                  const active = inboxAccountFilter === acc.account_id;
                  return (
                    <button
                      key={acc.account_id}
                      type="button"
                      onClick={() => setInboxAccountFilter(acc.account_id)}
                      className={`pl-1.5 pr-2.5 py-1 rounded-full text-[11px] font-bold shrink-0 border transition cursor-pointer flex items-center gap-1.5 ${
                        active
                          ? 'bg-[#0f3b7d] text-white border-[#0f3b7d]'
                          : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      {acc.avatar ? (
                        <img src={acc.avatar} alt={acc.display_name} className="w-4 h-4 rounded-full object-cover" />
                      ) : (
                        <span className="w-4 h-4 rounded-full bg-blue-100 text-[#0f3b7d] flex items-center justify-center text-[9px] font-bold">
                          {(acc.display_name || 'Z')[0]}
                        </span>
                      )}
                      <span className="max-w-[90px] truncate">{acc.display_name || acc.account_id}</span>
                      {accUnread > 0 && (
                        <span
                          className={`px-1 rounded-full text-[10px] ${
                            active ? 'bg-white text-[#0f3b7d]' : 'bg-red-500 text-white'
                          }`}
                        >
                          {accUnread}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div className="flex-1 overflow-y-auto min-h-0 divide-y divide-slate-100 [&::-webkit-scrollbar]:hidden [-ms-overflow-style:none] [scrollbar-width:none]">
            {zaloLookup && (
              <div className="bg-blue-50/40 border-b border-blue-100">
                <div className="px-3 pt-2 pb-1 text-[10px] font-bold uppercase tracking-wider text-[#0f3b7d]">
                  Tìm trên Zalo
                </div>
                {zaloLookup.loading ? (
                  <div className="px-3 pb-2.5 text-xs text-slate-500">Đang tìm số điện thoại trên Zalo...</div>
                ) : zaloLookup.error ? (
                  <div className="px-3 pb-2.5 text-xs text-red-600">{zaloLookup.error}</div>
                ) : zaloLookup.found && zaloLookup.user ? (
                  <button
                    type="button"
                    onClick={handleOpenFoundZaloUser}
                    className="w-full text-left px-3 py-2.5 flex items-center gap-2.5 hover:bg-blue-100/60 transition cursor-pointer"
                  >
                    {zaloLookup.user.avatar ? (
                      <img
                        src={zaloLookup.user.avatar}
                        alt={zaloLookup.user.display_name}
                        className="w-9 h-9 rounded-full object-cover border shrink-0"
                      />
                    ) : (
                      <div className="w-9 h-9 rounded-full bg-blue-100 text-[#0f3b7d] flex items-center justify-center font-bold text-xs shrink-0">
                        {(zaloLookup.user.display_name || 'Z')[0]}
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="font-bold text-xs text-slate-900 truncate">
                        {zaloLookup.user.display_name}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        SĐT: {zaloLookup.user.phone} · Qua nick{' '}
                        <span className="font-semibold">{zaloLookup.account_name}</span>
                      </div>
                    </div>
                    <span className="px-2 py-0.5 rounded bg-[#0f3b7d] text-white text-[10px] font-bold shrink-0">
                      Nhắn tin
                    </span>
                  </button>
                ) : (
                  <div className="px-3 pb-2.5 text-xs text-slate-500">
                    Không tìm thấy tài khoản Zalo cho SĐT này.
                  </div>
                )}
              </div>
            )}
            {filteredThreads.length === 0 && !zaloLookup ? (
              <div className="p-6 text-center text-xs text-slate-400">
                Chưa có hội thoại học sinh nào. Hệ thống chỉ hiển thị tin nhắn từ học sinh đã được bot khảo sát liên hệ.
              </div>
            ) : (
              filteredThreads.map((t) => {
                const isSelected =
                  selectedThread?.account_id === t.account_id && selectedThread?.thread_id === t.thread_id;
                return (
                  <button
                    key={`${t.account_id}_${t.thread_id}`}
                    type="button"
                    onClick={() => handleSelectThread(t)}
                    className={`w-full text-left p-3 flex items-start gap-2.5 transition cursor-pointer ${
                      isSelected ? 'bg-blue-50/80' : 'hover:bg-slate-50'
                    }`}
                  >
                    {t.avatar ? (
                      <img src={t.avatar} alt={t.student_name} className="w-9 h-9 rounded-full object-cover border shrink-0" />
                    ) : (
                      <div className="w-9 h-9 rounded-full bg-blue-100 text-[#0f3b7d] flex items-center justify-center font-bold text-xs shrink-0">
                        {(t.student_name || 'H')[0]}
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-xs text-slate-900 truncate">{t.student_name || t.phone}</span>
                        {t.unread_count > 0 && (
                          <span className="px-1.5 py-0.5 rounded-full bg-red-500 text-white text-[10px] font-bold shrink-0">
                            {t.unread_count}
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-500 truncate mt-0.5">{t.last_message}</div>
                      {Array.isArray(t.interested_majors) && t.interested_majors.length > 0 && (
                        <div className="flex flex-wrap gap-1 mt-1">
                          {t.interested_majors.slice(0, 2).map((m: string, idx: number) => (
                            <span
                              key={idx}
                              className="px-1.5 py-0.2 rounded bg-blue-50 text-[#0f3b7d] border border-blue-200/80 text-[9px] font-semibold truncate max-w-[140px]"
                            >
                              {m}
                            </span>
                          ))}
                          {t.interested_majors.length > 2 && (
                            <span className="text-[9px] font-semibold text-slate-400">
                              +{t.interested_majors.length - 2}
                            </span>
                          )}
                        </div>
                      )}
                      <div className="flex items-center justify-between text-[10px] text-slate-400 mt-1">
                        <span>{t.phone}</span>
                        <span className="truncate max-w-[110px]">Nick: {t.account_name}</span>
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Khung chat chi tiết (ẩn trên mobile khi chưa chọn học sinh) */}
        <div className={`${selectedThread ? 'flex' : 'hidden lg:flex'} lg:col-span-8 flex-col bg-slate-50/40 min-h-0 h-full`}>
          {!activeThreadObj ? (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center text-slate-400 text-xs space-y-2">
              <Inbox className="w-8 h-8 text-slate-300" />
              <p>Chọn một học sinh bên trái để xem tin nhắn và trả lời trực tiếp.</p>
            </div>
          ) : (
            <>
              <div className="px-3 sm:px-4 py-2.5 sm:py-3 bg-white border-b border-slate-200 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0 flex-1">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedThread(null);
                      setIsRenamingThread(false);
                    }}
                    className="lg:hidden p-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 shrink-0 cursor-pointer"
                    title="Quay lại danh sách"
                  >
                    <ArrowLeft className="w-4 h-4" />
                  </button>

                  <div className="min-w-0 flex-1">
                    {isRenamingThread ? (
                      <form
                        onSubmit={async (e) => {
                          e.preventDefault();
                          const trimmed = renameValue.trim();
                          if (!trimmed || savingRename) return;
                          try {
                            setSavingRename(true);
                            const res = await zaloApi.renameInboxThread(
                              activeThreadObj.account_id,
                              activeThreadObj.thread_id,
                              trimmed
                            );
                            setThreads((prev) =>
                              prev.map((t) =>
                                t.account_id === activeThreadObj.account_id && t.thread_id === activeThreadObj.thread_id
                                  ? { ...t, student_name: trimmed }
                                  : t
                              )
                            );
                            setIsRenamingThread(false);
                            setNotice({ type: 'success', text: res?.message || 'Đã đổi tên thành công.' });
                          } catch (err: any) {
                            setNotice({
                              type: 'error',
                              text: err?.response?.data?.detail || 'Không thể đổi tên.',
                            });
                          } finally {
                            setSavingRename(false);
                          }
                        }}
                        className="flex items-center gap-1.5"
                      >
                        <input
                          type="text"
                          value={renameValue}
                          onChange={(e) => setRenameValue(e.target.value)}
                          placeholder="Nhập tên mới..."
                          autoFocus
                          className="px-2 py-1 text-xs font-bold border border-[#0f3b7d] rounded focus:outline-none w-40 sm:w-56"
                        />
                        <button
                          type="submit"
                          disabled={savingRename || !renameValue.trim()}
                          className="p-1 rounded bg-[#0f3b7d] text-white hover:bg-[#0c2f64] disabled:opacity-50 cursor-pointer"
                          title="Lưu tên mới"
                        >
                          <Check className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setIsRenamingThread(false)}
                          className="p-1 rounded bg-slate-100 text-slate-600 hover:bg-slate-200 cursor-pointer"
                          title="Hủy"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </form>
                    ) : (
                      <div className="flex items-center gap-1.5 min-w-0">
                        <div className="font-bold text-sm text-slate-900 truncate">
                          {activeThreadObj.student_name || activeThreadObj.phone}
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setRenameValue(activeThreadObj.student_name || activeThreadObj.phone || '');
                            setIsRenamingThread(true);
                          }}
                          className="p-1 rounded text-slate-400 hover:text-[#0f3b7d] hover:bg-blue-50 transition shrink-0 cursor-pointer"
                          title="Đổi tên hiển thị & đồng bộ Zalo"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                    <div className="text-[11px] text-slate-500 truncate">
                      SĐT: <span className="font-mono">{activeThreadObj.phone}</span> · Qua nick{' '}
                      <strong>{activeThreadObj.account_name}</strong>
                    </div>
                    {Array.isArray(activeThreadObj.interested_majors) && activeThreadObj.interested_majors.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1 mt-1">
                        <span className="text-[10px] font-semibold text-slate-500">Quan tâm:</span>
                        {activeThreadObj.interested_majors.map((m: string, idx: number) => (
                          <span
                            key={idx}
                            className="px-1.5 py-0.5 rounded bg-blue-50 text-[#0f3b7d] border border-blue-200 text-[10px] font-bold"
                          >
                            {m}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>

              <div
                ref={chatContainerRef}
                className="flex-1 overflow-y-auto min-h-0 p-4 space-y-3 [&::-webkit-scrollbar]:hidden [-ms-overflow-style:none] [scrollbar-width:none]"
              >
                {threadMessages.map((m) => {
                  const isOut = m.direction === 'out';
                  const isRecalled = Boolean(m.is_recalled);
                  const canRecall = isOut && !isRecalled && Boolean(m.zalo_meta?.msgId && m.zalo_meta?.cliMsgId);
                  const canReply = !isRecalled;
                  const mType = String(m.msg_type || '').toLowerCase();
                  const isSticker = !isRecalled && mType.includes('sticker') && (m.thumb_url || m.media_url);
                  const isPhoto = !isRecalled && !isSticker && mType.includes('photo') && (m.thumb_url || m.media_url);
                  const isVideo = !isRecalled && mType.includes('video') && m.media_url;
                  const cleanText =
                    m.text === '[Hình ảnh]' || m.text === '[Video]' || String(m.text || '').startsWith('[Hình ảnh:') || String(m.text || '').startsWith('[Video:')
                      ? ''
                      : m.text;

                  const actionButtons = (
                    <div className="opacity-0 group-hover:opacity-100 transition flex items-center gap-1 self-center shrink-0">
                      {canReply && (
                        <button
                          type="button"
                          onClick={() => setReplyingTo(m)}
                          className="p-1.5 rounded-full bg-white border border-slate-200 text-slate-500 hover:text-[#0f3b7d] hover:border-blue-200 shadow-2xs cursor-pointer"
                          title="Trả lời tin nhắn này"
                        >
                          <Reply className="w-3.5 h-3.5" />
                        </button>
                      )}
                      {canRecall && (
                        <button
                          type="button"
                          disabled={recallingMsgId === m.id}
                          onClick={() => handleRecallMessage(m)}
                          className="p-1.5 rounded-full bg-white border border-slate-200 text-slate-500 hover:text-red-600 hover:border-red-200 shadow-2xs cursor-pointer disabled:opacity-50"
                          title="Thu hồi tin nhắn"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  );

                  const quoteBlock = m.quote?.text ? (
                    <div
                      className={`px-2.5 py-1.5 rounded-[6px] text-[11px] border-l-2 mb-1 ${
                        isOut
                          ? 'bg-white/15 border-blue-200 text-blue-50'
                          : 'bg-slate-100 border-[#0f3b7d] text-slate-600'
                      }`}
                    >
                      {m.quote.sender_name && (
                        <div className="font-bold text-[10px] opacity-90 truncate">{m.quote.sender_name}</div>
                      )}
                      <div className="truncate opacity-90">{m.quote.text}</div>
                    </div>
                  ) : null;

                  if (isRecalled) {
                    return (
                      <div key={m.id} className={`flex ${isOut ? 'justify-end' : 'justify-start'}`}>
                        <div className="max-w-[75%] rounded-[10px] px-3.5 py-2 text-xs italic border border-slate-200 bg-slate-100 text-slate-400 space-y-1">
                          <div>{m.text || 'Tin nhắn đã được thu hồi'}</div>
                          <div className={`text-[10px] not-italic ${isOut ? 'text-right' : 'text-left'}`}>
                            {m.created_at ? formatDateTime(m.created_at) : ''}
                          </div>
                        </div>
                      </div>
                    );
                  }

                  if (isSticker) {
                    return (
                      <div key={m.id} className={`group flex items-center gap-1.5 ${isOut ? 'justify-end' : 'justify-start'}`}>
                        {isOut && actionButtons}
                        <div className="space-y-1">
                          <img
                            src={m.thumb_url || m.media_url}
                            alt="Sticker"
                            referrerPolicy="no-referrer"
                            onLoad={scrollToBottom}
                            className="w-28 h-28 object-contain"
                          />
                          <div className={`text-[10px] text-slate-400 ${isOut ? 'text-right' : 'text-left'}`}>
                            {m.created_at ? formatDateTime(m.created_at) : ''}
                          </div>
                        </div>
                        {!isOut && actionButtons}
                      </div>
                    );
                  }

                  if (isPhoto || isVideo) {
                    const imgSrc = m.thumb_url || m.media_url;
                    const fullSrc = m.media_url || m.thumb_url;
                    return (
                      <div key={m.id} className={`group flex items-center gap-1.5 ${isOut ? 'justify-end' : 'justify-start'}`}>
                        {isOut && actionButtons}
                        <div className="max-w-[70%] space-y-1">
                          {quoteBlock}
                          <div className="rounded-[10px] overflow-hidden shadow-xs border border-slate-200/80 bg-slate-100">
                            {isPhoto ? (
                              <button
                                type="button"
                                onClick={() => setLightboxUrl(fullSrc)}
                                className="block cursor-zoom-in focus:outline-none"
                              >
                                <img
                                  src={imgSrc}
                                  alt="Zalo photo"
                                  referrerPolicy="no-referrer"
                                  onLoad={scrollToBottom}
                                  className="max-h-64 w-auto object-cover block"
                                />
                              </button>
                            ) : (
                              <video src={m.media_url} controls className="max-h-64 w-auto block" />
                            )}
                            {cleanText && (
                              <div
                                className={`px-3 py-2 text-xs whitespace-pre-wrap break-words ${
                                  isOut ? 'bg-[#0f3b7d] text-white' : 'bg-white text-slate-800'
                                }`}
                              >
                                {cleanText}
                              </div>
                            )}
                          </div>
                          <div className={`text-[10px] text-slate-400 ${isOut ? 'text-right' : 'text-left'}`}>
                            {m.created_at ? formatDateTime(m.created_at) : ''}
                          </div>
                        </div>
                        {!isOut && actionButtons}
                      </div>
                    );
                  }

                  return (
                    <div key={m.id} className={`group flex items-center gap-1.5 ${isOut ? 'justify-end' : 'justify-start'}`}>
                      {isOut && actionButtons}
                      <div
                        className={`max-w-[75%] rounded-[10px] px-3.5 py-2 text-xs shadow-xs space-y-1.5 ${
                          isOut
                            ? 'bg-[#0f3b7d] text-white'
                            : 'bg-white border border-slate-200 text-slate-800'
                        }`}
                      >
                        {quoteBlock}
                        {m.media_url && (
                          <a
                            href={m.media_url}
                            target="_blank"
                            rel="noreferrer"
                            className={`underline text-[11px] block ${isOut ? 'text-blue-100' : 'text-[#0f3b7d]'}`}
                          >
                            Mở tệp đính kèm
                          </a>
                        )}
                        {m.text && <div className="whitespace-pre-wrap break-words">{m.text}</div>}
                        <div className={`text-[10px] ${isOut ? 'text-blue-200 text-right' : 'text-slate-400'}`}>
                          {m.created_at ? formatDateTime(m.created_at) : ''}
                        </div>
                      </div>
                      {!isOut && actionButtons}
                    </div>
                  );
                })}
                <div ref={messagesEndRef} />
              </div>

              <div className="relative bg-white border-t border-slate-200">
                {replyingTo && (
                  <div className="px-3 py-2 border-b border-slate-100 bg-blue-50/60 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0 border-l-2 border-[#0f3b7d] pl-2.5">
                      <Reply className="w-3.5 h-3.5 text-[#0f3b7d] shrink-0" />
                      <div className="min-w-0">
                        <div className="text-[11px] font-bold text-[#0f3b7d] truncate">
                          Trả lời {replyingTo.direction === 'out' ? 'chính mình' : replyingTo.sender_name || activeThreadObj?.student_name || 'học sinh'}
                        </div>
                        <div className="text-[11px] text-slate-600 truncate">
                          {replyingTo.text || '[Tin nhắn]'}
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setReplyingTo(null)}
                      className="p-1 rounded-full hover:bg-blue-100 text-slate-500 cursor-pointer shrink-0"
                      title="Hủy trả lời"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
                {pendingAttachment && (
                  <div className="px-3 pt-2.5 pb-1.5 border-b border-slate-100 bg-slate-50/70 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      {pendingAttachment.isImage && pendingAttachment.previewUrl ? (
                        <img
                          src={pendingAttachment.previewUrl}
                          alt="Preview"
                          className="w-12 h-12 rounded-[6px] object-cover border border-slate-200 shrink-0"
                        />
                      ) : (
                        <div className="w-10 h-10 rounded-[6px] bg-blue-50 text-[#0f3b7d] flex items-center justify-center shrink-0">
                          <FileText className="w-5 h-5" />
                        </div>
                      )}
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-slate-800 truncate">{pendingAttachment.file.name}</div>
                        <div className="text-[11px] text-slate-500">
                          {(pendingAttachment.file.size / 1024).toFixed(1)} KB · Sẵn sàng gửi
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={clearPendingAttachment}
                      className="p-1 rounded-full hover:bg-slate-200 text-slate-500 cursor-pointer shrink-0"
                      title="Bỏ chọn tệp"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                )}
                {showStickers && (
                  <div className="absolute bottom-full left-3 mb-2 w-72 bg-white rounded-[8px] border border-slate-200 shadow-xl p-3 space-y-2.5 z-20">
                    <div className="flex items-center gap-1.5">
                      <input
                        type="text"
                        value={stickerKeyword}
                        onChange={(e) => setStickerKeyword(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            loadStickersList(stickerKeyword);
                          }
                        }}
                        placeholder="Nhập từ khóa tìm sticker..."
                        className="flex-1 text-xs border border-slate-200 rounded-[5px] px-2.5 py-1"
                      />
                      <button
                        type="button"
                        onClick={() => loadStickersList(stickerKeyword)}
                        className="px-2.5 py-1 rounded-[5px] bg-[#0f3b7d] text-white text-xs font-bold cursor-pointer"
                      >
                        Tìm
                      </button>
                    </div>
                    {loadingStickers ? (
                      <div className="py-6 text-center text-xs text-slate-400">Đang tải sticker...</div>
                    ) : stickers.length === 0 ? (
                      <div className="py-6 text-center text-xs text-slate-400">Không tìm thấy sticker.</div>
                    ) : (
                      <div className="grid grid-cols-4 gap-2 max-h-44 overflow-y-auto">
                        {stickers.map((st) => (
                          <button
                            key={st.id}
                            type="button"
                            onClick={() => handleSendSticker(st)}
                            className="p-1 rounded hover:bg-slate-100 cursor-pointer flex items-center justify-center"
                          >
                            <img src={st.url} alt="Sticker" referrerPolicy="no-referrer" className="w-12 h-12 object-contain" />
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {showQuickReplies && (
                  <div className="absolute bottom-full left-3 mb-2 w-80 sm:w-96 bg-white rounded-[8px] border border-slate-200 shadow-xl p-2.5 flex flex-col gap-1.5 z-20">
                    <div className="text-[11px] font-bold text-slate-500 px-2 py-1 border-b border-slate-100 flex items-center justify-between shrink-0">
                      <span>
                        Trả lời nhanh <span className="font-normal text-slate-400">(↑↓ chọn · Enter điền)</span>
                      </span>
                      <button
                        type="button"
                        onClick={() => setShowQuickReplies(false)}
                        className="text-slate-400 hover:text-slate-700 cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    {filteredQuickReplies.length === 0 ? (
                      <div className="py-4 text-center text-xs text-slate-400">Không có mẫu trả lời nhanh phù hợp.</div>
                    ) : (
                      <div className="max-h-[296px] overflow-y-auto space-y-1 pr-0.5">
                        {filteredQuickReplies.map((f, idx) => {
                          const isSelected = idx === Math.min(quickReplyIndex, filteredQuickReplies.length - 1);
                          return (
                            <button
                              key={f.id}
                              ref={(el) => {
                                quickReplyItemRefs.current[idx] = el;
                              }}
                              type="button"
                              onMouseMove={() => {
                                if (quickReplyIndex !== idx) setQuickReplyIndex(idx);
                              }}
                              onClick={() => applyQuickReply(f)}
                              className={`w-full text-left px-2.5 py-2 rounded-[5px] transition cursor-pointer space-y-0.5 ${
                                isSelected ? 'bg-blue-50 ring-1 ring-blue-300' : 'hover:bg-blue-50/70'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-bold text-xs text-[#0f3b7d] truncate flex items-center gap-1.5">
                                  <span className="truncate">{f.title}</span>
                                  {(f.image_url || f.image_data) && (
                                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-50 text-amber-700 border border-amber-200 text-[10px] font-semibold shrink-0">
                                      <img
                                        src={f.image_url || f.image_data}
                                        alt=""
                                        className="w-3.5 h-3.5 rounded-xs object-cover"
                                      />
                                      <span>Ảnh</span>
                                    </span>
                                  )}
                                </span>
                                {f.shortcut && (
                                  <span className="text-[10px] font-mono text-slate-400 shrink-0">{f.shortcut}</span>
                                )}
                              </div>
                              <div className="text-[11px] text-slate-500 truncate">{f.answer}</div>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}

                <form onSubmit={handleSendReply} className="p-2 sm:p-3 flex items-center gap-1.5 sm:gap-2">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*,video/*,.pdf,.doc,.docx,.xls,.xlsx"
                    onChange={handleUploadMedia}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={sendingReply}
                    title="Gửi ảnh, video hoặc tệp đính kèm"
                    className="p-1.5 sm:p-2 rounded-[5px] border border-slate-200 text-slate-600 hover:bg-slate-100 cursor-pointer disabled:opacity-50 shrink-0"
                  >
                    <Paperclip className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowQuickReplies(false);
                      handleToggleStickers();
                    }}
                    disabled={sendingReply}
                    title="Chọn Sticker"
                    className={`p-1.5 sm:p-2 rounded-[5px] border border-slate-200 cursor-pointer disabled:opacity-50 shrink-0 ${
                      showStickers ? 'bg-blue-50 text-[#0f3b7d] border-blue-200' : 'text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    <Smile className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowStickers(false);
                      setShowQuickReplies((prev) => !prev);
                    }}
                    disabled={sendingReply}
                    title="Trả lời nhanh (hoặc gõ /)"
                    className={`p-1.5 sm:p-2 rounded-[5px] border border-slate-200 cursor-pointer disabled:opacity-50 shrink-0 ${
                      showQuickReplies ? 'bg-amber-50 text-amber-600 border-amber-200' : 'text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    <Zap className="w-4 h-4" />
                  </button>
                  <input
                    type="text"
                    value={replyText}
                    onChange={(e) => {
                      const val = e.target.value;
                      setReplyText(val);
                      if (val.startsWith('/')) {
                        setShowQuickReplies(true);
                        setQuickReplyIndex(0);
                        setShowStickers(false);
                      } else if (showQuickReplies && val === '') {
                        setShowQuickReplies(false);
                        setQuickReplyIndex(0);
                      }
                    }}
                    onKeyDown={(e) => {
                      if (!showQuickReplies || filteredQuickReplies.length === 0) return;
                      if (e.key === 'ArrowDown') {
                        e.preventDefault();
                        setQuickReplyIndex((prev) => (prev + 1) % filteredQuickReplies.length);
                      } else if (e.key === 'ArrowUp') {
                        e.preventDefault();
                        setQuickReplyIndex(
                          (prev) => (prev - 1 + filteredQuickReplies.length) % filteredQuickReplies.length
                        );
                      } else if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault();
                        const target = filteredQuickReplies[quickReplyIndex] || filteredQuickReplies[0];
                        if (target) applyQuickReply(target);
                      } else if (e.key === 'Escape') {
                        e.preventDefault();
                        setShowQuickReplies(false);
                      }
                    }}
                    onPaste={handlePasteReply}
                    placeholder={pendingAttachment ? 'Thêm chú thích cho ảnh/tệp (không bắt buộc)...' : 'Nhập tin nhắn, gõ / trả lời nhanh...'}
                    className="flex-1 min-w-0 text-xs border border-slate-200 rounded-[5px] px-2.5 sm:px-3 py-2 focus:outline-none focus:border-[#0f3b7d]"
                  />
                  <button
                    type="submit"
                    disabled={sendingReply || (!replyText.trim() && !pendingAttachment)}
                    className="px-2.5 sm:px-4 py-2 rounded-[5px] bg-[#0f3b7d] hover:bg-[#0c2f64] disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer shrink-0"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>{sendingReply ? 'Đang gửi...' : 'Gửi'}</span>
                  </button>
                </form>
              </div>
            </>
          )}
        </div>
      </div>
      )}

      {/* Lightbox xem ảnh phóng to giống Zalo */}
      {lightboxUrl &&
        createPortal(
          <div
            onClick={() => setLightboxUrl(null)}
            className="fixed inset-0 z-[9999] bg-black/85 flex items-center justify-center p-4"
          >
            <div className="absolute top-4 right-4 flex items-center gap-2">
              <a
                href={lightboxUrl}
                download
                target="_blank"
                rel="noreferrer"
                onClick={(e) => e.stopPropagation()}
                className="p-2 rounded-full bg-white/15 hover:bg-white/25 text-white transition"
                title="Tải ảnh"
              >
                <Download className="w-5 h-5" />
              </a>
              <button
                type="button"
                onClick={() => setLightboxUrl(null)}
                className="p-2 rounded-full bg-white/15 hover:bg-white/25 text-white transition cursor-pointer"
                title="Đóng (Esc)"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <img
              src={lightboxUrl}
              alt="Full view"
              referrerPolicy="no-referrer"
              onClick={(e) => e.stopPropagation()}
              className="max-w-[92vw] max-h-[88vh] object-contain rounded-[6px] shadow-2xl"
            />
          </div>,
          document.body
        )}

      {/* Modal Quét QR Đăng nhập Zalo */}
      {qrModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-[8px] border border-slate-200 shadow-2xl w-full max-w-sm p-6 space-y-4 text-center relative">
            <button
              type="button"
              onClick={() => setQrModal(null)}
              className="absolute right-3 top-3 p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
            <div className="font-bold text-base text-slate-900">Quét mã QR bằng Zalo trên điện thoại</div>
            {qrModal.qrImage ? (
              <img
                src={qrModal.qrImage}
                alt="Zalo Login QR"
                className="w-56 h-56 mx-auto border border-slate-200 rounded-[6px] p-2 bg-white"
              />
            ) : (
              <div className="w-56 h-56 mx-auto flex items-center justify-center text-xs text-slate-400 border rounded-[6px]">
                <Clock className="w-5 h-5 animate-spin mr-2" /> Đang tải QR...
              </div>
            )}
            <div className="text-xs font-semibold text-[#0f3b7d]">
              {qrModal.status === 'scanned'
                ? 'Đã quét mã! Vui lòng bấm "Đăng nhập" trên điện thoại...'
                : qrModal.status === 'qr_expired'
                ? 'Mã QR đã hết hạn, hãy bấm Lấy mã QR mới.'
                : 'Mở ứng dụng Zalo → Quét mã QR để kết nối Bot'}
            </div>
            {qrModal.status === 'qr_expired' && (
              <button
                type="button"
                onClick={() => handleOpenLoginQr(qrModal.accountId)}
                className="mt-2 px-4 py-2 rounded-[5px] bg-[#0f3b7d] hover:bg-[#0c2f64] text-white text-xs font-bold transition cursor-pointer"
              >
                Lấy mã QR mới
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export default AdminZaloBotPage;
