// Ô bắt đầu bằng = + - @ có thể bị Excel hiểu là công thức (CSV injection): thêm dấu ' phía trước
const FORMULA_START = /^[=+\-@\t\r]/;

function cell(value: string) {
  const safe = FORMULA_START.test(value) ? `'${value}` : value;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export const toCsv = (rows: string[][]) =>
  rows.map((row) => row.map(cell).join(",")).join("\r\n");
