/* 航发智擎 · 讲解配音（issue #13-3）
 * 职责：用浏览器自带 speechSynthesis 把讲解词念出来，默认关，用户点开才出声。
 *
 * 契约：
 *   window.AERO_VOICE = {
 *     supported, init(), isEnabled(), setEnabled(on), toggle(),
 *     speak(text, opts), cancel(), setRate(k), onStateChange(cb)
 *   }
 *
 * 设计原则：
 *   1. 换行、Markdown 标记、HTML 标签一律剥掉再念，否则会念出"星号星号"；
 *   2. 每次说话先 cancel：讲解自动切步时不能叠音；
 *   3. 只挑中文音色，挑不到就交给浏览器默认；语音列表是异步的，等 voiceschanged。
 */
(function () {
  'use strict';

  var STORE_KEY = 'aero.voice.v1';
  var speechSupported = !!(window.speechSynthesis && window.SpeechSynthesisUtterance);
  var audioSupported = typeof window.Audio === 'function';
  var supported = speechSupported || audioSupported;
  var enabled = false;
  var rate = 1.0;
  var voice = null;
  var listeners = [];
  var lastLang = 'zh-CN';

  function loadPref() {
    try {
      var v = localStorage.getItem(STORE_KEY);
      return v === null ? false : v === '1';
    } catch (e) { return false; }
  }
  function savePref(v) {
    try { localStorage.setItem(STORE_KEY, v ? '1' : '0'); } catch (e) { /* 隐私模式忽略 */ }
  }

  function notify() {
    var state = { enabled: enabled, supported: supported, rate: rate };
    listeners.forEach(function (fn) { try { fn(state); } catch (e) { /* 回调互不影响 */ } });
  }

  function pickVoice() {
    if (!speechSupported) return null;
    var list = window.speechSynthesis.getVoices() || [];
    if (!list.length) return null;
    // 优先大陆普通话 zh-CN，排除香港粤语（名称常带 Chinese 且按字母排在 Mainland 前）
    var zhCN = list.filter(function (v) {
      return /^zh[-_]CN$/i.test(v.lang) && !/Cantonese|Hong Kong|粤|广东/i.test(v.name);
    });
    var zh = zhCN.length ? zhCN : list.filter(function (v) { return /^zh/i.test(v.lang); });
    var pool = zh.length ? zh : list;
    // 优先本地音色（离线也能响），其次名字里带 Chinese/Mandarin/普通话/中文
    var local = pool.filter(function (v) { return v.localService; });
    var named = (local.length ? local : pool).filter(function (v) {
      return /Chinese|Mandarin|普通话|中文|Xiaoxiao|Yunxi/i.test(v.name);
    });
    return (named[0] || (local[0] || pool[0]) || null);
  }

  function refreshVoice() {
    voice = pickVoice();
    if (voice) lastLang = voice.lang || 'zh-CN';
    return voice;
  }

  // 把 Markdown/HTML 剥成能念的纯文本
  function plain(text) {
    var s = String(text == null ? '' : text);
    s = s.replace(/<br\s*\/?>/gi, '。')
      .replace(/<[^>]+>/g, '')
      .replace(/&nbsp;/g, ' ')
      .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
      .replace(/`{1,3}([^`]*)`{1,3}/g, '$1')
      .replace(/\*\*([^*]+)\*\*/g, '$1')
      .replace(/[_*]{1,2}([^_*]+)[_*]{1,2}/g, '$1')
      .replace(/\s+/g, ' ')
      .trim();
    return s;
  }

  function utf8Bytes(str) {
    if (typeof window.TextEncoder === 'function') {
      return new window.TextEncoder().encode(str);
    }
    var enc = unescape(encodeURIComponent(str));
    var out = new Array(enc.length);
    for (var i = 0; i < enc.length; i++) out[i] = enc.charCodeAt(i);
    return out;
  }

  // 与 demo/tools/gen_teaching_audio.py 一致的 UTF-8 FNV-1a 32-bit 哈希，
  // 用于校验离线 MP3 与当前文案是否同步。
  function hashText(text) {
    var bytes = utf8Bytes(plain(text));
    var h = 0x811c9dc5;
    for (var i = 0; i < bytes.length; i++) {
      h ^= bytes[i];
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    return ('00000000' + h.toString(16)).slice(-8);
  }

  var currentUtterance = null;
  var currentAudio = null;
  var audioToken = 0;

  function stopAudio() {
    audioToken += 1;
    if (!currentAudio) return;
    var a = currentAudio;
    currentAudio = null;
    try {
      a.onended = null;
      a.onerror = null;
      a.pause();
      a.currentTime = 0;
    } catch (e) { /* 忽略 */ }
  }

  function cancel() {
    stopAudio();
    currentUtterance = null;
    if (!speechSupported) return audioSupported;
    try { window.speechSynthesis.cancel(); } catch (e) { /* 忽略 */ }
    return true;
  }

  function speakTTS(body, o) {
    if (!speechSupported || !enabled || !body) return false;
    var u = new window.SpeechSynthesisUtterance(body);
    currentUtterance = u;                  // 防止 Chrome GC 提前回收导致 onend 丢失
    u.lang = lastLang;
    if (!voice) refreshVoice();
    if (voice) u.voice = voice;
    u.rate = Math.max(0.5, Math.min(2, typeof o.rate === 'number' ? o.rate : rate));
    u.pitch = typeof o.pitch === 'number' ? o.pitch : 1;
    u.volume = typeof o.volume === 'number' ? o.volume : 1;
    u.onend = function (ev) {
      if (currentUtterance === u) currentUtterance = null;
      if (typeof o.onend === 'function') o.onend(ev);
    };
    u.onerror = function (ev) {
      if (currentUtterance === u) currentUtterance = null;
      if (typeof o.onerror === 'function') o.onerror(ev);
    };
    try { window.speechSynthesis.speak(u); } catch (e) { currentUtterance = null; return false; }
    return true;
  }

  function speak(text, opts) {
    if (!supported || !enabled) return false;
    var body = plain(text);
    if (!body) return false;
    var o = opts || {};
    cancel();                              // 新一句之前先停掉旧的，避免叠音

    // 优先播放离线预生成的 MP3（0 延迟、断网可用）；加载或播放失败自动回退实时 TTS
    if (o.audioSrc && audioSupported) {
      var myToken = audioToken;
      var a = new window.Audio(o.audioSrc);
      currentAudio = a;
      if (typeof o.audioRate === 'number' && isFinite(o.audioRate)) {
        a.playbackRate = Math.max(0.5, Math.min(2, o.audioRate));
      }
      if (typeof o.volume === 'number') a.volume = Math.max(0, Math.min(1, o.volume));
      var fallback = function () {
        if (myToken !== audioToken) return;
        currentAudio = null;
        if (!speakTTS(body, o) && typeof o.onerror === 'function') {
          o.onerror();
        }
      };
      a.onended = function (ev) {
        if (myToken !== audioToken) return;
        currentAudio = null;
        if (typeof o.onend === 'function') o.onend(ev);
      };
      a.onerror = fallback;
      try {
        var p = a.play();
        if (p && typeof p.catch === 'function') {
          p.catch(fallback);
        }
        return true;
      } catch (e) {
        currentAudio = null;
      }
    }

    return speakTTS(body, o);
  }

  function isSpeaking() {
    if (currentAudio && !currentAudio.paused && !currentAudio.ended) return true;
    if (speechSupported && window.speechSynthesis) {
      return !!(window.speechSynthesis.speaking || window.speechSynthesis.pending);
    }
    return false;
  }

  function setEnabled(on) {
    var next = !!on;
    if (next && !supported) return false;
    enabled = next;
    savePref(enabled);
    if (!enabled) cancel();
    else refreshVoice();
    notify();
    return enabled;
  }

  function toggle() { return setEnabled(!enabled); }
  function isEnabled() { return enabled; }

  function setRate(k) {
    var v = Number(k);
    if (isFinite(v)) rate = Math.max(0.5, Math.min(2, v));
    notify();
    return rate;
  }

  function onStateChange(cb) {
    if (typeof cb !== 'function') return listeners.length;
    listeners.push(cb);
    return listeners.length;
  }

  // 勾选框与状态双向同步：UI 改了 → 状态改；状态改了 → UI 跟着改
  function bindCheckbox() {
    var box = document.getElementById('voiceOn');
    if (!box) return;
    box.checked = enabled;
    box.disabled = !supported;
    box.addEventListener('change', function () { setEnabled(box.checked); });
    onStateChange(function (state) { box.checked = state.enabled; });
  }

  function init() {
    enabled = loadPref();
    if (!supported) { notify(); return false; }
    if (speechSupported) {
      refreshVoice();
      if (typeof window.speechSynthesis.addEventListener === 'function') {
        window.speechSynthesis.addEventListener('voiceschanged', refreshVoice);
      } else {
        window.speechSynthesis.onvoiceschanged = refreshVoice;
      }
    }
    bindCheckbox();
    notify();
    return true;
  }

  window.AERO_VOICE = {
    supported: supported,
    init: init,
    isEnabled: isEnabled,
    isSpeaking: isSpeaking,
    setEnabled: setEnabled,
    toggle: toggle,
    speak: speak,
    cancel: cancel,
    setRate: setRate,
    hashText: hashText,
    onStateChange: onStateChange
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
