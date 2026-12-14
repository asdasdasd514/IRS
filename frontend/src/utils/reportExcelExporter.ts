import * as XLSX from 'xlsx';
import type { GoogleSheetTabSpec } from './googleSheetsExport';
import { formatDate, formatDateTime } from './formatters';

/**
 * Xuất file Excel báo cáo chuyến đi lẻ (tinh gọn 7 cột, không quán ăn, không tỷ lệ %)
 */
export const exportReportToExcel = (report: Report | any) => {
  const wb = XLSX.utils.book_new();

  const tripName = report.trip_name || 'Lộ trình tuyển sinh';
  const tripCode = report.trip_code || report.trip_id || '';
  const createdDate = report.created_at
    ? formatDateTime(report.created_at)
    : formatDateTime(new Date());

  const totalSchools = report.total_schools || 0;
  const schoolsVisited = report.schools_visited || 0;
  const totalTickets = report.total_tickets || 0;

  // Sheet 1: Báo cáo kết quả công tác
  const sheetRows: any[][] = [
    ['BÁO CÁO CÔNG TÁC TUYỂN SINH THỰC ĐỊA'],
    [],
    ['1. THÔNG TIN CHUNG'],
    ['Tên chuyến đi:', tripName],
    ['Mã chuyến đi:', tripCode],
    ['Mã chiến dịch liên kết:', report.campaign_id || 'N/A'],
    ['Thời điểm lập báo cáo:', createdDate],
    ['Trạng thái chuyến đi:', 'Hoàn thành'],
    [],
    ['2. KẾT QUẢ NHANH'],
    ['Chỉ số đánh giá', 'Kết quả thực đạt', 'Đơn vị tính', 'Ghi chú'],
    ['Số trường mục tiêu', totalSchools, 'Trường', 'Toàn bộ điểm trường được quy hoạch'],
    ['Số trường đã tiếp cận thành công', schoolsVisited, 'Trường', 'Đã làm việc và tư vấn trực tiếp'],
    ['Tổng số phiếu tuyển sinh thu được', totalTickets, 'Phiếu', 'Tổng hợp từ các buổi làm việc thực địa'],
    [],
    ['3. BẢNG KẾT QUẢ THỰC ĐỊA CÁC ĐIỂM TRƯỜNG'],
    [
      'STT',
      'Tên trường học',
      'Địa chỉ',
      'Thời gian ghé',
      'Ban Giám Hiệu / Người tiếp đón',
      'Số phiếu thu',
      'Ghi chú / Đánh giá thực địa',
    ],
  ];

  const schools = report.schools_data || [];
  if (schools.length > 0) {
    schools.forEach((s: any, idx: number) => {
      const ticketsCount =
        s.tickets_collected != null && s.tickets_collected > 0
          ? s.tickets_collected
          : Array.isArray(s.tickets) && s.tickets.length > 0
            ? ((s.tickets.reduce((acc: number, t: any) => acc + (t.tickets_collected || 0), 0)) || s.tickets.length)
            : (report.schools_data && report.schools_data.length === 1 && (report.total_tickets || 0) > 0)
              ? report.total_tickets
              : (s.tickets_collected || 0);
      const visitedTime = s.visited_at
        ? formatDateTime(s.visited_at)
        : (s.is_visited ? 'Đã hoàn tất' : 'Chưa tiếp cận');

      const contacts: string[] = [];
      if (s.principal_name) contacts.push(`HT: ${s.principal_name}${s.principal_phone ? ` (${s.principal_phone})` : ''}`);
      if (s.vice_principal_name) contacts.push(`Phó HT: ${s.vice_principal_name}${s.vice_principal_phone ? ` (${s.vice_principal_phone})` : ''}`);
      if (s.representative_name) contacts.push(`Đại diện: ${s.representative_name}`);
      const contactStr = contacts.length > 0 ? contacts.join('; ') : (s.contact_name || s.phone || 'Chưa cập nhật');

      const notes = s.notes || s.contact_process || (s.is_visited ? 'Đã hoàn tất tiếp cận và thu phiếu' : 'Chưa tiếp cận');

      sheetRows.push([
        idx + 1,
        s.name || '',
        s.address || 'Chưa có địa chỉ',
        visitedTime,
        contactStr,
        ticketsCount,
        notes,
      ]);
    });

    sheetRows.push([
      'TỔNG',
      `${schools.length} trường`,
      '',
      '',
      '',
      totalTickets,
      '',
    ]);
  } else {
    sheetRows.push([1, 'Chưa có thông tin điểm trường', '', '', '', 0, '']);
  }

  sheetRows.push([]);
  sheetRows.push(['4. NHẬN XÉT & ĐỀ XUẤT CỦA ĐOÀN CÔNG TÁC']);
  sheetRows.push(['- Thuận lợi: Ban Giám hiệu các trường nhiệt tình đón tiếp; học sinh chủ động tìm hiểu các chuyên ngành.']);
  sheetRows.push([`- Tổng số phiếu thu thập được: ${totalTickets} phiếu.`]);
  sheetRows.push(['- Đề xuất: Bàn giao phiếu thu thập cho bộ phận tuyển sinh tiến hành tư vấn chuyên sâu 1-1.']);

  const ws = XLSX.utils.aoa_to_sheet(sheetRows);
  ws['!cols'] = [
    { wch: 6 },
    { wch: 32 },
    { wch: 42 },
    { wch: 22 },
    { wch: 35 },
    { wch: 14 },
    { wch: 45 },
  ];
  XLSX.utils.book_append_sheet(wb, ws, 'Báo cáo chuyến đi');

  // Kiểm tra nếu có dữ liệu học sinh nộp qua QR, xuất thêm Sheet 2: Danh bạ học sinh
  const studentRows: any[][] = [
    ['DANH SÁCH HỌC SINH THU THẬP TỪ MÃ QR ONLINE'],
    [`Chuyến đi: ${tripName}`],
    [],
    ['STT', 'Họ và tên', 'Số điện thoại', 'Khối lớp', 'Ngành quan tâm', 'Điểm trường', 'Thời gian nộp'],
  ];
  let studentCount = 0;
  schools.forEach((s: any) => {
    const tickets = s.tickets || [];
    tickets.forEach((t: any) => {
      if (t.student_name || t.source === 'QR_ONLINE') {
        studentCount++;
        studentRows.push([
          studentCount,
          t.student_name || 'Khuyết danh',
          t.phone || '',
          t.grade || '12',
          Array.isArray(t.interested_majors) ? t.interested_majors.join(', ') : (t.interested_majors || ''),
          s.name || '',
          t.created_at ? formatDateTime(t.created_at) : '',
        ]);
      }
    });
  });

  if (studentCount > 0) {
    const wsStudents = XLSX.utils.aoa_to_sheet(studentRows);
    wsStudents['!cols'] = [
      { wch: 6 },
      { wch: 25 },
      { wch: 15 },
      { wch: 10 },
      { wch: 35 },
      { wch: 30 },
      { wch: 20 },
    ];
    XLSX.utils.book_append_sheet(wb, wsStudents, 'Danh bạ học sinh (QR)');
  }

  const safeTitle = tripName
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9_\- ]/g, '')
    .trim()
    .replace(/\s+/g, '_');
  const nowStr = new Date().toISOString().slice(0, 10);
  const filename = `Bao_cao_${safeTitle || 'trip'}_${nowStr}.xlsx`;

  XLSX.writeFile(wb, filename);
};

/**
 * Xuất file Excel Báo Cáo Tổng Hợp Toàn Chiến Dịch (2 Bảng: Theo đợt + Tích lũy theo trường)
 */
export const exportCampaignSummaryToExcel = (summary: any) => {
  const wb = XLSX.utils.book_new();

  const cName = summary.campaign_name || 'Chiến dịch tuyển sinh';
  const cCode = summary.campaign_code || summary.campaign_id || '';
  const totalRounds = summary.total_rounds || 0;
  const totalSchools = summary.total_schools || 0;
  const totalTickets = summary.total_tickets || 0;

  const rows: any[][] = [
    ['BÁO CÁO TỔNG HỢP TOÀN CHIẾN DỊCH TUYỂN SINH'],
    [],
    ['1. THÔNG TIN CHIẾN DỊCH'],
    ['Tên chiến dịch:', cName],
    ['Mã chiến dịch:', cCode],
    ['Thời gian thực hiện:', summary.start_date ? `${formatDate(summary.start_date)} - ${summary.end_date ? formatDate(summary.end_date) : ''}` : '2026'],
    ['Quy mô thực hiện:', `${totalRounds} đợt công tác`],
    ['Số trường mục tiêu:', `${totalSchools} trường`],
    ['Tổng số phiếu tích lũy:', `${totalTickets} phiếu`],
    [],
    ['2. BẢNG 1: TỔNG HỢP TIẾN ĐỘ & PHIẾU THU THEO TỪNG ĐỢT'],
    [
      'Đợt',
      'Mã chuyến đi',
      'Tên chuyến đi',
      'Ngày thực hiện',
      'Trưởng đoàn',
      'Số trường ghé',
      'Số phiếu thu',
      'Trạng thái',
    ],
  ];

  const rounds = summary.rounds_data || [];
  if (rounds.length > 0) {
    rounds.forEach((r: any) => {
      rows.push([
        r.round_name || `Đợt ${r.round_number}`,
        r.trip_code || r.trip_id || '',
        r.trip_name || '',
        r.date ? formatDate(r.date) : '',
        r.leader_name || 'Chưa phân công',
        r.schools_count || 0,
        r.tickets_collected || 0,
        r.status || 'Hoàn thành',
      ]);
    });
    rows.push([
      'TỔNG CỘNG',
      '',
      `${totalRounds} đợt công tác`,
      '',
      '',
      `${totalSchools} trường`,
      totalTickets,
      '',
    ]);
  } else {
    rows.push(['Không có đợt công tác nào', '', '', '', '', 0, 0, '']);
  }

  rows.push([]);
  rows.push(['3. BẢNG 2: TỔNG HỢP KẾT QUẢ TÍCH LŨY THEO TỪNG ĐIỂM TRƯỜNG']);
  rows.push([
    'STT',
    'Tên trường học',
    'Địa chỉ',
    'Các đợt đã ghé',
    'Tổng phiếu thu tích lũy',
    'Ban Giám Hiệu / Người liên hệ',
    'Ghi chú đánh giá chung',
  ]);

  const schools = summary.schools_data || [];
  if (schools.length > 0) {
    schools.forEach((s: any, idx: number) => {
      rows.push([
        idx + 1,
        s.name || '',
        s.address || 'Chưa có địa chỉ',
        s.rounds_display || `${s.total_visits || 0} lần`,
        s.total_tickets || 0,
        s.contact_person || 'Chưa cập nhật',
        s.notes || '',
      ]);
    });
    rows.push([
      'TỔNG',
      `${schools.length} trường đối tác`,
      '',
      '',
      totalTickets,
      '',
      '',
    ]);
  } else {
    rows.push([1, 'Chưa có dữ liệu trường học', '', '', 0, '', '']);
  }

  rows.push([]);
  rows.push(['4. ĐÁNH GIÁ CHUNG TOÀN CHIẾN DỊCH']);
  rows.push([`- Toàn chiến dịch đã hoàn thành ${totalRounds} đợt công tác tại ${totalSchools} điểm trường đối tác.`]);
  rows.push([`- Tổng số phiếu tuyển sinh thu được: ${totalTickets} phiếu.`]);
  rows.push(['- Chiến dịch đạt hiệu quả cao, các điểm trường đều duy trì mối quan hệ hợp tác tốt đẹp với nhà trường.']);

  const ws = XLSX.utils.aoa_to_sheet(rows);
  ws['!cols'] = [
    { wch: 14 },
    { wch: 30 },
    { wch: 38 },
    { wch: 24 },
    { wch: 22 },
    { wch: 32 },
    { wch: 16 },
    { wch: 18 },
  ];
  XLSX.utils.book_append_sheet(wb, ws, 'Tổng hợp toàn chiến dịch');

  const safeTitle = cName
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9_\- ]/g, '')
    .trim()
    .replace(/\s+/g, '_');
  const nowStr = new Date().toISOString().slice(0, 10);
  const filename = `Bao_cao_tong_hop_${safeTitle || 'campaign'}_${nowStr}.xlsx`;

  XLSX.writeFile(wb, filename);
};

/**
 * Xuất file Excel Danh Sách Học Sinh Khảo Sát Tuyển Sinh
 */
export const exportSurveyResponsesToExcel = (responses: any[], title = 'Danh_sach_hoc_sinh_khao_sat') => {
  const wb = XLSX.utils.book_new();

  const rows: any[][] = [
    ['DANH SÁCH HỌC SINH KHẢO SÁT & QUAN TÂM TUYỂN SINH'],
    [`Thời điểm xuất: ${formatDateTime(new Date())}`],
    [`Tổng số học sinh: ${responses.length}`],
    [],
    [
      'STT',
      'Họ và tên học sinh',
      'Số điện thoại',
      'Khối lớp',
      'Ngành quan tâm',
      'Điểm trường',
      'Mã chiến dịch',
      'Nguồn thu phiếu',
      'Thời gian nộp',
    ],
  ];

  responses.forEach((item, idx) => {
    const majorsStr = Array.isArray(item.interested_majors)
      ? item.interested_majors.join(', ')
      : item.interested_majors || '';
    const createdStr = item.created_at
      ? formatDateTime(item.created_at)
      : '';

    rows.push([
      idx + 1,
      item.student_name || 'Khuyết danh',
      item.phone || '',
      item.grade || '12',
      majorsStr,
      item.school_name || '',
      item.campaign_id || '',
      item.source === 'QR_ONLINE' ? 'Mã QR Online' : 'Nhập tay',
      createdStr,
    ]);
  });

  const ws = XLSX.utils.aoa_to_sheet(rows);
  ws['!cols'] = [
    { wch: 6 },
    { wch: 25 },
    { wch: 15 },
    { wch: 10 },
    { wch: 35 },
    { wch: 30 },
    { wch: 16 },
    { wch: 16 },
    { wch: 20 },
  ];
  XLSX.utils.book_append_sheet(wb, ws, 'Danh sách học sinh');

  const nowStr = new Date().toISOString().slice(0, 10);
  const safeFilename = `${title.replace(/\s+/g, '_')}_${nowStr}.xlsx`;
  XLSX.writeFile(wb, safeFilename);
};

const _buildSingleReportTab = (report: Report | any, tabTitle: string = 'Báo cáo chuyến đi'): {
  tab: GoogleSheetTabSpec;
  studentRows: any[][];
} => {
  const tripName = report.trip_name || 'Lộ trình tuyển sinh';
  const tripCode = report.trip_code || report.trip_id || '';
  const createdDate = report.created_at
    ? formatDateTime(report.created_at)
    : formatDateTime(new Date());

  const totalSchools = report.total_schools || 0;
  const schoolsVisited = report.schools_visited || 0;
  const totalTickets = report.total_tickets || 0;
  const schools = report.schools_data || [];

  const rows: any[][] = [];
  const sectionRows: number[] = [];
  const headerRows: number[] = [];
  const totalRows: number[] = [];

  const banner = `BÁO CÁO CÔNG TÁC TUYỂN SINH THỰC ĐỊA - ${tripName.toUpperCase()}`;
  rows.push([banner]);
  rows.push([]);

  sectionRows.push(rows.length);
  rows.push(['1. THÔNG TIN CHUNG']);
  rows.push(['Tên chuyến đi:', tripName]);
  rows.push(['Mã chuyến đi:', tripCode]);
  rows.push(['Mã chiến dịch liên kết:', report.campaign_id || 'N/A']);
  rows.push(['Thời điểm lập báo cáo:', createdDate]);
  rows.push(['Trạng thái chuyến đi:', 'Hoàn thành']);
  rows.push([]);

  sectionRows.push(rows.length);
  rows.push(['2. KẾT QUẢ NHANH']);
  headerRows.push(rows.length);
  rows.push(['Chỉ số đánh giá', 'Kết quả thực đạt', 'Đơn vị tính', 'Ghi chú']);
  rows.push(['Số trường mục tiêu', totalSchools, 'Trường', 'Toàn bộ điểm trường được quy hoạch']);
  rows.push(['Số trường đã tiếp cận thành công', schoolsVisited, 'Trường', 'Đã làm việc và tư vấn trực tiếp']);
  rows.push(['Tổng số phiếu tuyển sinh thu được', totalTickets, 'Phiếu', 'Tổng hợp từ các buổi làm việc thực địa']);
  rows.push([]);

  sectionRows.push(rows.length);
  rows.push(['3. BẢNG KẾT QUẢ THỰC ĐỊA CÁC ĐIỂM TRƯỜNG']);
  const table3HeaderIdx = rows.length;
  headerRows.push(table3HeaderIdx);
  rows.push([
    'STT',
    'Tên trường học',
    'Địa chỉ',
    'Thời gian ghé',
    'Số phiếu thu',
  ]);

  const studentRows: any[][] = [];

  if (schools.length > 0) {
    schools.forEach((s: any, idx: number) => {
      const ticketsCount =
        s.tickets_collected != null && s.tickets_collected > 0
          ? s.tickets_collected
          : Array.isArray(s.tickets) && s.tickets.length > 0
            ? ((s.tickets.reduce((acc: number, t: any) => acc + (t.tickets_collected || 0), 0)) || s.tickets.length)
            : (schools.length === 1 && totalTickets > 0)
              ? totalTickets
              : (s.tickets_collected || 0);
      const visitedTime = s.visited_at
        ? formatDateTime(s.visited_at)
        : (s.is_visited ? 'Đã hoàn tất' : 'Chưa tiếp cận');

      rows.push([idx + 1, s.name || '', s.address || 'Chưa có địa chỉ', visitedTime, ticketsCount]);

      (s.tickets || []).forEach((t: any) => {
        if (t.student_name || t.source === 'QR_ONLINE') {
          studentRows.push([
            studentRows.length + 1,
            t.student_name || 'Khuyết danh',
            t.phone || '',
            t.grade || '12',
            Array.isArray(t.interested_majors) ? t.interested_majors.join(', ') : (t.interested_majors || ''),
            s.name || '',
            tabTitle,
            t.created_at ? formatDateTime(t.created_at) : '',
          ]);
        }
      });
    });

    const table3DataEndIdx = rows.length;
    totalRows.push(rows.length);
    rows.push(['TỔNG', `${schools.length} trường`, '', '', totalTickets]);

    const fieldNotes = Array.isArray(report.field_notes) ? report.field_notes : [];
    if (fieldNotes.length > 0) {
      rows.push([]);
      sectionRows.push(rows.length);
      rows.push(['4. GHI CHÚ THỰC ĐỊA TRONG CHUYẾN ĐI']);
      headerRows.push(rows.length);
      rows.push(['STT', 'Điểm trường', 'Phân loại', 'Nội dung ghi chú', 'Người ghi / Thời gian']);
      fieldNotes.forEach((fn: any, idx: number) => {
        const metaParts = [fn.author_name, fn.created_at ? formatDateTime(fn.created_at) : ''].filter(Boolean);
        rows.push([
          idx + 1,
          fn.school_name || '',
          fn.category || 'Ghi chú thực địa',
          fn.content || '',
          metaParts.join(' • '),
        ]);
      });
    }

    return {
      tab: {
        title: tabTitle,
        banner_title: banner,
        rows,
        section_row_indices: sectionRows,
        header_row_indices: headerRows,
        total_row_indices: totalRows,
        freeze_rows: 1,
        chart: schools.length > 0 ? {
          title: `Số phiếu thu theo từng điểm trường (${tabTitle})`,
          chart_type: 'COLUMN',
          domain_col: 1,
          series_col: 4,
          start_row: table3HeaderIdx,
          end_row: table3DataEndIdx,
          x_title: 'Điểm trường',
          y_title: 'Số phiếu thu',
        } : null,
      },
      studentRows,
    };
  }

  rows.push([1, 'Chưa có thông tin điểm trường', '', '', 0]);
  return {
    tab: {
      title: tabTitle,
      banner_title: banner,
      rows,
      section_row_indices: sectionRows,
      header_row_indices: headerRows,
      total_row_indices: totalRows,
      freeze_rows: 1,
      chart: null,
    },
    studentRows,
  };
};

const _buildStudentSurveyTab = (studentRows: any[][]): GoogleSheetTabSpec => {
  const banner = 'DANH SÁCH KHẢO SÁT HỌC SINH';
  const stuHeader = ['STT', 'Họ và tên', 'Số điện thoại', 'Khối lớp', 'Ngành quan tâm', 'Điểm trường', 'Đợt', 'Thời gian nộp'];
  const rows: any[][] = [
    [banner],
    [],
    stuHeader,
    ...studentRows,
  ];
  const headerIndices = [2];
  const sectionIndices: number[] = [];

  // Thống kê ngành học được quan tâm nhất
  const majorCounts: Record<string, number> = {};
  studentRows.forEach((r) => {
    const rawMajors = String(r[4] || '').trim();
    if (!rawMajors) return;
    rawMajors.split(',').forEach((m) => {
      const clean = m.trim();
      if (clean) {
        majorCounts[clean] = (majorCounts[clean] || 0) + 1;
      }
    });
  });

  const sortedMajors = Object.entries(majorCounts).sort((a, b) => b[1] - a[1]);
  let chartSpec: GoogleSheetTabSpec['chart'] = null;
  if (sortedMajors.length > 0) {
    rows.push([]);
    sectionIndices.push(rows.length);
    rows.push(['', 'THỐNG KÊ NGÀNH HỌC ĐƯỢC QUAN TÂM NHẤT']);
    const chartHeaderIdx = rows.length;
    headerIndices.push(chartHeaderIdx);
    rows.push(['', 'Ngành học', 'Số lượt quan tâm']);
    sortedMajors.forEach(([major, count]) => {
      rows.push(['', major, count]);
    });
    const chartEndIdx = rows.length;
    chartSpec = {
      title: 'Biểu đồ ngành học được quan tâm nhất',
      chart_type: 'BAR',
      domain_col: 1,
      series_col: 2,
      start_row: chartHeaderIdx,
      end_row: chartEndIdx,
      x_title: 'Số lượt quan tâm',
      y_title: 'Ngành học',
    };
  }

  return {
    title: 'Danh sách khảo sát học sinh',
    banner_title: banner,
    rows,
    header_row_indices: headerIndices,
    section_row_indices: sectionIndices,
    total_row_indices: [],
    freeze_rows: 3,
    chart: chartSpec,
  };
};

export const buildReportGoogleSheetPayload = (report: Report | any) => {
  const tripName = report.trip_name || 'Lộ trình tuyển sinh';
  const dateLabel = report.created_at ? formatDate(report.created_at) : formatDate(new Date());
  const { tab, studentRows } = _buildSingleReportTab(report, 'Báo cáo chuyến đi');
  const sheets: GoogleSheetTabSpec[] = [tab];

  if (studentRows.length > 0) {
    sheets.push(_buildStudentSurveyTab(studentRows));
  }

  return {
    file_name: `Bao_cao_${tripName}_${dateLabel}`,
    campaign_name: report.campaign_name || tripName,
    date_label: dateLabel,
    sheets,
  };
};

export const buildCampaignSummaryGoogleSheetPayload = (summary: any, roundReports: any[] = []) => {
  const cName = summary.campaign_name || 'Chiến dịch tuyển sinh';
  const cCode = summary.campaign_code || summary.campaign_id || '';
  const totalRounds = summary.total_rounds || 0;
  const totalSchools = summary.total_schools || 0;
  const totalTickets = summary.total_tickets || 0;
  const dateLabel = summary.start_date ? formatDate(summary.start_date) : formatDate(new Date());

  const rows: any[][] = [];
  const sectionRows: number[] = [];
  const headerRows: number[] = [];
  const totalRows: number[] = [];

  const banner = `BÁO CÁO TỔNG HỢP TOÀN CHIẾN DỊCH - ${cName.toUpperCase()}`;
  rows.push([banner]);
  rows.push([]);

  sectionRows.push(rows.length);
  rows.push(['1. THÔNG TIN CHIẾN DỊCH']);
  rows.push(['Tên chiến dịch:', cName]);
  rows.push(['Mã chiến dịch:', cCode]);
  rows.push([
    'Thời gian thực hiện:',
    summary.start_date
      ? `${formatDate(summary.start_date)} - ${summary.end_date ? formatDate(summary.end_date) : ''}`
      : '2026',
  ]);
  rows.push(['Quy mô thực hiện:', `${totalRounds} đợt công tác`]);
  rows.push(['Số trường mục tiêu:', `${totalSchools} trường`]);
  rows.push(['Tổng số phiếu tích lũy:', `${totalTickets} phiếu`]);
  rows.push([]);

  sectionRows.push(rows.length);
  rows.push(['2. BẢNG 1: TỔNG HỢP TIẾN ĐỘ & PHIẾU THU THEO TỪNG ĐỢT']);
  const table1HeaderIdx = rows.length;
  headerRows.push(table1HeaderIdx);
  rows.push([
    'Đợt',
    'Mã chuyến đi',
    'Tên chuyến đi',
    'Ngày thực hiện',
    'Trưởng đoàn',
    'Số trường ghé',
    'Số phiếu thu',
    'Trạng thái',
  ]);

  const rounds = summary.rounds_data || [];
  if (rounds.length > 0) {
    rounds.forEach((r: any, idx: number) => {
      rows.push([
        r.round_name || `Đợt ${r.round_number || idx + 1}`,
        r.trip_code || r.trip_id || '',
        r.trip_name || '',
        r.date ? formatDate(r.date) : '',
        r.leader_name || 'Chưa phân công',
        r.schools_count || 0,
        r.tickets_collected || 0,
        r.status || 'Hoàn thành',
      ]);
    });
  } else {
    rows.push(['Không có đợt công tác nào', '', '', '', '', 0, 0, '']);
  }
  const table1DataEndIdx = rows.length;
  if (rounds.length > 0) {
    totalRows.push(rows.length);
    rows.push(['TỔNG CỘNG', '', `${totalRounds} đợt công tác`, '', '', `${totalSchools} trường`, totalTickets, '']);
  }

  const schoolsSummary = summary.schools_summary || [];
  if (schoolsSummary.length > 0) {
    rows.push([]);
    sectionRows.push(rows.length);
    rows.push(['3. BẢNG 2: TỔNG HỢP KẾT QUẢ TÍCH LŨY THEO TỪNG ĐIỂM TRƯỜNG']);
    headerRows.push(rows.length);
    rows.push(['STT', 'Tên trường học', 'Địa chỉ', 'Các đợt đã ghé', 'Tổng phiếu thu tích lũy']);
    schoolsSummary.forEach((s: any, idx: number) => {
      rows.push([
        idx + 1,
        s.name || '',
        s.address || '',
        (s.rounds_visited || []).join(', '),
        s.total_tickets || 0,
      ]);
    });
  }

  const sheets: GoogleSheetTabSpec[] = [
    {
      title: 'Tổng hợp',
      banner_title: banner,
      rows,
      section_row_indices: sectionRows,
      header_row_indices: headerRows,
      total_row_indices: totalRows,
      freeze_rows: 1,
      chart: rounds.length > 0 ? {
        title: 'Biểu đồ số phiếu thu theo từng đợt',
        chart_type: 'COLUMN',
        domain_col: 0,
        series_col: 6,
        start_row: table1HeaderIdx,
        end_row: table1DataEndIdx,
        x_title: 'Đợt công tác',
        y_title: 'Số phiếu thu',
      } : null,
    },
  ];

  // Thêm các sheet con: Đợt 1 | Đợt 2 | ...
  const allStudentRows: any[][] = [];
  roundReports.forEach((rep, idx) => {
    if (!rep) return;
    const roundMeta = rounds[idx];
    const tabName = roundMeta?.round_name || `Đợt ${roundMeta?.round_number || idx + 1}`;
    const { tab, studentRows } = _buildSingleReportTab(rep, tabName);
    sheets.push(tab);
    studentRows.forEach((sr) => {
      allStudentRows.push([allStudentRows.length + 1, ...sr.slice(1)]);
    });
  });

  if (allStudentRows.length > 0) {
    sheets.push(_buildStudentSurveyTab(allStudentRows));
  }

  return {
    file_name: `Bao_cao_tong_hop_${cName}_${dateLabel}`,
    campaign_name: cName,
    date_label: dateLabel,
    sheets,
  };
};

