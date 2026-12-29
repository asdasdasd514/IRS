/**
 * Quy tắc tính tổng số phiếu chuẩn toàn hệ thống (khớp 100% backend `compute_waypoint_ticket_total`):
 *   - Trong 1 điểm dừng (waypoint): total = max(tổng phiếu nhập MANUAL_COUNT, số phiếu học sinh điền form / scan).
 *   - Không cộng chồng học sinh điền form lên tổng phiếu đã nhập và không trừ ngược vào phiếu nhập.
 *   - Qua nhiều điểm dừng / nhiều chiến dịch của cùng 1 trường: tính max(...) riêng từng điểm dừng rồi cộng dồn.
 */
export function computeSingleWaypointTickets(tickets: any[] | undefined | null): number {
  if (!Array.isArray(tickets) || tickets.length === 0) return 0;
  let manualTotal = 0;
  let detailTotal = 0;
  for (const t of tickets) {
    if (!t || t.is_deleted) continue;
    if (t.source === 'MANUAL_COUNT') {
      const val = Number(t.tickets_collected ?? 0);
      manualTotal += Number.isFinite(val) ? Math.max(0, Math.floor(val)) : 0;
    } else {
      const val = Number(t.tickets_collected ?? 1);
      detailTotal += Number.isFinite(val) ? Math.max(1, Math.floor(val)) : 1;
    }
  }
  return Math.max(manualTotal, detailTotal);
}

export function computeGroupedTicketTotal(tickets: any[] | undefined | null): number {
  if (!Array.isArray(tickets) || tickets.length === 0) return 0;
  const groups = new Map<string, any[]>();
  for (const t of tickets) {
    if (!t || t.is_deleted) continue;
    const key = String(t.waypoint_id || t.trip_id || t.campaign_id || 'default');
    const arr = groups.get(key);
    if (arr) {
      arr.push(t);
    } else {
      groups.set(key, [t]);
    }
  }
  let total = 0;
  groups.forEach((arr) => {
    total += computeSingleWaypointTickets(arr);
  });
  return total;
}
