// @ts-nocheck
// Supabase Edge Function compatibility layer for the original TKA business logic.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
declare const PropertiesService:any, SpreadsheetApp:any, CacheService:any, LockService:any, Utilities:any, Logger:any, DriveApp:any, ScriptApp:any;
const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const TOKEN_SECRET = Deno.env.get("TKA_TOKEN_SECRET") || SERVICE_KEY;
const db = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });

// SHA-256 (synchronous) retained for compatibility with the legacy password hash format.
function sha256Raw(input: Uint8Array): Uint8Array {
  const K = [0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2];
  const bitLen=input.length*8, len=((input.length+9+63)>>6)<<6, msg=new Uint8Array(len); msg.set(input); msg[input.length]=0x80;
  const dv=new DataView(msg.buffer); dv.setUint32(len-4,bitLen>>>0); dv.setUint32(len-8,Math.floor(bitLen/0x100000000));
  let h=[0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19];
  const rr=(x:number,n:number)=>(x>>>n)|(x<<(32-n));
  for(let off=0;off<len;off+=64){const w=new Uint32Array(64);for(let i=0;i<16;i++)w[i]=dv.getUint32(off+i*4);for(let i=16;i<64;i++){const a=w[i-15],b=w[i-2],s0=rr(a,7)^rr(a,18)^(a>>>3),s1=rr(b,17)^rr(b,19)^(b>>>10);w[i]=(w[i-16]+s0+w[i-7]+s1)>>>0;}let [a,b,c,d,e,f,g,hh]=h;for(let i=0;i<64;i++){const S1=rr(e,6)^rr(e,11)^rr(e,25),ch=(e&f)^(~e&g),t1=(hh+S1+ch+K[i]+w[i])>>>0,S0=rr(a,2)^rr(a,13)^rr(a,22),maj=(a&b)^(a&c)^(b&c),t2=(S0+maj)>>>0;hh=g;g=f;f=e;e=(d+t1)>>>0;d=c;c=b;b=a;a=(t1+t2)>>>0;}h=[(h[0]+a)>>>0,(h[1]+b)>>>0,(h[2]+c)>>>0,(h[3]+d)>>>0,(h[4]+e)>>>0,(h[5]+f)>>>0,(h[6]+g)>>>0,(h[7]+hh)>>>0];}
  const out=new Uint8Array(32),o=new DataView(out.buffer);h.forEach((v,i)=>o.setUint32(i*4,v));return out;
}
function hex_(b:Uint8Array){return Array.from(b).map(x=>x.toString(16).padStart(2,'0')).join('');}
function hmac_(key:string,msg:string){let k=new TextEncoder().encode(key);if(k.length>64)k=sha256Raw(k);const i=new Uint8Array(64),o=new Uint8Array(64);for(let n=0;n<64;n++){const v=k[n]||0;i[n]=v^0x36;o[n]=v^0x5c;}const m=new TextEncoder().encode(msg),inner=new Uint8Array(64+m.length);inner.set(i);inner.set(m,64);const x=sha256Raw(inner),outer=new Uint8Array(96);outer.set(o);outer.set(x,64);return hex_(sha256Raw(outer));}
function b64u_(s:string){return btoa(unescape(encodeURIComponent(s))).replace(/=/g,'').replace(/\+/g,'-').replace(/\//g,'_');}
function unb64u_(s:string){s=s.replace(/-/g,'+').replace(/_/g,'/');while(s.length%4)s+='=';return decodeURIComponent(escape(atob(s)));}

// Urutan flush penting: jawaban dan nilai harus tersimpan sebelum status sesi menjadi selesai.
// Jika penyimpanan NILAI gagal, SESI tetap berstatus berjalan sehingga penyelesaian dapat dicoba ulang.
const TABLES = ["PENGATURAN","MURID","ADMIN","MAPEL","PAKET","SOAL","OPSI","PERNYATAAN","JAWABAN","NILAI","PAKET_SOAL","KARTU_LOGIN","SESI"];
const PK:Record<string,string[]>={JAWABAN:["id_sesi","id_soal"],PAKET_SOAL:["id_paket","id_soal"]};
const rows_:Record<string,any[]>={}, dirty_:Record<string,Map<string,any>>={}, deleted_:Record<string,any[]>={};
function keyOf_(t:string,r:any){return (PK[t]||[SKEMA[t][0]]).map(k=>String(r[k]??'')).join('¦');}
async function loadDb_(){for(const t of TABLES){const {data,error}=await db.from(t).select('*');if(error)throw new Error(`Gagal membaca tabel ${t}: ${error.message}`);rows_[t]=data||[];dirty_[t]=new Map();deleted_[t]=[];}}
async function flushDb_(){for(const t of TABLES){for(const r of deleted_[t]){let q=db.from(t).delete();for(const k of (PK[t]||[SKEMA[t][0]]))q=q.eq(k,r[k]);const {error}=await q;if(error)throw new Error(`Gagal menghapus ${t}: ${error.message}`);}const batch=[...dirty_[t].values()];if(batch.length){const conflict=(PK[t]||[SKEMA[t][0]]).join(',');const {error}=await db.from(t).upsert(batch,{onConflict:conflict});if(error)throw new Error(`Gagal menyimpan ${t}: ${error.message}`);}}}
class Range_ { t:string; r:number;c:number; nr:number;nc:number; constructor(t:string,r:number,c:number,nr=1,nc=1){this.t=t;this.r=r;this.c=c;this.nr=nr;this.nc=nc;} getValues(){const cols=SKEMA[this.t];return Array.from({length:this.nr},(_,i)=>{const row=rows_[this.t][this.r-2+i]||{};return Array.from({length:this.nc},(_,j)=>row[cols[this.c-1+j]]??'');});} getValue(){return this.getValues()[0][0];} setValues(vals:any[][]){const cols=SKEMA[this.t];for(let i=0;i<vals.length;i++){const obj:any={};for(let j=0;j<vals[i].length;j++)obj[cols[this.c-1+j]]=vals[i][j];const idx=this.r-2+i;if(idx<rows_[this.t].length){Object.assign(rows_[this.t][idx],obj);const row=rows_[this.t][idx];dirty_[this.t].set(keyOf_(this.t,row),row);}else{const row=obj;rows_[this.t].push(row);dirty_[this.t].set(keyOf_(this.t,row),row);}}return this;} setValue(v:any){return this.setValues([[v]]);} clearContent(){return this.setValues(Array.from({length:this.nr},()=>Array(this.nc).fill('')));} setNumberFormat(_v:any){return this;} setFontWeight(_v:any){return this;} setBackground(_v:any){return this;} setFontColor(_v:any){return this;} }
class Sheet_ {t:string;constructor(t:string){this.t=t;}getLastRow(){return rows_[this.t].length+1;}getMaxRows(){return Math.max(1000,rows_[this.t].length+1);}getRange(r:number,c:number,nr=1,nc=1){return new Range_(this.t,r,c,nr,nc);}insertRowsAfter(_r:number,_n:number){}deleteRows(start:number,count:number){for(let i=0;i<count;i++){const row=rows_[this.t][start-2];if(row){deleted_[this.t].push({...row});dirty_[this.t].delete(keyOf_(this.t,row));rows_[this.t].splice(start-2,1);}}}setFrozenRows(_n:number){}}
const ssShim_={getSheetByName:(t:string)=>TABLES.includes(t)?new Sheet_(t):null,getUrl:()=>''};
(globalThis as any).PropertiesService={getScriptProperties:()=>({getProperty:(_k:string)=>'supabase',setProperty:()=>{}})};
(globalThis as any).SpreadsheetApp={openById:()=>ssShim_,getActiveSpreadsheet:()=>ssShim_};
(globalThis as any).CacheService={getScriptCache:()=>({get:()=>null,put:()=>{},putAll:()=>{},remove:()=>{},removeAll:()=>{}})};
(globalThis as any).LockService={getScriptLock:()=>({tryLock:()=>true,releaseLock:()=>{}})};
(globalThis as any).Utilities={Charset:{UTF_8:"UTF_8"},DigestAlgorithm:{SHA_256:"SHA_256"},getUuid:()=>crypto.randomUUID(),formatDate:(d:Date,_z:string,fmt:string)=>{const p=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Jakarta',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'}).formatToParts(d).reduce((a:any,x)=>({...a,[x.type]:x.value}),{});return fmt.replace('yyyy',p.year).replace('MM',p.month).replace('dd',p.day).replace('HH',p.hour).replace('mm',p.minute).replace('ss',p.second);},computeDigest:(_a:any,s:string)=>Array.from(sha256Raw(new TextEncoder().encode(s)))};
function buatToken_(payload:any){const body=b64u_(JSON.stringify({p:payload,e:Date.now()+21600000}));return body+'.'+hmac_(TOKEN_SECRET,body);}
function validasiToken_(token:string){try{const [body,sig]=String(token||'').split('.');if(!body||!sig||hmac_(TOKEN_SECRET,body)!==sig)return null;const x=JSON.parse(unb64u_(body));return x.e>Date.now()?x.p:null;}catch{return null;}}
function kunciToken_(token:string){return token;}


// ===== Original logic: Config.gs =====

/** Config.gs — konstanta aplikasi & skema 12 sheet */
const APP = {
  NAMA: 'Aplikasi Latihan TKA SD Kelas 6',
  SEKOLAH: 'UPT SD Negeri 164 Gresik',
  ZONA: 'Asia/Jakarta',
  TOKEN_TTL_DETIK: 21600,   // 6 jam (batas maksimum CacheService)
  HASH_ROUNDS: 1000,
  BACKUP_FOLDER: 'Backup TKA SD Kelas 6',
  BACKUP_SIMPAN: 14         // jumlah salinan backup yang disimpan
};

const SKEMA = {
  PENGATURAN: ['kunci', 'nilai', 'keterangan'],
  MURID: ['id_murid', 'nama', 'kelas', 'username', 'password_hash', 'salt', 'status', 'dibuat_pada', 'login_terakhir'],
  ADMIN: ['id_admin', 'nama', 'username', 'password_hash', 'salt', 'status', 'dibuat_pada', 'login_terakhir'],
  MAPEL: ['id_mapel', 'nama_mapel', 'status'],
  PAKET: ['id_paket', 'nama_paket', 'id_mapel', 'jenis', 'deskripsi', 'jumlah_soal', 'durasi_menit', 'tanggal_mulai', 'tanggal_selesai', 'acak_soal', 'acak_opsi', 'batas_percobaan', 'izin_mengulang', 'status', 'dibuat_pada'],
  SOAL: ['id_soal', 'id_mapel', 'materi', 'tipe', 'pertanyaan', 'gambar_url', 'kunci', 'skor_parsial', 'pembahasan', 'status'],
  OPSI: ['id_opsi', 'id_soal', 'label', 'teks', 'gambar_url', 'benar'],
  PERNYATAAN: ['id_pernyataan', 'id_soal', 'urutan', 'teks', 'kunci'],
  SESI: ['id_sesi', 'id_murid', 'id_paket', 'percobaan_ke', 'waktu_mulai', 'waktu_batas', 'waktu_selesai', 'status', 'urutan_soal'],
  JAWABAN: ['id_sesi', 'id_soal', 'jawaban', 'diperbarui_pada'],
  NILAI: ['id_sesi', 'id_murid', 'id_paket', 'benar', 'salah', 'kosong', 'nilai', 'durasi_detik', 'dinilai_pada'],
  PAKET_SOAL: ['id_paket', 'id_soal', 'urutan'],
  KARTU_LOGIN: ['username', 'password', 'diperbarui_pada']
};

const PENGATURAN_AWAL = [
  ['nama_aplikasi', APP.NAMA, 'Nama aplikasi'],
  ['nama_sekolah', APP.SEKOLAH, 'Nama sekolah'],
  ['kelas_tersedia', '6-A,6-B', 'Daftar kelas'],
  ['peringatan_getar', 'TRUE', 'Getar saat murid keluar halaman ujian'],
  ['skor_parsial_mcma', 'FALSE', 'Skor parsial untuk soal MCMA'],
  ['kartu_judul', 'KARTU LOGIN', 'Judul kartu login peserta'],
  ['kartu_subjudul', 'LATIHAN TKA UPT SDN 164 GRESIK', 'Subjudul kartu login'],
  ['kartu_tahun', '2027', 'Tahun pada kartu login']
];


// ===== Original logic: Database.gs =====

/** Database.gs — setup & fungsi bantu Google Spreadsheet */

var SS_ = null;
function getSS_() {
  if (SS_) return SS_;
  const id = PropertiesService.getScriptProperties().getProperty('SPREADSHEET_ID');
  if (id) return (SS_ = SpreadsheetApp.openById(id));
  throw new Error('Database belum disiapkan. Jalankan setupDatabase() dari editor Apps Script.');
}
function sheet_(nama) {
  const sh = getSS_().getSheetByName(nama);
  if (!sh) throw new Error('Sheet ' + nama + ' tidak ditemukan. Jalankan setupDatabase().');
  return sh;
}
function waktuSekarang_() { return Utilities.formatDate(new Date(), APP.ZONA, 'yyyy-MM-dd HH:mm:ss'); }
function idBaru_(prefix) { return prefix + '-' + Utilities.getUuid().slice(0, 8).toUpperCase(); }

/* ---------- Kunci: HANYA untuk penulisan singkat, tidak pernah melempar galat ---------- Menunggu maksimal 5 detik; bila gagal, penulisan tetap jalan (tidak ada lagi "Batas waktu penguncian habis"). */
var KUNCI_DALAM_ = 0;
function kunciSingkat_(fn) {
  if (KUNCI_DALAM_ > 0) return fn();
  const lock = LockService.getScriptLock();
  let dapat = false;
  try { dapat = lock.tryLock(5000); } catch (e) {}
  KUNCI_DALAM_++;
  try { return fn(); }
  finally { KUNCI_DALAM_--; if (dapat) { try { lock.releaseLock(); } catch (e) {} } }
}

/* ---------- Cache baca ---------- MEMO_ : per permintaan. CacheService : lintas permintaan, hanya sheet yang jarang berubah (otomatis dihapus saat ditulis lewat aplikasi; bila diedit manual di Spreadsheet, perubahan terbaca maksimal 2 menit kemudian). */
const STATIK_ = { PENGATURAN: 1, MAPEL: 1, PAKET: 1, PAKET_SOAL: 1, SOAL: 1, OPSI: 1, PERNYATAAN: 1 };
const TTL_CACHE_ = 120, POTONG_ = 40000;
var MEMO_ = {};

function cacheBaca_(nama) {
  try {
    const c = CacheService.getScriptCache(), n = Number(c.get('t_' + nama));
    if (!n) return null;
    const kunci = []; for (let i = 0; i < n; i++) kunci.push('t_' + nama + '_' + i);
    const m = c.getAll(kunci); let s = '';
    for (let i = 0; i < n; i++) { if (m[kunci[i]] == null) return null; s += m[kunci[i]]; }
    return JSON.parse(s);
  } catch (e) { return null; }
}
function cacheTulis_(nama, rows) {
  try {
    const s = JSON.stringify(rows), n = Math.ceil(s.length / POTONG_);
    if (n < 1 || n > 40) return;
    const kv = { ['t_' + nama]: String(n) };
    for (let i = 0; i < n; i++) kv['t_' + nama + '_' + i] = s.substr(i * POTONG_, POTONG_);
    CacheService.getScriptCache().putAll(kv, TTL_CACHE_);
  } catch (e) {}
}
function cacheHapus_(nama) {
  try {
    const c = CacheService.getScriptCache(), n = Number(c.get('t_' + nama)) || 0, kunci = ['t_' + nama];
    for (let i = 0; i < n; i++) kunci.push('t_' + nama + '_' + i);
    c.removeAll(kunci);
  } catch (e) {}
}
/** Buang cache sheet (setelah menambah/menghapus baris atau bila perlu data terbaru). */
function segar_(nama) { delete MEMO_[nama]; if (STATIK_[nama]) cacheHapus_(nama); }

function bacaSheet_(nama) {
  const sh = sheet_(nama), kol = SKEMA[nama], last = sh.getLastRow();
  if (last < 2) return [];
  const n = kol.length, v = sh.getRange(2, 1, last - 1, n).getValues(), hasil = new Array(v.length);
  for (let i = 0; i < v.length; i++) {
    const r = v[i], o = { _baris: i + 2 };
    for (let j = 0; j < n; j++) {
      const x = r[j];
      o[kol[j]] = x instanceof Date ? Utilities.formatDate(x, APP.ZONA, 'yyyy-MM-dd HH:mm:ss') : x;
    }
    hasil[i] = o;
  }
  return hasil;
}
function bacaSemua_(nama) {
  if (MEMO_[nama]) return MEMO_[nama];
  let rows = STATIK_[nama] ? cacheBaca_(nama) : null;
  if (!rows) { rows = bacaSheet_(nama); if (STATIK_[nama]) cacheTulis_(nama, rows); }
  return (MEMO_[nama] = rows);
}
function cari_(nama, kolom, nilai) {
  const target = String(nilai).trim().toLowerCase(), rows = bacaSemua_(nama);
  for (let i = 0; i < rows.length; i++) if (String(rows[i][kolom]).trim().toLowerCase() === target) return rows[i];
  return null;
}
function tambah_(nama, obj) {
  tambahBanyak_(nama, [obj]);
}
/** Ubah beberapa kolom satu baris dengan 1 pembacaan + 1 penulisan (bukan 1 panggilan per kolom). */
function ubah_(nama, baris, perubahan) {
  const sh = sheet_(nama), kol = SKEMA[nama], ix = {};
  let min = 1e9, max = -1;
  Object.keys(perubahan).forEach(function (k) {
    const i = kol.indexOf(k);
    if (i >= 0) { ix[i] = perubahan[k]; if (i < min) min = i; if (i > max) max = i; }
  });
  if (max < 0) return;
  if (min === max) sh.getRange(baris, min + 1).setValue(ix[min]);
  else {
    const rng = sh.getRange(baris, min + 1, 1, max - min + 1), v = rng.getValues();
    Object.keys(ix).forEach(function (i) { v[0][i - min] = ix[i]; });
    rng.setValues(v);
  }
  // samakan salinan memori & buang cache lintas permintaan
  const memo = MEMO_[nama];
  if (memo) for (let i = 0; i < memo.length; i++) if (memo[i]._baris === baris) { Object.keys(perubahan).forEach(function (k) { if (kol.indexOf(k) >= 0) memo[i][k] = perubahan[k]; }); break; }
  if (STATIK_[nama]) cacheHapus_(nama);
}

/** Jalankan SEKALI dari editor Apps Script. Aman dijalankan ulang. */
function setupDatabase() {
  const props = PropertiesService.getScriptProperties();
  let ss = null;
  try { ss = SpreadsheetApp.getActiveSpreadsheet(); } catch (e) {}
  if (!ss) {
    const id = props.getProperty('SPREADSHEET_ID');
    ss = id ? SpreadsheetApp.openById(id) : SpreadsheetApp.create('Database TKA SD Kelas 6');
  }
  props.setProperty('SPREADSHEET_ID', ss.getId());

  Object.keys(SKEMA).forEach(function (nama) {
    const h = SKEMA[nama];
    const sh = ss.getSheetByName(nama) || ss.insertSheet(nama);
    sh.getRange(1, 1, 1, h.length).setValues([h]).setFontWeight('bold').setBackground('#1e40af').setFontColor('#ffffff');
    sh.setFrozenRows(1);
    if (sh.getMaxRows() > 1) sh.getRange(2, 1, sh.getMaxRows() - 1, h.length).setNumberFormat('@');
  });
  const bawaan = ss.getSheetByName('Sheet1') || ss.getSheetByName('Lembar1');
  if (bawaan && ss.getSheets().length > 1 && bawaan.getLastRow() === 0) ss.deleteSheet(bawaan);

  if (bacaSemua_('PENGATURAN').length === 0) {
    PENGATURAN_AWAL.forEach(function (r) { tambah_('PENGATURAN', { kunci: r[0], nilai: r[1], keterangan: r[2] }); });
  }
  if (bacaSemua_('MAPEL').length === 0) {
    tambah_('MAPEL', { id_mapel: 'MP-BIN', nama_mapel: 'Bahasa Indonesia', status: 'aktif' });
    tambah_('MAPEL', { id_mapel: 'MP-MTK', nama_mapel: 'Matematika', status: 'aktif' });
  }
  if (bacaSemua_('ADMIN').length === 0) {
    const pw = passwordAcak_(10);
    buatAkun_('ADMIN', { id_admin: idBaru_('ADM'), nama: 'Administrator', username: 'admin' }, pw);
    Logger.log('=== AKUN ADMIN AWAL ===\nusername: admin\npassword: ' + pw + '\nCatat, lalu ganti dengan resetPasswordAdmin().');
  }
  Logger.log('Database siap: ' + ss.getUrl());
}

/** Backup otomatis: salinan Spreadsheet ke folder Drive, simpan N terbaru. */
function backupDatabase() {
  const ss = getSS_();
  const it = DriveApp.getFoldersByName(APP.BACKUP_FOLDER);
  const folder = it.hasNext() ? it.next() : DriveApp.createFolder(APP.BACKUP_FOLDER);
  DriveApp.getFileById(ss.getId()).makeCopy('Backup ' + waktuSekarang_(), folder);
  const files = [], fi = folder.getFiles();
  while (fi.hasNext()) files.push(fi.next());
  files.sort(function (a, b) { return b.getDateCreated() - a.getDateCreated(); });
  files.slice(APP.BACKUP_SIMPAN).forEach(function (f) { f.setTrashed(true); });
}
/** Jalankan sekali untuk menjadwalkan backup harian (jam 02.00). */
function pasangBackupHarian() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'backupDatabase') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('backupDatabase').timeBased().everyDays(1).atHour(2).create();
}


// ===== Original logic: Auth.gs =====

/** Auth.gs — hash+salt password, token sesi, login */

const HEX_ = (function () { const t = []; for (let i = 0; i < 256; i++) t.push((i < 16 ? '0' : '') + i.toString(16)); return t; })();
function bytesToHex_(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += HEX_[bytes[i] & 255];
  return s;
}
function sha256_(teks) {
  return bytesToHex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, teks, Utilities.Charset.UTF_8));
}
function buatSalt_() { return Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, ''); }
function hashPassword_(password, salt) {
  let h = salt + password;
  for (let i = 0; i < APP.HASH_ROUNDS; i++) h = sha256_(h + salt);
  return h;
}
function samaAman_(a, b) {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}
function passwordAcak_(n) {
  const huruf = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  let s = '';
  for (let i = 0; i < n; i++) s += huruf.charAt(Math.floor(Math.random() * huruf.length));
  return s;
}
function buatAkun_(sheetNama, data, password) {
  const salt = buatSalt_();
  data.password_hash = hashPassword_(password, salt);
  data.salt = salt;
  data.status = 'aktif';
  data.dibuat_pada = waktuSekarang_();
  tambah_(sheetNama, data);
}

/* ---------- Token sesi (disimpan di CacheService, berlaku 6 jam) ---------- */
function legacy_kunciToken_(token) { return 'tok_' + sha256_(token); }
function legacy_buatToken_(payload) {
  const token = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
  CacheService.getScriptCache().put(kunciToken_(token), JSON.stringify(payload), APP.TOKEN_TTL_DETIK);
  return token;
}
function legacy_validasiToken_(token) {
  if (!token || typeof token !== 'string') return null;
  const v = CacheService.getScriptCache().get(kunciToken_(token));
  return v ? JSON.parse(v) : null;
}
/** Dipakai fungsi API tahap berikutnya: wajibPeran_(token,'admin'). */
function wajibPeran_(token, peran) {
  const s = validasiToken_(token);
  if (!s) throw new Error('Sesi berakhir. Silakan login kembali.');
  if (peran && s.peran !== peran) throw new Error('Anda tidak memiliki akses.');
  return s;
}

/* ---------- Login ---------- */
function proses_(login) {
  try { return login(); }
  catch (e) { return { ok: false, pesan: String(e.message || e) }; }
}
function apiLogin(username, password, peran) {
  return proses_(function () {
    peran = peran === 'admin' ? 'admin' : 'murid';
    username = String(username || '').trim();
    password = String(password || '');
    if (!username || !password) return { ok: false, pesan: 'Username dan password wajib diisi.' };

    const sheetNama = peran === 'admin' ? 'ADMIN' : 'MURID';
    const u = cari_(sheetNama, 'username', username);
    const cocok = u && String(u.status) === 'aktif' &&
      samaAman_(hashPassword_(password, String(u.salt)), String(u.password_hash));
    if (!cocok) {
      return { ok: false, pesan: 'Username atau password salah, atau akun tidak aktif.' };
    }
    ubah_(sheetNama, u._baris, { login_terakhir: waktuSekarang_() });

    const id = peran === 'admin' ? u.id_admin : u.id_murid;
    const user = { id: id, nama: u.nama, peran: peran, kelas: peran === 'murid' ? u.kelas : '' };
    return { ok: true, token: buatToken_(user), user: user };
  });
}
function apiCekSesi(token) {
  const s = validasiToken_(token);
  return s ? { ok: true, user: s } : { ok: false, pesan: 'Sesi tidak valid atau sudah berakhir.' };
}
function apiLogout(token) {
  if (token) CacheService.getScriptCache().remove(kunciToken_(token));
  return { ok: true };
}

/* ---------- Utilitas admin (jalankan manual dari editor) ---------- */
function resetPasswordAdmin() {
  const PASSWORD_BARU = 'GANTI-DENGAN-PASSWORD-BARU'; // ubah dulu sebelum menjalankan
  if (PASSWORD_BARU.indexOf('GANTI-') === 0 || PASSWORD_BARU.length < 8) throw new Error('Isi PASSWORD_BARU (minimal 8 karakter).');
  const a = cari_('ADMIN', 'username', 'admin');
  const salt = buatSalt_();
  ubah_('ADMIN', a._baris, { salt: salt, password_hash: hashPassword_(PASSWORD_BARU, salt) });
  Logger.log('Password admin diperbarui.');
}
/** Membuat satu murid uji untuk mencoba login. Hapus barisnya setelah tes. */
function buatMuridUji() {
  const pw = passwordAcak_(8);
  buatAkun_('MURID', { id_murid: idBaru_('MRD'), nama: 'Murid Uji', kelas: '6-A', username: 'murid.uji' }, pw);
  Logger.log('username: murid.uji\npassword: ' + pw);
}


// ===== Original logic: Murid.gs =====

/** Murid.gs — impor murid lewat spreadsheet + API dashboard (Tahap 2) */

/* ---------- Impor lewat spreadsheet ---------- */
function siapkanImporMurid() {
  const ss = getSS_();
  const sh = ss.getSheetByName('IMPOR_MURID') || ss.insertSheet('IMPOR_MURID');
  sh.getRange(1, 1, 1, 5).setValues([['nama', 'kelas', 'username (boleh kosong)', 'password (boleh kosong)', 'status']]).setFontWeight('bold');
  sh.setFrozenRows(1);
  sh.getRange(2, 1, sh.getMaxRows() - 1, 5).setNumberFormat('@');
  ss.toast('Isi nama dan kelas mulai baris 2, lalu jalankan prosesImporMurid.');
}

function prosesImporMurid() {
  const sh = getSS_().getSheetByName('IMPOR_MURID');
  if (!sh || sh.getLastRow() < 2) throw new Error('Isi data di sheet IMPOR_MURID dulu.');
  const data = sh.getRange(2, 1, sh.getLastRow() - 1, 5).getValues();
  const dipakai = {};
  bacaSemua_('MURID').forEach(function (m) { dipakai[String(m.username).toLowerCase()] = true; });
  let ok = 0;

  const hasil = data.map(function (r) {
    const nama = String(r[0]).trim();
    if (!nama || String(r[4]).indexOf('OK') === 0) return r;
    let kelas = String(r[1]).replace(/\s/g, '').toUpperCase();
    if (/^6[AB]$/.test(kelas)) kelas = '6-' + kelas.charAt(1);
    let user = String(r[2]).trim().toLowerCase();
    let pw = String(r[3]).trim();
    const gagal = function (p) { return [r[0], r[1], r[2], r[3], 'GAGAL: ' + p]; };

    if (kelas !== '6-A' && kelas !== '6-B') return gagal('kelas harus 6-A atau 6-B');
    if (!user) user = usernameDari_(nama, dipakai);
    if (dipakai[user]) return gagal('username sudah dipakai');
    if (!pw) pw = passwordMurid_(6);
    if (pw.length < 6) return gagal('password minimal 6 karakter');

    buatAkun_('MURID', { id_murid: idBaru_('MRD'), nama: nama, kelas: kelas, username: user }, pw);
    dipakai[user] = true; ok++;
    return [nama, kelas, user, pw, 'OK'];
  });

  sh.getRange(2, 1, hasil.length, 5).setValues(hasil);
  getSS_().toast(ok + ' murid berhasil dibuat. Cek kolom status.');
}

function bersihkanImporMurid() {
  const sh = getSS_().getSheetByName('IMPOR_MURID');
  if (sh && sh.getLastRow() > 1) sh.getRange(2, 4, sh.getLastRow() - 1, 1).clearContent();
}

function usernameDari_(nama, dipakai) {
  const dasar = nama.toLowerCase().split(/\s+/)[0].replace(/[^a-z0-9]/g, '') || 'murid';
  let u = dasar, n = 1;
  while (dipakai[u]) { n++; u = dasar + n; }
  return u;
}
function passwordMurid_(n) {   // n angka + '*'
  let s = '';
  for (let i = 0; i < n; i++) s += Math.floor(Math.random() * 10);
  return s + '*';
}

/* ---------- API dashboard guru ---------- */
function apiRingkasanGuru(token) {
  wajibPeran_(token, 'admin');
  const murid = bacaSemua_('MURID'), paket = bacaSemua_('PAKET');
  const p = cari_('PENGATURAN', 'kunci', 'kelas_tersedia');
  const daftarKelas = (p ? String(p.nilai) : '6-A,6-B').split(',').map(function (k) { return k.trim(); }).filter(String);
  const perKelas = {};
  daftarKelas.forEach(function (k) { perKelas[k] = 0; });
  murid.forEach(function (m) { const k = String(m.kelas); perKelas[k] = (perKelas[k] || 0) + 1; });
  return {
    ok: true, jumlahKelas: daftarKelas.length, kelas: daftarKelas, perKelas: perKelas,
    totalMurid: murid.length, totalPaket: paket.length,
    simulasiAktif: paket.filter(function (x) { return String(x.jenis) === 'simulasi' && String(x.status) === 'aktif'; }).length
  };
}
function apiDaftarMurid(token) {
  wajibPeran_(token, 'admin');
  const daftar = bacaSemua_('MURID').map(function (m) {
    return { id: m.id_murid, nama: m.nama, kelas: m.kelas, username: m.username, status: m.status, loginTerakhir: m.login_terakhir };
  });
  daftar.sort(function (a, b) { return String(a.kelas).localeCompare(String(b.kelas)) || String(a.nama).localeCompare(String(b.nama)); });
  return { ok: true, murid: daftar };
}
function apiUbahStatusMurid(token, id, status) {
  wajibPeran_(token, 'admin');
  if (status !== 'aktif' && status !== 'nonaktif') throw new Error('Status tidak valid.');
  const m = cari_('MURID', 'id_murid', id);
  if (!m) throw new Error('Murid tidak ditemukan.');
  ubah_('MURID', m._baris, { status: status });
  return { ok: true };
}
function apiResetPasswordMurid(token, id) {
  wajibPeran_(token, 'admin');
  const m = cari_('MURID', 'id_murid', id);
  if (!m) throw new Error('Murid tidak ditemukan.');
  const pw = passwordMurid_(6), salt = buatSalt_();
  ubah_('MURID', m._baris, { salt: salt, password_hash: hashPassword_(pw, salt) });
  catatPasswordKartu_(m.username, pw);   // jaga kartu login tetap cocok dengan password terbaru
  return { ok: true, username: m.username, password: pw };
}

/* ---------- API dashboard murid ---------- */
function apiRingkasanMurid(token) {
  const s = wajibPeran_(token, 'murid');
  const n = bacaSemua_('NILAI').filter(function (r) { return String(r.id_murid) === String(s.id); });
  const nilai = n.map(function (r) { return Number(r.nilai); }).filter(function (x) { return !isNaN(x); });
  const jumlah = nilai.length;
  return {
    ok: true, nama: s.nama, kelas: s.kelas, totalPercobaan: jumlah,
    rataRata: jumlah ? Math.round(nilai.reduce(function (a, b) { return a + b; }, 0) / jumlah) : 0,
    tertinggi: jumlah ? Math.max.apply(null, nilai) : 0,
    terakhir: jumlah ? nilai[jumlah - 1] : 0
  };
}


/* ---------- Kartu login peserta (Supabase) ---------- Password asli disimpan terpisah dari hash login pada tabel KARTU_LOGIN. Tabel ini hanya diakses backend menggunakan service-role key setelah admin tervalidasi. */
function catatPasswordKartu_(username, pw) {
  const u = String(username || '').trim();
  if (!u) return;
  const lama = cari_('KARTU_LOGIN', 'username', u);
  const data = { password: String(pw), diperbarui_pada: waktuSekarang_() };
  if (lama) ubah_('KARTU_LOGIN', lama._baris, data);
  else tambah_('KARTU_LOGIN', { username: u, ...data });
}
function pengaturanKartu_() {
  const ambil = function (k, d) { const r = cari_('PENGATURAN', 'kunci', k); return r && String(r.nilai).trim() ? String(r.nilai).trim() : d; };
  return { judul: ambil('kartu_judul', 'KARTU LOGIN'), subjudul: ambil('kartu_subjudul', 'LATIHAN TKA UPT SDN 164 GRESIK'), tahun: ambil('kartu_tahun', '2027') };
}
function apiDataKartu(token, d) {
  wajibPeran_(token, 'admin');
  d = d || {};
  const murid = {};
  bacaSemua_('MURID').forEach(function (m) { murid[String(m.username).toLowerCase()] = m; });
  const password = {};
  bacaSemua_('KARTU_LOGIN').forEach(function (r) { password[String(r.username).toLowerCase()] = String(r.password || ''); });
  const kartu = [], tanpa = [];
  Object.keys(murid).forEach(function (u) {
    const m = murid[u];
    if (String(m.status) !== 'aktif') return;
    if (d.kelas && String(m.kelas) !== String(d.kelas)) return;
    const pw = password[u] || '';
    if (!pw) { tanpa.push(m.nama); return; }
    kartu.push({ nama: m.nama, kelas: m.kelas, username: m.username, password: pw });
  });
  kartu.sort(function (a, b) { return String(a.kelas).localeCompare(String(b.kelas)) || String(a.nama).localeCompare(String(b.nama)); });
  tanpa.sort();
  return { ok: true, kartu: kartu, tanpaPassword: tanpa, pengaturan: pengaturanKartu_() };
}

// ===== Original logic: Soal.gs =====

/** Soal.gs — Bank Soal & impor Excel (Tahap 3) */

/* ---------- Pembantu ---------- */
function petaMapel_() {  // nama(lowercase) -> id
  const m = {};
  bacaSemua_('MAPEL').forEach(function (x) { m[String(x.nama_mapel).trim().toLowerCase()] = x.id_mapel; });
  return m;
}
function gambarAman_(url) {  // link Google Drive -> link tampilan langsung
  url = String(url || '').trim();
  if (!url) return '';
  if (/drive\.google\.com|docs\.google\.com/.test(url)) {
    const m = url.match(/\/d\/([\w-]+)/) || url.match(/[?&]id=([\w-]+)/);
    if (m) return 'https://drive.google.com/thumbnail?id=' + m[1] + '&sz=w1000';
  }
  return url;
}
function kunciKeDaftar_(k) { return unik_(String(k || '').toUpperCase().split(/[\s,;]+/).filter(String)); }
function unik_(a) { return a.filter(function (x, i) { return a.indexOf(x) === i; }); }
/* Tambah banyak baris sekaligus. Kunci hanya dipegang selama menulis (milidetik). */
function tambahBanyak_(nama, daftar) {
  if (!daftar.length) return;
  kunciSingkat_(function () {
    const sh = sheet_(nama), kol = SKEMA[nama];
    const awal = sh.getLastRow() + 1, akhir = awal + daftar.length - 1, maks = sh.getMaxRows();
    if (maks < akhir) {   // tambah blok besar sekaligus agar jarang menyisipkan baris
      sh.insertRowsAfter(maks, Math.max(akhir - maks, 200));
      sh.getRange(maks + 1, 1, sh.getMaxRows() - maks, kol.length).setNumberFormat('@');
    }
    sh.getRange(awal, 1, daftar.length, kol.length).setValues(daftar.map(function (o) {
      return kol.map(function (k) { return o[k] === undefined ? '' : o[k]; });
    }));
  });
  segar_(nama);
}
/* Hapus baris: baris berurutan dihapus dalam satu panggilan. */
function hapusBaris_(nama, daftarBaris) {
  if (!daftarBaris.length) return;
  kunciSingkat_(function () {
    const sh = sheet_(nama), a = daftarBaris.slice().sort(function (x, y) { return y - x; });
    let i = 0;
    while (i < a.length) {
      let j = i;
      while (j + 1 < a.length && a[j + 1] === a[j] - 1) j++;
      sh.deleteRows(a[j], j - i + 1);
      i = j + 1;
    }
  });
  segar_(nama);
}

/* Kunci pernyataan soal KATEGORI. - Tanpa baris di sheet OPSI: kategori bawaan Benar/Salah (satu kunci, disimpan 'B' / 'S'). - Dengan baris di sheet OPSI: kategori bebas (mis. Fakta/Opini). Setiap pernyataan hanya boleh satu kunci (nama atau huruf kategori). Disimpan sebagai satu huruf, mis. 'A'. */
function kunciPernyataan_(t, mentah) {
  const v = String(mentah || '').trim();
  if (!v) return { err: 'kunci wajib diisi' };
  if (!t.opsi.length) {
    const x = v.toLowerCase();
    if (['benar', 'b', 'true', 'ya'].indexOf(x) >= 0) return { kunci: 'B' };
    if (['salah', 's', 'false', 'tidak'].indexOf(x) >= 0) return { kunci: 'S' };
    return { err: 'kunci harus Benar atau Salah (atau isi kategori di sheet OPSI untuk kategori lain)' };
  }
  const cari = function (s) {
    const k = s.trim().toLowerCase();
    const o = t.opsi.filter(function (o) { return o.label.toLowerCase() === k || o.teks.toLowerCase() === k; });
    return o.length ? o[0].label : '';
  };
  let hasil = [];
  const utuh = cari(v);
  if (utuh) hasil = [utuh];
  else {
    const bagian = v.split(/[,;|]/).filter(function (x) { return x.trim(); });
    for (let i = 0; i < bagian.length; i++) {
      const l = cari(bagian[i]);
      if (!l) return { err: 'kategori "' + bagian[i].trim() + '" tidak ada di sheet OPSI soal ' + t.kode + ' (pilihan: ' + t.opsi.map(function (o) { return o.teks || o.label; }).join(', ') + ')' };
      hasil.push(l);
    }
  }
  hasil = unik_(hasil);
  if (hasil.length > 1) return { err: 'kunci hanya boleh satu kategori per pernyataan (soal ' + t.kode + ')' };
  return { kunci: hasil[0] };
}

/* ---------- Validasi impor ---------- */
function validasiImpor_(p) {
  const galat = [], mapel = petaMapel_();
  const soal = p.soal || [], opsi = p.opsi || [], prn = p.pernyataan || [];
  const g = function (sheet, baris, pesan) { if (galat.length < 100) galat.push({ sheet: sheet, baris: baris, pesan: pesan }); };
  const cekGbr = function (u, sheet, b) {
    const x = gambarAman_(u);
    if (x && !/^https?:\/\//i.test(x)) g(sheet, b, 'gambar_url harus berupa link (http/https)');
    return x;
  };
  if (!soal.length) g('SOAL', '-', 'Tidak ada soal di sheet SOAL.');
  if (soal.length > 200) g('SOAL', '-', 'Maksimal 200 soal per impor.');

  const peta = {};
  soal.forEach(function (s) {
    const b = s._baris, kode = String(s.kode || '').trim();
    if (!kode) return g('SOAL', b, 'kode wajib diisi');
    if (peta[kode]) return g('SOAL', b, 'kode "' + kode + '" dobel');
    const tipe = String(s.tipe || '').trim().toUpperCase();
    const idm = mapel[String(s.mapel || '').trim().toLowerCase()];
    if (!idm) g('SOAL', b, 'mapel "' + (s.mapel || '') + '" tidak dikenal (Bahasa Indonesia / Matematika)');
    if (['PG', 'MCMA', 'KATEGORI'].indexOf(tipe) < 0) g('SOAL', b, 'tipe harus PG, MCMA, atau KATEGORI');
    if (!String(s.pertanyaan || '').trim()) g('SOAL', b, 'pertanyaan wajib diisi');
    peta[kode] = { kode: kode, baris: b, idm: idm, tipe: tipe, materi: String(s.materi || '').trim(),
      pertanyaan: String(s.pertanyaan || '').trim(), gambar: cekGbr(s.gambar_url, 'SOAL', b),
      kunci: kunciKeDaftar_(s.kunci), pembahasan: String(s.pembahasan || '').trim(), opsi: [], pernyataan: [] };
  });

  opsi.forEach(function (o) {
    const b = o._baris, t = peta[String(o.kode_soal || '').trim()];
    if (!t) return g('OPSI', b, 'kode_soal "' + (o.kode_soal || '') + '" tidak ada di sheet SOAL');
    const label = String(o.label || '').trim().toUpperCase();
    if (!/^[A-Z]$/.test(label)) return g('OPSI', b, 'label harus satu huruf (A, B, C, ...)');
    if (t.opsi.some(function (x) { return x.label === label; })) return g('OPSI', b, 'label ' + label + ' dobel pada soal ' + t.kode);
    const teks = String(o.teks || '').trim(), gbr = cekGbr(o.gambar_url, 'OPSI', b);
    if (!teks && !gbr) return g('OPSI', b, 'teks atau gambar opsi wajib diisi');
    t.opsi.push({ label: label, teks: teks, gambar: gbr });
  });

  prn.forEach(function (r) {
    const b = r._baris, t = peta[String(r.kode_soal || '').trim()];
    if (!t) return g('PERNYATAAN', b, 'kode_soal "' + (r.kode_soal || '') + '" tidak ada di sheet SOAL');
    if (!String(r.teks || '').trim()) return g('PERNYATAAN', b, 'teks pernyataan wajib diisi');
    if (t.tipe !== 'KATEGORI') return g('PERNYATAAN', b, 'sheet PERNYATAAN hanya untuk soal bertipe KATEGORI (soal ' + t.kode + ' bertipe ' + t.tipe + ')');
    const hk = kunciPernyataan_(t, r.kunci);
    if (hk.err) return g('PERNYATAAN', b, hk.err);
    t.pernyataan.push({ urutan: Number(r.urutan) || t.pernyataan.length + 1, teks: String(r.teks).trim(), kunci: hk.kunci });
  });

  Object.keys(peta).forEach(function (k) {
    const t = peta[k];
    if (t.tipe === 'PG' || t.tipe === 'MCMA') {
      if (t.opsi.length < 2) g('OPSI', '-', 'soal ' + k + ' perlu minimal 2 opsi');
      const labels = t.opsi.map(function (x) { return x.label; });
      t.kunci.forEach(function (x) { if (labels.indexOf(x) < 0) g('SOAL', t.baris, 'kunci ' + x + ' tidak ada di opsi soal ' + k); });
      if (t.tipe === 'PG' && t.kunci.length !== 1) g('SOAL', t.baris, 'soal PG harus punya tepat 1 kunci');
      if (t.tipe === 'MCMA' && t.kunci.length < 2) g('SOAL', t.baris, 'soal MCMA harus punya minimal 2 kunci');
    } else if (t.tipe === 'KATEGORI') {
      if (t.opsi.length === 1) g('OPSI', '-', 'soal KATEGORI ' + k + ' perlu minimal 2 kategori di sheet OPSI (atau kosongkan untuk Benar/Salah)');
      if (t.pernyataan.length < 1) g('PERNYATAAN', '-', 'soal ' + k + ' perlu minimal 1 pernyataan');
    }
  });
  return { galat: galat, peta: peta };
}

function apiValidasiImpor(token, p) {
  wajibPeran_(token, 'admin');
  const v = validasiImpor_(p || {});
  const jumlah = { PG: 0, MCMA: 0, KATEGORI: 0 };
  const daftar = Object.keys(v.peta).map(function (k) { return v.peta[k]; });
  daftar.forEach(function (t) { if (jumlah[t.tipe] !== undefined) jumlah[t.tipe]++; });
  const pratinjau = daftar.slice(0, 3).map(function (t) {
    return { kode: t.kode, tipe: t.tipe, pertanyaan: t.pertanyaan,
      opsi: t.opsi.map(function (o) { return { label: o.label, teks: o.teks, benar: t.kunci.indexOf(o.label) >= 0 }; }),
      pernyataan: t.pernyataan };
  });
  return { ok: true, valid: v.galat.length === 0, galat: v.galat, jumlah: jumlah, pratinjau: pratinjau };
}

function apiImporSoal(token, p, metaPaket) {
  wajibPeran_(token, 'admin');
  {
    const v = validasiImpor_(p || {});
    if (v.galat.length) throw new Error('Masih ada kesalahan data. Periksa ulang file Excel.');
    const daftarT = Object.keys(v.peta).map(function (k) { return v.peta[k]; });
    const paket = metaPaket ? siapkanPaketImpor_(metaPaket, daftarT.map(function (t) { return t.idm; }), daftarT.length) : null;
    const rs = [], ro = [], rp = [];
    Object.keys(v.peta).forEach(function (k) {
      const t = v.peta[k], id = idBaru_('SOL');
      rs.push({ id_soal: id, id_mapel: t.idm, materi: t.materi, tipe: t.tipe, pertanyaan: t.pertanyaan, gambar_url: t.gambar,
        kunci: t.tipe === 'KATEGORI' ? '' : t.kunci.join(','), skor_parsial: '', pembahasan: t.pembahasan, status: 'aktif' });
      t.opsi.forEach(function (o) {
        ro.push({ id_opsi: idBaru_('OPS'), id_soal: id, label: o.label, teks: o.teks, gambar_url: o.gambar,
          benar: t.kunci.indexOf(o.label) >= 0 ? 'TRUE' : 'FALSE' });
      });
      t.pernyataan.sort(function (a, b) { return a.urutan - b.urutan; }).forEach(function (r, i) {
        rp.push({ id_pernyataan: idBaru_('PRN'), id_soal: id, urutan: i + 1, teks: r.teks, kunci: r.kunci });
      });
    });
    tambahBanyak_('SOAL', rs); tambahBanyak_('OPSI', ro); tambahBanyak_('PERNYATAAN', rp);
    const idPaket = paket ? buatPaketDraf_(paket, rs.map(function (x) { return x.id_soal; })) : '';
    return { ok: true, jumlah: rs.length, idPaket: idPaket, namaPaket: paket ? paket.nama : '' };
  }
}

/* ---------- Daftar, detail, edit, hapus ---------- */
function apiDaftarSoal(token) {
  wajibPeran_(token, 'admin');
  const nm = {};
  const mapel = bacaSemua_('MAPEL');
  mapel.forEach(function (m) { nm[m.id_mapel] = m.nama_mapel; });
  const soal = bacaSemua_('SOAL').map(function (s) {
    const t = String(s.pertanyaan);
    return { id: s.id_soal, mapel: nm[s.id_mapel] || '', materi: s.materi, tipe: s.tipe, status: s.status,
      pertanyaan: t.length > 140 ? t.slice(0, 140) + '…' : t };
  });
  return { ok: true, mapel: mapel.map(function (m) { return m.nama_mapel; }), soal: soal };
}
function apiDetailSoal(token, id) {
  wajibPeran_(token, 'admin');
  const s = cari_('SOAL', 'id_soal', id);
  if (!s) throw new Error('Soal tidak ditemukan.');
  const m = cari_('MAPEL', 'id_mapel', s.id_mapel);
  const sama = function (x) { return String(x.id_soal) === String(id); };
  return {
    ok: true,
    soal: { id: s.id_soal, mapel: m ? m.nama_mapel : '', materi: s.materi, tipe: s.tipe, pertanyaan: s.pertanyaan,
      gambar_url: s.gambar_url, kunci: s.kunci, pembahasan: s.pembahasan, status: s.status },
    opsi: bacaSemua_('OPSI').filter(sama).map(function (o) { return { label: o.label, teks: o.teks, gambar_url: o.gambar_url, benar: String(o.benar) === 'TRUE' }; }),
    pernyataan: bacaSemua_('PERNYATAAN').filter(sama).sort(function (a, b) { return Number(a.urutan) - Number(b.urutan); })
      .map(function (r) { return { urutan: r.urutan, teks: r.teks, kunci: r.kunci }; })
  };
}
function apiSimpanSoal(token, d) {
  wajibPeran_(token, 'admin');
  const s = cari_('SOAL', 'id_soal', d.id);
  if (!s) throw new Error('Soal tidak ditemukan.');
  const pertanyaan = String(d.pertanyaan || '').trim();
  if (!pertanyaan) throw new Error('Pertanyaan tidak boleh kosong.');
  if (d.status !== 'aktif' && d.status !== 'nonaktif') throw new Error('Status tidak valid.');
  const gambar = gambarAman_(d.gambar_url);
  if (gambar && !/^https?:\/\//i.test(gambar)) throw new Error('Link gambar harus diawali http atau https.');

  const opsiLama = bacaSemua_('OPSI').filter(function (o) { return String(o.id_soal) === String(s.id_soal); });
  const prnLama = bacaSemua_('PERNYATAAN').filter(function (o) { return String(o.id_soal) === String(s.id_soal); });
  const opsiMasuk = Array.isArray(d.opsi) ? d.opsi : opsiLama.map(function(o){ return { label:o.label, teks:o.teks, gambar_url:o.gambar_url, benar:String(o.benar)==='TRUE' }; });
  const prnMasuk = Array.isArray(d.pernyataan) ? d.pernyataan : prnLama.map(function(p){ return { urutan:p.urutan, teks:p.teks, kunci:p.kunci }; });
  const labelTerpakai = {};
  const opsiBaru = opsiMasuk.map(function(o, i) {
    const label = String(o.label || String.fromCharCode(65+i)).trim().toUpperCase();
    const teks = String(o.teks || '').trim();
    const gbr = gambarAman_(o.gambar_url);
    if (!/^[A-Z]$/.test(label)) throw new Error('Label opsi harus satu huruf A-Z.');
    if (labelTerpakai[label]) throw new Error('Label opsi ' + label + ' digunakan lebih dari sekali.');
    labelTerpakai[label] = true;
    if (!teks && !gbr) throw new Error('Opsi ' + label + ' harus memiliki teks atau gambar.');
    if (gbr && !/^https?:\/\//i.test(gbr)) throw new Error('Link gambar opsi ' + label + ' harus diawali http atau https.');
    return { label:label, teks:teks, gambar_url:gbr, benar:o.benar === true || String(o.benar).toUpperCase() === 'TRUE' };
  });
  if (s.tipe !== 'KATEGORI' && opsiBaru.length < 2) throw new Error('Soal harus memiliki minimal 2 opsi.');
  if (s.tipe === 'KATEGORI' && opsiBaru.length === 1) throw new Error('Kategori bebas harus memiliki minimal 2 kategori.');

  let kunci = [];
  if (s.tipe === 'PG' || s.tipe === 'MCMA') {
    kunci = kunciKeDaftar_(d.kunci);
    if (kunci.some(function(k){ return !labelTerpakai[k]; })) throw new Error('Kunci harus sesuai label opsi yang tersedia: ' + Object.keys(labelTerpakai).join(', '));
    if (s.tipe === 'PG' && kunci.length !== 1) throw new Error('Soal PG harus punya tepat 1 kunci.');
    if (s.tipe === 'MCMA' && kunci.length < 2) throw new Error('Soal MCMA harus punya minimal 2 kunci.');
    opsiBaru.forEach(function(o){ o.benar = kunci.indexOf(o.label) >= 0; });
  } else {
    if (prnMasuk.length < 1) throw new Error('Soal kategori harus memiliki minimal 1 pernyataan.');
    const kategori = opsiBaru.length ? opsiBaru : [{label:'B',teks:'Benar'},{label:'S',teks:'Salah'}];
    prnMasuk.forEach(function(p){
      const v = String(p.kunci || '').trim();
      const cocok = kategori.filter(function(o){ return o.label.toLowerCase() === v.toLowerCase() || o.teks.toLowerCase() === v.toLowerCase(); })[0];
      if (!cocok) throw new Error('Kunci pernyataan nomor ' + p.urutan + ' harus salah satu kategori: ' + kategori.map(function(o){return o.teks;}).join(', '));
      p.kunci = cocok.label;
      p.teks = String(p.teks || '').trim();
      if (!p.teks) throw new Error('Teks pernyataan nomor ' + p.urutan + ' tidak boleh kosong.');
    });
  }

  const ubahan = { pertanyaan: pertanyaan, materi: String(d.materi || '').trim(), gambar_url: gambar,
    pembahasan: String(d.pembahasan || '').trim(), status: d.status };
  if (s.tipe !== 'KATEGORI') ubahan.kunci = kunci.join(',');
  ubah_('SOAL', s._baris, ubahan);

  // Opsi dan pernyataan disimpan pada record global soal yang sama; semua paket pemakai ikut diperbarui.
  const idsOpsiLama = {};
  opsiLama.forEach(function(o){ idsOpsiLama[String(o.label)] = o; });
  const barisOpsiHapus = opsiLama.map(function(o){return o._baris;});
  hapusBaris_('OPSI', barisOpsiHapus);
  tambahBanyak_('OPSI', opsiBaru.map(function(o){ return { id_opsi:idBaru_('OPS'), id_soal:s.id_soal, label:o.label, teks:o.teks, gambar_url:o.gambar_url, benar:o.benar?'TRUE':'FALSE' }; }));

  hapusBaris_('PERNYATAAN', prnLama.map(function(p){return p._baris;}));
  if (s.tipe === 'KATEGORI') {
    tambahBanyak_('PERNYATAAN', prnMasuk.map(function(p,i){ return { id_pernyataan:idBaru_('PRN'), id_soal:s.id_soal, urutan:i+1, teks:String(p.teks).trim(), kunci:String(p.kunci) }; }));
  }
  return { ok: true };
}
function apiHapusSoal(token, id) {
  wajibPeran_(token, 'admin');
  const s = cari_('SOAL', 'id_soal', id);
  if (!s) throw new Error('Soal tidak ditemukan.');
  const dipakai = bacaSemua_('PAKET_SOAL').some(function (r) { return String(r.id_soal) === String(id); });
  if (dipakai) throw new Error('Soal ini dipakai di paket. Nonaktifkan saja, jangan dihapus.');
  const baris = function (nama) {
    return bacaSemua_(nama).filter(function (x) { return String(x.id_soal) === String(id); }).map(function (x) { return x._baris; });
  };
  hapusBaris_('OPSI', baris('OPSI'));
  hapusBaris_('PERNYATAAN', baris('PERNYATAAN'));
  hapusBaris_('SOAL', [s._baris]);
  return { ok: true };
}


// ===== Original logic: Paket.gs =====

/** Paket.gs — Paket soal: susun, rilis ke murid, daftar paket murid (Tahap 4) * Status paket: 'draf' (belum terlihat murid) · 'aktif' (dirilis) · 'arsip' (disimpan, tidak tampil). * Jenis paket : 'latihan' (belajar mandiri, jadwal opsional) · 'simulasi' (ujian terjadwal, jadwal wajib). */

const JENIS_PAKET = ['latihan', 'simulasi'];
const STATUS_PAKET = ['draf', 'aktif', 'arsip'];

/* ---------- Pembantu ---------- */
// 'yyyy-MM-ddTHH:mm' atau 'yyyy-MM-dd HH:mm[:ss]' -> 'yyyy-MM-dd HH:mm'; kosong -> ''; salah format -> null
function waktuMenit_(v) {
  const s = String(v || '').trim().replace('T', ' ');
  if (!s) return '';
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})/);
  return m ? m[1] + '-' + m[2] + '-' + m[3] + ' ' + m[4] + ':' + m[5] : null;
}
// Nilai sel -> teks waktu (Sheets kadang mengubah teks tanggal menjadi Date)
function teksWaktu_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, APP.ZONA, 'yyyy-MM-dd HH:mm');
  return waktuMenit_(v) || '';
}
function sekarangMenit_() { return Utilities.formatDate(new Date(), APP.ZONA, 'yyyy-MM-dd HH:mm'); }
function benar_(v) { return String(v).toUpperCase() === 'TRUE'; }

function fasePaket_(p, sekarang) {
  const m = teksWaktu_(p.tanggal_mulai), s = teksWaktu_(p.tanggal_selesai);
  if (m && sekarang < m) return 'belum';
  if (s && sekarang > s) return 'tutup';
  return 'buka';
}
function idSoalPaket_(idPaket) {
  return bacaSemua_('PAKET_SOAL')
    .filter(function (r) { return String(r.id_paket) === String(idPaket); })
    .sort(function (a, b) { return Number(a.urutan) - Number(b.urutan); })
    .map(function (r) { return String(r.id_soal); });
}
function sesiPaket_(idPaket) {
  return bacaSemua_('SESI').filter(function (r) { return String(r.id_paket) === String(idPaket) && String(r.status) !== 'batal'; });
}
function samaDaftar_(a, b) {
  if (a.length !== b.length) return false;
  const x = a.slice().sort(), y = b.slice().sort();
  return x.every(function (v, i) { return v === y[i]; });
}

/* Periksa isian formulir; kembalikan nilai yang sudah dirapikan. */
function bacaPaketInput_(d) {
  const nama = String(d.nama || '').trim();
  if (!nama) throw new Error('Nama paket wajib diisi.');
  if (nama.length > 100) throw new Error('Nama paket maksimal 100 karakter.');
  const jenis = String(d.jenis || '').toLowerCase();
  if (JENIS_PAKET.indexOf(jenis) < 0) throw new Error('Jenis paket harus latihan atau simulasi.');
  let idMapel = '';
  if (String(d.mapel || '').trim()) {
    idMapel = petaMapel_()[String(d.mapel).trim().toLowerCase()];
    if (!idMapel) throw new Error('Mata pelajaran tidak dikenal.');
  }
  const durasi = Math.floor(Number(d.durasi));
  if (!(durasi >= 1 && durasi <= 300)) throw new Error('Durasi harus antara 1 dan 300 menit.');
  const batas = (d.batas === '' || d.batas == null) ? 0 : Math.floor(Number(d.batas));
  if (isNaN(batas) || batas < 0 || batas > 99) throw new Error('Batas percobaan 0 sampai 99 (0 = tanpa batas).');
  const mulai = waktuMenit_(d.mulai), selesai = waktuMenit_(d.selesai);
  if (mulai === null || selesai === null) throw new Error('Format tanggal/jam tidak valid.');
  if (mulai && selesai && selesai <= mulai) throw new Error('Waktu selesai harus setelah waktu mulai.');
  const ids = unik_((d.soalIds || []).map(String));
  if (ids.length > 200) throw new Error('Maksimal 200 soal per paket.');
  return {
    nama: nama, jenis: jenis, idMapel: idMapel, deskripsi: String(d.deskripsi || '').trim().slice(0, 500),
    durasi: durasi, batas: 0, mulai: mulai, selesai: selesai, ids: ids,
    ulang: 'TRUE',
    acakSoal: d.acakSoal === true || String(d.acakSoal).toUpperCase() === 'TRUE' ? 'TRUE' : 'FALSE',
    acakOpsi: d.acakOpsi === true || String(d.acakOpsi).toUpperCase() === 'TRUE' ? 'TRUE' : 'FALSE'
  };
}

/* Semua soal harus ada, dan bila mapel dipilih harus sesuai. Kembalikan peta id->soal. */
function cekSoalPaket_(ids, idMapel) {
  const semua = {};
  bacaSemua_('SOAL').forEach(function (s) { semua[String(s.id_soal)] = s; });
  ids.forEach(function (id) {
    const s = semua[id];
    if (!s) throw new Error('Ada soal yang tidak ditemukan di Bank Soal. Muat ulang daftar soal.');
    if (idMapel && String(s.id_mapel) !== String(idMapel)) throw new Error('Semua soal harus sesuai mata pelajaran paket.');
  });
  return semua;
}

/* Syarat sebelum paket boleh dilihat murid. */
function masalahRilis_(p, semuaSoal) {
  const m = [];
  if (!p.ids.length) m.push('Paket belum punya soal.');
  const nonaktif = p.ids.filter(function (id) { return String(semuaSoal[id].status) !== 'aktif'; }).length;
  if (nonaktif) m.push(nonaktif + ' soal berstatus nonaktif. Aktifkan atau keluarkan dari paket.');
  if (p.jenis === 'simulasi') {
    if (!p.mulai || !p.selesai) m.push('Simulasi wajib punya waktu mulai dan selesai.');
  }
  if (p.selesai && p.selesai < sekarangMenit_()) m.push('Waktu selesai sudah lewat. Ubah jadwalnya.');
  return m;
}

/* Dipakai impor Excel: periksa isian paket SEBELUM soal ditulis, supaya tidak ada impor setengah jalan. Mapel paket otomatis: satu mapel bila semua soal sama, selain itu Campuran. */
function siapkanPaketImpor_(meta, daftarIdMapel, jumlahSoal) {
  const p = bacaPaketInput_(Object.assign({}, meta, { mapel: '', soalIds: [] }));
  const mp = unik_(daftarIdMapel);
  p.idMapel = mp.length === 1 ? mp[0] : '';
  if (jumlahSoal > 200) throw new Error('Maksimal 200 soal per paket.');
  return p;
}
function buatPaketDraf_(p, idSoal) {
  const id = idBaru_('PKT');
  tambahBanyak_('PAKET', [{
    id_paket: id, nama_paket: p.nama, id_mapel: p.idMapel, jenis: p.jenis, deskripsi: p.deskripsi, jumlah_soal: idSoal.length,
    durasi_menit: p.durasi, tanggal_mulai: p.mulai, tanggal_selesai: p.selesai, acak_soal: p.acakSoal, acak_opsi: p.acakOpsi,
    batas_percobaan: p.batas, izin_mengulang: p.ulang, status: 'draf', dibuat_pada: waktuSekarang_()
  }]);
  tambahBanyak_('PAKET_SOAL', idSoal.map(function (sid, i) { return { id_paket: id, id_soal: sid, urutan: i + 1 }; }));
  return id;
}

/* ---------- API guru ---------- */
function apiDaftarPaket(token) {
  wajibPeran_(token, 'admin');
  const mapel = {}, jumlah = {}, dikerjakan = {};
  bacaSemua_('MAPEL').forEach(function (m) { mapel[m.id_mapel] = m.nama_mapel; });
  bacaSemua_('PAKET_SOAL').forEach(function (r) { jumlah[r.id_paket] = (jumlah[r.id_paket] || 0) + 1; });
  bacaSemua_('SESI').forEach(function (r) { if (String(r.status) !== 'batal') dikerjakan[r.id_paket] = (dikerjakan[r.id_paket] || 0) + 1; });
  const sekarang = sekarangMenit_();
  const paket = bacaSemua_('PAKET').map(function (p) {
    return {
      id: p.id_paket, nama: p.nama_paket, mapel: mapel[p.id_mapel] || 'Campuran', jenis: p.jenis, status: p.status,
      jumlahSoal: jumlah[p.id_paket] || 0, durasi: Number(p.durasi_menit),
      mulai: teksWaktu_(p.tanggal_mulai), selesai: teksWaktu_(p.tanggal_selesai),
      fase: fasePaket_(p, sekarang), dikerjakan: dikerjakan[p.id_paket] || 0
    };
  });
  paket.reverse(); // terbaru di atas
  return { ok: true, paket: paket };
}

function apiDetailPaket(token, id) {
  wajibPeran_(token, 'admin');
  const p = cari_('PAKET', 'id_paket', id);
  if (!p) throw new Error('Paket tidak ditemukan.');
  const m = cari_('MAPEL', 'id_mapel', p.id_mapel);
  return {
    ok: true,
    paket: {
      id: p.id_paket, nama: p.nama_paket, jenis: p.jenis, mapel: m ? m.nama_mapel : '', deskripsi: p.deskripsi,
      durasi: Number(p.durasi_menit), mulai: teksWaktu_(p.tanggal_mulai), selesai: teksWaktu_(p.tanggal_selesai),
      acakSoal: benar_(p.acak_soal), acakOpsi: benar_(p.acak_opsi), batas: Number(p.batas_percobaan) || 0,
      ulang: benar_(p.izin_mengulang), status: p.status
    },
    soalIds: idSoalPaket_(p.id_paket),
    terkunci: sesiPaket_(p.id_paket).length > 0
  };
}

function apiSimpanPaket(token, d) {
  wajibPeran_(token, 'admin');
  {
    const p = bacaPaketInput_(d);
    const semuaSoal = cekSoalPaket_(p.ids, p.idMapel);
    const lama = d.id ? cari_('PAKET', 'id_paket', d.id) : null;
    if (d.id && !lama) throw new Error('Paket tidak ditemukan.');
    if (lama && String(lama.status) === 'arsip') throw new Error('Paket yang diarsipkan tidak bisa diedit. Jadikan draf dulu.');

    // Paket yang sedang dirilis tidak boleh diubah menjadi tidak layak.
    if (lama && String(lama.status) === 'aktif') {
      const m = masalahRilis_(p, semuaSoal);
      if (m.length) throw new Error('Paket sedang dirilis, perubahan ditolak:\n• ' + m.join('\n• '));
    }
    // Paket yang sudah dikerjakan: soal & aturan nilai dikunci agar nilai lama tetap adil.
    if (lama && sesiPaket_(lama.id_paket).length) {
      const sama = samaDaftar_(p.ids, idSoalPaket_(lama.id_paket)) && p.durasi === Number(lama.durasi_menit)
        && String(p.idMapel) === String(lama.id_mapel) && p.jenis === String(lama.jenis)
        && p.acakSoal === (benar_(lama.acak_soal) ? 'TRUE' : 'FALSE') && p.acakOpsi === (benar_(lama.acak_opsi) ? 'TRUE' : 'FALSE');
      if (!sama) throw new Error('Paket ini sudah dikerjakan murid. Soal, durasi, jenis, mapel, dan pengacakan dikunci. Buat paket baru bila perlu.');
    }

    const baris = {
      nama_paket: p.nama, id_mapel: p.idMapel, jenis: p.jenis, deskripsi: p.deskripsi, jumlah_soal: p.ids.length,
      durasi_menit: p.durasi, tanggal_mulai: p.mulai, tanggal_selesai: p.selesai, acak_soal: p.acakSoal, acak_opsi: p.acakOpsi,
      batas_percobaan: p.batas, izin_mengulang: p.ulang
    };
    let id;
    if (lama) {
      id = lama.id_paket;
      ubah_('PAKET', lama._baris, baris);
      hapusBaris_('PAKET_SOAL', bacaSemua_('PAKET_SOAL').filter(function (r) { return String(r.id_paket) === String(id); }).map(function (r) { return r._baris; }));
    } else {
      id = idBaru_('PKT');
      baris.id_paket = id; baris.status = 'draf'; baris.dibuat_pada = waktuSekarang_();
      tambahBanyak_('PAKET', [baris]);
    }
    tambahBanyak_('PAKET_SOAL', p.ids.map(function (sid, i) { return { id_paket: id, id_soal: sid, urutan: i + 1 }; }));
    return { ok: true, id: id };
  }
}

/* Ubah status: aktif = rilis ke murid, draf = tarik kembali, arsip = simpan tanpa tampil. */
function apiRilisPaket(token, id, status) {
  wajibPeran_(token, 'admin');
  if (STATUS_PAKET.indexOf(status) < 0) throw new Error('Status tidak valid.');
  {
    const row = cari_('PAKET', 'id_paket', id);
    if (!row) throw new Error('Paket tidak ditemukan.');
    if (status === 'aktif') {
      const ids = idSoalPaket_(id);
      const semuaSoal = cekSoalPaket_(ids, row.id_mapel);
      const p = {
        ids: ids, jenis: String(row.jenis),
        mulai: teksWaktu_(row.tanggal_mulai), selesai: teksWaktu_(row.tanggal_selesai)
      };
      const m = masalahRilis_(p, semuaSoal);
      if (m.length) throw new Error('Paket belum bisa dirilis:\n• ' + m.join('\n• '));
    }
    let tokenBaru = '';
    if (status === 'aktif') {
      // Hanya satu paket yang aktif: paket aktif lain otomatis ditarik ke draf, token ujian dibuat baru.
      bacaSemua_('PAKET').forEach(function (x) {
        if (String(x.status) === 'aktif' && String(x.id_paket) !== String(id)) ubah_('PAKET', x._baris, { status: 'draf' });
      });
      tokenBaru = buatTokenUjian_();
      setPengaturan_('token_ujian', tokenBaru, 'Token ujian yang tampil di halaman peserta');
    }
    ubah_('PAKET', row._baris, { status: status });
    return { ok: true, status: status, token: tokenBaru };
  }
}

function apiHapusPaket(token, id) {
  wajibPeran_(token, 'admin');
  {
    const row = cari_('PAKET', 'id_paket', id);
    if (!row) throw new Error('Paket tidak ditemukan.');
    if (sesiPaket_(id).length) throw new Error('Paket sudah dikerjakan murid. Arsipkan saja, jangan dihapus.');
    hapusBaris_('PAKET_SOAL', bacaSemua_('PAKET_SOAL').filter(function (r) { return String(r.id_paket) === String(id); }).map(function (r) { return r._baris; }));
    hapusBaris_('PAKET', [row._baris]);
    return { ok: true };
  }
}

/* ---------- API murid ---------- */
// Hanya metadata paket yang dirilis. Kunci jawaban dan pembahasan tidak pernah dikirim di sini.
function apiPaketMurid(token) {
  const s = wajibPeran_(token, 'murid');
  selesaikanKadaluarsa_(function (x) { return String(x.id_murid) === String(s.id); }, 20);
  const sekarang = sekarangMenit_();
  const mapel = {}, jumlah = {}, percobaan = {}, nilaiAkhir = {}, berjalan = {};
  bacaSemua_('MAPEL').forEach(function (m) { mapel[m.id_mapel] = m.nama_mapel; });
  bacaSemua_('PAKET_SOAL').forEach(function (r) { jumlah[r.id_paket] = (jumlah[r.id_paket] || 0) + 1; });
  bacaSemua_('SESI').forEach(function (r) {
    if (String(r.id_murid) !== String(s.id) || String(r.status) === 'batal') return;
    percobaan[r.id_paket] = (percobaan[r.id_paket] || 0) + 1;
    if (String(r.status) === 'berjalan') berjalan[r.id_paket] = r.id_sesi;
  });
  bacaSemua_('NILAI').forEach(function (r) {
    if (String(r.id_murid) !== String(s.id)) return;
    const k = nilaiAkhir[r.id_paket];
    if (!k || String(r.dinilai_pada) >= k.waktu) nilaiAkhir[r.id_paket] = { waktu: String(r.dinilai_pada), nilai: Number(r.nilai) };
  });

  const daftar = bacaSemua_('PAKET').filter(function (p) {
    return String(p.status) === 'aktif' && (jumlah[p.id_paket] || 0) > 0;
  }).map(function (p) {
    const fase = fasePaket_(p, sekarang), batas = 0, pakai = percobaan[p.id_paket] || 0;
    let alasan = '';
    if (fase === 'belum') alasan = 'Belum dibuka.';
    else if (fase === 'tutup') alasan = 'Waktu pengerjaan sudah berakhir.';
    if (berjalan[p.id_paket]) alasan = '';   // pengerjaan yang sedang berjalan boleh dilanjutkan
    return {
      id: p.id_paket, nama: p.nama_paket, jenis: p.jenis, mapel: mapel[p.id_mapel] || 'Campuran', deskripsi: p.deskripsi,
      jumlahSoal: jumlah[p.id_paket], durasi: Number(p.durasi_menit),
      mulai: teksWaktu_(p.tanggal_mulai), selesai: teksWaktu_(p.tanggal_selesai),
      fase: fase, batas: batas, percobaan: pakai, bisaMulai: alasan === '', alasan: alasan, lanjut: !!berjalan[p.id_paket],
      nilaiTerakhir: nilaiAkhir[p.id_paket] ? nilaiAkhir[p.id_paket].nilai : null
    };
  });
  // Yang bisa dikerjakan di atas, lalu urut waktu mulai.
  daftar.sort(function (a, b) {
    return (b.bisaMulai - a.bisaMulai) || String(a.mulai || '9').localeCompare(String(b.mulai || '9')) || String(a.nama).localeCompare(String(b.nama));
  });
  return { ok: true, paket: daftar };
}


/* ---------- Token ujian & paket aktif (alur peserta seperti TKA) ---------- */
function buatTokenUjian_() {
  const h = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let s = '';
  for (let i = 0; i < 6; i++) s += h.charAt(Math.floor(Math.random() * h.length));
  return s;
}
function setPengaturan_(kunci, nilai, ket) {
  const r = cari_('PENGATURAN', 'kunci', kunci);
  if (r) ubah_('PENGATURAN', r._baris, { nilai: nilai });
  else tambah_('PENGATURAN', { kunci: kunci, nilai: nilai, keterangan: ket || '' });
}
function tokenUjian_() {
  const r = cari_('PENGATURAN', 'kunci', 'token_ujian');
  if (r && String(r.nilai).trim()) return String(r.nilai).trim().toUpperCase();
  const t = buatTokenUjian_();
  setPengaturan_('token_ujian', t, 'Token ujian yang tampil di halaman peserta');
  return t;
}

/* Paket yang sedang diaktifkan guru + keadaan murid ini (sedang mengerjakan / hasil terakhir / boleh mengulang). */
function apiPaketAktif(token) {
  const s = wajibPeran_(token, 'murid');
  return (function () {
    selesaikanKadaluarsa_(function (x) { return String(x.id_murid) === String(s.id); }, 20);
    const jumlah = {}, mapel = {};
    bacaSemua_('PAKET_SOAL').forEach(function (r) { jumlah[r.id_paket] = (jumlah[r.id_paket] || 0) + 1; });
    bacaSemua_('MAPEL').forEach(function (m) { mapel[m.id_mapel] = m.nama_mapel; });
    const aktif = bacaSemua_('PAKET').filter(function (p) { return String(p.status) === 'aktif' && (jumlah[p.id_paket] || 0) > 0; });
    if (!aktif.length) return { ok: true, ada: false };
    const p = aktif[aktif.length - 1];
    const milik = bacaSemua_('SESI').filter(function (x) {
      return String(x.id_murid) === String(s.id) && String(x.id_paket) === String(p.id_paket) && String(x.status) !== 'batal';
    });
    const jalan = milik.filter(function (x) { return String(x.status) === 'berjalan'; })[0];
    const nilai = {};
    bacaSemua_('NILAI').forEach(function (n) { nilai[n.id_sesi] = n; });
    const selesai = milik.filter(function (x) { return String(x.status) === 'selesai' && nilai[x.id_sesi]; })
      .sort(function (a, b) { return Number(b.percobaan_ke) - Number(a.percobaan_ke); });
    const akhir = selesai[0] ? { idSesi: selesai[0].id_sesi, percobaanKe: Number(selesai[0].percobaan_ke), nilai: Number(nilai[selesai[0].id_sesi].nilai),
      benar: Number(nilai[selesai[0].id_sesi].benar), salah: Number(nilai[selesai[0].id_sesi].salah), kosong: Number(nilai[selesai[0].id_sesi].kosong) } : null;
    let ringkas = null;
    if (selesai.length) {
      const v = selesai.map(function (x) { return Number(nilai[x.id_sesi].nilai); });
      const jml = v.reduce(function (a, b) { return a + b; }, 0);
      ringkas = { tertinggi: Math.max.apply(null, v), terendah: Math.min.apply(null, v), rata: Math.round(jml / v.length * 10) / 10, jumlah: v.length };
    }
    const fase = fasePaket_(p, sekarangMenit_()), batas = 0;
    let alasan = '';
    if (fase === 'belum') alasan = 'Tes ini belum dibuka.';
    else if (fase === 'tutup') alasan = 'Waktu pengerjaan tes ini sudah berakhir.';
    return {
      ok: true, ada: true, token: tokenUjian_(),
      paket: { id: p.id_paket, nama: p.nama_paket, mapel: mapel[p.id_mapel] || 'Campuran', deskripsi: p.deskripsi, jumlahSoal: jumlah[p.id_paket], durasi: Number(p.durasi_menit) },
      berjalan: jalan ? jalan.id_sesi : '', terakhir: akhir, ringkas: ringkas, percobaan: milik.length,
      bisaMulai: alasan === '', alasan: alasan
    };
  })();
}


// ===== Original logic: Ujian.gs =====

/** Ujian.gs — Pengerjaan soal murid, penilaian, riwayat, hasil & reset oleh admin (Tahap 5) * Alur: mulaiSesi -> (simpanJawaban berulang) -> selesaiSesi / waktu habis -> hasilSesi. * Jawaban tersimpan sebagai teks: PG 'B' · MCMA 'A,C' · KATEGORI JSON {"1":"S","2":"A,B"}. * Kunci jawaban TIDAK PERNAH dikirim ke murid selama sesi berjalan. * Catatan: pesan galat tidak boleh diawali kata "Sesi" (frontend menganggapnya login kedaluwarsa). */

const TOLERANSI_MS = 10000;   // kelonggaran jaringan saat menyimpan jawaban terakhir
const OFFSET_JAM = 7;         // Asia/Jakarta, tanpa DST

/* ---------- Pembantu waktu & acak ---------- */
function sekarangMs_() { return Date.now(); }
function epoch_(v) {
  if (v instanceof Date) return v.getTime();
  const m = String(v || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/);
  if (!m) return NaN;
  return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4] - OFFSET_JAM, +m[5], +(m[6] || 0));
}
function teksDetik_(ms) { return Utilities.formatDate(new Date(ms), APP.ZONA, 'yyyy-MM-dd HH:mm:ss'); }

// Pengacakan deterministik: urutan sama setiap kali sesi dibuka ulang.
function acakDengan_(arr, benih) {
  let h = 2166136261;
  for (let i = 0; i < benih.length; i++) h = Math.imul(h ^ benih.charCodeAt(i), 16777619) >>> 0;
  const rnd = function () {
    h = (h + 0x6D2B79F5) >>> 0;
    let t = h;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    const x = a[i]; a[i] = a[j]; a[j] = x;
  }
  return a;
}

/* ---------- Data soal ---------- */
function petaSoalLengkap_(ids) {
  const set = {}; ids.forEach(function (i) { set[String(i)] = true; });
  const soal = {};
  bacaSemua_('SOAL').forEach(function (r) {
    const id = String(r.id_soal);
    if (set[id]) soal[id] = { id: id, tipe: String(r.tipe), pertanyaan: String(r.pertanyaan), gambar: String(r.gambar_url || ''),
      kunci: kunciKeDaftar_(r.kunci), pembahasan: String(r.pembahasan || ''), opsi: [], pernyataan: [] };
  });
  bacaSemua_('OPSI').forEach(function (r) {
    const t = soal[String(r.id_soal)];
    if (t) t.opsi.push({ label: String(r.label), teks: String(r.teks), gambar: String(r.gambar_url || ''), benar: benar_(r.benar) });
  });
  bacaSemua_('PERNYATAAN').forEach(function (r) {
    const t = soal[String(r.id_soal)];
    if (t) t.pernyataan.push({ urutan: Number(r.urutan), teks: String(r.teks), kunci: String(r.kunci) });
  });
  Object.keys(soal).forEach(function (k) {
    soal[k].pernyataan.sort(function (a, b) { return a.urutan - b.urutan; });
    soal[k].opsi.sort(function (a, b) { return a.label < b.label ? -1 : 1; });
  });
  return soal;
}
function susunOpsi_(t, sesi, acak) {
  return acak && (t.tipe === 'PG' || t.tipe === 'MCMA') ? acakDengan_(t.opsi, String(sesi.id_sesi) + t.id) : t.opsi;
}
function normKunci_(k) {
  return unik_(String(k || '').toUpperCase().split(/[\s,;]+/).filter(String)).sort().join(',');
}

/* ---------- Jawaban ---------- */
function normalisasiJawaban_(t, mentah) {
  if (mentah == null || mentah === '') return '';
  if (t.tipe === 'PG' || t.tipe === 'MCMA') {
    const labels = t.opsi.map(function (o) { return o.label; });
    const pilih = unik_(String(mentah).toUpperCase().split(/[\s,;]+/).filter(String));
    if (pilih.some(function (x) { return labels.indexOf(x) < 0; })) throw new Error('Jawaban tidak valid.');
    if (t.tipe === 'PG' && pilih.length > 1) throw new Error('Soal pilihan ganda hanya boleh satu jawaban.');
    return pilih.sort().join(',');
  }
  let m = mentah;
  if (typeof m === 'string') { try { m = JSON.parse(m); } catch (e) { throw new Error('Jawaban tidak valid.'); } }
  const boleh = t.opsi.length ? t.opsi.map(function (o) { return o.label; }) : ['B', 'S'];
  const hasil = {};
  t.pernyataan.forEach(function (p) {
    const v = m[p.urutan];
    if (v == null) return;
    const arr = unik_((Array.isArray(v) ? v : String(v).split(/[\s,;]+/)).map(function (x) { return String(x).toUpperCase(); }).filter(String));
    if (!arr.length) return;
    if (arr.some(function (x) { return boleh.indexOf(x) < 0; })) throw new Error('Jawaban tidak valid.');
    if (!t.opsi.length && arr.length > 1) throw new Error('Pilih salah satu: Benar atau Salah.');
    hasil[p.urutan] = arr.sort().join(',');
  });
  return Object.keys(hasil).length ? JSON.stringify(hasil) : '';
}
// Peta id_soal -> nomor baris jawaban sesi ini. Hanya 2 kolom yang dibaca (bukan seluruh sheet).
function barisJawaban_(idSesi) {
  const sh = sheet_('JAWABAN'), last = sh.getLastRow(), peta = {};
  if (last < 2) return peta;
  const v = sh.getRange(2, 1, last - 1, 2).getValues(), id = String(idSesi);
  for (let i = 0; i < v.length; i++) if (String(v[i][0]) === id) peta[String(v[i][1])] = i + 2;
  return peta;
}
function jawabanSesi_(idSesi) {
  const baris = barisJawaban_(idSesi), ids = Object.keys(baris), hasil = {};
  if (!ids.length) return hasil;
  let min = 1e9, max = 0;
  ids.forEach(function (k) { if (baris[k] < min) min = baris[k]; if (baris[k] > max) max = baris[k]; });
  const v = sheet_('JAWABAN').getRange(min, 3, max - min + 1, 1).getValues();
  ids.forEach(function (k) { hasil[k] = { _baris: baris[k], jawaban: v[baris[k] - min][0] }; });
  return hasil;
}
// daftar: [{id, j}]. Validasi di luar kunci; kunci hanya dipegang saat menulis.
function simpanBatch_(sesi, daftar) {
  if (!daftar || !daftar.length) return;
  const ids = JSON.parse(sesi.urutan_soal), soal = petaSoalLengkap_(ids);
  const valid = daftar.map(function (x) {
    const id = String(x.id);
    if (ids.indexOf(id) < 0 || !soal[id]) throw new Error('Soal tidak termasuk dalam pengerjaan ini.');
    return { id: id, j: normalisasiJawaban_(soal[id], x.j) };
  });
  kunciSingkat_(function () {
    const baris = barisJawaban_(sesi.id_sesi), sekarang = waktuSekarang_(), sh = sheet_('JAWABAN'), baru = [];
    valid.forEach(function (x) {
      if (baris[x.id]) sh.getRange(baris[x.id], 3, 1, 2).setValues([[x.j, sekarang]]);
      else if (x.j !== '') baru.push({ id_sesi: sesi.id_sesi, id_soal: x.id, jawaban: x.j, diperbarui_pada: sekarang });
    });
    tambahBanyak_('JAWABAN', baru);
  });
}

/* ---------- Penilaian ---------- */
function skorSoal_(t, j, parsial) {
  if (!j) return { skor: 0, kosong: true };
  if (t.tipe === 'PG') return { skor: j === t.kunci[0] ? 1 : 0, kosong: false };
  if (t.tipe === 'MCMA') {
    const sel = j.split(','), kunci = t.kunci;
    const tepat = sel.filter(function (x) { return kunci.indexOf(x) >= 0; }).length, salah = sel.length - tepat;
    if (salah === 0 && tepat === kunci.length) return { skor: 1, kosong: false };
    return { skor: parsial ? Math.max(0, (tepat - salah) / kunci.length) : 0, kosong: false };
  }
  let ans = {};
  try { ans = JSON.parse(j); } catch (e) {}
  const semua = t.pernyataan.length > 0 && t.pernyataan.every(function (p) { return ans[p.urutan] === normKunci_(p.kunci); });
  return { skor: semua ? 1 : 0, kosong: false };
}
function hitungNilai_(sesi) {
  const ids = JSON.parse(sesi.urutan_soal);
  const soal = petaSoalLengkap_(ids), jwb = jawabanSesi_(sesi.id_sesi);
  const p = cari_('PENGATURAN', 'kunci', 'skor_parsial_mcma');
  const parsial = p ? benar_(p.nilai) : false;
  let benar = 0, salah = 0, kosong = 0, total = 0;
  const detail = {};
  ids.forEach(function (id) {
    const t = soal[id];
    const r = t ? skorSoal_(t, jwb[id] ? String(jwb[id].jawaban) : '', parsial) : { skor: 0, kosong: true };
    detail[id] = { skor: r.skor, kosong: r.kosong, jawaban: jwb[id] ? String(jwb[id].jawaban) : '' };
    total += r.skor;
    if (r.kosong) kosong++; else if (r.skor === 1) benar++; else salah++;
  });
  return { benar: benar, salah: salah, kosong: kosong, nilai: ids.length ? Math.round(total / ids.length * 1000) / 10 : 0, detail: detail };
}

// Aman dipanggil berulang: hanya sesi 'berjalan' yang diproses. Nilai dihitung di luar kunci;
// kunci hanya untuk memastikan sesi belum ditutup proses lain lalu menulis NILAI + status.
function selesaikan_(sesi) {
  if (String(sesi.status) !== 'berjalan') return;
  const h = hitungNilai_(sesi);
  const mulai = epoch_(sesi.waktu_mulai), akhir = Math.min(sekarangMs_(), epoch_(sesi.waktu_batas));
  const kolStatus = SKEMA.SESI.indexOf('status') + 1;
  kunciSingkat_(function () {
    if (String(sheet_('SESI').getRange(sesi._baris, kolStatus).getValue()) === 'berjalan') {
      tambahBanyak_('NILAI', [{ id_sesi: sesi.id_sesi, id_murid: sesi.id_murid, id_paket: sesi.id_paket, benar: h.benar, salah: h.salah,
        kosong: h.kosong, nilai: h.nilai, durasi_detik: Math.max(0, Math.round((akhir - mulai) / 1000)), dinilai_pada: waktuSekarang_() }]);
      ubah_('SESI', sesi._baris, { status: 'selesai', waktu_selesai: teksDetik_(akhir) });
    }
  });
  sesi.status = 'selesai';
}
// Menutup sesi yang waktunya habis; hasilkan jumlah yang diproses.
function selesaikanKadaluarsa_(filter, maks) {
  const sekarang = sekarangMs_(), daftar = bacaSemua_('SESI').filter(function (s) {
    return String(s.status) === 'berjalan' && sekarang > epoch_(s.waktu_batas) && (!filter || filter(s));
  }).slice(0, maks);
  daftar.forEach(selesaikan_);
  return daftar.length;
}
// Sapuan global (admin) paling sering sekali per 20 detik.
function sapuKadaluarsa_(maks) {
  try { const c = CacheService.getScriptCache(); if (c.get('sapu')) return; c.put('sapu', '1', 20); } catch (e) {}
  selesaikanKadaluarsa_(null, maks || 30);
}
function milikMurid_(s) { return function (x) { return String(x.id_murid) === String(s.id); }; }

/* ---------- Muatan untuk murid ---------- */
function sisaDetik_(sesi) { return Math.max(0, Math.floor((epoch_(sesi.waktu_batas) - sekarangMs_()) / 1000)); }

function payloadSesi_(sesi, paket) {
  const ids = JSON.parse(sesi.urutan_soal), soal = petaSoalLengkap_(ids), acak = benar_(paket.acak_opsi);
  const jwb = jawabanSesi_(sesi.id_sesi), jawaban = {};
  Object.keys(jwb).forEach(function (k) { jawaban[k] = String(jwb[k].jawaban); });
  const g = cari_('PENGATURAN', 'kunci', 'peringatan_getar');
  return {
    ok: true, idSesi: sesi.id_sesi, nama: paket.nama_paket, jenis: paket.jenis, durasiMenit: Number(paket.durasi_menit),
    sisaDetik: sisaDetik_(sesi), getar: g ? benar_(g.nilai) : true, jawaban: jawaban,
    soal: ids.filter(function (id) { return soal[id]; }).map(function (id) {   // tanpa kunci & pembahasan
      const t = soal[id];
      return {
        id: t.id, tipe: t.tipe, pertanyaan: t.pertanyaan, gambar: t.gambar,
        opsi: t.tipe === 'KATEGORI' ? [] : susunOpsi_(t, sesi, acak).map(function (o) { return { label: o.label, teks: o.teks, gambar: o.gambar }; }),
        kategori: t.tipe === 'KATEGORI' && t.opsi.length ? t.opsi.map(function (o) { return { label: o.label, teks: o.teks }; }) : null,
        pernyataan: t.pernyataan.map(function (p) { return { urutan: p.urutan, teks: p.teks }; })
      };
    })
  };
}

function reviewSesi_(sesi, paket) {
  const ids = JSON.parse(sesi.urutan_soal), soal = petaSoalLengkap_(ids), h = hitungNilai_(sesi), acak = benar_(paket.acak_opsi);
  return ids.filter(function (id) { return soal[id]; }).map(function (id) {
    const t = soal[id], d = h.detail[id];
    return {
      id: id, tipe: t.tipe, pertanyaan: t.pertanyaan, gambar: t.gambar, pembahasan: t.pembahasan,
      opsi: t.tipe === 'KATEGORI' ? [] : susunOpsi_(t, sesi, acak),
      kategori: t.tipe === 'KATEGORI' && t.opsi.length ? t.opsi.map(function (o) { return { label: o.label, teks: o.teks }; }) : null,
      pernyataan: t.pernyataan.map(function (p) { return { urutan: p.urutan, teks: p.teks, kunci: normKunci_(p.kunci) }; }),
      jawaban: d.jawaban, skor: d.skor, kosong: d.kosong
    };
  });
}

function hasilPayload_(sesi, paket) {
  const n = cari_('NILAI', 'id_sesi', sesi.id_sesi);
  if (!n) throw new Error('Hasil belum tersedia.');
  const akhir = teksWaktu_(paket.tanggal_selesai);
  // Latihan: pembahasan langsung. Simulasi: pembahasan dibuka setelah jadwal ditutup.
  const boleh = String(paket.jenis) === 'latihan' || (akhir && sekarangMenit_() > akhir);
  return {
    ok: true, idSesi: sesi.id_sesi, nama: paket.nama_paket, jenis: paket.jenis, percobaanKe: Number(sesi.percobaan_ke),
    nilai: Number(n.nilai), benar: Number(n.benar), salah: Number(n.salah), kosong: Number(n.kosong), durasi: Number(n.durasi_detik),
    review: boleh ? reviewSesi_(sesi, paket) : null, reviewDitunda: !boleh
  };
}
function sesiMilik_(s, idSesi) {
  const r = cari_('SESI', 'id_sesi', idSesi);
  if (!r || String(r.id_murid) !== String(s.id)) throw new Error('Data pengerjaan tidak ditemukan.');
  return r;
}

/* ---------- API murid ---------- */
function apiMulaiSesi(token, idPaket) {
  const s = wajibPeran_(token, 'murid');
  const paket = cari_('PAKET', 'id_paket', idPaket);
  if (!paket || String(paket.status) !== 'aktif') throw new Error('Paket tidak tersedia.');
  selesaikanKadaluarsa_(milikMurid_(s), 20);
  const punya = function () {
    return bacaSemua_('SESI').filter(function (x) {
      return String(x.id_murid) === String(s.id) && String(x.id_paket) === String(idPaket) && String(x.status) !== 'batal';
    });
  };
  const jalan0 = punya().filter(function (x) { return String(x.status) === 'berjalan'; })[0];
  if (jalan0) return payloadSesi_(jalan0, paket);            // lanjutkan, bukan percobaan baru

  const fase = fasePaket_(paket, sekarangMenit_());
  if (fase === 'belum') throw new Error('Paket ini belum dibuka.');
  if (fase === 'tutup') throw new Error('Waktu pengerjaan paket ini sudah berakhir.');
  const ids = idSoalPaket_(idPaket);
  if (!ids.length) throw new Error('Paket belum punya soal.');

  let sesi = null;
  kunciSingkat_(function () {   // bagian kritis singkat: cegah sesi ganda saat tombol ditekan dua kali
    segar_('SESI');
    const milik = punya(), jalan = milik.filter(function (x) { return String(x.status) === 'berjalan'; })[0];
    if (jalan) { sesi = jalan; return; }
    const id = idBaru_('SES'), sekarang = sekarangMs_();
    let akhir = sekarang + Number(paket.durasi_menit) * 60000;
    const tutup = epoch_(teksWaktu_(paket.tanggal_selesai));
    if (!isNaN(tutup)) akhir = Math.min(akhir, tutup + 59000);
    const urutan = benar_(paket.acak_soal) ? acakDengan_(ids, id) : ids;
    sesi = { id_sesi: id, id_murid: s.id, id_paket: idPaket, percobaan_ke: milik.length + 1,
      waktu_mulai: teksDetik_(sekarang), waktu_batas: teksDetik_(akhir), waktu_selesai: '', status: 'berjalan', urutan_soal: JSON.stringify(urutan) };
    tambahBanyak_('SESI', [sesi]);
  });
  return payloadSesi_(sesi, paket);
}

function apiAmbilSesi(token, idSesi) {
  const s = wajibPeran_(token, 'murid');
  const sesi = sesiMilik_(s, idSesi), paket = cari_('PAKET', 'id_paket', sesi.id_paket);
  if (String(sesi.status) === 'berjalan' && sekarangMs_() > epoch_(sesi.waktu_batas)) selesaikan_(sesi);
  if (String(sesi.status) === 'batal') throw new Error('Pengerjaan ini sudah direset oleh guru.');
  if (String(sesi.status) === 'selesai') return { ok: true, selesai: true, hasil: hasilPayload_(sesi, paket) };
  return payloadSesi_(sesi, paket);
}

function apiSimpanJawaban(token, idSesi, daftar) {
  const s = wajibPeran_(token, 'murid');
  const sesi = sesiMilik_(s, idSesi);
  if (String(sesi.status) === 'batal') return { ok: false, pesan: 'Pengerjaan ini sudah direset oleh guru.', ditutup: true };
  if (String(sesi.status) !== 'berjalan') return { ok: true, ditutup: true };
  if (sekarangMs_() > epoch_(sesi.waktu_batas) + TOLERANSI_MS) { selesaikan_(sesi); return { ok: true, ditutup: true }; }
  simpanBatch_(sesi, daftar);
  return { ok: true, sisaDetik: sisaDetik_(sesi) };
}

function apiSelesaiSesi(token, idSesi, daftar) {
  const s = wajibPeran_(token, 'murid');
  const sesi = sesiMilik_(s, idSesi), paket = cari_('PAKET', 'id_paket', sesi.id_paket);
  if (String(sesi.status) === 'batal') throw new Error('Pengerjaan ini sudah direset oleh guru.');
  if (String(sesi.status) === 'berjalan') {
    if (daftar && daftar.length && sekarangMs_() <= epoch_(sesi.waktu_batas) + TOLERANSI_MS) simpanBatch_(sesi, daftar);
    selesaikan_(sesi);
  }
  return hasilPayload_(sesi, paket);
}

function apiHasilSesi(token, idSesi) {
  const s = wajibPeran_(token, 'murid');
  const sesi = sesiMilik_(s, idSesi);
  if (String(sesi.status) !== 'selesai') throw new Error('Pengerjaan ini belum selesai.');
  return hasilPayload_(sesi, cari_('PAKET', 'id_paket', sesi.id_paket));
}

function apiRiwayatMurid(token) {
  const s = wajibPeran_(token, 'murid');
  selesaikanKadaluarsa_(milikMurid_(s), 20);
  const paket = {}, nilai = {};
  bacaSemua_('PAKET').forEach(function (p) { paket[p.id_paket] = p; });
  bacaSemua_('NILAI').forEach(function (n) { nilai[n.id_sesi] = n; });
  const daftar = bacaSemua_('SESI').filter(function (x) { return String(x.id_murid) === String(s.id) && String(x.status) === 'selesai' && nilai[x.id_sesi]; })
    .map(function (x) {
      const p = paket[x.id_paket], n = nilai[x.id_sesi];
      return { idSesi: x.id_sesi, paket: p ? p.nama_paket : '(paket dihapus)', jenis: p ? p.jenis : '', percobaanKe: Number(x.percobaan_ke),
        nilai: Number(n.nilai), benar: Number(n.benar), salah: Number(n.salah), kosong: Number(n.kosong), waktu: String(x.waktu_mulai) };
    });
  daftar.sort(function (a, b) { return String(b.waktu).localeCompare(String(a.waktu)); });
  return { ok: true, riwayat: daftar };
}

function apiSesiBerjalan(token) {
  const s = wajibPeran_(token, 'murid');
  selesaikanKadaluarsa_(milikMurid_(s), 20);
  const paket = {};
  bacaSemua_('PAKET').forEach(function (p) { paket[p.id_paket] = p; });
  return { ok: true, berjalan: bacaSemua_('SESI').filter(function (x) { return String(x.id_murid) === String(s.id) && String(x.status) === 'berjalan'; })
    .map(function (x) { return { idSesi: x.id_sesi, idPaket: x.id_paket, paket: paket[x.id_paket] ? paket[x.id_paket].nama_paket : '', sisaDetik: sisaDetik_(x) }; }) };
}

/* ---------- API guru: hasil pekerjaan & reset ---------- */
function apiDaftarHasil(token, d) {
  wajibPeran_(token, 'admin');
  d = d || {};
  sapuKadaluarsa_(30);   // tutup sesi yang waktunya habis
  const murid = {}, paket = {}, nilai = {};
  bacaSemua_('MURID').forEach(function (m) { murid[m.id_murid] = m; });
  bacaSemua_('PAKET').forEach(function (p) { paket[p.id_paket] = p; });
  bacaSemua_('NILAI').forEach(function (n) { nilai[n.id_sesi] = n; });
  let daftar = bacaSemua_('SESI').filter(function (x) { return String(x.status) !== 'batal'; }).map(function (x) {
    const m = murid[x.id_murid] || {}, p = paket[x.id_paket] || {}, n = nilai[x.id_sesi];
    return { idSesi: x.id_sesi, murid: m.nama || '(murid dihapus)', kelas: m.kelas || '', idPaket: x.id_paket, paket: p.nama_paket || '(paket dihapus)',
      jenis: p.jenis || '', percobaanKe: Number(x.percobaan_ke), status: String(x.status), mulai: String(x.waktu_mulai),
      nilai: n ? Number(n.nilai) : null, benar: n ? Number(n.benar) : null, salah: n ? Number(n.salah) : null, kosong: n ? Number(n.kosong) : null,
      durasi: n ? Number(n.durasi_detik) : null };
  });
  if (d.idPaket) daftar = daftar.filter(function (x) { return String(x.idPaket) === String(d.idPaket); });
  if (d.kelas) daftar = daftar.filter(function (x) { return x.kelas === d.kelas; });
  daftar.sort(function (a, b) { return String(b.mulai).localeCompare(String(a.mulai)); });
  const total = daftar.length;
  return { ok: true, hasil: daftar.slice(0, 500), total: total, terpotong: total > 500,
    paket: Object.keys(paket).map(function (k) { return { id: k, nama: paket[k].nama_paket }; }) };
}

/* Reset = pengerjaan dibatalkan: jawaban & nilai dihapus, percobaan tidak dihitung lagi, murid boleh mengerjakan ulang. Baris SESI dipertahankan dengan status 'batal' sebagai jejak. */
function apiResetSesi(token, idSesi) {
  wajibPeran_(token, 'admin');
  const sesi = cari_('SESI', 'id_sesi', idSesi);
  if (!sesi) throw new Error('Data pengerjaan tidak ditemukan.');
  if (String(sesi.status) === 'batal') throw new Error('Pengerjaan ini sudah direset.');
  ubah_('SESI', sesi._baris, { status: 'batal', waktu_selesai: waktuSekarang_() });   // tutup dulu agar murid tidak menyimpan lagi
  const barisJ = barisJawaban_(idSesi);
  hapusBaris_('JAWABAN', Object.keys(barisJ).map(function (k) { return barisJ[k]; }));
  segar_('NILAI');
  hapusBaris_('NILAI', bacaSemua_('NILAI').filter(function (r) { return String(r.id_sesi) === String(idSesi); }).map(function (r) { return r._baris; }));
  const m = cari_('MURID', 'id_murid', sesi.id_murid);
  return { ok: true, murid: m ? m.nama : '' };
}


// ===== Original logic: Laporan.gs =====

/* Laporan hasil pengerjaan per paket (admin). - Latihan : per peserta nilai tertinggi, terendah, rata-rata (dari semua percobaan); ringkasan keseluruhan dari semua pengerjaan. - Simulasi : per peserta hasil (nilai terbaik) + peringkat; ringkasan keseluruhan dari hasil tiap peserta. */
function bulat1_(x) { return Math.round(x * 10) / 10; }
function statNilai_(v) {
  if (!v.length) return { tertinggi: 0, terendah: 0, rata: 0 };
  const jml = v.reduce(function (a, b) { return a + b; }, 0);
  return { tertinggi: Math.max.apply(null, v), terendah: Math.min.apply(null, v), rata: bulat1_(jml / v.length) };
}

function apiLaporan(token, d) {
  wajibPeran_(token, 'admin');
  d = d || {};
  sapuKadaluarsa_(30);
  const murid = {}, paket = {}, nilai = {}, mapel = {};
  bacaSemua_('MURID').forEach(function (m) { murid[m.id_murid] = m; });
  bacaSemua_('PAKET').forEach(function (p) { paket[p.id_paket] = p; });
  bacaSemua_('MAPEL').forEach(function (m) { mapel[m.id_mapel] = m.nama_mapel; });
  bacaSemua_('NILAI').forEach(function (n) { nilai[n.id_sesi] = n; });

  const selesai = bacaSemua_('SESI').filter(function (x) { return String(x.status) === 'selesai' && nilai[x.id_sesi] && paket[x.id_paket] && murid[x.id_murid]; });

  // Pilihan filter diambil dari semua data selesai (tanpa filter)
  const opsiPaket = {}, opsiKelas = {};
  selesai.forEach(function (x) {
    const p = paket[x.id_paket];
    opsiPaket[x.id_paket] = { id: x.id_paket, nama: p.nama_paket, jenis: String(p.jenis) === 'simulasi' ? 'simulasi' : 'latihan' };
    const k = String(murid[x.id_murid].kelas || ''); if (k) opsiKelas[k] = true;
  });

  // Kelompokkan: paket -> murid -> daftar nilai
  const grup = {};
  selesai.forEach(function (x) {
    if (d.idPaket && String(x.id_paket) !== String(d.idPaket)) return;
    const m = murid[x.id_murid];
    if (d.kelas && String(m.kelas) !== String(d.kelas)) return;
    const g = grup[x.id_paket] = grup[x.id_paket] || {};
    (g[x.id_murid] = g[x.id_murid] || []).push({ ke: Number(x.percobaan_ke), nilai: Number(nilai[x.id_sesi].nilai) });
  });

  const latihan = [], simulasi = [];
  Object.keys(grup).forEach(function (idPaket) {
    const p = paket[idPaket], sim = String(p.jenis) === 'simulasi';
    const semua = [], peserta = [];
    Object.keys(grup[idPaket]).forEach(function (idMurid) {
      const arr = grup[idPaket][idMurid].sort(function (a, b) { return a.ke - b.ke; });
      const v = arr.map(function (a) { return a.nilai; }), s = statNilai_(v);
      v.forEach(function (n) { semua.push(n); });
      peserta.push({ nama: murid[idMurid].nama, kelas: murid[idMurid].kelas, percobaan: v.length,
        tertinggi: s.tertinggi, terendah: s.terendah, rata: s.rata, hasil: s.tertinggi });
    });
    const item = { id: idPaket, nama: p.nama_paket, mapel: mapel[p.id_mapel] || 'Campuran', jumlahPeserta: peserta.length, peserta: peserta };
    if (sim) {
      peserta.sort(function (a, b) { return b.hasil - a.hasil || String(a.nama).localeCompare(String(b.nama)); });
      peserta.forEach(function (x, i) { x.peringkat = (i > 0 && x.hasil === peserta[i - 1].hasil) ? peserta[i - 1].peringkat : i + 1; });
      item.ringkas = statNilai_(peserta.map(function (x) { return x.hasil; }));
      simulasi.push(item);
    } else {
      peserta.sort(function (a, b) { return String(a.nama).localeCompare(String(b.nama)); });
      item.ringkas = statNilai_(semua);
      item.jumlahPengerjaan = semua.length;
      latihan.push(item);
    }
  });
  const urut = function (a, b) { return String(a.nama).localeCompare(String(b.nama)); };
  latihan.sort(urut); simulasi.sort(urut);
  return { ok: true, latihan: latihan, simulasi: simulasi,
    opsi: { paket: Object.keys(opsiPaket).map(function (k) { return opsiPaket[k]; }).sort(urut), kelas: Object.keys(opsiKelas).sort() } };
}


// HTTP action contract retained from the original Code.gs.
const ROUTE:any = {
  login:(d:any,t:any)=>apiLogin(d.username,d.password,d.peran), cekSesi:(d:any,t:any)=>apiCekSesi(t), logout:(d:any,t:any)=>apiLogout(t),
  ringkasanGuru:(d:any,t:any)=>apiRingkasanGuru(t), daftarMurid:(d:any,t:any)=>apiDaftarMurid(t), ubahStatus:(d:any,t:any)=>apiUbahStatusMurid(t,d.id,d.status), resetPassword:(d:any,t:any)=>apiResetPasswordMurid(t,d.id),
  ringkasanMurid:(d:any,t:any)=>apiRingkasanMurid(t), daftarSoal:(d:any,t:any)=>apiDaftarSoal(t), detailSoal:(d:any,t:any)=>apiDetailSoal(t,d.id), simpanSoal:(d:any,t:any)=>apiSimpanSoal(t,d), hapusSoal:(d:any,t:any)=>apiHapusSoal(t,d.id),
  validasiImpor:(d:any,t:any)=>apiValidasiImpor(t,d.payload), imporSoal:(d:any,t:any)=>apiImporSoal(t,d.payload,d.paket), daftarPaket:(d:any,t:any)=>apiDaftarPaket(t), detailPaket:(d:any,t:any)=>apiDetailPaket(t,d.id), simpanPaket:(d:any,t:any)=>apiSimpanPaket(t,d), rilisPaket:(d:any,t:any)=>apiRilisPaket(t,d.id,d.status), hapusPaket:(d:any,t:any)=>apiHapusPaket(t,d.id),
  paketMurid:(d:any,t:any)=>apiPaketMurid(t), paketAktif:(d:any,t:any)=>apiPaketAktif(t), laporan:(d:any,t:any)=>apiLaporan(t,d), dataKartu:(d:any,t:any)=>apiDataKartu(t,d), mulaiSesi:(d:any,t:any)=>apiMulaiSesi(t,d.idPaket), ambilSesi:(d:any,t:any)=>apiAmbilSesi(t,d.idSesi), simpanJawaban:(d:any,t:any)=>apiSimpanJawaban(t,d.idSesi,d.jawaban), selesaiSesi:(d:any,t:any)=>apiSelesaiSesi(t,d.idSesi,d.jawaban), hasilSesi:(d:any,t:any)=>apiHasilSesi(t,d.idSesi), riwayatMurid:(d:any,t:any)=>apiRiwayatMurid(t), sesiBerjalan:(d:any,t:any)=>apiSesiBerjalan(t), daftarHasil:(d:any,t:any)=>apiDaftarHasil(t,d), resetSesi:(d:any,t:any)=>apiResetSesi(t,d.idSesi)
};

Deno.serve(async (req:Request)=>{
  const cors={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type","Access-Control-Allow-Methods":"POST, GET, OPTIONS"};
  if(req.method==='OPTIONS')return new Response('ok',{headers:cors});
  if(req.method==='GET')return new Response(JSON.stringify({ok:true,aplikasi:APP.NAMA,sekolah:APP.SEKOLAH,pesan:'API Supabase aktif.'}),{headers:{...cors,'Content-Type':'application/json'}});
  try{
    await loadDb_();
    const reqData=await req.json();
    const fn=ROUTE[reqData.aksi];
    const result=fn?proses_(()=>fn(reqData.data||{},reqData.token)):{ok:false,pesan:'Aksi tidak dikenal.'};
    await flushDb_();
    return new Response(JSON.stringify(result),{headers:{...cors,'Content-Type':'application/json'}});
  }catch(err){
    return new Response(JSON.stringify({ok:false,pesan:String((err as Error)?.message||err||'Kesalahan server')}),{status:200,headers:{...cors,'Content-Type':'application/json'}});
  }
});