export interface SurveyExportItem {
  id?: string;
  student_name: string;
  phone: string;
  birth_date?: string;
  email?: string;
  grade?: string;
  school_name?: string;
  campaign_name?: string;
  trip_name?: string;
  interested_majors?: string[];
  answers?: Record<string, any>;
  notes?: string;
  source?: string;
  collected_by_staff_name?: string;
  created_at?: string;
}

export const buildSurveyExportPayload = (
  items: SurveyExportItem[],
  campaignName?: string
) => {
  const title = campaignName
    ? `DANH SÁCH HỌC SINH KHẢO SÁT - CHIẾN DỊCH: ${campaignName.toUpperCase()}`
    : 'DANH SÁCH HỌC SINH ĐIỀN PHIẾU KHẢO SÁT NGUYỆN VỌNG TUYỂN SINH';

  const isCoreQuestionKey = (key: string) => {
    const kl = key.trim().toLowerCase();
    if (['student_name', 'phone', 'grade', 'majors', 'notes'].includes(kl)) return true;
    if (
      kl.includes('họ và tên') ||
      kl.includes('họ tên') ||
      kl.includes('tên học sinh') ||
      kl.includes('số điện thoại') ||
      kl.includes('khối lớp') ||
      kl.includes('lớp hiện tại') ||
      kl === 'lớp' ||
      kl.includes('ngành học') ||
      kl.includes('ghi chú')
    ) {
      return true;
    }
    return false;
  };

  const customQuestionKeys = new Set<string>();
  items.forEach((item) => {
    if (item.answers && typeof item.answers === 'object') {
      Object.keys(item.answers).forEach((k) => {
        if (!isCoreQuestionKey(k)) {
          customQuestionKeys.add(k);
        }
      });
    }
  });
  const customQuestionsList = Array.from(customQuestionKeys);

  const headerRow: string[] = [
    'STT',
    'Họ và tên học sinh',
    'Số điện thoại',
    'Ngày sinh',
    'Email',
    'Lớp',
    'Điểm trường',
    'Chiến dịch tuyển sinh',
    'Đợt thực địa',
    'Ngành học quan tâm',
    ...customQuestionsList,
    'Ghi chú / Nguyện vọng khác',
    'Người thu (CTV)',
    'Nguồn thu',
    'Thời gian gửi',
  ];

  const formatSourceLabel = (src?: string) => {
    if (!src || src === 'QR_ONLINE') return 'Mã QR Online';
    if (src === 'PAPER_SCAN') return 'Scan phiếu giấy';
    if (src === 'GOOGLE_FORM_API' || src === 'GOOGLE_FORM_WEBHOOK' || src === 'GOOGLE_FORM') return 'Google Form';
    if (src === 'GOOGLE_SHEET_IMPORT') return 'Import Excel/Sheet';
    return src;
  };

  const dataRows: any[][] = items.map((item, index) => {
    let phoneStr = (item.phone || '').trim();
    if (phoneStr.startsWith('+84')) {
      phoneStr = '0' + phoneStr.slice(3).replace(/\D/g, '');
    } else if (/^84\d{9}$/.test(phoneStr)) {
      phoneStr = '0' + phoneStr.slice(2);
    } else if (/^\d{9}$/.test(phoneStr)) {
      phoneStr = '0' + phoneStr;
    }

    const majorsStr = Array.isArray(item.interested_majors)
      ? item.interested_majors.join(', ')
      : (item.interested_majors || '');

    const customValues = customQuestionsList.map((qKey) => {
      const val = item.answers?.[qKey];
      if (val === undefined || val === null) return '';
      if (Array.isArray(val)) return val.join(', ');
      return String(val);
    });

    return [
      index + 1,
      item.student_name || 'Học sinh',
      phoneStr,
      item.birth_date || '',
      item.email || '',
      item.grade || '',
      item.school_name || 'Chưa cập nhật',
      item.campaign_name || 'Chiến dịch tuyển sinh',
      item.trip_name || '',
      majorsStr,
      ...customValues,
      item.notes || '',
      item.collected_by_staff_name || '',
      formatSourceLabel(item.source),
      item.created_at || '',
    ];
  });

  return { title, headerRow, dataRows };
};

/**
 * Xuất danh bạ học sinh điền phiếu khảo sát qua QR ra file Excel (.xlsx)
 * Tự động tạo các cột cho các câu hỏi tùy biến động (Google Form style)
 */
export const exportSurveysToExcel = async (
  items: SurveyExportItem[],
  campaignName?: string
) => {
  const xlsxMod: any = await import('xlsx');
  const XLSX = xlsxMod?.utils ? xlsxMod : xlsxMod?.default;
  const wb = XLSX.utils.book_new();

  const exportDate = new Date().toLocaleString('vi-VN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Asia/Ho_Chi_Minh',
  });

  const { title, headerRow, dataRows } = buildSurveyExportPayload(items, campaignName);

  const sheetRows: any[][] = [
    [title],
    [`Thời điểm xuất báo cáo: ${exportDate}`],
    [`Tổng số phiếu thu được: ${items.length} học sinh`],
    [],
    headerRow,
    ...dataRows,
  ];

  const ws = XLSX.utils.aoa_to_sheet(sheetRows);

  // Định dạng độ rộng cột khớp chính xác với 14 cột cố định (+ các cột câu hỏi tùy biến)
  const customCount = Math.max(0, headerRow.length - 14);
  ws['!cols'] = [
    { wch: 6 },  // STT
    { wch: 24 }, // Họ và tên học sinh
    { wch: 15 }, // Số điện thoại
    { wch: 14 }, // Ngày sinh
    { wch: 26 }, // Email
    { wch: 10 }, // Lớp
    { wch: 28 }, // Điểm trường
    { wch: 26 }, // Chiến dịch tuyển sinh
    { wch: 20 }, // Đợt thực địa
    { wch: 36 }, // Ngành học quan tâm
    ...Array.from({ length: customCount }, () => ({ wch: 24 })),
    { wch: 28 }, // Ghi chú / Nguyện vọng khác
    { wch: 22 }, // Người thu (CTV)
    { wch: 16 }, // Nguồn thu
    { wch: 18 }, // Thời gian gửi
  ];

  XLSX.utils.book_append_sheet(wb, ws, 'Danh sách học sinh');

  const safeFileName = (campaignName || 'tat_ca')
    .replace(/[^a-zA-Z0-9_\u00C0-\u1EF9-]/g, '_')
    .toLowerCase();
  
  const todayStr = new Date().toISOString().slice(0, 10);
  XLSX.writeFile(wb, `khao_sat_tuyen_sinh_${safeFileName}_${todayStr}.xlsx`);
};
