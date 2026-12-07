const APP_TITLE = 'Guru Piket Online';
// ID spreadsheet yang diberikan pemilik aplikasi sebagai database utama.
const TARGET_DATABASE_ID = '1SnbRXDd83eZoACXHidXKHh_Bqc9nhShnDDqXXg3-Cvk';
const SHEETS = {
  teachers: 'DATA_GURU',
  schedules: 'JADWAL_MENGAJAR',
  attendance: 'KEHADIRAN',
  logs: 'LOG_AKTIVITAS'
};

function doGet() {
  // Data awal dikirim langsung bersama halaman, sehingga tidak perlu menunggu
  // satu round-trip google.script.run lagi saat aplikasi dibuka.
  let boot = {date: todayServer_(), data: null};
  try { boot.data = getDashboardData(boot.date); } catch (err) { boot.error = err && err.message ? err.message : String(err); }
  const bootJson = JSON.stringify(boot).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
  // Penanda diganti lewat split/join (bukan scriptlet) agar Index tetap valid walau tidak diproses.
  const html = HtmlService.createHtmlOutputFromFile('Index').getContent().split('null/*__BOOT__*/').join(bootJson);
  return HtmlService.createHtmlOutput(html)
    .setTitle(APP_TITLE)
    .addMetaTag('viewport', 'width=device-width, initial-scale=1, viewport-fit=cover');
}


/** API privat untuk frontend Vercel. Secret disimpan di Script Properties. */
function doPost(e) {
  try {
    const body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    const expected = PropertiesService.getScriptProperties().getProperty('API_SHARED_SECRET') || '';
    if (!expected || String(body.token || '') !== expected) {
      return jsonOutput_({ ok:false, error:'Akses API tidak sah. Periksa API_SHARED_SECRET.' });
    }
    const args = Array.isArray(body.args) ? body.args : [];
    let result;
    switch (String(body.action || '')) {
      case 'getDashboardData':
        result = getDashboardData(args[0]);
        break;
      case 'getAttendanceStatus':
        result = getAttendanceStatus(args[0]);
        break;
      case 'saveAttendanceQuick':
        result = saveAttendanceQuick(args[0], args[1], args[2], args[3], args[4], args[5]);
        break;
      case 'saveAttendanceByName':
        result = saveAttendanceByName(args[0], args[1], args[2], args[3]);
        break;
      default:
        throw new Error('Action API tidak diizinkan.');
    }
    return jsonOutput_({ ok:true, data:result });
  } catch (err) {
    return jsonOutput_({ ok:false, error:err && err.message ? err.message : String(err) });
  }
}

function jsonOutput_(value) {
  return ContentService.createTextOutput(JSON.stringify(value))
    .setMimeType(ContentService.MimeType.JSON);
}


/**
 * JALANKAN SATU KALI oleh pemilik aplikasi.
 * Membuat database Google Sheets dan mengisi sheet sumber DATA_GURU
 * serta JADWAL_MENGAJAR dari Data.gs.
 */
function setupDatabase() {
  const ss = SpreadsheetApp.openById(TARGET_DATABASE_ID);
  PropertiesService.getScriptProperties().setProperty('DATABASE_SPREADSHEET_ID', TARGET_DATABASE_ID);

  const guru = ensureSheet_(ss, SHEETS.teachers,
    ['KODE_GURU', 'NAMA_GURU', 'MATA_PELAJARAN', 'JUMLAH_JAM']);
  const jadwal = ensureSheet_(ss, SHEETS.schedules,
    ['HARI', 'JAM_KE', 'WAKTU', 'KELAS', 'KODE_GURU']);
  const hadir = ensureSheet_(ss, SHEETS.attendance,
    ['TANGGAL', 'KUNCI_GURU', 'NAMA_GURU', 'KODE_GURU', 'STATUS', 'WAKTU_UPDATE', 'PENGGUNA', 'KETERANGAN']);
  const log = ensureSheet_(ss, SHEETS.logs,
    ['WAKTU_AKTIVITAS', 'TANGGAL', 'NAMA_GURU', 'KODE_GURU', 'STATUS_LAMA', 'STATUS_BARU', 'PENGGUNA', 'KETERANGAN']);

  ensureHeaders_(hadir, ['TANGGAL', 'KUNCI_GURU', 'NAMA_GURU', 'KODE_GURU', 'STATUS', 'WAKTU_UPDATE', 'PENGGUNA', 'KETERANGAN']);
  ensureHeaders_(log, ['WAKTU_AKTIVITAS', 'TANGGAL', 'NAMA_GURU', 'KODE_GURU', 'STATUS_LAMA', 'STATUS_BARU', 'PENGGUNA', 'KETERANGAN']);
  migrateLegacyAttendance_(hadir);

  // Isi ulang sheet master bila kosong atau hanya berisi judul kolom.
  if (guru.getLastRow() <= 1) importTeachers_(guru);
  if (jadwal.getLastRow() <= 1) importSchedules_(jadwal);

  [guru, jadwal, hadir, log].forEach(styleSheet_);
  removeUnusedDefaultSheet_(ss);
  clearStaticCache_();
  SpreadsheetApp.flush();
  return checkDatabase();
}

// Fungsi pemulihan: aman dijalankan berulang kali. Tidak menghapus kehadiran/log.
function repairDatabase() {
  return setupDatabase();
}

function refreshSourceSheets() {
  const ss = getDatabase_();
  const guru = ensureSheet_(ss, SHEETS.teachers,
    ['KODE_GURU', 'NAMA_GURU', 'MATA_PELAJARAN', 'JUMLAH_JAM']);
  const jadwal = ensureSheet_(ss, SHEETS.schedules,
    ['HARI', 'JAM_KE', 'WAKTU', 'KELAS', 'KODE_GURU']);
  importTeachers_(guru);
  importSchedules_(jadwal);
  styleSheet_(guru); styleSheet_(jadwal);
  clearStaticCache_();
  SpreadsheetApp.flush();
  return checkDatabase();
}

function checkDatabase() {
  const ss = getDatabase_();
  const result = {
    ok: true,
    spreadsheetId: ss.getId(),
    spreadsheetUrl: ss.getUrl(),
    sheets: {},
    teacherRows: 0,
    scheduleRows: 0,
    attendanceRows: 0,
    logRows: 0
  };
  Object.keys(SHEETS).forEach(k => {
    const name = SHEETS[k];
    const sh = ss.getSheetByName(name);
    result.sheets[name] = sh ? Math.max(0, sh.getLastRow() - 1) : 'SHEET TIDAK ADA';
  });
  result.teacherRows = result.sheets[SHEETS.teachers] === 'SHEET TIDAK ADA' ? 0 : result.sheets[SHEETS.teachers];
  result.scheduleRows = result.sheets[SHEETS.schedules] === 'SHEET TIDAK ADA' ? 0 : result.sheets[SHEETS.schedules];
  result.attendanceRows = result.sheets[SHEETS.attendance] === 'SHEET TIDAK ADA' ? 0 : result.sheets[SHEETS.attendance];
  result.logRows = result.sheets[SHEETS.logs] === 'SHEET TIDAK ADA' ? 0 : result.sheets[SHEETS.logs];
  Logger.log(JSON.stringify(result));
  return result;
}

function importTeachers_(sheet) {
  sheet.clearContents();
  sheet.getRange(1, 1, 1, 4).setValues([['KODE_GURU', 'NAMA_GURU', 'MATA_PELAJARAN', 'JUMLAH_JAM']]);
  const rows = INITIAL_TEACHERS.map(t => [String(t.code), String(t.name), String(t.subject), Number(t.hours || 0)]);
  if (rows.length) sheet.getRange(2, 1, rows.length, 4).setValues(rows);
}

function importSchedules_(sheet) {
  sheet.clearContents();
  sheet.getRange(1, 1, 1, 5).setValues([['HARI', 'JAM_KE', 'WAKTU', 'KELAS', 'KODE_GURU']]);
  const rows = INITIAL_SCHEDULES.map(s => [String(s.day), String(s.period), String(s.time), String(s.class), String(s.code)]);
  if (rows.length) sheet.getRange(2, 1, rows.length, 5).setValues(rows);
}

function removeUnusedDefaultSheet_(ss) {
  const defaultSheet = ss.getSheetByName('Sheet1');
  if (!defaultSheet || ss.getSheets().length <= 4) return;
  if (defaultSheet.getLastRow() === 0 && defaultSheet.getLastColumn() === 0) ss.deleteSheet(defaultSheet);
}

/** Tanggal hari ini menurut zona waktu script (dipakai untuk data awal). */
function todayServer_() {
  return Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd');
}

const CACHE_TTL_ = 21600; // 6 jam; di-reset otomatis oleh setupDatabase()/refreshSourceSheets()
const DAY_NAMES_ = ['SENIN','SELASA','RABU','KAMIS','JUMAT','SABTU','MINGGU'];

function clearStaticCache_() {
  try { CacheService.getScriptCache().removeAll(DAY_NAMES_.map(d => 'static_v2_' + d)); } catch (e) {}
}

/**
 * Bagian yang jarang berubah (guru + jadwal per hari) di-cache.
 * Sheet DATA_GURU & JADWAL_MENGAJAR hanya dibaca bila cache kosong.
 */
function getStaticDay_(day) {
  const cache = CacheService.getScriptCache();
  const ckey = 'static_v2_' + day;
  try {
    const hit = cache.get(ckey);
    if (hit) return JSON.parse(hit);
  } catch (e) {}

  const ss = getDatabase_();
  const teacherRows = readRows_(ss.getSheetByName(SHEETS.teachers));
  const scheduleRows = readRows_(ss.getSheetByName(SHEETS.schedules));
  if (!teacherRows.length) throw new Error('Sheet DATA_GURU masih kosong. Admin perlu menjalankan setupDatabase().');
  if (!scheduleRows.length) throw new Error('Sheet JADWAL_MENGAJAR masih kosong. Admin perlu menjalankan setupDatabase().');

  const teacherMap = {};
  teacherRows.forEach(r => {
    const code = String(r[0] || '').trim().toUpperCase();
    if (code) teacherMap[code] = {
      code: code, name: String(r[1] || '').trim(),
      subject: String(r[2] || '').trim(), hours: r[3] || 0
    };
  });

  const grouped = {};
  const grid = [];
  scheduleRows.forEach(r => {
    if (String(r[0] || '').trim().toUpperCase() !== day) return;
    const code = String(r[4] || '').trim().toUpperCase();
    const teacher = teacherMap[code];
    const key = (teacher && teacher.name) ? normalizeKey_(teacher.name) : '';
    grid.push({period:String(r[1] || ''), time:String(r[2] || ''), className:String(r[3] || '').trim(), code:code, key:key});
    if (!key) return;
    if (!grouped[key]) grouped[key] = {key:key, name:teacher.name, codes:[], subjects:[], slots:[]};
    if (!grouped[key].codes.includes(code)) grouped[key].codes.push(code);
    if (teacher.subject && !grouped[key].subjects.includes(teacher.subject)) grouped[key].subjects.push(teacher.subject);
    grouped[key].slots.push({period:String(r[1] || ''), time:String(r[2] || ''), className:String(r[3] || ''), code:code});
  });

  const teachers = Object.keys(grouped).map(k => {
    const t = grouped[k];
    t.slots.sort((a,b) => Number(a.period) - Number(b.period));
    return t;
  }).sort((a,b) => a.name.localeCompare(b.name, 'id'));

  const out = {teachers: teachers, grid: grid};
  try { cache.put(ckey, JSON.stringify(out), CACHE_TTL_); } catch (e) {}
  return out;
}

/** Status kehadiran satu tanggal: { KUNCI_GURU: {status, note} } */
function getStatusMap_(dateText) {
  const sh = getDatabase_().getSheetByName(SHEETS.attendance);
  const map = {};
  if (!sh || sh.getLastRow() < 2) return map;
  const rows = sh.getRange(2, 1, sh.getLastRow() - 1, 8).getValues();
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (dateCellToText_(r[0]) === dateText) map[String(r[1])] = {status:String(r[4] || 'Belum'), note:String(r[7] || '')};
  }
  return map;
}

/** Ringan: hanya status kehadiran (dipakai auto-sync agar tidak mengirim ulang seluruh jadwal). */
function getAttendanceStatus(dateText) {
  validateDate_(dateText);
  return {date: dateText, statuses: getStatusMap_(dateText)};
}

function getDashboardData(dateText) {
  validateDate_(dateText);
  const day = getDayName_(dateText);
  const st = getStaticDay_(day);
  const statusMap = getStatusMap_(dateText);

  const teachers = st.teachers.map(t => {
    const a = statusMap[t.key] || {status:'Belum', note:''};
    return {key:t.key, name:t.name, codes:t.codes, subjects:t.subjects, slots:t.slots, status:a.status, note:a.note};
  });
  const grid = st.grid.map(g => {
    const s = g.key ? ((statusMap[g.key] && statusMap[g.key].status) || 'Belum') : 'Lain';
    return {period:g.period, time:g.time, className:g.className, code:g.code, key:g.key, status:s};
  });

  return {date:dateText, day:day, teachers:teachers, grid:grid, total:teachers.length,
    available:['SENIN','SELASA','RABU','KAMIS','JUMAT'].includes(day)};
}

/**
 * Input utama aplikasi: nama guru. Pencocokan nama tidak peka huruf besar/kecil.
 * Kode guru dicari otomatis dari DATA_GURU dan JADWAL_MENGAJAR.
 */
function saveAttendanceByName(dateText, teacherName, newStatus, absenceNote) {
  validateDate_(dateText);
  const allowed = ['Hadir','Tidak Hadir'];
  if (!allowed.includes(newStatus)) throw new Error('Status kehadiran harus Hadir atau Tidak Hadir.');
  const note = String(absenceNote || '').trim();
  if (newStatus === 'Tidak Hadir' && !note) throw new Error('Keterangan wajib diisi jika guru tidak hadir.');
  if (newStatus === 'Hadir' && note) throw new Error('Keterangan hanya diisi untuk status Tidak Hadir.');
  const wanted = normalizeKey_(teacherName);
  if (!wanted) throw new Error('Nama guru belum diisi.');

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const ss = getDatabase_();
    const teacherRows = readRows_(ss.getSheetByName(SHEETS.teachers));
    const scheduleRows = readRows_(ss.getSheetByName(SHEETS.schedules));
    const matches = teacherRows.filter(r => normalizeKey_(r[1]) === wanted);
    if (!matches.length) throw new Error('Nama guru tidak ditemukan di sheet DATA_GURU. Periksa ejaan atau jalankan refreshSourceSheets().');

    const day = getDayName_(dateText);
    const codesForDay = scheduleRows
      .filter(r => String(r[0] || '').trim().toUpperCase() === day)
      .map(r => String(r[4] || '').trim().toUpperCase());
    const matching = matches.find(r => codesForDay.includes(String(r[0]).trim().toUpperCase())) || matches[0];
    const code = String(matching[0]).trim().toUpperCase();
    const name = String(matching[1]).trim();
    const key = normalizeKey_(name);

    const attendance = ss.getSheetByName(SHEETS.attendance);
    const values = readRows_(attendance);
    let rowNumber = -1, oldStatus = 'Belum';
    for (let i=0; i<values.length; i++) {
      if (dateCellToText_(values[i][0]) === dateText && String(values[i][1]) === key) {
        rowNumber = i + 2;
        oldStatus = String(values[i][4] || 'Belum');
        break;
      }
    }

    const user = Session.getActiveUser().getEmail() || 'Pengguna Guru Piket';
    const now = new Date();
    const row = [dateText, key, name, code, newStatus, now, user, note];
    if (rowNumber > 0) attendance.getRange(rowNumber, 1, 1, row.length).setValues([row]);
    else attendance.appendRow(row);

    ss.getSheetByName(SHEETS.logs).appendRow([now, dateText, name, code, oldStatus, newStatus, user, note]);
    SpreadsheetApp.flush();
    return {ok:true, name:name, code:code, status:newStatus, note:note, message:'Status berhasil disimpan.'};
  } finally {
    lock.releaseLock();
  }
}

/**
 * Jalur penyimpanan CEPAT (dipakai tombol Hadir / Tidak Hadir).
 * Tidak membaca ulang DATA_GURU dan JADWAL_MENGAJAR: nama, kunci, dan kode guru
 * dikirim langsung dari dashboard. Hanya 5 kolom pertama sheet KEHADIRAN yang dibaca.
 */
function saveAttendanceQuick(dateText, teacherKey, teacherName, teacherCode, newStatus, absenceNote) {
  validateDate_(dateText);
  if (!['Hadir','Tidak Hadir'].includes(newStatus)) throw new Error('Status kehadiran harus Hadir atau Tidak Hadir.');
  const note = String(absenceNote || '').trim();
  if (newStatus === 'Tidak Hadir' && !note) throw new Error('Keterangan wajib diisi jika guru tidak hadir.');
  if (newStatus === 'Hadir' && note) throw new Error('Keterangan hanya diisi untuk status Tidak Hadir.');
  const name = String(teacherName || '').trim();
  const key = normalizeKey_(teacherKey || name);
  if (!key || !name) throw new Error('Nama guru belum diisi.');
  const code = String(teacherCode || '').trim().toUpperCase();

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const ss = getDatabase_();
    const attendance = ss.getSheetByName(SHEETS.attendance);
    const last = attendance.getLastRow();
    let rowNumber = -1, oldStatus = 'Belum';
    if (last >= 2) {
      const vals = attendance.getRange(2, 1, last - 1, 5).getValues();
      for (let i = 0; i < vals.length; i++) {
        if (dateCellToText_(vals[i][0]) === dateText && String(vals[i][1]) === key) {
          rowNumber = i + 2;
          oldStatus = String(vals[i][4] || 'Belum');
          break;
        }
      }
    }
    const user = Session.getActiveUser().getEmail() || 'Pengguna Guru Piket';
    const now = new Date();
    const row = [dateText, key, name, code, newStatus, now, user, note];
    if (rowNumber > 0) attendance.getRange(rowNumber, 1, 1, row.length).setValues([row]);
    else attendance.appendRow(row);
    ss.getSheetByName(SHEETS.logs).appendRow([now, dateText, name, code, oldStatus, newStatus, user, note]);
    return {ok:true, name:name, status:newStatus};
  } finally {
    lock.releaseLock();
  }
}

// Alias lama agar deployment/kode klien lama tidak langsung gagal.
function saveAttendance(dateText, codeInput, newStatus, absenceNote) {
  const code = String(codeInput || '').trim().toUpperCase();
  const rows = readRows_(getDatabase_().getSheetByName(SHEETS.teachers));
  const teacher = rows.find(r => String(r[0]).trim().toUpperCase() === code);
  if (!teacher) throw new Error('Kode guru tidak ditemukan.');
  return saveAttendanceByName(dateText, String(teacher[1]), newStatus, absenceNote);
}

let DB_MEMO_ = null;
function getDatabase_() {
  // Dibuka sekali per eksekusi (openById relatif lambat).
  if (!DB_MEMO_) DB_MEMO_ = SpreadsheetApp.openById(TARGET_DATABASE_ID);
  return DB_MEMO_;
}
function migrateLegacyAttendance_(sheet) {
  if (sheet.getLastRow() < 2) return;
  const rows = sheet.getRange(2, 1, sheet.getLastRow() - 1, 8).getValues();
  let changed = false;
  rows.forEach((row, i) => {
    const old = String(row[4] || '').trim();
    if (['Izin', 'Sakit', 'Alpa'].includes(old)) {
      row[4] = 'Tidak Hadir';
      if (!String(row[7] || '').trim()) row[7] = old;
      changed = true;
    }
    if (!row[4]) row[4] = 'Belum';
  });
  if (changed || rows.some(r => !r[4])) sheet.getRange(2, 1, rows.length, 8).setValues(rows);
}
function ensureHeaders_(sheet, headers) {
  const currentCols = Math.max(sheet.getLastColumn(), headers.length);
  const current = sheet.getRange(1, 1, 1, currentCols).getValues()[0];
  headers.forEach((header, i) => {
    if (!current[i]) sheet.getRange(1, i + 1).setValue(header);
  });
}
function ensureSheet_(ss, name, headers) {
  let sh = ss.getSheetByName(name);
  if (!sh) sh = ss.insertSheet(name);
  if (sh.getLastRow() === 0) sh.getRange(1, 1, 1, headers.length).setValues([headers]);
  return sh;
}
function styleSheet_(sh) {
  sh.setFrozenRows(1);
  sh.getRange(1,1,1,sh.getLastColumn()).setFontWeight('bold').setBackground('#17345f').setFontColor('#ffffff');
  sh.autoResizeColumns(1, sh.getLastColumn());
}
function readRows_(sh) {
  if (!sh || sh.getLastRow() < 2) return [];
  return sh.getRange(2,1,sh.getLastRow()-1,sh.getLastColumn()).getValues();
}
function normalizeKey_(v) {
  return String(v || '').trim().toUpperCase().replace(/\s+/g,' ');
}
function validateDate_(v) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(v))) throw new Error('Tanggal tidak valid.');
}
function dateCellToText_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, Session.getScriptTimeZone(), 'yyyy-MM-dd');
  return String(v || '').trim();
}
function getDayName_(dateText) {
  const p = String(dateText).split('-').map(Number);
  const d = new Date(Date.UTC(p[0], p[1]-1, p[2], 12));
  return ['MINGGU','SENIN','SELASA','RABU','KAMIS','JUMAT','SABTU'][d.getUTCDay()];
}