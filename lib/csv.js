export const BOM = '\uFEFF';

export function escapeCSV(value) {
  const str = String(value);
  if (/[",\n\r]/.test(str)) {
    return '"' + str.replace(/"/g, '""') + '"';
  }
  return str;
}

export function toCSV(rows) {
  const header = 'keyword,type,value,position';
  const body = rows.map(r =>
    [r.keyword, r.type, r.value, r.position]
      .map(escapeCSV)
      .join(',')
  );
  return [header, ...body].join('\n');
}
