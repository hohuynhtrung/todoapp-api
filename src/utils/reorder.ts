// Từ vị trí hiện tại và thứ tự mới (1..n), chỉ trả về những dòng có vị trí thay đổi
export function computePositionUpdates(
  current: { id: string; position: number }[],
  orderedIds: string[],
) {
  const byId = new Map(current.map((r) => [r.id, r.position]));
  return orderedIds.flatMap((id, i) =>
    byId.get(id) !== i + 1 ? [{ id, position: i + 1 }] : [],
  );
}
