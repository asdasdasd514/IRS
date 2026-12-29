import type * as XLSXType from 'xlsx-js-style';
import type { GoogleSheetTabSpec } from './googleSheetsExport';
import { formatDate, formatDateTime } from './formatters';
import { computeSingleWaypointTickets } from './ticketCounts';

const loadXlsxStyle = async (): Promise<typeof XLSXType> => {
  const mod: any = await import('xlsx-js-style');
  return (mod?.utils ? mod : mod?.default) as typeof XLSXType;
};

const _sanitizeFileTitle = (title: string, fallback: string) =>
  title
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9_\- ]/g, '')
    .trim()
    .replace(/\s+/g, '_') || fallback;

const _safeExcelSheetName = (raw: string, wb: XLSXType.WorkBook): string => {
  const cleaned = (raw || 'Sheet')
    .replace(/[\\/?*[\]:]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 31) || 'Sheet';

  let candidate = cleaned;
  let suffix = 2;
  while (wb.SheetNames.includes(candidate)) {
    const tag = ` (${suffix++})`;
    candidate = `${cleaned.slice(0, 31 - tag.length)}${tag}`;
  }
  return candidate;
};

const _appendTabToWorkbook = (XLSX: typeof XLSXType, wb: XLSXType.WorkBook, tab: GoogleSheetTabSpec) => {
  const rows = tab.rows || [];
  const ws = XLSX.utils.aoa_to_sheet(rows);
  const maxCols = rows.reduce((max, r) => Math.max(max, r.length), 1);

  const sectionSet = new Set(tab.section_row_indices || []);
  const headerSet = new Set(tab.header_row_indices || []);
  const totalSet = new Set(tab.total_row_indices || []);

  const thinBorder = {
    top: { style: 'thin', color: { rgb: 'CBD5E1' } },
    bottom: { style: 'thin', color: { rgb: 'CBD5E1' } },
    left: { style: 'thin', color: { rgb: 'CBD5E1' } },
    right: { style: 'thin', color: { rgb: 'CBD5E1' } },
  };

  // Xác định các vùng bảng (từ dòng header đến trước dòng trống tiếp theo) để kẻ viền gọn
  const tableRowSet = new Set<number>();
  (tab.header_row_indices || []).forEach((hIdx) => {
    for (let r = hIdx; r < rows.length; r++) {
      const row = rows[r] || [];
      const hasContent = row.some((c) => c !== '' && c !== null && c !== undefined);
      if (!hasContent) break;
      tableRowSet.add(r);
    }
  });

  // Merge banner row 0 and section header rows across maxCols
  const merges: XLSXType.Range[] = [];
  if (rows.length > 0 && maxCols > 1) {
    merges.push({ s: { r: 0, c: 0 }, e: { r: 0, c: maxCols - 1 } });
    sectionSet.forEach((secIdx) => {
      if (secIdx > 0 && secIdx < rows.length) {
        merges.push({ s: { r: secIdx, c: 0 }, e: { r: secIdx, c: maxCols - 1 } });
      }
    });
  }
  if (merges.length > 0) {
    ws['!merges'] = merges;
  }

  const rowHeights: Array<{ hpt: number }> = [];
  for (let r = 0; r < rows.length; r++) {
    const isBanner = r === 0;
    const isSection = sectionSet.has(r);
    const isHeader = headerSet.has(r);
    const isTotal = totalSet.has(r);
    const isInTable = tableRowSet.has(r);

    if (isBanner) rowHeights.push({ hpt: 30 });
    else if (isSection) rowHeights.push({ hpt: 24 });
    else if (isHeader) rowHeights.push({ hpt: 24 });
    else if (isTotal) rowHeights.push({ hpt: 22 });
    else rowHeights.push({ hpt: 20 });

    const rowData = rows[r] || [];
    const colLimit = isBanner || isSection ? maxCols : Math.max(rowData.length, 1);

    for (let c = 0; c < colLimit; c++) {
      const addr = XLSX.utils.encode_cell({ r, c });
      if (!ws[addr]) {
        if (!isBanner && !isSection && !isInTable) continue;
        ws[addr] = { t: 's', v: '' };
      }
      const cell = ws[addr];
      const val = cell.v;

      if (isBanner) {
        cell.s = {
          font: { name: 'Calibri', sz: 14, bold: true, color: { rgb: 'FFFFFF' } },
          fill: { fgColor: { rgb: '0F3B7D' } },
          alignment: { horizontal: 'center', vertical: 'center', wrapText: true },
        };
      } else if (isSection) {
        cell.s = {
          font: { name: 'Calibri', sz: 11, bold: true, color: { rgb: '0F3B7D' } },
          fill: { fgColor: { rgb: 'EFF6FF' } },
          alignment: { horizontal: 'left', vertical: 'center' },
          border: {
            bottom: { style: 'medium', color: { rgb: '93C5FD' } },
          },
        };
      } else if (isHeader) {
        cell.s = {
          font: { name: 'Calibri', sz: 11, bold: true, color: { rgb: 'FFFFFF' } },
          fill: { fgColor: { rgb: '1E40AF' } },
          alignment: { horizontal: 'center', vertical: 'center', wrapText: true },
          border: thinBorder,
        };
      } else if (isTotal) {
        cell.s = {
          font: { name: 'Calibri', sz: 11, bold: true, color: { rgb: '0F172A' } },
          fill: { fgColor: { rgb: 'F1F5F9' } },
          alignment: {
            horizontal: typeof val === 'number' ? 'center' : 'left',
            vertical: 'center',
            wrapText: true,
          },
          border: thinBorder,
        };
      } else if (isInTable) {
        const isNumeric = typeof val === 'number';
        cell.s = {
          font: { name: 'Calibri', sz: 10.5, color: { rgb: '1E293B' } },
          fill: r % 2 === 1 ? { fgColor: { rgb: 'F8FAFC' } } : undefined,
          alignment: {
            horizontal: isNumeric ? 'center' : 'left',
            vertical: 'center',
            wrapText: true,
          },
          border: thinBorder,
        };
      } else if (c === 0 && String(val ?? '').endsWith(':')) {
        cell.s = {
          font: { name: 'Calibri', sz: 10.5, bold: true, color: { rgb: '334155' } },
          alignment: { horizontal: 'left', vertical: 'center' },
        };
      } else {
        cell.s = {
          font: { name: 'Calibri', sz: 10.5, color: { rgb: '1E293B' } },
          alignment: { horizontal: 'left', vertical: 'center', wrapText: true },
        };
      }
    }
  }

  ws['!rows'] = rowHeights;

  const colWidths: number[] = [];
  rows.forEach((row, rIdx) => {
    if (rIdx === 0 || sectionSet.has(rIdx)) return;
    row.forEach((cell, idx) => {
      const len = String(cell ?? '').length;
      if (len > (colWidths[idx] || 0)) {
        colWidths[idx] = len;
      }
    });
  });
  ws['!cols'] = Array.from({ length: maxCols }, (_, idx) => ({
    wch: Math.min(Math.max((colWidths[idx] || 10) + 4, 12), 48),
  }));

  XLSX.utils.book_append_sheet(wb, ws, _safeExcelSheetName(tab.title, wb));
};

const _formatStaffListText = (staff?: any, fallbackLeader?: string) => {
  if (Array.isArray(staff) && staff.length > 0) {
    const names = staff
      .map((s: any) => (typeof s === 'string' ? s : s?.name))
      .filter(Boolean);
    if (names.length > 0) {
      return Array.from(new Set(names)).join(', ');
    }
  }
  return fallbackLeader || 'Chưa phân công';
};

const _formatStartPointText = (point?: any) => {
  if (!point) return '';
  if (typeof point === 'string') return point;
  const name = point.name?.trim();
  const address = point.address?.trim();
  if (name && address) {
    if (address.toLowerCase().includes(name.toLowerCase())) return address;
    return `${name} (${address})`;
  }
  return name || address || '';
};

const _buildStaffStatsTab = (stats?: any[]): GoogleSheetTabSpec | null => {
  if (!Array.isArray(stats) || stats.length === 0) return null;
  const banner = 'TỔNG THU TỪNG NGƯỜI';
  const rows: any[][] = [
    [banner],
    [],
    ['STT', 'Tên Cán Bộ / Nguồn Thu', 'Tài Khoản', 'Số Phiếu Thu Được', 'Chi Tiết Theo Trường'],
  ];
  const headerRows = [2];
  let totalTickets = 0;

  stats.forEach((st: any, idx: number) => {
    const count = Number(st.total_tickets) || 0;
    totalTickets += count;
    const schoolDetail = Array.isArray(st.schools)
      ? st.schools.map((sc: any) => `${sc.school_name}: ${sc.tickets}`).join(' | ')
      : '';
    rows.push([
      idx + 1,
      st.staff_name || 'Cán bộ',
      st.username ? `@${st.username}` : '',
      count,
      schoolDetail,
    ]);
  });

  const totalRowIdx = rows.length;
  rows.push(['TỔNG CỘNG', `${stats.length} mục`, '', totalTickets, '']);

  return {
    title: 'Tổng thu từng người',
    banner_title: banner,
    rows,
    section_row_indices: [],
    header_row_indices: headerRows,
    total_row_indices: [totalRowIdx],
    freeze_rows: 3,
    chart: null,
  };
};

const _buildSingleReportTab = (
  report: any,
  tabTitle: string = 'Báo cáo chuyến đi'
): {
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
  rows.push(['Cán bộ tuyển sinh:', _formatStaffListText(report.assigned_staff, report.leader_name)]);
  const startPointText = _formatStartPointText(report.start_point);
  if (startPointText) {
    rows.push(['Điểm xuất phát:', startPointText]);
  }
  rows.push(['Thời điểm lập báo cáo:', createdDate]);
  rows.push(['Trạng thái chuyến đi:', 'Hoàn thành']);
  rows.push([]);

  const registeredStudentsCount = schools.reduce((sum: number, s: any) => {
    const valid = (s.tickets || []).filter(
      (t: any) =>
        t &&
        !t.is_deleted &&
        t.source !== 'MANUAL_COUNT' &&
        ((t.student_name && String(t.student_name).trim()) || (t.phone && String(t.phone).trim()))
    );
    return sum + valid.length;
  }, 0);

  sectionRows.push(rows.length);
  rows.push(['2. KẾT QUẢ NHANH']);
  headerRows.push(rows.length);
  rows.push(['Chỉ số đánh giá', 'Kết quả thực đạt', 'Đơn vị tính']);
  rows.push(['Số trường mục tiêu', totalSchools, 'Trường']);
  rows.push(['Số trường đã tiếp cận thành công', schoolsVisited, 'Trường']);
  rows.push(['Tổng số phiếu tuyển sinh thu được', totalTickets, 'Phiếu']);
  rows.push(['Số học sinh điền form', registeredStudentsCount, 'Học sinh']);
  rows.push([]);

  sectionRows.push(rows.length);
  rows.push(['3. BẢNG KẾT QUẢ THỰC ĐỊA CÁC ĐIỂM TRƯỜNG']);
  const table3HeaderIdx = rows.length;
  headerRows.push(table3HeaderIdx);
  rows.push([
    'STT',
    'Tên trường học',
    'Thời gian ghé',
    'Số phiếu thu',
    'HS điền form',
  ]);

  const studentRows: any[][] = [];

  if (schools.length > 0) {
    schools.forEach((s: any, idx: number) => {
      const activeTickets = Array.isArray(s.tickets)
        ? s.tickets.filter((t: any) => !t?.is_deleted)
        : [];
      const ticketsCount =
        s.tickets_collected != null
          ? s.tickets_collected
          : computeSingleWaypointTickets(activeTickets);
      const schoolFormTickets = (s.tickets || []).filter(
        (t: any) =>
          t &&
          !t.is_deleted &&
          t.source !== 'MANUAL_COUNT' &&
          ((t.student_name && String(t.student_name).trim()) || (t.phone && String(t.phone).trim()))
      );
      const visitedTime = s.visited_at
        ? formatDateTime(s.visited_at)
        : s.is_visited
          ? 'Đã hoàn tất'
          : 'Chưa tiếp cận';

      rows.push([idx + 1, s.name || '', visitedTime, ticketsCount, schoolFormTickets.length]);

      schoolFormTickets.forEach((t: any) => {
        studentRows.push([
          studentRows.length + 1,
          t.student_name || 'Khuyết danh',
          t.phone || '',
          t.birth_date || '',
          t.email || '',
          t.grade || '',
          Array.isArray(t.interested_majors) ? t.interested_majors.join(', ') : (t.interested_majors || ''),
          t.collected_by_staff_name || 'Học sinh điền form',
          t.source || 'QR_ONLINE',
          s.name || '',
          tabTitle,
          t.created_at ? formatDateTime(t.created_at) : '',
        ]);
      });
    });

    const table3DataEndIdx = rows.length;
    totalRows.push(rows.length);
    rows.push(['TỔNG', `${schools.length} trường`, '', totalTickets, registeredStudentsCount]);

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
        chart: schools.length > 0
          ? {
              title: `Số phiếu thu theo từng điểm trường (${tabTitle})`,
              chart_type: 'COLUMN',
              domain_col: 1,
              series_col: 3,
              start_row: table3HeaderIdx,
              end_row: table3DataEndIdx,
              x_title: 'Điểm trường',
              y_title: 'Số phiếu thu',
            }
          : null,
      },
      studentRows,
    };
  }

  rows.push([1, 'Chưa có thông tin điểm trường', '', 0, 0]);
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
  const banner = 'DANH SÁCH HỌC SINH';
  const stuHeader = [
    'STT',
    'Họ và tên',
    'Số điện thoại',
    'Ngày sinh',
    'Email',
    'Khối lớp',
    'Ngành quan tâm',
    'CTV thu phiếu',
    'Nguồn',
    'Điểm trường',
    'Đợt',
    'Thời gian nộp',
  ];
  const dataRows =
    studentRows.length > 0
      ? studentRows
      : [['', 'Chưa có học sinh điền form trong báo cáo này', '', '', '', '', '', '', '', '', '', '']];
  const rows: any[][] = [
    [banner],
    [],
    stuHeader,
    ...dataRows,
  ];
  const headerIndices = [2];
  const sectionIndices: number[] = [];

  const majorCounts: Record<string, number> = {};
  studentRows.forEach((r) => {
    const rawMajors = String(r[6] || '').trim();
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
    rows.push(['THỐNG KÊ NGÀNH HỌC ĐƯỢC QUAN TÂM NHẤT']);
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
    title: 'Danh sách học sinh',
    banner_title: banner,
    rows,
    header_row_indices: headerIndices,
    section_row_indices: sectionIndices,
    total_row_indices: [],
    freeze_rows: 3,
    chart: chartSpec,
  };
};

const _buildReportTabs = (report: any): GoogleSheetTabSpec[] => {
  const { tab, studentRows } = _buildSingleReportTab(report, 'Báo cáo chuyến đi');
  const tabs: GoogleSheetTabSpec[] = [tab];

  const staffTab = _buildStaffStatsTab(report.staff_ticket_stats);
  if (staffTab) tabs.push(staffTab);

  tabs.push(_buildStudentSurveyTab(studentRows));
  return tabs;
};

const _buildCampaignSummaryTabs = (summary: any, roundReports: any[] = []): GoogleSheetTabSpec[] => {
  const cName = summary.campaign_name || 'Chiến dịch tuyển sinh';
  const cCode = summary.campaign_code || summary.campaign_id || '';
  const totalRounds = summary.total_rounds || 0;
  const totalSchools = summary.total_schools || 0;
  const totalTickets = summary.total_tickets || 0;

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
  rows.push(['Cán bộ tham gia:', _formatStaffListText(summary.assigned_staff, summary.leader_name)]);
  const startPointText = _formatStartPointText(summary.start_point);
  if (startPointText) {
    rows.push(['Điểm xuất phát:', startPointText]);
  }
  rows.push([
    'Thời gian thực hiện:',
    summary.start_date
      ? `${formatDate(summary.start_date)} - ${summary.end_date ? formatDate(summary.end_date) : ''}`
      : '2026',
  ]);
  const totalFormStudents =
    summary.total_registered_students ??
    (Array.isArray(summary.registered_students) ? summary.registered_students.length : 0);
  rows.push(['Quy mô thực hiện:', `${totalRounds} đợt công tác`]);
  rows.push(['Số trường mục tiêu:', `${totalSchools} trường`]);
  rows.push(['Tổng số phiếu tích lũy:', `${totalTickets} phiếu`]);
  rows.push(['Số học sinh điền form:', `${totalFormStudents} học sinh`]);
  rows.push([]);

  sectionRows.push(rows.length);
  rows.push(['2. TIẾN ĐỘ THEO ĐỢT']);
  const table1HeaderIdx = rows.length;
  headerRows.push(table1HeaderIdx);
  rows.push([
    'Đợt',
    'Ngày thực hiện',
    'Trưởng đoàn',
    'Số trường',
    'Số phiếu',
    'Trạng thái',
  ]);

  const rounds = summary.rounds_data || [];
  if (rounds.length > 0) {
    rounds.forEach((r: any, idx: number) => {
      rows.push([
        r.round_name || `Đợt ${r.round_number || idx + 1}`,
        r.date ? formatDate(r.date) : '',
        r.leader_name || 'Chưa phân công',
        r.schools_count || 0,
        r.tickets_collected || 0,
        r.status || 'Hoàn thành',
      ]);
    });
  } else {
    rows.push(['Không có đợt công tác nào', '', '', 0, 0, '']);
  }
  const table1DataEndIdx = rows.length;
  if (rounds.length > 0) {
    totalRows.push(rows.length);
    rows.push(['TỔNG CỘNG', `${totalRounds} đợt`, '', `${totalSchools} trường`, totalTickets, '']);
  }

  const schoolsSummary = summary.schools_data || summary.schools_summary || [];
  rows.push([]);
  sectionRows.push(rows.length);
  rows.push(['3. KẾT QUẢ THEO ĐIỂM TRƯỜNG']);
  headerRows.push(rows.length);
  rows.push(['STT', 'Tên trường học', 'Đợt ghé', 'Tổng phiếu', 'Người liên hệ', 'Ghi chú']);
  if (schoolsSummary.length > 0) {
    schoolsSummary.forEach((s: any, idx: number) => {
      const roundsVisitedText =
        s.rounds_display ||
        (Array.isArray(s.visited_rounds) && s.visited_rounds.length > 0 ? s.visited_rounds.join(', ') : '') ||
        (Array.isArray(s.rounds_visited) && s.rounds_visited.length > 0 ? s.rounds_visited.join(', ') : 'Chưa ghé');
      rows.push([
        idx + 1,
        s.name || '',
        roundsVisitedText,
        s.total_tickets || 0,
        s.contact_person || '',
        s.notes || '',
      ]);
    });
    totalRows.push(rows.length);
    rows.push(['TỔNG', `${schoolsSummary.length} trường`, '', totalTickets, '', '']);
  } else {
    rows.push([1, 'Chưa có dữ liệu trường học', '', 0, '', '']);
  }

  const campaignFieldNotes = Array.isArray(summary.field_notes) ? summary.field_notes : [];
  if (campaignFieldNotes.length > 0) {
    rows.push([]);
    sectionRows.push(rows.length);
    rows.push(['4. GHI CHÚ THỰC ĐỊA TOÀN CHIẾN DỊCH']);
    headerRows.push(rows.length);
    rows.push(['STT', 'Đợt', 'Điểm trường', 'Phân loại', 'Nội dung ghi chú', 'Người ghi / Thời gian']);
    campaignFieldNotes.forEach((fn: any, idx: number) => {
      const metaParts = [fn.author_name, fn.created_at ? formatDateTime(fn.created_at) : ''].filter(Boolean);
      rows.push([
        idx + 1,
        fn.round_name || '',
        fn.school_name || '',
        fn.category || 'Ghi chú thực địa',
        fn.content || '',
        metaParts.join(' • '),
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
      chart: rounds.length > 0
        ? {
            title: 'Biểu đồ số phiếu thu theo từng đợt',
            chart_type: 'COLUMN',
            domain_col: 0,
            series_col: 4,
            start_row: table1HeaderIdx,
            end_row: table1DataEndIdx,
            x_title: 'Đợt công tác',
            y_title: 'Số phiếu thu',
          }
        : null,
    },
  ];

  const staffTab = _buildStaffStatsTab(summary.staff_ticket_stats);
  if (staffTab) {
    sheets.push(staffTab);
  }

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

  if (allStudentRows.length === 0 && Array.isArray(summary.registered_students) && summary.registered_students.length > 0) {
    summary.registered_students.forEach((st: any) => {
      allStudentRows.push([
        allStudentRows.length + 1,
        st.student_name || 'Khuyết danh',
        st.phone || '',
        st.birth_date || '',
        st.email || '',
        st.grade || '',
        Array.isArray(st.interested_majors) ? st.interested_majors.join(', ') : (st.interested_majors || ''),
        st.collected_by_staff_name || 'Học sinh điền form',
        st.source || 'QR_ONLINE',
        st.school_name || '',
        'Toàn chiến dịch',
        st.created_at ? formatDateTime(st.created_at) : '',
      ]);
    });
  }

  sheets.push(_buildStudentSurveyTab(allStudentRows));

  return sheets;
};

/**
 * Xuất file Excel báo cáo chuyến đi lẻ (đồng bộ hoàn toàn với Google Sheets & trang Báo cáo)
 */
export const exportReportToExcel = async (report: any) => {
  const XLSX = await loadXlsxStyle();
  const wb = XLSX.utils.book_new();
  const tabs = _buildReportTabs(report);
  tabs.forEach((tab) => _appendTabToWorkbook(XLSX, wb, tab));

  const tripName = report.trip_name || 'Lộ trình tuyển sinh';
  const safeTitle = _sanitizeFileTitle(tripName, 'trip');
  const nowStr = new Date().toISOString().slice(0, 10);
  XLSX.writeFile(wb, `Bao_cao_${safeTitle}_${nowStr}.xlsx`);
};

const _getSingleCompletedRoundReport = (summary: any, roundReports: any[] = []): any | null => {
  const validReports = (roundReports || []).filter(Boolean);
  const completedCount = (summary?.rounds_data || []).filter((r: any) => Boolean(r?.report_id)).length;
  if (validReports.length === 1 && completedCount <= 1) {
    return validReports[0];
  }
  return null;
};

/**
 * Xuất file Excel Báo Cáo Tổng Hợp Toàn Chiến Dịch (đồng bộ hoàn toàn với Google Sheets & trang Báo cáo)
 * Nếu chiến dịch chỉ có 1 đợt đã lập báo cáo (Phương án A), xuất thẳng theo mẫu báo cáo chuyến đi đơn lẻ.
 */
export const exportCampaignSummaryToExcel = async (summary: any, roundReports: any[] = []) => {
  const singleReport = _getSingleCompletedRoundReport(summary, roundReports);
  if (singleReport) {
    return exportReportToExcel(singleReport);
  }

  const XLSX = await loadXlsxStyle();
  const wb = XLSX.utils.book_new();
  const tabs = _buildCampaignSummaryTabs(summary, roundReports);
  tabs.forEach((tab) => _appendTabToWorkbook(XLSX, wb, tab));

  const cName = summary.campaign_name || 'Chiến dịch tuyển sinh';
  const safeTitle = _sanitizeFileTitle(cName, 'campaign');
  const nowStr = new Date().toISOString().slice(0, 10);
  XLSX.writeFile(wb, `Bao_cao_tong_hop_${safeTitle}_${nowStr}.xlsx`);
};

/**
 * Xuất file Excel Danh Sách Học Sinh Khảo Sát Tuyển Sinh
 */
export const exportSurveyResponsesToExcel = async (responses: any[], title = 'Danh_sach_hoc_sinh_khao_sat') => {
  const XLSX = await loadXlsxStyle();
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

export const buildReportGoogleSheetPayload = (report: any) => {
  const tripName = report.trip_name || 'Lộ trình tuyển sinh';
  const dateLabel = report.created_at ? formatDate(report.created_at) : formatDate(new Date());

  return {
    file_name: `Bao_cao_${tripName}_${dateLabel}`,
    campaign_name: report.campaign_name || tripName,
    date_label: dateLabel,
    sheets: _buildReportTabs(report),
  };
};

export const buildCampaignSummaryGoogleSheetPayload = (summary: any, roundReports: any[] = []) => {
  const singleReport = _getSingleCompletedRoundReport(summary, roundReports);
  if (singleReport) {
    return buildReportGoogleSheetPayload(singleReport);
  }

  const cName = summary.campaign_name || 'Chiến dịch tuyển sinh';
  const dateLabel = summary.start_date ? formatDate(summary.start_date) : formatDate(new Date());

  return {
    file_name: `Bao_cao_tong_hop_${cName}_${dateLabel}`,
    campaign_name: cName,
    date_label: dateLabel,
    sheets: _buildCampaignSummaryTabs(summary, roundReports),
  };
};
