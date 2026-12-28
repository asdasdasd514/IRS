import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Image as ImageIcon,
  ClipboardPaste,
  Sparkles,
  X,
  Plus,
  Trash2,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Save,
  ChevronDown,
} from 'lucide-react';
import { Portal } from './common/Portal';
import { SearchableSelect } from './common/SearchableSelect';
import { surveyApi } from '../services/api';

export interface ScannedSurveyRow {
  student_name: string;
  phone: string;
  birth_date: string;
  email: string;
  grade: string;
  majorsText: string;
  notes?: string;
  scan_image_url?: string | null;
  scan_back_image_url?: string | null;
}

/** Tự động gộp mặt sau vào phiếu mặt trước tương ứng khi chụp rời từng tấm (cả khi chụp mặt sau trước) hoặc trùng SĐT */
function mergeScannedRows(prev: ScannedSurveyRow[], incoming: ScannedSurveyRow[]): ScannedSurveyRow[] {
  const next = [...prev];
  for (const row of incoming) {
    const hasIdentity = Boolean(row.student_name.trim() || row.phone.trim());
    if (!hasIdentity && next.length > 0) {
      const targetIdx = next.length - 1;
      const target = { ...next[targetIdx] };
      const mergedMajors = Array.from(
        new Set(
          `${target.majorsText || ''}, ${row.majorsText || ''}`
            .split(/[,;/]+/)
            .map((m) => m.trim())
            .filter(Boolean)
        )
      ).join(', ');
      target.majorsText = mergedMajors;
      if (row.notes?.trim()) {
        target.notes = target.notes?.trim() ? `${target.notes.trim()}; ${row.notes.trim()}` : row.notes.trim();
      }
      if (!target.scan_back_image_url && row.scan_image_url) {
        target.scan_back_image_url = row.scan_image_url;
      }
      next[targetIdx] = target;
      continue;
    }

    // Nếu trước đó có dòng mặt sau lẻ (chưa có tên/SĐT), gộp ngược mặt sau đó vào mặt trước mới đến
    if (hasIdentity && next.length > 0) {
      const prevLast = next[next.length - 1];
      const prevIsOrphanBack = !prevLast.student_name.trim() && !prevLast.phone.trim();
      if (prevIsOrphanBack) {
        const mergedMajors = Array.from(
          new Set(
            `${row.majorsText || ''}, ${prevLast.majorsText || ''}`
              .split(/[,;/]+/)
              .map((m) => m.trim())
              .filter(Boolean)
          )
        ).join(', ');
        const mergedNotes = [row.notes?.trim(), prevLast.notes?.trim()].filter(Boolean).join('; ');
        next[next.length - 1] = {
          ...row,
          majorsText: mergedMajors,
          notes: mergedNotes,
          scan_back_image_url: row.scan_back_image_url || prevLast.scan_image_url || prevLast.scan_back_image_url || null,
        };
        continue;
      }
    }

    const cleanPhone = row.phone.replace(/\D/g, '');
    const dupIdx = cleanPhone
      ? next.findIndex((p) => p.phone.replace(/\D/g, '') === cleanPhone)
      : -1;
    if (dupIdx >= 0) {
      const target = { ...next[dupIdx] };
      if (!target.student_name.trim() && row.student_name.trim()) target.student_name = row.student_name;
      if (!target.birth_date.trim() && row.birth_date.trim()) target.birth_date = row.birth_date;
      if (!target.email.trim() && row.email.trim()) target.email = row.email;
      if (!target.grade.trim() && row.grade.trim()) target.grade = row.grade;
      const mergedMajors = Array.from(
        new Set(
          `${target.majorsText || ''}, ${row.majorsText || ''}`
            .split(/[,;/]+/)
            .map((m) => m.trim())
            .filter(Boolean)
        )
      ).join(', ');
      target.majorsText = mergedMajors;
      if (row.notes?.trim()) {
        target.notes = target.notes?.trim() ? `${target.notes.trim()}; ${row.notes.trim()}` : row.notes.trim();
      }
      if (!target.scan_image_url && row.scan_image_url) {
        target.scan_image_url = row.scan_image_url;
      } else if (!target.scan_back_image_url && (row.scan_back_image_url || row.scan_image_url)) {
        target.scan_back_image_url = row.scan_back_image_url || row.scan_image_url;
      }
      next[dupIdx] = target;
      continue;
    }

    next.push(row);
  }
  return next;
}

interface PaperSurveyScanModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSaved?: (savedCount: number) => void;
  fixedTarget?: {
    tripId: string;
    waypointId: string;
    schoolName: string;
    campaignId?: string;
    campaignName?: string;
    schools?: Array<{
      waypointId: string;
      schoolId?: string;
      name: string;
      isVisited?: boolean;
    }>;
  } | null;
}

/** Nén ảnh trên trình duyệt về tối đa 1600px JPEG để upload nhanh qua 4G */
async function compressImageFile(file: File): Promise<File> {
  return new Promise((resolve) => {
    const img = new window.Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(url);
      const maxDim = 1600;
      let { width, height } = img;
      if (width > maxDim || height > maxDim) {
        if (width >= height) {
          height = Math.round((height * maxDim) / width);
          width = maxDim;
        } else {
          width = Math.round((width * maxDim) / height);
          height = maxDim;
        }
      }
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(file);
        return;
      }
      ctx.drawImage(img, 0, 0, width, height);
      canvas.toBlob(
        (blob) => {
          if (!blob) {
            resolve(file);
            return;
          }
          resolve(new File([blob], file.name.replace(/\.[^.]+$/, '.jpg'), { type: 'image/jpeg' }));
        },
        'image/jpeg',
        0.85
      );
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(file);
    };
    img.src = url;
  });
}

export const PaperSurveyScanModal: React.FC<PaperSurveyScanModalProps> = ({
  isOpen,
  onClose,
  onSaved,
  fixedTarget,
}) => {
  const galleryInputRef = useRef<HTMLInputElement | null>(null);

  const [mode, setMode] = useState<'image' | 'text'>('image');
  const [rawText, setRawText] = useState('');
  const [previewUrls, setPreviewUrls] = useState<string[]>([]);
  const [scanProgress, setScanProgress] = useState<{ current: number; total: number } | null>(null);
  const [expandedRowIdx, setExpandedRowIdx] = useState<number | null>(null);

  const [targets, setTargets] = useState<
    Array<{
      campaign_id: string;
      campaign_name: string;
      trip_id: string;
      schools: Array<{ waypoint_id: string; school_id: string; name: string; trip_id: string }>;
    }>
  >([]);
  const [selectedCampaignId, setSelectedCampaignId] = useState('');
  const [selectedWaypointId, setSelectedWaypointId] = useState('');
  const [loadingTargets, setLoadingTargets] = useState(false);

  const [isScanning, setIsScanning] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [rows, setRows] = useState<ScannedSurveyRow[]>([]);

  const fixedTripKey = fixedTarget
    ? `${fixedTarget.tripId}|${fixedTarget.campaignId || ''}`
    : '';

  useEffect(() => {
    if (!isOpen) {
      setPreviewUrls((prev) => {
        prev.forEach((u) => URL.revokeObjectURL(u));
        return [];
      });
      setRows([]);
      setRawText('');
      setErrorMsg(null);
      setScanProgress(null);
      setMode('image');
      return;
    }
    setErrorMsg(null);

    if (fixedTripKey) {
      const defaultWpId = fixedTarget?.waypointId || fixedTarget?.schools?.[0]?.waypointId || '';
      setSelectedWaypointId(defaultWpId);
    } else {
      setLoadingTargets(true);
      surveyApi
        .getScanTargets()
        .then((res) => {
          const list = res.targets || [];
          setTargets(list);
          if (list.length > 0 && !selectedCampaignId) {
            setSelectedCampaignId(list[0].campaign_id);
            if (list[0].schools.length > 0) {
              setSelectedWaypointId(list[0].schools[0].waypoint_id);
            }
          }
        })
        .catch(() => {
          setErrorMsg('Không tải được danh sách chiến dịch.');
        })
        .finally(() => setLoadingTargets(false));
    }
  }, [isOpen, fixedTripKey]);

  const activeCampaign = useMemo(
    () => targets.find((t) => t.campaign_id === selectedCampaignId) || null,
    [targets, selectedCampaignId]
  );

  const schoolOptions = activeCampaign?.schools || [];

  const handleCampaignChange = (cid: string) => {
    setSelectedCampaignId(cid);
    const camp = targets.find((t) => t.campaign_id === cid);
    setSelectedWaypointId(camp?.schools?.[0]?.waypoint_id || '');
  };

  const handleImagesPicked = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;
    const files = Array.from(fileList);
    e.target.value = '';

    setErrorMsg(null);
    const newUrls = files.map((f) => URL.createObjectURL(f));
    setPreviewUrls((prev) => [...prev, ...newUrls]);
    setIsScanning(true);
    setScanProgress({ current: 0, total: files.length });

    let totalAdded = 0;
    let failedCount = 0;
    let lastErrorDetail = '';

    try {
      // Gửi theo cặp 2 ảnh khi chọn từ 2 ảnh trở lên (kể cả số ảnh lẻ, cặp đầu ghép 2 mặt, ảnh lẻ cuối đi riêng)
      const batchSize = files.length >= 2 ? 2 : 1;
      for (let i = 0; i < files.length; i += batchSize) {
        const slice = files.slice(i, i + batchSize);
        setScanProgress({ current: Math.min(i + slice.length, files.length), total: files.length });
        try {
          const compressedList = await Promise.all(slice.map((f) => compressImageFile(f)));
          const res = await surveyApi.scanPaperSurvey(
            compressedList.length > 1 ? { files: compressedList } : { file: compressedList[0] }
          );
          const extracted: ScannedSurveyRow[] = (res.items || []).map((it) => ({
            student_name: it.student_name || '',
            phone: it.phone || '',
            birth_date: it.birth_date || '',
            email: it.email || '',
            grade: it.grade || '',
            majorsText: (it.interested_majors || []).join(', '),
            notes: it.notes || '',
            scan_image_url: it.scan_image_url ?? res.scan_image_url ?? null,
            scan_back_image_url: it.scan_back_image_url ?? null,
          }));
          if (extracted.length > 0) {
            totalAdded += extracted.length;
            setRows((prev) => mergeScannedRows(prev, extracted));
          }
        } catch (err: any) {
          failedCount += slice.length;
          const detail = err?.response?.data?.detail || err?.message || '';
          if (detail) lastErrorDetail = detail;
        }
      }

      if (totalAdded === 0 && failedCount === 0) {
        setErrorMsg('Không tìm thấy thông tin học sinh trong ảnh. Bạn có thể chụp rõ hơn hoặc thêm thủ công bên dưới.');
      } else if (failedCount > 0) {
        setErrorMsg(
          `Đã quét xong (${totalAdded} phiếu). Có ${failedCount} ảnh bị lỗi${lastErrorDetail ? `: ${lastErrorDetail}` : ', bạn kiểm tra lại giúp nhé.'}`
        );
      }
    } finally {
      setIsScanning(false);
      setScanProgress(null);
    }
  };

  const handleExtractText = async () => {
    if (!rawText.trim()) {
      setErrorMsg('Vui lòng dán hoặc nhập thông tin học sinh trước.');
      return;
    }
    setErrorMsg(null);
    setIsScanning(true);
    try {
      const res = await surveyApi.scanPaperSurvey({ rawText });
      const extracted: ScannedSurveyRow[] = (res.items || []).map((it) => ({
        student_name: it.student_name || '',
        phone: it.phone || '',
        birth_date: it.birth_date || '',
        email: it.email || '',
        grade: it.grade || '',
        majorsText: (it.interested_majors || []).join(', '),
        notes: it.notes || '',
      }));
      if (extracted.length === 0) {
        setErrorMsg('Không trích xuất được thông tin học sinh từ đoạn văn bản trên.');
      } else {
        setRows((prev) => mergeScannedRows(prev, extracted));
        setRawText('');
      }
    } catch (err: any) {
      setErrorMsg(err?.response?.data?.detail || 'Lỗi khi trích xuất thông tin.');
    } finally {
      setIsScanning(false);
    }
  };

  const handlePasteClipboard = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text) {
        setRawText((prev) => (prev ? `${prev}\n${text}` : text));
        setErrorMsg(null);
      }
    } catch {
      setErrorMsg('Trình duyệt không cho phép đọc Clipboard tự động, bạn hãy chạm giữ vào ô và chọn Dán.');
    }
  };

  const handleAddEmptyRow = () => {
    setRows((prev) => {
      setExpandedRowIdx(prev.length);
      return [...prev, { student_name: '', phone: '', birth_date: '', email: '', grade: 'Khối 12', majorsText: '' }];
    });
  };

  const handleUpdateRow = (idx: number, field: keyof ScannedSurveyRow, val: string) => {
    setRows((prev) => prev.map((r, i) => (i === idx ? { ...r, [field]: val } : r)));
  };

  const handleRemoveRow = (idx: number) => {
    setRows((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleSaveAll = async () => {
    const validRows = rows.filter((r) => r.student_name.trim() || r.phone.trim());
    if (validRows.length === 0) {
      setErrorMsg('Chưa có dữ liệu học sinh hợp lệ để lưu.');
      return;
    }

    const hasFixedSchoolList = Boolean(fixedTarget?.schools && fixedTarget.schools.length > 0);
    const waypointId = hasFixedSchoolList
      ? (selectedWaypointId || fixedTarget?.waypointId || '')
      : (fixedTarget?.waypointId || selectedWaypointId);
    const selectedSchool = schoolOptions.find((s) => s.waypoint_id === waypointId);
    const tripId = fixedTarget?.tripId || selectedSchool?.trip_id || activeCampaign?.trip_id;
    const campaignId = fixedTarget?.campaignId || selectedCampaignId || undefined;

    if (!waypointId) {
      setErrorMsg(
        fixedTarget
          ? 'Vui lòng chọn Điểm trường để lưu phiếu.'
          : 'Vui lòng chọn Chiến dịch và Điểm trường để lưu phiếu.'
      );
      return;
    }

    setErrorMsg(null);
    setIsSaving(true);
    try {
      const res = await surveyApi.saveScannedSurveys({
        trip_id: tripId,
        campaign_id: campaignId,
        waypoint_id: waypointId,
        items: validRows.map((r) => ({
          student_name: r.student_name.trim(),
          phone: r.phone.trim(),
          birth_date: r.birth_date.trim(),
          email: r.email.trim(),
          grade: r.grade.trim(),
          interested_majors: r.majorsText
            .split(/[,;/]+/)
            .map((m) => m.trim())
            .filter(Boolean),
          notes: r.notes || '',
          scan_image_url: r.scan_image_url || null,
          scan_back_image_url: r.scan_back_image_url || null,
        })),
      });
      const savedCount = res.saved_count ?? 0;
      const skippedDup = (res as any).skipped_duplicates ?? 0;
      if (savedCount === 0 && skippedDup > 0) {
        setErrorMsg(res.message || `Bỏ qua ${skippedDup} phiếu do số điện thoại đã tồn tại ở điểm trường này.`);
        return;
      }
      setRows([]);
      setPreviewUrls([]);
      setRawText('');
      onSaved?.(savedCount);
      onClose();
    } catch (err: any) {
      setErrorMsg(err?.response?.data?.detail || 'Không thể lưu phiếu khảo sát.');
    } finally {
      setIsSaving(false);
    }
  };

  if (!isOpen) return null;

  return (
    <Portal>
      <div
        className="fixed inset-0 z-[10000] bg-slate-900/55 backdrop-blur-xs flex items-start sm:items-center justify-center p-0 sm:p-4"
        onClick={onClose}
      >
        <div
          className="bg-white w-full sm:max-w-3xl rounded-none sm:rounded-2xl h-[100dvh] sm:h-auto sm:max-h-[92dvh] flex flex-col shadow-2xl border-0 sm:border border-slate-200 overflow-hidden"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Header gọn nhẹ */}
          <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between gap-2 bg-white shrink-0">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-xl bg-blue-50 text-[#0f3b7d] flex items-center justify-center shrink-0">
                <Sparkles className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <h3 className="text-sm font-bold text-slate-900 truncate">Scan phiếu khảo sát</h3>
                <p className="text-[11px] text-slate-500 truncate">
                  {fixedTarget
                    ? (fixedTarget.schools?.find((s) => s.waypointId === selectedWaypointId)?.name ||
                        fixedTarget.schoolName)
                    : 'Chọn nhiều ảnh phiếu giấy hoặc dán thông tin'}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Body */}
          <div
            className="flex-1 overflow-y-auto p-3 sm:p-5 space-y-3 bg-slate-50/40"
            onFocusCapture={(e) => {
              const el = e.target as HTMLElement | null;
              if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA')) {
                setTimeout(() => el.scrollIntoView({ behavior: 'smooth', block: 'nearest' }), 250);
              }
            }}
          >
            {/* Chọn Điểm trường ngay trong chuyến đi đang triển khai */}
            {fixedTarget?.schools && fixedTarget.schools.length > 0 && (
              <div className="bg-white rounded-xl border border-slate-200/90 p-3">
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                  Chọn điểm trường lưu phiếu {fixedTarget.campaignName ? `(${fixedTarget.campaignName})` : ''}
                </label>
                <SearchableSelect
                  value={selectedWaypointId}
                  onChange={setSelectedWaypointId}
                  clearable={false}
                  searchableThreshold={1}
                  placeholder="Chọn điểm trường..."
                  searchPlaceholder="Tìm điểm trường..."
                  options={fixedTarget.schools.map((s) => ({
                    value: s.waypointId,
                    label: s.isVisited ? `${s.name} (Đã đến)` : s.name,
                  }))}
                  buttonClassName="py-2 text-xs font-semibold"
                />
              </div>
            )}

            {/* Chọn Chiến dịch & Điểm trường nếu mở từ trang Khảo sát */}
            {!fixedTarget && (
              <div className="bg-white rounded-xl border border-slate-200/90 p-3 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {loadingTargets ? (
                  <div className="sm:col-span-2 flex items-center gap-2 text-xs text-slate-500 py-1">
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Đang tải danh sách chiến dịch...</span>
                  </div>
                ) : (
                  <>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-500 mb-1">Chiến dịch</label>
                      <SearchableSelect
                        value={selectedCampaignId}
                        onChange={handleCampaignChange}
                        clearable={false}
                        searchableThreshold={1}
                        placeholder="Chọn chiến dịch..."
                        searchPlaceholder="Tìm chiến dịch..."
                        options={targets.map((t) => ({
                          value: t.campaign_id,
                          label: t.campaign_name,
                        }))}
                        buttonClassName="py-2 text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-500 mb-1">Điểm trường</label>
                      <SearchableSelect
                        value={selectedWaypointId}
                        onChange={setSelectedWaypointId}
                        clearable={false}
                        searchableThreshold={1}
                        placeholder="Chọn điểm trường..."
                        searchPlaceholder="Tìm điểm trường..."
                        options={schoolOptions.map((s) => ({
                          value: s.waypoint_id,
                          label: s.name,
                        }))}
                        buttonClassName="py-2 text-xs"
                      />
                    </div>
                  </>
                )}
              </div>
            )}

            {/* 2 nút thao tác chính */}
            <div className="bg-white rounded-xl border border-slate-200/90 p-3 space-y-3">
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  disabled={isScanning}
                  onClick={() => {
                    setMode('image');
                    galleryInputRef.current?.click();
                  }}
                  className="py-2.5 px-3 rounded-xl bg-[#0f3b7d] hover:bg-[#0c2f64] text-white text-xs font-bold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60 transition"
                >
                  <ImageIcon className="w-4 h-4" />
                  <span>Chọn ảnh</span>
                </button>

                <button
                  type="button"
                  disabled={isScanning}
                  onClick={() => setMode('text')}
                  className={`py-2.5 px-3 rounded-xl text-xs font-bold flex items-center justify-center gap-2 cursor-pointer transition border ${
                    mode === 'text'
                      ? 'bg-emerald-600 text-white border-emerald-600'
                      : 'bg-slate-50 hover:bg-slate-100 text-slate-700 border-slate-200'
                  }`}
                >
                  <ClipboardPaste className="w-4 h-4" />
                  <span>Dán chữ</span>
                </button>
              </div>

              <input
                ref={galleryInputRef}
                type="file"
                accept="image/*"
                multiple
                onChange={handleImagesPicked}
                className="hidden"
              />

              {mode === 'text' && (
                <div className="space-y-2 pt-1">
                  <textarea
                    rows={3}
                    value={rawText}
                    onChange={(e) => setRawText(e.target.value)}
                    placeholder="Dán tin nhắn Zalo hoặc danh sách học sinh vào đây (VD: Nguyễn Văn A - 0912345678 - Khối 12 - CNTT)..."
                    className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 focus:border-[#0f3b7d] focus:outline-none bg-slate-50 focus:bg-white"
                  />
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={handlePasteClipboard}
                      className="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                    >
                      <ClipboardPaste className="w-3.5 h-3.5" />
                      <span>Dán</span>
                    </button>
                    <button
                      type="button"
                      disabled={isScanning || !rawText.trim()}
                      onClick={handleExtractText}
                      className="px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      {isScanning ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                      <span>Trích xuất</span>
                    </button>
                  </div>
                </div>
              )}

              {isScanning && (
                <div className="flex items-center justify-center gap-2 py-2.5 px-3 bg-blue-50/80 rounded-xl border border-blue-100 text-xs font-semibold text-[#0f3b7d]">
                  <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                  <span>
                    {scanProgress && scanProgress.total > 1
                      ? `Đang quét ảnh ${scanProgress.current}/${scanProgress.total}...`
                      : 'Đang đọc và trích xuất thông tin...'}
                  </span>
                </div>
              )}

              {previewUrls.length > 0 && mode === 'image' && !isScanning && (
                <div className="flex items-center gap-2 overflow-x-auto py-1">
                  {previewUrls.map((url, i) => (
                    <img
                      key={i}
                      src={url}
                      alt={`Ảnh ${i + 1}`}
                      className="w-11 h-11 object-cover rounded-lg border border-slate-200 shrink-0"
                    />
                  ))}
                  <span className="text-[11px] text-slate-500 pl-1 shrink-0">
                    Đã quét {previewUrls.length} ảnh
                  </span>
                </div>
              )}
            </div>

            {errorMsg && (
              <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{errorMsg}</span>
              </div>
            )}

            {/* Danh sách kết quả đơn giản (Bảng trên PC, Thẻ gọn trên Mobile) */}
            <div className="bg-white rounded-xl border border-slate-200/90 p-3 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                  Danh sách học sinh ({rows.length})
                </span>
                <button
                  type="button"
                  onClick={handleAddEmptyRow}
                  className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Thêm dòng</span>
                </button>
              </div>

              {rows.length === 0 ? (
                <p className="text-xs text-slate-400 text-center py-5">
                  Chưa có dữ liệu. Hãy chọn ảnh hoặc dán thông tin ở trên.
                </p>
              ) : (
                <>
                  {/* Giao diện Bảng gọn trên Máy tính */}
                  <div className="hidden md:block overflow-x-auto border border-slate-200/80 rounded-xl">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="bg-slate-50 text-slate-500 font-semibold border-b border-slate-200/80">
                          <th className="py-2 px-2.5 w-8 text-center">#</th>
                          <th className="py-2 px-2">Họ và tên</th>
                          <th className="py-2 px-2 w-28">Số điện thoại</th>
                          <th className="py-2 px-2 w-24">Ngày sinh</th>
                          <th className="py-2 px-2 w-36">Email</th>
                          <th className="py-2 px-2 w-20">Khối</th>
                          <th className="py-2 px-2">Ngành quan tâm</th>
                          <th className="py-2 px-2 w-9"></th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {rows.map((row, idx) => (
                          <tr key={idx} className="hover:bg-slate-50/70">
                            <td className="py-1.5 px-2 text-center font-semibold text-slate-400">{idx + 1}</td>
                            <td className="py-1.5 px-1.5">
                              <input
                                type="text"
                                value={row.student_name}
                                onChange={(e) => handleUpdateRow(idx, 'student_name', e.target.value)}
                                placeholder="Họ và tên"
                                className="w-full px-2 py-1 text-xs rounded-md border border-slate-200 bg-white focus:border-[#0f3b7d] focus:outline-none"
                              />
                            </td>
                            <td className="py-1.5 px-1.5">
                              <input
                                type="tel"
                                value={row.phone}
                                onChange={(e) => handleUpdateRow(idx, 'phone', e.target.value)}
                                placeholder="SĐT"
                                className="w-full px-2 py-1 text-xs rounded-md border border-slate-200 bg-white focus:border-[#0f3b7d] focus:outline-none"
                              />
                            </td>
                            <td className="py-1.5 px-1.5">
                              <input
                                type="text"
                                value={row.birth_date}
                                onChange={(e) => handleUpdateRow(idx, 'birth_date', e.target.value)}
                                placeholder="dd/mm/yyyy"
                                className="w-full px-2 py-1 text-xs rounded-md border border-slate-200 bg-white focus:border-[#0f3b7d] focus:outline-none"
                              />
                            </td>
                            <td className="py-1.5 px-1.5">
                              <input
                                type="email"
                                value={row.email}
                                onChange={(e) => handleUpdateRow(idx, 'email', e.target.value)}
                                placeholder="Email"
                                className="w-full px-2 py-1 text-xs rounded-md border border-slate-200 bg-white focus:border-[#0f3b7d] focus:outline-none"
                              />
                            </td>
                            <td className="py-1.5 px-1.5">
                              <input
                                type="text"
                                value={row.grade}
                                onChange={(e) => handleUpdateRow(idx, 'grade', e.target.value)}
                                placeholder="Khối"
                                className="w-full px-2 py-1 text-xs rounded-md border border-slate-200 bg-white focus:border-[#0f3b7d] focus:outline-none"
                              />
                            </td>
                            <td className="py-1.5 px-1.5">
                              <input
                                type="text"
                                value={row.majorsText}
                                onChange={(e) => handleUpdateRow(idx, 'majorsText', e.target.value)}
                                placeholder="Ngành quan tâm"
                                className="w-full px-2 py-1 text-xs rounded-md border border-slate-200 bg-white focus:border-[#0f3b7d] focus:outline-none"
                              />
                            </td>
                            <td className="py-1.5 px-1.5 text-center">
                              <button
                                type="button"
                                onClick={() => handleRemoveRow(idx)}
                                className="p-1 text-slate-400 hover:text-rose-600 rounded cursor-pointer"
                                title="Xóa"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {/* Giao diện Thẻ thu gọn trên Điện thoại (chỉ mở khi bấm vào) */}
                  <div className="md:hidden space-y-1.5">
                    {rows.map((row, idx) => {
                      const isExpanded = expandedRowIdx === idx;
                      const summaryParts = [row.phone.trim(), row.grade.trim(), row.majorsText.trim()].filter(Boolean);
                      return (
                        <div
                          key={idx}
                          className={`rounded-xl border transition ${
                            isExpanded
                              ? 'bg-white border-[#0f3b7d]/40 p-2.5 space-y-1.5 shadow-2xs'
                              : 'bg-slate-50/80 border-slate-200/80 px-2.5 py-2'
                          }`}
                        >
                          <div
                            onClick={() => setExpandedRowIdx((prev) => (prev === idx ? null : idx))}
                            className="flex items-center justify-between gap-2 cursor-pointer select-none"
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <span className="text-[11px] font-bold text-[#0f3b7d] w-5 shrink-0">#{idx + 1}</span>
                              <div className="min-w-0">
                                <p className={`text-xs font-bold truncate ${row.student_name.trim() ? 'text-slate-900' : 'text-slate-400 italic'}`}>
                                  {row.student_name.trim() || 'Chưa có tên (bấm để nhập)'}
                                </p>
                                {!isExpanded && summaryParts.length > 0 && (
                                  <p className="text-[11px] text-slate-500 truncate mt-0.5">
                                    {summaryParts.join(' · ')}
                                  </p>
                                )}
                              </div>
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              <ChevronDown
                                className={`w-4 h-4 text-slate-400 transition-transform ${isExpanded ? 'rotate-180 text-[#0f3b7d]' : ''}`}
                              />
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  if (expandedRowIdx === idx) setExpandedRowIdx(null);
                                  handleRemoveRow(idx);
                                }}
                                className="p-1 text-slate-400 hover:text-rose-600 rounded-lg cursor-pointer shrink-0"
                                title="Xóa"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>

                          {isExpanded && (
                            <div className="pt-1.5 border-t border-slate-100 space-y-1.5">
                              <input
                                type="text"
                                value={row.student_name}
                                onChange={(e) => handleUpdateRow(idx, 'student_name', e.target.value)}
                                placeholder="Họ và tên"
                                className="w-full px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 bg-white focus:border-[#0f3b7d] focus:outline-none"
                              />
                              <div className="grid grid-cols-5 gap-1.5">
                                <input
                                  type="tel"
                                  value={row.phone}
                                  onChange={(e) => handleUpdateRow(idx, 'phone', e.target.value)}
                                  placeholder="SĐT"
                                  className="col-span-3 px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 bg-white focus:border-[#0f3b7d] focus:outline-none"
                                />
                                <input
                                  type="text"
                                  value={row.grade}
                                  onChange={(e) => handleUpdateRow(idx, 'grade', e.target.value)}
                                  placeholder="Khối"
                                  className="col-span-2 px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 bg-white focus:border-[#0f3b7d] focus:outline-none"
                                />
                              </div>
                              <div className="grid grid-cols-2 gap-1.5">
                                <input
                                  type="text"
                                  value={row.birth_date}
                                  onChange={(e) => handleUpdateRow(idx, 'birth_date', e.target.value)}
                                  placeholder="Ngày sinh (dd/mm/yyyy)"
                                  className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 bg-white focus:border-[#0f3b7d] focus:outline-none"
                                />
                                <input
                                  type="email"
                                  value={row.email}
                                  onChange={(e) => handleUpdateRow(idx, 'email', e.target.value)}
                                  placeholder="Email"
                                  className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 bg-white focus:border-[#0f3b7d] focus:outline-none"
                                />
                              </div>
                              <input
                                type="text"
                                value={row.majorsText}
                                onChange={(e) => handleUpdateRow(idx, 'majorsText', e.target.value)}
                                placeholder="Ngành quan tâm (cách nhau dấu phẩy)"
                                className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 bg-white focus:border-[#0f3b7d] focus:outline-none"
                              />
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </>
              )}
            </div>
          </div>

          {/* Footer */}
          <div className="px-4 py-3 border-t border-slate-100 bg-white flex items-center justify-between gap-2 shrink-0">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold cursor-pointer"
            >
              Đóng
            </button>
            <button
              type="button"
              disabled={isSaving || isScanning || rows.length === 0}
              onClick={handleSaveAll}
              className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              {isSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
              <span>Lưu {rows.length > 0 ? `${rows.length} phiếu` : 'vào khảo sát'}</span>
            </button>
          </div>
        </div>
      </div>
    </Portal>
  );
};
