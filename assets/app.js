/* ==========================================================================
   RustyTube 下载页脚本
   - 从腾讯云 COS 匿名列举安装包（或读取 releases.json 清单）
   - 按平台 / 架构 / 安装格式归组，只展示最新版本
   - 自动识别当前系统，标记推荐版本
   无任何第三方依赖。
   ========================================================================== */

(function () {
  'use strict';

  var CFG = Object.assign(
    {
      cosBase: '',
      cosPrefix: '',
      manifestUrl: '',
      fallbackFiles: [],
      githubRepo: '',
      version: '',
      releaseDate: '',
      changelog: []
    },
    window.RUSTYTUBE_CONFIG || {}
  );

  var PLATFORMS = {
    windows: { label: 'Windows', order: 0 },
    macos: { label: 'macOS', order: 1 },
    linux: { label: 'Linux', order: 2 }
  };

  var PLATFORM_LIST = ['windows', 'macos', 'linux'];

  /* 安装包格式：label 用于卡片角标，name 用于标题 */
  var FORMATS = {
    dmg: { label: 'DMG', name: '磁盘映像' },
    pkg: { label: 'PKG', name: '安装包' },
    exe: { label: 'EXE', name: '安装程序' },
    msi: { label: 'MSI', name: 'MSI 安装包' },
    appimage: { label: 'APP', name: 'AppImage' },
    deb: { label: 'DEB', name: 'Debian 安装包' },
    rpm: { label: 'RPM', name: 'RPM 安装包' },
    'tar.gz': { label: 'TGZ', name: '压缩包' },
    'tar.xz': { label: 'TXZ', name: '压缩包' },
    zip: { label: 'ZIP', name: '压缩包' },
    '7z': { label: '7Z', name: '压缩包' }
  };

  /* 每个平台优先推荐的安装格式 */
  var FORMAT_PRIORITY = {
    windows: ['exe', 'msi', 'zip', '7z'],
    macos: ['dmg', 'pkg', 'zip', 'tar.gz'],
    linux: ['appimage', 'deb', 'rpm', 'tar.gz', 'tar.xz', 'zip']
  };

  var ARCH_ORDER = {
    aarch64: 0,
    universal: 1,
    x64: 2,
    x86: 3,
    armv7: 4,
    unknown: 5
  };

  /* 列表排序用的架构顺序：最主流的架构放在前面 */
  var ARCH_RANK = {
    macos: ['aarch64', 'universal', 'x64', 'x86', 'armv7', 'unknown'],
    windows: ['x64', 'aarch64', 'universal', 'x86', 'armv7', 'unknown'],
    linux: ['x64', 'aarch64', 'universal', 'armv7', 'x86', 'unknown']
  };

  var CACHE_TTL = 60 * 1000;
  var SOURCE_KEY = CFG.manifestUrl || CFG.cosBase || 'auto';
  var CACHE_KEY = 'rustytube:downloads:v1:' + SOURCE_KEY;

  var SOURCE_LABELS = {
    cos: '腾讯云 COS 直连',
    manifest: '发布清单',
    fallback: '内置清单'
  };

  var ICONS = {
    download:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M5 21h14"/></svg>',
    cloud:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17.5 19H7a5 5 0 0 1-.9-9.9A7 7 0 0 1 19.6 11 4 4 0 0 1 17.5 19Z"/></svg>',
    alert:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z"/><path d="M12 9v4"/><path d="M12 17h.01"/></svg>',
    inbox:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 12h-6l-2 3h-4l-2-3H2"/><path d="M5.5 5.1 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.5-6.9A2 2 0 0 0 16.7 4H7.3a2 2 0 0 0-1.8 1.1Z"/></svg>',
    terminal:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="m7 9 3 3-3 3M13 15h4"/></svg>'
  };

  var state = {
    files: [],
    os: null,
    detectedOs: null,
    arch: null,
    archResolved: false,
    rec: null,
    loading: true,
    error: null,
    source: '',
    fromCache: false,
    reqId: 0
  };

  var recToken = 0;

  /* ==========================================================================
     工具函数
     ========================================================================== */

  function $(selector, root) {
    return (root || document).querySelector(selector);
  }

  function $$(selector, root) {
    return Array.prototype.slice.call((root || document).querySelectorAll(selector));
  }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function pad2(n) {
    return n < 10 ? '0' + n : String(n);
  }

  function isoDate(value) {
    if (!value) return '';
    if (typeof value === 'number') return isoDateFromTs(value);
    var raw = String(value);
    var match = raw.match(/^(\d{4}-\d{2}-\d{2})/);
    if (match) return match[1];
    var date = new Date(raw);
    if (isNaN(date.getTime())) return '';
    return date.getFullYear() + '-' + pad2(date.getMonth() + 1) + '-' + pad2(date.getDate());
  }

  function isoDateFromTs(ts) {
    if (!ts) return '';
    var date = new Date(ts);
    if (isNaN(date.getTime())) return '';
    return (
      date.getUTCFullYear() +
      '-' +
      pad2(date.getUTCMonth() + 1) +
      '-' +
      pad2(date.getUTCDate())
    );
  }

  function timeOf(value) {
    if (value === undefined || value === null || value === '') return 0;
    if (typeof value === 'number') return value;
    var ts = Date.parse(value);
    return isNaN(ts) ? 0 : ts;
  }

  function formatSize(bytes) {
    var value = Number(bytes);
    if (!isFinite(value) || value <= 0) return '';
    var units = ['B', 'KB', 'MB', 'GB'];
    var index = 0;
    while (value >= 1024 && index < units.length - 1) {
      value /= 1024;
      index += 1;
    }
    var digits = index === 0 || value >= 10 ? 0 : 1;
    return value.toFixed(digits) + ' ' + units[index];
  }

  function versionOf(name) {
    var match = String(name).match(/(\d+\.\d+\.\d+)/);
    return match ? match[1] : '';
  }

  function versionParts(version) {
    var match = String(version || '').match(/(\d+)\.(\d+)\.(\d+)/);
    if (!match) return null;
    return [Number(match[1]), Number(match[2]), Number(match[3])];
  }

  function compareVersion(a, b) {
    var va = versionParts(a);
    var vb = versionParts(b);
    if (!va && !vb) return 0;
    if (!va) return -1;
    if (!vb) return 1;
    for (var i = 0; i < 3; i += 1) {
      if (va[i] !== vb[i]) return va[i] - vb[i];
    }
    return 0;
  }

  function formatOf(name) {
    var lower = String(name).toLowerCase();
    var extensions = ['tar.gz', 'tar.xz', 'appimage', 'dmg', 'pkg', 'exe', 'msi', 'deb', 'rpm', 'zip', '7z'];
    for (var i = 0; i < extensions.length; i += 1) {
      if (lower.slice(-(extensions[i].length + 1)) === '.' + extensions[i]) {
        return extensions[i];
      }
    }
    return '';
  }

  function platformOf(name, format) {
    if (format === 'dmg' || format === 'pkg') return 'macos';
    if (format === 'exe' || format === 'msi') return 'windows';
    if (format === 'appimage' || format === 'deb' || format === 'rpm') return 'linux';
    if (format === 'zip' || format === '7z' || format === 'tar.gz' || format === 'tar.xz') {
      var lower = String(name).toLowerCase();
      if (/(mac|darwin|osx|apple)/.test(lower)) return 'macos';
      if (/(windows|win64|win32|win-|win_)/.test(lower)) return 'windows';
      if (/(linux|ubuntu|debian|fedora|centos|amd64|x86_64)/.test(lower)) return 'linux';
    }
    return '';
  }

  function archOf(name) {
    var lower = String(name).toLowerCase();
    if (/universal/.test(lower)) return 'universal';
    if (/(aarch64|arm64|apple[-_]?silicon)/.test(lower)) return 'aarch64';
    if (/(x86_64|amd64|x64|win64|intel)/.test(lower)) return 'x64';
    if (/(i386|i686|ia32|x86|win32|32bit)/.test(lower)) return 'x86';
    if (/(armv7|armhf|arm32)/.test(lower)) return 'armv7';
    return 'unknown';
  }

  function archLabel(platform, arch) {
    if (arch === 'universal') {
      return platform === 'macos' ? 'Universal（Intel + Apple Silicon）' : '通用';
    }
    if (arch === 'aarch64') {
      return platform === 'macos' ? 'Apple Silicon' : 'ARM64';
    }
    if (arch === 'x64') {
      if (platform === 'macos') return 'Intel 芯片';
      if (platform === 'linux') return '64 位（x86_64）';
      return '64 位';
    }
    if (arch === 'x86') return '32 位';
    if (arch === 'armv7') return 'ARMv7';
    return '';
  }

  function safeUrl(value) {
    if (!value) return '';
    try {
      var url = new URL(String(value), window.location.href);
      if (url.protocol === 'http:' || url.protocol === 'https:') return url.href;
    } catch (error) {
      /* 忽略非法 URL */
    }
    return '';
  }

  function fetchWithTimeout(url, options, timeout) {
    var controller = new AbortController();
    var timer = window.setTimeout(function () { controller.abort(); }, timeout || 8000);
    var init = Object.assign({}, options || {}, { signal: controller.signal });
    return window.fetch(url, init).finally(function () {
      window.clearTimeout(timer);
    });
  }

  function sameFile(a, b) {
    return !!a && !!b && a.name === b.name && a.url === b.url;
  }

  function isLocalPreview() {
    var host = window.location.hostname;
    return host === '' || host === 'localhost' || host === '127.0.0.1' || host === '::1';
  }

  function latestTs(files) {
    return files.reduce(function (max, file) {
      return Math.max(max, file.ts || 0);
    }, 0);
  }

  /* ==========================================================================
     数据解析
     ========================================================================== */

  function normalizeItem(raw, fallbackVersion) {
    if (!raw) return null;

    var rawName = String(raw.name || raw.key || '');
    var name = rawName.split('/').pop();
    if (!name || name.charAt(0) === '.') return null;

    var format = formatOf(name);
    if (!format || !FORMATS[format]) return null;

    var platform =
      Object.prototype.hasOwnProperty.call(PLATFORMS, raw.platform) && raw.platform
        ? raw.platform
        : platformOf(name, format);
    if (!platform) return null;

    var arch =
      raw.arch && Object.prototype.hasOwnProperty.call(ARCH_ORDER, raw.arch)
        ? raw.arch
        : archOf(name);
    var url = safeUrl(raw.url);
    if (!url) return null;

    var dateValue = raw.date || raw.lastModified || raw.mtime || '';
    return {
      name: name,
      url: url,
      format: format,
      platform: platform,
      arch: arch,
      size: Number(raw.size) || 0,
      date: isoDate(dateValue),
      ts: Number(raw.ts) || timeOf(dateValue),
      version: String(raw.version || versionOf(name) || fallbackVersion || '')
    };
  }

  function compareRelease(a, b) {
    var version = compareVersion(a.version, b.version);
    if (version) return version;
    if (a.ts !== b.ts) return a.ts - b.ts;
    return a.name.localeCompare(b.name);
  }

  function formatRank(item) {
    var priority = FORMAT_PRIORITY[item.platform] || [];
    var index = priority.indexOf(item.format);
    return index < 0 ? 99 : index;
  }

  function archRank(item) {
    var order = ARCH_RANK[item.platform] || [];
    var index = order.indexOf(item.arch);
    return index < 0 ? 99 : index;
  }

  function itemSort(a, b) {
    var platform = PLATFORMS[a.platform].order - PLATFORMS[b.platform].order;
    if (platform) return platform;

    var arch = archRank(a) - archRank(b);
    if (arch) return arch;

    var format = formatRank(a) - formatRank(b);
    if (format) return format;

    var version = compareVersion(b.version, a.version);
    if (version) return version;

    if (a.ts !== b.ts) return b.ts - a.ts;
    return a.name.localeCompare(b.name);
  }

  /* 同一平台 + 架构 + 安装格式只保留最新版本 */
  function selectLatest(items) {
    var map = new Map();
    items.forEach(function (item) {
      var key = item.platform + '|' + item.arch + '|' + item.format;
      var current = map.get(key);
      if (!current || compareRelease(item, current) > 0) map.set(key, item);
    });
    return Array.from(map.values());
  }

  function parseCosXml(text) {
    var doc = new DOMParser().parseFromString(text, 'application/xml');
    if (doc.getElementsByTagName('parsererror').length) {
      throw new Error('COS 返回内容不是合法 XML');
    }
    return doc;
  }

  function textOf(node, localName) {
    var found = node.getElementsByTagNameNS('*', localName)[0];
    return found ? String(found.textContent || '').trim() : '';
  }

  function joinCosKey(base, key) {
    return (
      base.replace(/\/+$/, '') +
      '/' +
      key
        .split('/')
        .map(function (part) {
          return encodeURIComponent(part);
        })
        .join('/')
    );
  }

  /* ==========================================================================
     下载源
     ========================================================================== */

  function resolveCosBase() {
    var configured = String(CFG.cosBase || '').trim().replace(/\/+$/, '');
    if (configured) return configured;

    var host = window.location.hostname || '';
    if (/(^|\.)cos\.[a-z0-9-]+\.myqcloud\.com$/i.test(host)) {
      return window.location.origin;
    }
    return '';
  }

  async function fetchManifest(url) {
    var response = await fetchWithTimeout(url);
    if (!response.ok) throw new Error('清单 HTTP ' + response.status);

    var data = await response.json();
    var list = Array.isArray(data)
      ? data
      : data && Array.isArray(data.files)
        ? data.files
        : [];
    var fallbackVersion =
      data && !Array.isArray(data) && data.version ? String(data.version) : '';
    var base = new URL(url, window.location.href);

    return list
      .map(function (file) {
        return normalizeItem(
          Object.assign({}, file, {
            url: file && file.url ? new URL(file.url, base).href : ''
          }),
          fallbackVersion
        );
      })
      .filter(Boolean);
  }

  async function fetchCos(base) {
    var prefix = String(CFG.cosPrefix || '');
    var items = [];
    var marker = '';

    for (var page = 0; page < 5; page += 1) {
      var params = new URLSearchParams({ 'max-keys': '1000' });
      if (prefix) params.set('prefix', prefix);
      if (marker) params.set('marker', marker);

      var response = await fetchWithTimeout(base + '/?' + params.toString(), {
        mode: 'cors'
      });
      if (!response.ok) throw new Error('COS HTTP ' + response.status);

      var doc = parseCosXml(await response.text());
      var contents = Array.prototype.slice.call(
        doc.getElementsByTagNameNS('*', 'Contents')
      );
      if (!contents.length) break;

      contents.forEach(function (node) {
        var key = textOf(node, 'Key');
        if (!key || key.slice(-1) === '/') return;

        var name = key.split('/').pop();
        var format = formatOf(name);
        if (!name || name.charAt(0) === '.' || !format) return;

        var lastModified = textOf(node, 'LastModified');
        var item = normalizeItem({
          name: name,
          url: joinCosKey(base, key),
          size: Number(textOf(node, 'Size')) || 0,
          date: lastModified,
          ts: timeOf(lastModified),
          /* 版本号也可能只出现在目录名里，如 1.0.0/rustytube_aarch64.dmg */
          version: versionOf(key) || versionOf(name)
        });
        if (item) items.push(item);
      });

      var root = doc.documentElement;
      var truncated = /^true$/i.test(textOf(root, 'IsTruncated'));
      var lastKey = contents.length ? textOf(contents[contents.length - 1], 'Key') : '';
      var nextMarker = textOf(root, 'NextMarker') || lastKey;
      if (!truncated || !nextMarker || nextMarker === marker) break;
      marker = nextMarker;
    }

    return items;
  }

  function readCache() {
    try {
      var raw = window.sessionStorage.getItem(CACHE_KEY);
      if (!raw) return null;
      var data = JSON.parse(raw);
      if (!data || !Array.isArray(data.files)) return null;
      return data;
    } catch (error) {
      return null;
    }
  }

  function writeCache(files, source) {
    try {
      window.sessionStorage.setItem(
        CACHE_KEY,
        JSON.stringify({ ts: Date.now(), files: files, source: source })
      );
    } catch (error) {
      /* 隐私模式或存储已满时忽略 */
    }
  }

  function firstPlatformWithFiles() {
    for (var i = 0; i < PLATFORM_LIST.length; i += 1) {
      var platform = PLATFORM_LIST[i];
      if (state.files.some(function (file) { return file.platform === platform; })) {
        return platform;
      }
    }
    return '';
  }

  function fallbackItems() {
    var list = Array.isArray(CFG.fallbackFiles) ? CFG.fallbackFiles : [];
    return list
      .map(function (file) { return normalizeItem(file, CFG.version); })
      .filter(Boolean);
  }

  function applyFiles(files, source, fromCache) {
    state.files = files;
    state.source = source || '';
    state.fromCache = !!fromCache;
    state.error = null;
    if (!state.detectedOs) {
      var first = firstPlatformWithFiles();
      if (first) state.os = first;
    }
    if (!state.os) state.os = firstPlatformWithFiles() || 'windows';
  }

  async function load(force) {
    var reqId = ++state.reqId;
    state.loading = true;
    state.error = null;
    state.fromCache = false;
    state.rec = null;
    renderAll();

    var cached = readCache();
    if (!force && cached && Date.now() - cached.ts < CACHE_TTL && cached.files.length) {
      applyFiles(cached.files, cached.source);
      state.loading = false;
      await prepareRecommendation();
      if (reqId === state.reqId) renderAll();
      return;
    }

    /* file:// 预览没有 HTTP 服务，fetch 本地 JSON 和 COS 都会被拦截，直接用内置清单 */
    if (window.location.protocol === 'file:') {
      var localFiles = fallbackItems();
      if (localFiles.length) {
        applyFiles(selectLatest(localFiles).sort(itemSort), 'fallback');
        state.loading = false;
        await prepareRecommendation();
        if (reqId === state.reqId) renderAll();
        return;
      }
    }

    var sources = [];
    var cosBase = resolveCosBase();
    /* 优先实时列举 COS；CORS 不可用或列举失败时回退到同源清单 */
    if (cosBase) sources.push('cos');
    if (CFG.manifestUrl) sources.push('manifest');

    var files = [];
    var source = '';
    var gotResponse = false;
    var lastError = null;

    for (var i = 0; i < sources.length; i += 1) {
      var kind = sources[i];
      try {
        var fetched =
          kind === 'manifest' ? await fetchManifest(CFG.manifestUrl) : await fetchCos(cosBase);
        gotResponse = true;
        source = kind;
        if (fetched.length) {
          files = fetched;
          break;
        }
      } catch (error) {
        window.console.warn(
          '[RustyTube] 获取下载列表失败（' +
            kind +
            ' ' +
            (kind === 'manifest' ? CFG.manifestUrl : cosBase) +
            '）：',
          error
        );
        lastError = error;
      }
    }

    if (reqId !== state.reqId) return;

    if (files.length) {
      files = selectLatest(files).sort(itemSort);
      writeCache(files, source);
      applyFiles(files, source);
    } else if (gotResponse) {
      applyFiles([], source);
    } else if (cached && cached.files.length) {
      applyFiles(cached.files, cached.source, true);
    } else {
      var localFallback = selectLatest(fallbackItems()).sort(itemSort);
      if (localFallback.length) {
        applyFiles(localFallback, 'fallback');
      } else {
        state.files = [];
        state.rec = null;
        state.source = '';
        state.error = lastError || new Error('未配置下载源');
      }
    }

    state.loading = false;
    await prepareRecommendation();
    if (reqId === state.reqId) renderAll();
  }

  /* ==========================================================================
     系统识别与推荐
     ========================================================================== */

  function detectOs() {
    var platform = String(
      (navigator.userAgentData && navigator.userAgentData.platform) ||
        navigator.platform ||
        ''
    ).toLowerCase();

    if (platform.indexOf('mac') !== -1) return 'macos';
    if (platform.indexOf('win') !== -1) return 'windows';
    if (
      platform.indexOf('linux') !== -1 ||
      platform.indexOf('x11') !== -1 ||
      platform.indexOf('chrome os') !== -1
    ) {
      return 'linux';
    }

    var ua = navigator.userAgent.toLowerCase();
    if (ua.indexOf('mac os') !== -1) return 'macos';
    if (ua.indexOf('windows') !== -1) return 'windows';
    if (ua.indexOf('linux') !== -1) return 'linux';
    return '';
  }

  async function detectArch() {
    var uaData = navigator.userAgentData;
    if (uaData && typeof uaData.getHighEntropyValues === 'function') {
      try {
        var values = await uaData.getHighEntropyValues(['architecture', 'bitness']);
        var arch = String(values.architecture || '').toLowerCase();
        if (arch === 'arm') return 'aarch64';
        if (arch === 'x86') return values.bitness === '32' ? 'x86' : 'x64';
      } catch (error) {
        /* 部分浏览器会拒绝该请求，按未知架构处理 */
      }
    }
    return '';
  }

  async function prepareRecommendation() {
    var token = ++recToken;
    var os = state.os;
    var pool = state.files.filter(function (file) {
      return file.platform === os;
    });

    if (!pool.length) {
      if (token === recToken) state.rec = null;
      return;
    }

    if (!state.archResolved) {
      state.arch = await detectArch();
      state.archResolved = true;
    }
    if (token !== recToken) return;

    var arch = state.arch;
    var archSet = new Set(pool.map(function (file) { return file.arch; }));
    var sameHost = !state.detectedOs || os === state.detectedOs;
    var candidates = pool;

    if (sameHost && arch) {
      /* 当前系统：必须匹配架构或 universal，避免推荐不兼容的包 */
      var exact = pool.filter(function (file) {
        return file.arch === arch || file.arch === 'universal';
      });
      if (!exact.length) {
        state.rec = null;
        return;
      }
      candidates = exact;
    } else if (archSet.size === 1) {
      /* 浏览其他平台，或浏览器不提供架构信息：只在架构唯一时推荐 */
      candidates = pool;
    } else if (archSet.has('universal')) {
      candidates = pool.filter(function (file) { return file.arch === 'universal'; });
    } else {
      /* 多个互不兼容的架构：不猜测，交给用户选择 */
      state.rec = null;
      return;
    }

    var priority = FORMAT_PRIORITY[os] || [];
    candidates = candidates.slice().sort(function (a, b) {
      var ia = priority.indexOf(a.format);
      var ib = priority.indexOf(b.format);
      return (
        (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) ||
        compareRelease(b, a) ||
        a.name.localeCompare(b.name)
      );
    });

    if (token === recToken) {
      state.rec = candidates[0] || null;
    }
  }

  /* ==========================================================================
     渲染
     ========================================================================== */

  function renderAll() {
    renderMeta();
    renderTabs();
    renderPanel();
    updateCtas();
    updateVersionText();
  }

  function renderMeta() {
    var summary = $('#download-summary');
    var source = $('#download-source');
    if (!summary || !source) return;

    summary.replaceChildren();
    source.hidden = true;

    if (state.loading) {
      var spinner = el('span', 'spinner');
      spinner.setAttribute('aria-hidden', 'true');
      summary.appendChild(spinner);
      summary.appendChild(document.createTextNode('正在获取安装包列表…'));
      return;
    }

    if (state.error) {
      summary.textContent =
        state.error.message === '未配置下载源'
          ? '尚未配置下载源'
          : '安装包列表暂时不可用';
      return;
    }

    if (!state.files.length) {
      summary.textContent = state.source ? '下载源已连通，暂无安装包' : '暂无安装包';
      return;
    }

    var platforms = new Set(
      state.files.map(function (file) { return file.platform; })
    ).size;
    var parts = ['已收录 ' + state.files.length + ' 个安装包', platforms + ' 个平台'];
    var updated =
      isoDateFromTs(latestTs(state.files)) || isoDate(String(CFG.releaseDate || ''));
    if (updated) parts.push('最近更新 ' + updated);
    summary.textContent = parts.join(' · ');

    var label =
      (SOURCE_LABELS[state.source] || '内置清单') +
      (state.fromCache ? ' · 缓存' : '');
    source.replaceChildren();
    source.hidden = false;
    source.className = 'source-pill' + (state.fromCache ? ' is-cache' : '');
    source.insertAdjacentHTML('afterbegin', ICONS.cloud);
    source.appendChild(document.createTextNode(label));
  }

  function renderTabs() {
    var counts = {};
    state.files.forEach(function (file) {
      counts[file.platform] = (counts[file.platform] || 0) + 1;
    });

    $$('.os-tab').forEach(function (tab) {
      var os = tab.getAttribute('data-os');
      var selected = os === state.os;
      tab.setAttribute('aria-selected', selected ? 'true' : 'false');
      tab.tabIndex = selected ? 0 : -1;
      var count = $('.tab-count', tab);
      if (count) count.textContent = String(counts[os] || 0);
    });
  }

  function fileCard(item) {
    var recommended = sameFile(state.rec, item);

    var card = el('a', 'file-card' + (recommended ? ' is-recommended' : ''));
    card.href = item.url;
    card.rel = 'noopener';
    card.title = '下载 ' + item.name;

    var format = el('span', 'file-format', FORMATS[item.format].label);
    if (['msi', 'deb', 'rpm', 'pkg', 'zip', '7z', 'tar.gz', 'tar.xz'].indexOf(item.format) !== -1) {
      format.className += ' alt';
    }
    format.setAttribute('aria-hidden', 'true');
    card.appendChild(format);

    var info = el('span', 'file-info');
    var title = el('span', 'file-title');
    title.appendChild(
      document.createTextNode(
        [PLATFORMS[item.platform].label, archLabel(item.platform, item.arch)]
          .filter(Boolean)
          .join(' · ')
      )
    );
    title.appendChild(el('span', 'title-format', ' · ' + FORMATS[item.format].name));
    if (recommended) title.appendChild(el('span', 'badge-rec', '推荐'));

    var name = el('span', 'file-name', item.name);
    name.title = item.name;

    var sub = el('span', 'file-sub');
    var meta = [];
    if (item.size) meta.push(formatSize(item.size));
    if (item.date) meta.push('更新于 ' + item.date);
    meta.forEach(function (text, index) {
      if (index) sub.appendChild(el('span', 'sep'));
      sub.appendChild(document.createTextNode(text));
    });

    info.appendChild(title);
    info.appendChild(name);
    info.appendChild(sub);
    card.appendChild(info);

    var action = el('span', 'file-action');
    action.insertAdjacentHTML('afterbegin', ICONS.download);
    action.appendChild(el('span', '', '下载'));
    card.appendChild(action);

    return card;
  }

  function renderPanel() {
    var host = $('#os-panels');
    if (!host || !state.os) return;

    host.setAttribute('aria-labelledby', 'tab-' + state.os);
    host.replaceChildren();

    if (state.loading) {
      var skeleton = el('div', 'os-panel');
      for (var i = 0; i < 4; i += 1) skeleton.appendChild(el('div', 'skeleton-card'));
      host.appendChild(skeleton);
      return;
    }

    if (state.error) {
      host.appendChild(errorNotice());
      return;
    }

    var files = state.files
      .filter(function (file) { return file.platform === state.os; })
      .sort(itemSort);

    if (!files.length) {
      host.appendChild(emptyNotice());
      return;
    }

    var grid = el('div', 'os-panel' + (files.length === 1 ? ' is-single' : ''));
    files.forEach(function (item) { grid.appendChild(fileCard(item)); });
    host.appendChild(grid);

    /* macOS 安装包未做 Apple 公证，提示安装后清除隔离属性 */
    if (state.os === 'macos') host.appendChild(macInstallNotice());
  }

  /* macOS 安装后需要执行的命令：清除 Gatekeeper 隔离属性 */
  var MAC_XATTR_CMD = 'sudo xattr -cr /Applications/rustytube.app';

  function macInstallNotice() {
    var box = noticeBox(
      ICONS.terminal,
      'macOS 安装完成后需执行一条命令',
      '安装包暂未做 Apple 公证，直接打开可能提示「已损坏，无法打开」或「无法验证开发者」。' +
        '安装完成后，在「终端」执行以下命令并输入开机密码，然后再打开应用：'
    );

    var cmdRow = el('div', 'cmd-row');
    var code = el('code', 'cmd-text', MAC_XATTR_CMD);
    code.title = MAC_XATTR_CMD;
    cmdRow.appendChild(code);

    var copy = el('button', 'btn btn-ghost btn-sm cmd-copy', '复制');
    copy.type = 'button';
    copy.setAttribute('aria-label', '复制命令');
    copy.addEventListener('click', function () {
      var mark = function () {
        copy.textContent = '已复制';
        window.setTimeout(function () { copy.textContent = '复制'; }, 2000);
      };
      var fallback = function () {
        var selection = window.getSelection();
        selection.removeAllRanges();
        var range = document.createRange();
        range.selectNodeContents(code);
        selection.addRange(range);
        try {
          if (document.execCommand('copy')) mark();
        } catch (error) {
          /* 剪贴板不可用时忽略，用户可手动选中复制 */
        }
        selection.removeAllRanges();
      };

      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(MAC_XATTR_CMD).then(mark, fallback);
      } else {
        fallback();
      }
    });
    cmdRow.appendChild(copy);
    box.appendChild(cmdRow);

    box.appendChild(
      el(
        'p',
        'cmd-hint',
        '也可以在「系统设置 → 隐私与安全性」里点击「仍要打开」。这条命令只需在每次安装或更新后执行一次。'
      )
    );
    return box;
  }

  function noticeBox(icon, title, text) {
    var box = el('div', 'notice');
    var iconBox = el('span', 'notice-icon');
    iconBox.innerHTML = icon;
    box.appendChild(iconBox);
    box.appendChild(el('p', 'notice-strong', title));
    box.appendChild(el('p', '', text));
    return box;
  }

  function errorNotice() {
    if (
      state.error &&
      state.error.message === '未配置下载源' &&
      isLocalPreview()
    ) {
      return noticeBox(
        ICONS.alert,
        '尚未配置下载源',
        '请在 assets/config.js 中填写 cosBase 或 manifestUrl，然后刷新页面。'
      );
    }

    if (isLocalPreview() && (CFG.manifestUrl || resolveCosBase())) {
      var localBox = noticeBox(
        ICONS.alert,
        '下载源访问失败',
        '请先在终端请求桶的 /?max-keys=1000：若返回 403，说明未开放匿名列举（GetBucket）；若终端正常而页面失败，则是 CORS 未放行当前页面域名。'
      );
      var localRetry = el('button', 'btn btn-ghost btn-sm', '重新获取列表');
      localRetry.type = 'button';
      localRetry.addEventListener('click', function () { load(true); });
      localBox.appendChild(localRetry);
      return localBox;
    }

    var box = noticeBox(
      ICONS.alert,
      '暂时无法获取安装包列表',
      '可能是网络波动或下载源暂不可用，请稍后重试。'
    );
    var retry = el('button', 'btn btn-ghost btn-sm', '重新获取列表');
    retry.type = 'button';
    retry.addEventListener('click', function () { load(true); });
    box.appendChild(retry);
    return box;
  }

  function emptyNotice() {
    var osLabel = PLATFORMS[state.os] ? PLATFORMS[state.os].label : '该平台';
    var other = PLATFORM_LIST.filter(function (platform) {
      return (
        platform !== state.os &&
        state.files.some(function (file) { return file.platform === platform; })
      );
    })[0];

    if (!state.files.length) {
      var empty = noticeBox(
        ICONS.inbox,
        '安装包正在准备中',
        '发布后会出现在这里，请稍后再来看看。'
      );
      var refresh = el('button', 'btn btn-ghost btn-sm', '重新获取列表');
      refresh.type = 'button';
      refresh.addEventListener('click', function () { load(true); });
      empty.appendChild(refresh);
      return empty;
    }

    var box = noticeBox(
      ICONS.inbox,
      osLabel + ' 的安装包暂未发布',
      other
        ? '可以稍后再来，或先查看 ' + PLATFORMS[other].label + ' 的安装包。'
        : '可以稍后再来看看。'
    );

    if (other) {
      var switchButton = el(
        'button',
        'btn btn-ghost btn-sm',
        '查看 ' + PLATFORMS[other].label + ' 安装包'
      );
      switchButton.type = 'button';
      switchButton.addEventListener('click', function () { selectOs(other); });
      box.appendChild(switchButton);
    }
    return box;
  }

  function updateCtas() {
    var label = state.rec
      ? '下载 ' + PLATFORMS[state.rec.platform].label + ' 版'
      : state.loading
        ? '下载最新版'
        : '查看下载选项';

    $$('[data-cta-text]').forEach(function (node) {
      node.textContent = label;
    });

    $$('[data-hero-cta]').forEach(function (link) {
      if (state.rec) {
        link.href = state.rec.url;
        link.title = '下载 ' + state.rec.name;
      } else {
        link.href = '#download';
        link.removeAttribute('title');
      }
    });
  }

  function updateVersionText() {
    var version = '';
    state.files.forEach(function (file) {
      if (compareVersion(file.version, version) > 0) version = file.version;
    });
    if (!version) version = String(CFG.version || '').replace(/^v/i, '');

    $$('[data-version]').forEach(function (node) {
      node.textContent = version ? 'v' + version : '免费下载';
    });

    if (version) {
      document.title = 'RustyTube ' + version + ' 下载 · 桌面视频下载器';
    }
  }

  function renderChangelog() {
    var section = $('#changelog');
    var list = $('#changelog-list');
    if (!section || !list) return;

    var entries = Array.isArray(CFG.changelog)
      ? CFG.changelog.filter(function (entry) { return entry && (entry.version || entry.notes); })
      : [];

    if (!entries.length) {
      section.hidden = true;
      return;
    }

    section.hidden = false;
    list.replaceChildren();
    $$('[data-changelog-link]').forEach(function (link) {
      link.hidden = false;
    });

    entries.forEach(function (entry) {
      var item = el('article', 'log-item');
      var head = el('div', 'log-head');
      head.appendChild(
        el(
          'span',
          'log-ver',
          entry.version ? 'v' + String(entry.version).replace(/^v/i, '') : '更新'
        )
      );
      if (entry.date) head.appendChild(el('span', 'log-date', String(entry.date)));
      item.appendChild(head);

      var notes = Array.isArray(entry.notes) ? entry.notes : [];
      if (notes.length) {
        var ul = el('ul', 'log-list');
        notes.forEach(function (note) { ul.appendChild(el('li', '', String(note))); });
        item.appendChild(ul);
      }

      list.appendChild(item);
    });
  }

  function renderGithub() {
    var repo = String(CFG.githubRepo || '')
      .trim()
      .replace(/^https?:\/\/github\.com\//i, '')
      .replace(/\.git$/i, '')
      .replace(/\/+$/, '');
    if (!repo) return;

    var releases = 'https://github.com/' + repo + '/releases';
    var issues = 'https://github.com/' + repo + '/issues';

    $$('[data-github-link]').forEach(function (link) {
      link.href = releases;
      link.hidden = false;
      link.target = '_blank';
      link.rel = 'noopener';
    });

    $$('[data-issues-link]').forEach(function (link) {
      link.href = issues;
      link.hidden = false;
    });
  }

  /* ==========================================================================
     交互
     ========================================================================== */

  async function selectOs(os) {
    if (!PLATFORMS[os] || os === state.os) return;
    state.os = os;
    state.rec = null;
    renderTabs();
    renderPanel();
    updateCtas();
    await prepareRecommendation();
    renderPanel();
    updateCtas();
  }

  function wireTabs() {
    var tabs = $$('.os-tab');
    tabs.forEach(function (tab) {
      tab.addEventListener('click', function () {
        selectOs(tab.getAttribute('data-os'));
      });

      tab.addEventListener('keydown', function (event) {
        if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].indexOf(event.key) === -1) return;
        event.preventDefault();

        var index = tabs.indexOf(tab);
        var next = index;
        if (event.key === 'ArrowRight') next = (index + 1) % tabs.length;
        if (event.key === 'ArrowLeft') next = (index - 1 + tabs.length) % tabs.length;
        if (event.key === 'Home') next = 0;
        if (event.key === 'End') next = tabs.length - 1;

        tabs[next].focus();
        selectOs(tabs[next].getAttribute('data-os'));
      });
    });
  }

  function init() {
    var year = $('#footer-year');
    if (year) year.textContent = String(new Date().getFullYear());

    state.detectedOs = detectOs();
    state.os = state.detectedOs || 'windows';

    renderGithub();
    renderChangelog();
    wireTabs();

    var retry = $('#retry-download');
    if (retry) {
      retry.addEventListener('click', function () { load(true); });
    }

    renderTabs();
    updateVersionText();
    updateCtas();

    var force = new URLSearchParams(window.location.search).has('refresh');
    load(force);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
