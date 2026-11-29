'use strict';
// RFC 4180 CSV: quoted fields may hold commas, quotes ("") and line breaks. UTF-8, optional BOM.
// Line breaks inside a field are always read as "\n" (the game's text never holds "\r"): many
// editors turn every line break in a file into "\r\n" when saving, inside quoted fields too, and
// the Japanese text must still match the game's exactly.

function parse(text) {
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  let i = 0;
  const n = text.length;
  while (i < n) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        quoted = false;
        i++;
        continue;
      }
      const next = text.indexOf('"', i);
      const end = next < 0 ? n : next;
      field += text.slice(i, end).replace(/\r\n?/g, '\n');
      i = end;
      continue;
    }
    if (c === '"') {
      quoted = true;
      i++;
    } else if (c === ',') {
      row.push(field);
      field = '';
      i++;
    } else if (c === '\r' || c === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      i += c === '\r' && text[i + 1] === '\n' ? 2 : 1;
    } else {
      let end = i;
      while (end < n && text[end] !== ',' && text[end] !== '"' && text[end] !== '\r' && text[end] !== '\n') end++;
      field += text.slice(i, end);
      i = end;
    }
  }
  if (field !== '' || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

/** Rows as objects keyed by the header row. */
function parseObjects(text) {
  const rows = parse(text);
  if (!rows.length) return [];
  const header = rows[0].map((h) => h.trim());
  return rows.slice(1).filter((r) => r.length > 1 || r[0] !== '').map((r) => {
    const o = {};
    header.forEach((h, k) => (o[h] = r[k] === undefined ? '' : r[k]));
    return o;
  });
}

const quote = (v) => {
  const s = v === undefined || v === null ? '' : String(v);
  return /[",\r\n]/.test(s) || /^\s|\s$/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
};

function stringify(header, rows) {
  const lines = [header.map(quote).join(',')];
  for (const r of rows) lines.push(header.map((h) => quote(r[h])).join(','));
  return lines.join('\r\n') + '\r\n';
}

module.exports = { parse, parseObjects, stringify };
