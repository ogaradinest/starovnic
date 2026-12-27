// Publish — turns the Excel sheets `persoane` + `cupluri` into the files the
// website reads. NOT encrypted: everything written here is public once pushed.
//   data/tree.json     people, couples, owner's e-mail
//   photos/<x>.jpg     each photo listed in the `Foto` column
//
// Usage:  node tools/publish.mjs
// Settings live in tools/site.config.json (created on first run, never committed).

import ExcelJS from 'exceljs';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CONFIG = path.join(root, 'tools', 'site.config.json');
// STAROVNIC_DATA_DIR: write somewhere else (used for test previews, so the real data/ is never touched)
const DATA_FILE = path.join(process.env.STAROVNIC_DATA_DIR || path.join(root, 'data'), 'tree.json');
const PHOTO_DIR_OUT = path.join(root, 'photos');

const defaults = { email: '', excel: 'STAROVNIC WEBSITE (arbore).xlsx', fotoDir: 'foto', ascunde: [], dateNastere: false };
if (!fs.existsSync(CONFIG)) {
  fs.writeFileSync(CONFIG, JSON.stringify(defaults, null, 2) + '\n');
  console.log(`Am creat ${path.relative(root, CONFIG)} — completează "email" acolo.`);
}
// strip a byte-order mark: Windows editors (Notepad, PowerShell) often add one
const cfg = { ...defaults, ...JSON.parse(fs.readFileSync(CONFIG, 'utf8').replace(/^﻿/, '')) };
const warnings = [];
const warn = (m) => warnings.push(m);
if (!cfg.email) warn('„email” e gol în tools/site.config.json — butonul de comentariu va fi dezactivat.');

// ── read the workbook ────────────────────────────────────────────────
const norm = (s) => String(s ?? '').replace(/\(.*?\)/g, '').normalize('NFD')
  .replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

function cellString(v) {
  if (v == null) return '';
  if (v instanceof Date) {
    const d = String(v.getUTCDate()).padStart(2, '0'), m = String(v.getUTCMonth() + 1).padStart(2, '0');
    return `${d}/${m}/${v.getUTCFullYear()}`;
  }
  if (typeof v === 'object') {
    if (v.richText) return v.richText.map((t) => t.text).join('');
    if ('result' in v) return cellString(v.result);
    if (v.text) return String(v.text);
    return '';
  }
  return String(v).trim();
}

function readSheet(wb, name, wanted) {
  const ws = wb.getWorksheet(name);
  if (!ws) throw new Error(`Foaia „${name}” lipsește din ${cfg.excel}`);
  const col = {};
  ws.getRow(1).eachCell((c, i) => {
    const h = norm(cellString(c.value));
    for (const [key, header] of Object.entries(wanted)) if (h === header) col[key] = i;
  });
  for (const [key, header] of Object.entries(wanted)) {
    if (!col[key]) throw new Error(`Foaia „${name}”: nu găsesc coloana „${header}”`);
  }
  const rows = [];
  ws.eachRow((row, r) => {
    if (r === 1) return;
    const o = { _row: r };
    for (const key of Object.keys(wanted)) o[key] = cellString(row.getCell(col[key]).value);
    if (o.id) rows.push(o);
  });
  return rows;
}

const wb = new ExcelJS.Workbook();
await wb.xlsx.readFile(path.join(root, cfg.excel));

const people = readSheet(wb, 'persoane', {
  id: 'id', prenume: 'prenume', nume: 'nume', porecla: 'porecla', sex: 'sex',
  mama: 'mama id', tata: 'tata id', nascut: 'nascut', loc: 'loc nastere', decedat: 'decedat',
  gen: 'generatie', linie: 'linie', note: 'note', foto: 'foto', eticheta: 'eticheta', src: 'sursa',
});
const couples = readSheet(wb, 'cupluri', {
  id: 'id', a: 'partener 1 id', b: 'partener 2 id', tip: 'tip', data: 'data', loc: 'loc', ordine: 'ordine', note: 'note',
});

// ── validate ─────────────────────────────────────────────────────────
const byId = new Map();
for (const p of people) {
  if (byId.has(p.id)) warn(`ID dublat în persoane: ${p.id} (rândurile ${byId.get(p.id)._row} și ${p._row})`);
  byId.set(p.id, p);
}
for (const p of people) {
  if (p.sex && !['x', 'y'].includes(p.sex)) warn(`${p.id}: Sex „${p.sex}” (trebuie x sau y)`);
  for (const [k, want] of [['mama', 'x'], ['tata', 'y']]) {
    if (!p[k]) continue;
    const par = byId.get(p[k]);
    if (!par) { warn(`${p.id}: ${k === 'mama' ? 'Mama' : 'Tata'} ID ${p[k]} nu există — ignorat`); p[k] = ''; continue; }
    if (par.sex && par.sex !== want) warn(`${p.id}: ${k === 'mama' ? 'mama' : 'tatăl'} ${par.id} are Sex „${par.sex}”`);
  }
}
const goodCouples = couples.filter((c) => {
  if (!byId.has(c.a)) { warn(`Cuplul ${c.id}: Partener 1 ID ${c.a || '(gol)'} nu există — ignorat`); return false; }
  if (c.b && !byId.has(c.b)) { warn(`Cuplul ${c.id}: Partener 2 ID ${c.b} nu există — ignorat`); return false; }
  return true;
});

// ── private birth details ────────────────────────────────────────────
// Birth dates are published only if "dateNastere" is true in site.config.json;
// that also covers dates written in notes as "n. 17 iulie 1950" or "n. 17/07/1950".
const BIRTH_IN_NOTE = /[\s,;]*(?<!\p{L})(?:n\.|n[aă]scut[aă]?)\s*(?:(?:[iî]n|pe|la)\s+)?(?:\d{1,2}[./-]\d{1,2}(?:[./-]\d{2,4})?|\d{1,2}\s+(?:ian|feb|mar|apr|mai|iun|iul|aug|sep|oct|noi|dec)\p{L}*\.?(?:\s+\d{4})?|\d{4})(?!\d)/giu;
if (!cfg.dateNastere) {
  for (const p of people) { p.nascut = ''; p.note = p.note.replace(BIRTH_IN_NOTE, '').trim(); }
}
// IDs listed under "ascunde" in site.config.json are published without birth date and place
for (const id of cfg.ascunde) {
  const p = byId.get(id);
  if (!p) throw new Error(`„ascunde” din tools/site.config.json: ${id} nu există în persoane`);
  p.nascut = ''; p.loc = '';
}

// ── photos ───────────────────────────────────────────────────────────
const PHOTO_EXT = ['.jpg', '.jpeg', '.png', '.webp', '.gif'];
fs.mkdirSync(PHOTO_DIR_OUT, { recursive: true });
const keepPhotos = new Set();
let photoCount = 0;
const fotoDir = path.join(root, cfg.fotoDir);
for (const p of people) {
  const names = p.foto.split(/[,;\n]/).map((s) => s.trim()).filter(Boolean);
  p.foto = [];
  for (const name of names) {
    const src = path.join(fotoDir, name);
    const ext = path.extname(name).toLowerCase();
    if (!PHOTO_EXT.includes(ext)) { warn(`${p.id}: fotografia „${name}” nu e jpg/png/webp/gif — ignorată`); continue; }
    if (!fs.existsSync(src)) { warn(`${p.id}: fotografia „${name}” nu există în ${cfg.fotoDir}/ — ignorată`); continue; }
    // hashed file name: no spaces or diacritics in the web address
    const out = crypto.createHash('sha256').update(name).digest('hex').slice(0, 32) + ext;
    if (!keepPhotos.has(out)) {
      fs.copyFileSync(src, path.join(PHOTO_DIR_OUT, out));
      keepPhotos.add(out);
      photoCount++;
    }
    p.foto.push({ file: out });
  }
}
// remove photos no longer listed (only files named by this script)
for (const f of fs.readdirSync(PHOTO_DIR_OUT)) {
  if (/^[0-9a-f]{32}\.\w+$/.test(f) && !keepPhotos.has(f)) fs.rmSync(path.join(PHOTO_DIR_OUT, f));
}

// ── write data/tree.json ──────────────────────────────────────────────
const clean = (o) => Object.fromEntries(Object.entries(o).filter(([k, v]) => !k.startsWith('_') && v !== '' && !(Array.isArray(v) && !v.length)));
const payload = {
  meta: { email: cfg.email, publicat: new Date().toISOString() },
  people: people.map((p) => clean({ ...p, gen: p.gen ? Number(p.gen) : '' })),
  couples: goodCouples.map((c) => clean({ ...c, ordine: c.ordine ? Number(c.ordine) : '' })),
};
fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
fs.writeFileSync(DATA_FILE, JSON.stringify(payload, null, 1) + '\n');

console.log(`\nGata: ${payload.people.length} persoane, ${payload.couples.length} cupluri, ${photoCount} fotografii → ${path.relative(root, DATA_FILE)}`);
if (warnings.length) console.log(`\nAtenție (${warnings.length}):\n  • ` + warnings.join('\n  • '));
