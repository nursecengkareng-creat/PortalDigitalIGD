/**
 * ============================================================================
 * PORTAL DIGITAL IGD — GOOGLE APPS SCRIPT BACKEND (Code.gs) v6.1
 * Mendukung Folder / Grup Link (Nested Taplink), Chunked Properties, Cache,
 * LockService, Anti Multi-Account URL (/u/3/), dan doPost Fallback
 * ============================================================================
 */

const PREFIX = 'PORTAL_IGD_V4_';
const KEYS = {
  LINKS: PREFIX + 'LINKS',
  APPEARANCE: PREFIX + 'APPEARANCE',
  CUSTOM_BG: PREFIX + 'CUSTOM_BG',
  ADMIN_PIN: PREFIX + 'ADMIN_PIN',
  UPDATED_AT: PREFIX + 'UPDATED_AT',
};

const CACHE_CORE = 'PORTAL_IGD_CORE_V6_1';
const CACHE_PIN = 'PORTAL_IGD_PIN_V5';
const CACHE_TTL = 300;
const CHUNK_SIZE = 6000;
const MAX_BG_LEN = 240000;
const MAX_FOLDER_DEPTH = 3;
const DEFAULT_PIN = '1234';

const DEFAULT_APPEARANCE = {
  theme: 'dark',
  cardOpacity: 35,
  panelOpacity: 15,
  glassBlur: 10,
};

const DEFAULT_LINKS = [
  {
    id: 'default-jadwal',
    type: 'link',
    title: 'Jadwal Harian IGD',
    subtitle: 'Cek jadwal jaga & pembagian shift harian',
    url: 'https://script.google.com/a/gmail.com/macros/s/AKfycbyh_FZiRJrrJzcdy8LkaZOQupgD9BczDm0d8OpHJhK264pyPRRRTRQuD8elgvIfGEgp/exec',
    accent: 'blue',
    icon: { type: 'local', value: 'calendar', fallback: 'calendar' },
  },
  {
    id: 'default-laporan',
    type: 'link',
    title: 'Laporan Shift IGD',
    subtitle: 'Input & rekap laporan serah terima jaga',
    url: 'https://script.google.com/a/gmail.com/macros/s/AKfycbxevHe8z1tb72US7tcLIbPpf2ib6Ke53bC0HbnThcnqBzS8MMu0PSEhrqp3MfwMbWgH/exec',
    accent: 'teal',
    icon: { type: 'local', value: 'clipboard', fallback: 'clipboard' },
  },
  {
    id: 'default-emr',
    type: 'link',
    title: 'Code EMR',
    subtitle: 'Akses cepat sistem & kode EMR IGD',
    url: 'https://script.google.com/a/gmail.com/macros/s/AKfycbxevHe8z1tb72US7tcLIbPpf2ib6Ke53bC0HbnThcnqBzS8MMu0PSEhrqp3MfwMbWgH/exec',
    accent: 'rose',
    icon: { type: 'local', value: 'heart-pulse', fallback: 'heart-pulse' },
  },
  {
    id: 'default-formulir',
    type: 'link',
    title: 'Formulir IGD',
    subtitle: 'Kumpulan dokumen & formulir Google Drive',
    url: 'https://drive.google.com/drive/folders/1hs8iC7wVXYAfvNjEFH0TCeRBzoAG-Tfz',
    accent: 'amber',
    icon: { type: 'local', value: 'folder', fallback: 'folder' },
  },
];

/**
 * Bangun URL Web App yang aman dari bug redirect multi-akun Google (/macros/u/3/s/...)
 */
function buildSafePortalUrl_(rawUrl) {
  const base = sanitizeUrl_(rawUrl);
  if (!base) return '';

  let ownerDomain = 'gmail.com';
  try {
    const email = Session.getEffectiveUser().getEmail() || '';
    const atIdx = email.indexOf('@');
    if (atIdx !== -1) {
      const dom = email.slice(atIdx + 1).trim().toLowerCase();
      if (dom) ownerDomain = dom;
    }
  } catch (e) {}

  const m = base.match(/^https:\/\/script\.google\.com\/(?:a\/(?:macros\/[^/]+\/|[^/]+\/))?macros\/(?:u\/\d+\/)?s\/([^/?#]+)(\/exec(?:[?#].*)?)$/i);
  if (!m) return base;

  if (ownerDomain === 'gmail.com') {
    return 'https://script.google.com/a/gmail.com/macros/s/' + m[1] + m[2];
  }
  return 'https://script.google.com/a/macros/' + ownerDomain + '/s/' + m[1] + m[2];
}

/**
 * Render halaman utama Web App dengan data awal tertanam
 */
function doGet() {
  const tpl = HtmlService.createTemplateFromFile('index');
  let webAppUrl = '';
  try { webAppUrl = ScriptApp.getService().getUrl() || ''; } catch (e) {}
  const cleanWebAppUrl = sanitizeUrl_(webAppUrl);
  const safeWebAppUrl = buildSafePortalUrl_(cleanWebAppUrl);

  const initialData = getPortalData();
  tpl.bootstrapJson = JSON.stringify({
    webAppUrl: cleanWebAppUrl,
    safeWebAppUrl: safeWebAppUrl || cleanWebAppUrl,
    initialData: initialData.ok ? initialData : {
      ok: true,
      links: DEFAULT_LINKS,
      appearance: DEFAULT_APPEARANCE,
      customBg: '',
      updatedAt: new Date().toISOString(),
    },
  }).replace(/<\//g, '<\\/');

  return tpl.evaluate()
    .setTitle('Portal Digital IGD • Akses Cepat Operasional')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1.0')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

/**
 * Jalur cadangan HTTP POST saat google.script.run terhambat cookie/multi-login browser
 */
function doPost(e) {
  let res;
  try {
    const body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    const args = Array.isArray(body.args) ? body.args : [];
    const actions = {
      getPortalData: () => getPortalData(),
      verifyAdminPin: () => verifyAdminPin(args[0]),
      savePortalLinks: () => savePortalLinks(args[0], args[1]),
      saveGlobalAppearance: () => saveGlobalAppearance(args[0], args[1], args[2]),
      changeAdminPin: () => changeAdminPin(args[0], args[1]),
      resetPortalToDefault: () => resetPortalToDefault(args[0]),
    };
    res = actions[body.action]
      ? actions[body.action]()
      : { ok: false, message: 'Aksi tidak dikenali.' };
  } catch (err) {
    res = { ok: false, message: 'Kesalahan server: ' + err.message };
  }

  return ContentService
    .createTextOutput(JSON.stringify(res))
    .setMimeType(ContentService.MimeType.JSON);
}

/**
 * Ambil seluruh data portal (Links & Folder, Appearance, Custom Background)
 */
function getPortalData() {
  try {
    const props = PropertiesService.getScriptProperties();
    const cache = CacheService.getScriptCache();
    const allProps = props.getProperties();

    let core = null;
    try {
      const cached = cache.get(CACHE_CORE);
      if (cached) core = JSON.parse(cached);
    } catch (e) {}

    if (!core) {
      const rawLinks = readChunks_(allProps, KEYS.LINKS);
      let links = DEFAULT_LINKS;
      if (rawLinks !== null) {
        try {
          const parsed = JSON.parse(rawLinks);
          if (Array.isArray(parsed)) links = sanitizeItems_(parsed, 0);
        } catch (e) {}
      }

      let appearance = Object.assign({}, DEFAULT_APPEARANCE);
      if (allProps[KEYS.APPEARANCE]) {
        try { appearance = sanitizeAppearance_(JSON.parse(allProps[KEYS.APPEARANCE])); } catch (e) {}
      }

      core = {
        links: links,
        appearance: appearance,
        updatedAt: allProps[KEYS.UPDATED_AT] || new Date().toISOString(),
      };

      try {
        const serialized = JSON.stringify(core);
        if (serialized.length < 95000) cache.put(CACHE_CORE, serialized, CACHE_TTL);
      } catch (e) {}
    }

    return {
      ok: true,
      links: core.links,
      appearance: core.appearance,
      customBg: readChunks_(allProps, KEYS.CUSTOM_BG) || '',
      updatedAt: core.updatedAt,
    };
  } catch (err) {
    return { ok: false, message: 'Gagal membaca data server: ' + err.message };
  }
}

/**
 * Verifikasi PIN Admin
 */
function verifyAdminPin(pin) {
  try {
    const valid = isPinValid_(pin);
    return {
      ok: valid,
      message: valid ? 'Akses Admin dibuka' : 'PIN Admin salah. Silakan coba lagi.',
    };
  } catch (err) {
    return { ok: false, message: 'Gagal memeriksa PIN: ' + err.message };
  }
}

/**
 * Simpan daftar tautan & folder secara global
 */
function savePortalLinks(pin, payload) {
  if (!isPinValid_(pin)) {
    return { ok: false, message: 'PIN Admin tidak valid atau sesi kedaluwarsa.' };
  }

  let list = payload;
  if (typeof payload === 'string') {
    try { list = JSON.parse(payload); } catch (e) { return { ok: false, message: 'Format data tautan rusak.' }; }
  }
  if (!Array.isArray(list)) {
    return { ok: false, message: 'Format daftar tautan tidak valid.' };
  }

  const cleaned = sanitizeItems_(list, 0);

  if (list.length > 0 && cleaned.length === 0) {
    return { ok: false, message: 'Judul atau URL tautan tidak valid.' };
  }

  return withLock_((props) => {
    const updatedAt = new Date().toISOString();
    writeChunks_(props, KEYS.LINKS, JSON.stringify(cleaned));
    props.setProperty(KEYS.UPDATED_AT, updatedAt);
    clearCoreCache_();
    return { ok: true, links: cleaned, updatedAt: updatedAt };
  });
}

/**
 * Simpan pengaturan tampilan kaca & gambar background global
 */
function saveGlobalAppearance(pin, appearancePayload, customBg) {
  if (!isPinValid_(pin)) {
    return { ok: false, message: 'PIN Admin tidak valid.' };
  }

  let parsedApp = appearancePayload;
  if (typeof appearancePayload === 'string') {
    try { parsedApp = JSON.parse(appearancePayload); } catch (e) { parsedApp = DEFAULT_APPEARANCE; }
  }

  const cleanApp = sanitizeAppearance_(parsedApp);
  const hasBg = typeof customBg === 'string';
  if (hasBg && customBg.length > MAX_BG_LEN) {
    return { ok: false, message: 'Ukuran gambar background terlalu besar untuk sinkronisasi global.' };
  }

  return withLock_((props) => {
    const updatedAt = new Date().toISOString();
    props.setProperty(KEYS.APPEARANCE, JSON.stringify(cleanApp));
    if (hasBg) {
      if (customBg === '') deleteChunks_(props, KEYS.CUSTOM_BG);
      else writeChunks_(props, KEYS.CUSTOM_BG, customBg);
    }
    props.setProperty(KEYS.UPDATED_AT, updatedAt);
    clearCoreCache_();
    return { ok: true, appearance: cleanApp, updatedAt: updatedAt };
  });
}

/**
 * Ubah PIN Admin (wajib cocok dengan PIN saat ini)
 */
function changeAdminPin(oldPin, newPin) {
  if (!isPinValid_(oldPin)) {
    return { ok: false, message: 'PIN Admin saat ini salah.' };
  }

  const nextPin = String(newPin == null ? '' : newPin).trim();
  if (nextPin.length < 4 || nextPin.length > 16) {
    return { ok: false, message: 'PIN baru harus 4 sampai 16 karakter.' };
  }
  if (nextPin === getAdminPin_()) {
    return { ok: false, message: 'PIN baru tidak boleh sama dengan PIN saat ini.' };
  }

  return withLock_((props) => {
    props.setProperty(KEYS.ADMIN_PIN, nextPin);
    try { CacheService.getScriptCache().put(CACHE_PIN, nextPin, CACHE_TTL); } catch (e) {}
    return { ok: true, message: 'PIN Admin berhasil diperbarui!' };
  });
}

/**
 * Kembalikan daftar tautan ke 4 tautan bawaan IGD
 */
function resetPortalToDefault(pin) {
  return savePortalLinks(pin, DEFAULT_LINKS);
}

/* ============================================================================
 * HELPER INTERNAL
 * ============================================================================ */

function sanitizeItems_(list, depth) {
  if (!Array.isArray(list) || depth > MAX_FOLDER_DEPTH) return [];
  const cleaned = [];

  list.forEach((item, idx) => {
    if (!item || typeof item !== 'object') return;
    const title = String(item.title || '').trim().slice(0, 120);
    if (!title) return;

    const ic = item.icon && typeof item.icon === 'object' ? item.icon : {};
    const isFolder = item.type === 'folder';

    const allowedIconTypes = ['local', 'iconify', 'favicon', 'url', 'emoji'];
    const rawIconType = allowedIconTypes.indexOf(ic.type) !== -1 ? ic.type : 'local';
    let cleanIconValue = String(ic.value || (isFolder ? 'folder' : 'link')).trim();

    if (rawIconType === 'url' || rawIconType === 'favicon') {
      cleanIconValue = sanitizeUrl_(cleanIconValue).slice(0, 500);
    } else if (rawIconType === 'emoji') {
      cleanIconValue = cleanIconValue.slice(0, 16);
    } else {
      cleanIconValue = cleanIconValue.slice(0, 300);
    }

    const finalIconType = cleanIconValue ? rawIconType : 'local';
    const cleanIcon = {
      type: finalIconType,
      value: cleanIconValue || (isFolder ? 'folder' : 'link'),
      fallback: String(ic.fallback || (isFolder ? 'folder' : 'link')).slice(0, 40),
    };

    if (isFolder) {
      if (depth >= MAX_FOLDER_DEPTH) return;
      cleaned.push({
        id: String(item.id || ('folder-' + Date.now() + '-' + depth + '-' + idx)).slice(0, 64),
        type: 'folder',
        title: title,
        subtitle: String(item.subtitle || '').trim().slice(0, 160),
        accent: String(item.accent || 'amber').slice(0, 24),
        icon: cleanIcon,
        items: sanitizeItems_(Array.isArray(item.items) ? item.items : [], depth + 1),
      });
      return;
    }

    const url = sanitizeUrl_(item.url);
    if (!url) return;

    cleaned.push({
      id: String(item.id || ('link-' + Date.now() + '-' + depth + '-' + idx)).slice(0, 64),
      type: 'link',
      title: title,
      subtitle: String(item.subtitle || '').trim().slice(0, 160),
      url: url,
      accent: String(item.accent || 'teal').slice(0, 24),
      icon: cleanIcon,
    });
  });

  return cleaned;
}

function withLock_(fn) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) {
    return { ok: false, message: 'Server sedang sibuk. Silakan coba beberapa detik lagi.' };
  }
  try {
    return fn(PropertiesService.getScriptProperties());
  } catch (err) {
    return { ok: false, message: 'Gagal memproses di server: ' + err.message };
  } finally {
    lock.releaseLock();
  }
}

function getAdminPin_() {
  const cache = CacheService.getScriptCache();
  try {
    const cached = cache.get(CACHE_PIN);
    if (cached) return String(cached).trim();
  } catch (e) {}

  const saved = PropertiesService.getScriptProperties().getProperty(KEYS.ADMIN_PIN);
  const pin = saved ? String(saved).trim() : DEFAULT_PIN;
  try { cache.put(CACHE_PIN, pin, CACHE_TTL); } catch (e) {}
  return pin;
}

function isPinValid_(pin) {
  return String(pin == null ? '' : pin).trim() === getAdminPin_();
}

function clearCoreCache_() {
  try { CacheService.getScriptCache().remove(CACHE_CORE); } catch (e) {}
}

/**
 * Normalisasi URL & cegah bug multi-login Google (/macros/u/3/s/ & /drive/u/3/)
 */
function sanitizeUrl_(raw) {
  let s = String(raw || '').trim();
  if (!s) return '';
  const low = s.toLowerCase();
  if (low.startsWith('javascript:') || low.startsWith('data:') || low.startsWith('vbscript:')) return '';
  if (!/^(https?:|mailto:|tel:)/i.test(s)) s = 'https://' + s;

  // 1. Hapus segmen sesi multi-akun Google (/u/0/, /u/1/, /u/3/, dst.) pada Drive & Docs
  s = s.replace(/^(https:\/\/(?:drive|docs)\.google\.com\/(?:drive|spreadsheets|document|presentation|forms))\/u\/\d+\//i, '$1/');

  // 2. Normalisasi Google Apps Script Web App agar tidak gagal saat dibuka di HP multi-akun Gmail
  const gasCustomDomain = s.match(/^https:\/\/script\.google\.com\/a\/macros\/([^/]+)\/s\/([^/?#]+)(\/(?:exec|dev)(?:[?#].*)?)$/i);
  if (gasCustomDomain) {
    return 'https://script.google.com/a/macros/' + gasCustomDomain[1] + '/s/' + gasCustomDomain[2] + gasCustomDomain[3];
  }
  const gasMatch = s.match(/^https:\/\/script\.google\.com\/(?:a\/gmail\.com\/)?macros\/(?:u\/\d+\/)?s\/([^/?#]+)(\/(?:exec|dev)(?:[?#].*)?)$/i);
  if (gasMatch) {
    return 'https://script.google.com/a/gmail.com/macros/s/' + gasMatch[1] + gasMatch[2];
  }

  return s;
}

function sanitizeAppearance_(obj) {
  const src = obj && typeof obj === 'object' ? obj : {};
  const clamp = (v, min, max, fb) => (isNaN(v) ? fb : Math.min(max, Math.max(min, Math.round(v))));
  return {
    theme: src.theme === 'light' ? 'light' : 'dark',
    cardOpacity: clamp(Number(src.cardOpacity), 10, 95, DEFAULT_APPEARANCE.cardOpacity),
    panelOpacity: clamp(Number(src.panelOpacity), 0, 85, DEFAULT_APPEARANCE.panelOpacity),
    glassBlur: clamp(Number(src.glassBlur), 0, 20, DEFAULT_APPEARANCE.glassBlur),
  };
}

function readChunks_(allProps, key) {
  const countStr = allProps[key + '_COUNT'];
  if (!countStr) return null;
  const total = parseInt(countStr, 10);
  if (isNaN(total) || total < 0) return null;
  if (total === 0) return '[]';

  const parts = [];
  for (let i = 0; i < total; i++) {
    if (allProps[key + '_' + i] == null) return null;
    parts.push(allProps[key + '_' + i]);
  }
  return parts.join('');
}

function writeChunks_(props, key, value) {
  const oldTotal = parseInt(props.getProperty(key + '_COUNT'), 10) || 0;
  if (!value) {
    deleteChunks_(props, key);
    return;
  }
  const total = Math.ceil(value.length / CHUNK_SIZE);
  const batch = { [key + '_COUNT']: String(total) };
  for (let i = 0; i < total; i++) {
    batch[key + '_' + i] = value.substring(i * CHUNK_SIZE, (i + 1) * CHUNK_SIZE);
  }
  props.setProperties(batch, false);
  for (let i = total; i < oldTotal; i++) {
    props.deleteProperty(key + '_' + i);
  }
}

function deleteChunks_(props, key) {
  const total = parseInt(props.getProperty(key + '_COUNT'), 10) || 0;
  for (let i = 0; i < total; i++) props.deleteProperty(key + '_' + i);
  props.deleteProperty(key + '_COUNT');
}
