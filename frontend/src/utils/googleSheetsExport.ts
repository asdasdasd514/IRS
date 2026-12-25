import { useState, useEffect } from 'react';
import { googleFormsApi } from '../services/api';

/**
 * Hook kiểm tra nhanh tài khoản hiện tại đã kết nối Google hay chưa.
 */
export function useGoogleConnected(): boolean {
  const [connected, setConnected] = useState(false);

  useEffect(() => {
    let mounted = true;
    googleFormsApi
      .getStatus()
      .then((res) => {
        if (mounted) setConnected(Boolean(res?.connected));
      })
      .catch(() => {
        if (mounted) setConnected(false);
      });
    return () => {
      mounted = false;
    };
  }, []);

  return connected;
}

export interface GoogleSheetTabSpec {
  title: string;
  banner_title?: string;
  rows: any[][];
  header_row_indices?: number[];
  section_row_indices?: number[];
  total_row_indices?: number[];
  freeze_rows?: number;
  chart?: {
    title?: string;
    chart_type?: 'COLUMN' | 'BAR';
    domain_col: number;
    series_col: number;
    start_row: number;
    end_row: number;
    x_title?: string;
    y_title?: string;
  } | null;
}

export interface GoogleSheetExportRequest {
  file_name: string;
  sheet_title?: string;
  headers?: string[];
  rows?: any[][];
  campaign_name?: string;
  date_label?: string;
  sheets?: GoogleSheetTabSpec[];
}

export function openGoogleSheetPopup(): Window | null {
  const popup = window.open('', '_blank');
  if (popup) {
    popup.document.write(
      '<div style="font-family:sans-serif;padding:32px;color:#0f3b7d;"><h3>Đang tạo Google Sheet và lưu vào Google Drive...</h3><p>Vui lòng chờ trong giây lát.</p></div>'
    );
  }
  return popup;
}

/**
 * Đẩy dữ liệu lên Google Sheets trong thư mục Drive chỉ định và mở ngay ở tab mới.
 */
export async function exportAndOpenGoogleSheet(
  payload: GoogleSheetExportRequest,
  existingPopup?: Window | null
): Promise<void> {
  // Mở trước tab trống trong event click để không bị trình duyệt chặn popup
  const popup = existingPopup !== undefined ? existingPopup : openGoogleSheetPopup();
  try {
    const res = await googleFormsApi.exportToGoogleSheet(payload);
    if (res?.spreadsheet_url) {
      if (popup && !popup.closed) {
        popup.location.href = res.spreadsheet_url;
      } else {
        const opened = window.open(res.spreadsheet_url, '_blank', 'noopener,noreferrer');
        if (!opened) {
          window.prompt('Trình duyệt đã chặn cửa sổ bật lên. Sao chép link Google Sheet tại đây:', res.spreadsheet_url);
        }
      }
    } else if (popup && !popup.closed) {
      popup.close();
    }
  } catch (err: any) {
    if (popup && !popup.closed) {
      popup.close();
    }
    const detail = err?.response?.data?.detail || err?.message || 'Không thể xuất ra Google Sheets.';
    alert(detail);
    throw err;
  }
}
