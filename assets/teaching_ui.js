/* 航发智擎 · 分步讲解 UI（B：前端 / 3D）
 * 职责：把 teaching_script.js 里的 5 段分镜"播"出来——
 *      高亮部件 + 相机推进 + 逐字字幕 + 自动/手动切步。
 * 设计原则：
 *   1. 不依赖任何框架，一个 idx 变量 + 定时器就是全部状态；
 *   2. 只通过 window.ENGINE_UI 调 3D/工况，不碰 app.js 内部变量；
 *   3. 切步、退出必须把旧定时器清干净，否则画面会被上一部拽回去。
 */
(function () {
  'use strict';

  var idx = -1;          // 当前第几步；-1 = 未开始
  var stepTimer = null;  // 自动下一步
  var typeTimer = null;  // 打字机
  var barTimer = null;   // 进度条
  var voicePollTimer = null; // 兜底轮询：防止个别浏览器吞掉 speechSynthesis onend
  var stepToken = 0;     // 步骤版本号，防止旧步骤异步回调误触发切步
  var currentBody = '';  // 当前步骤完整字幕
  var barDone = false;   // 当前步骤进度条（含出字与停留）是否已走完
  var voiceDone = true;  // 当前步骤配音是否已结束（未开配音时视为 true）
  var revealed = false;  // 是否已通过手动「下一步」立刻显现全文并停止配音
  var voiceBound = false;

  // 讲解节奏：按字数自动算时长，不写死。
  // D 以后把讲解词从 80 字扩到 200 字，时长会自动从 ~10 秒变到 ~24 秒，不用改代码。
  // 调参只有一个地方：charsPerSecond（字/秒）。屏幕阅读比念出来快，9 字/秒大约是"念稿"的感觉。
  var NARRATION = {
    charsPerSecond: 9,   // 打字速度：每秒出几个字
    holdMs: 1600,        // 最后一个字落下后，停留多久再切下一步
    minMs: 5000,         // 再短也不能低于 5 秒，否则来不及看
    maxMs: 40000,        // 再长也不超过 40 秒，防止某一步卡死
    speechRate: 1.05,    // 配音语速（浏览器语音合成偏慢，略快一点）
    speed: 1             // 全局倍速：1 = 正常，1.5 = 快一半，2 = 一倍速
  };

  // 算出这一步该停留多少毫秒：默认按字数算；某一步想特例就写 fixedMs
  function stepMs(s) {
    var body = (s.lines || []).join('');
    var raw = typeof s.fixedMs === 'number'
      ? s.fixedMs
      : (body.length / NARRATION.charsPerSecond) * 1000 + NARRATION.holdMs;
    return Math.max(NARRATION.minMs, Math.min(NARRATION.maxMs, raw)) / NARRATION.speed;
  }

  function $(id) { return document.getElementById(id); }
  // 懒查找：teaching_ui.js 可能在 app.js 之前/之后加载，调用时再取
  function UI() { return window.ENGINE_UI || null; }
  function STEPS() { return window.TEACHING_SCRIPT || []; }

  function clearAll() {
    if (stepTimer) { clearTimeout(stepTimer); stepTimer = null; }
    if (typeTimer) { clearTimeout(typeTimer); typeTimer = null; }
    if (barTimer) { clearTimeout(barTimer); barTimer = null; }
    if (voicePollTimer) { clearInterval(voicePollTimer); voicePollTimer = null; }
  }

  function setButtons(playing) {
    var start = $('teachStart'), prev = $('teachPrev'),
        next = $('teachNext'), exit = $('teachExit');
    if (!start) return;
    start.textContent = playing ? '↻ 重新开始' : '▶ 开始讲解';
    if (prev) prev.disabled = !playing || idx <= 0;
    if (next) next.disabled = !playing || idx >= STEPS().length - 1;
    if (exit) exit.disabled = !playing;
  }

  // 逐字打出字幕：每字 ms/length，最后一个字落定时正好读完
  function typewriter(text, el, ms) {
    if (typeTimer) { clearTimeout(typeTimer); typeTimer = null; }
    var per = Math.max(16, ms / Math.max(text.length, 1));
    var k = 0;
    el.textContent = '';
    (function tick() {
      if (k >= text.length) { el.textContent = text; typeTimer = null; return; }
      el.textContent = text.slice(0, ++k);
      typeTimer = setTimeout(tick, per);
    })();
  }

  // 进度条：先归零，再让 CSS transition 按 duration 走满
  function progress(duration) {
    var bar = $('teachProg');
    if (!bar) return;
    bar.style.transition = 'none';
    bar.style.width = '0%';
    void bar.offsetWidth;                       // 强制重排，否则动画不触发
    if (!duration) return;
    bar.style.transition = 'width ' + duration + 'ms linear';
    barTimer = setTimeout(function () { bar.style.width = '100%'; }, 16);
  }

  function tryAutoAdvance(token, stepIndex) {
    if (token !== stepToken || idx !== stepIndex || revealed) return;
    if (barDone && voiceDone) {
      show(stepIndex + 1);
    }
  }

  function startVoicePoll(token, stepIndex) {
    if (voicePollTimer) { clearInterval(voicePollTimer); voicePollTimer = null; }
    var idleHits = 0;
    voicePollTimer = setInterval(function () {
      if (token !== stepToken || idx !== stepIndex || revealed || voiceDone) {
        clearInterval(voicePollTimer);
        voicePollTimer = null;
        return;
      }
      var busy = window.AERO_VOICE && typeof window.AERO_VOICE.isSpeaking === 'function'
        ? window.AERO_VOICE.isSpeaking()
        : !!(window.speechSynthesis && (window.speechSynthesis.speaking || window.speechSynthesis.pending));
      if (!busy) {
        idleHits += 1;
        if (idleHits >= 2) {
          voiceDone = true;
          clearInterval(voicePollTimer);
          voicePollTimer = null;
          tryAutoAdvance(token, stepIndex);
        }
      } else {
        idleHits = 0;
      }
    }, 350);
  }

  // 查找离线预生成配音：仅当文案哈希与 manifest 完全一致时才使用，
  // 只要有人改了 teaching_script.js 的文案且还没重新生成音频，自动回退实时 TTS，确保声画同步。
  function resolveOfflineAudio(step, spokenText) {
    var manifest = window.TEACHING_AUDIO_MANIFEST;
    if (!manifest || !manifest.steps || !window.AERO_VOICE || typeof window.AERO_VOICE.hashText !== 'function') {
      return null;
    }
    var entry = manifest.steps[step.id];
    if (!entry || !entry.src || !entry.hash) return null;
    if (window.AERO_VOICE.hashText(spokenText) !== entry.hash) {
      if (window.console && console.info) {
        console.info('[teaching_ui] 步骤 "' + step.id + '" 文案已变更，自动回退实时 TTS（可运行 demo/tools/gen_teaching_audio.py 重新生成离线配音）');
      }
      return null;
    }
    return entry.src;
  }

  // 手动点击「下一步」时，若当前步仍在讲解中（出字 / 进度条 / 配音未结束）：
  // 立刻显现全文、停止配音并取消自动切步，等待再次点击「下一步」再切到下一站。
  function revealCurrent() {
    stepToken += 1;
    clearAll();
    if (window.AERO_VOICE) window.AERO_VOICE.cancel();
    var text = $('teachText');
    if (text) text.textContent = currentBody;
    var bar = $('teachProg');
    if (bar) {
      bar.style.transition = 'none';
      bar.style.width = '100%';
    }
    barDone = true;
    voiceDone = true;
    revealed = true;
  }

  function bindVoiceListener() {
    if (voiceBound || !window.AERO_VOICE || typeof window.AERO_VOICE.onStateChange !== 'function') return;
    voiceBound = true;
    window.AERO_VOICE.onStateChange(function (st) {
      if (!st.enabled && idx >= 0 && !revealed && !voiceDone) {
        voiceDone = true;
        tryAutoAdvance(stepToken, idx);
      }
    });
  }

  function show(i) {
    var steps = STEPS();
    stepToken += 1;
    var myToken = stepToken;
    clearAll();
    if (i < 0) { return goExit(); }
    if (i >= steps.length) { return goExit(); }

    bindVoiceListener();
    idx = i;
    var s = steps[i];
    var ui = UI();
    barDone = false;
    voiceDone = true;
    revealed = false;

    // 1) 画面：高亮 + 相机推进 + 剖切
    if (ui) {
      if (s.part) ui.highlightPart(s.part);
      if (s.camera) ui.setCamera(s.camera, 900);
      if (typeof s.cut === 'number') ui.setCutaway(true, s.cut);
    }

    // 2) 字幕：先按字数算出这一步多长，再让打字机在"总时长 - 停留"内打完
    var sub = $('teachSub'), title = $('teachTitle'), text = $('teachText');
    if (sub) sub.hidden = false;
    if (title) title.textContent = s.title || ('第 ' + (i + 1) + ' 站 · ' + s.name);
    var body = (s.lines || []).join('');
    currentBody = body;
    var dur = stepMs(s);
    if (text) typewriter(body, text, Math.max(600, dur - NARRATION.holdMs));

    // 配音：勾了「配音」才念，切步时先 cancel 再念，避免叠音；
    // 若开始朗读，标记 voiceDone = false，等朗读结束后再配合进度条切下一步
    if (window.AERO_VOICE && window.AERO_VOICE.isEnabled()) {
      var spokenText = (s.title || '') + '。' + body;
      var audioSrc = resolveOfflineAudio(s, spokenText);
      var onVoiceFinish = function () {
        if (myToken !== stepToken || idx !== i) return;
        voiceDone = true;
        tryAutoAdvance(myToken, i);
      };
      var started = window.AERO_VOICE.speak(spokenText, {
        rate: NARRATION.speechRate || 1,
        audioSrc: audioSrc,
        audioRate: NARRATION.speed || 1,
        onend: onVoiceFinish,
        onerror: onVoiceFinish
      });
      if (started) voiceDone = false;
    } else if (window.AERO_VOICE) {
      window.AERO_VOICE.cancel();
    }

    var counter = $('teachStep');
    if (counter) counter.textContent = (i + 1) + ' / ' + steps.length;

    progress(dur);
    setButtons(true);

    // 3) 自动下一步：进度条（出字 + 停留）结束后，若配音未结束则等待配音结束再切步
    stepTimer = setTimeout(function () {
      stepTimer = null;
      if (myToken !== stepToken || idx !== i || revealed) return;
      barDone = true;
      if (voiceDone) {
        tryAutoAdvance(myToken, i);
      } else {
        startVoicePoll(myToken, i);
      }
    }, dur);
  }

  function goExit() {
    stepToken += 1;
    clearAll();
    if (window.AERO_VOICE) window.AERO_VOICE.cancel();
    idx = -1;
    currentBody = '';
    barDone = false;
    voiceDone = true;
    revealed = false;
    var sub = $('teachSub');
    if (sub) sub.hidden = true;
    var counter = $('teachStep');
    if (counter) counter.textContent = '';
    var bar = $('teachProg');
    if (bar) { bar.style.transition = 'none'; bar.style.width = '0%'; }
    var ui = UI();
    if (ui) ui.highlightPart(null);          // 取消高亮
    setButtons(false);
  }

  // ---------------- 对外接口（给 tools.js / 键盘 用） ----------------
  var TEACH_UI = {
    start: function (i) {
      show(typeof i === 'number' ? i : 0);
      return { ok: true, step: idx };
    },
    next: function (opts) {
      if (idx < 0) return TEACH_UI.start(0);
      if (opts && opts.manual && !revealed) {
        revealCurrent();
        return { ok: true, step: idx, revealed: true };
      }
      show(idx + 1);
      return { ok: true, step: idx };
    },
    prev: function () {
      if (idx < 0) return { ok: false, error: 'not started' };
      show(idx - 1);
      return { ok: true, step: idx };
    },
    exit: function () { goExit(); return { ok: true }; },
    current: function () { return idx < 0 ? null : { index: idx, step: STEPS()[idx] }; },
    // 彩排时在控制台调速度：TEACH_UI.setSpeed(1.5) 快一半，setSpeed(0.8) 慢一点
    setSpeed: function (k) {
      NARRATION.speed = Math.max(0.25, Math.min(4, Number(k) || 1));
      return { ok: true, speed: NARRATION.speed };
    },
    timing: function () {
      var list = STEPS().map(function (s) {
        var body = (s.lines || []).join('');
        return { name: s.name, chars: body.length, ms: Math.round(stepMs(s)) };
      });
      return {
        ok: true,
        speed: NARRATION.speed,
        totalMs: list.reduce(function (a, b) { return a + b.ms; }, 0),
        steps: list
      };
    },
    // 小测验占位：D 负责真正的题库与判分，这里只保证"不会抛异常"
    quiz: function () { return { ok: false, error: 'quiz not ready' }; }
  };
  window.TEACH_UI = TEACH_UI;

  function bindWindowDrag() {
    var stage = $('stage'), panel = $('teachWindow'), grip = $('teachGrip');
    var tools = stage.querySelector('.stage-foot');
    var padding = 8;
    var position = null;
    var drag = null;

    function place(x, y) {
      position = {
        x: Math.max(padding, Math.min(x, stage.clientWidth - panel.offsetWidth - padding)),
        y: Math.max(padding, Math.min(y, stage.clientHeight - panel.offsetHeight - padding))
      };
      panel.style.left = position.x + 'px';
      panel.style.top = position.y + 'px';
      panel.classList.add('is-positioned');
    }

    function syncLayout() {
      panel.style.setProperty('--teach-bottom', (stage.clientHeight - tools.offsetTop + 10) + 'px');
      if (position) place(position.x, position.y);
    }

    function currentPosition() {
      var bounds = stage.getBoundingClientRect(), box = panel.getBoundingClientRect();
      return { x: box.left - bounds.left - stage.clientLeft, y: box.top - bounds.top - stage.clientTop };
    }

    grip.addEventListener('pointerdown', function (e) {
      if (e.button !== 0 || drag) return;
      var origin = currentPosition();
      drag = { id: e.pointerId, x: e.clientX - origin.x, y: e.clientY - origin.y };
      grip.setPointerCapture(e.pointerId);
    });
    grip.addEventListener('pointermove', function (e) {
      if (!drag || drag.id !== e.pointerId) return;
      place(e.clientX - drag.x, e.clientY - drag.y);
    });
    grip.addEventListener('lostpointercapture', function () { drag = null; });

    grip.addEventListener('keydown', function (e) {
      var shifts = { ArrowLeft: [-16, 0], ArrowRight: [16, 0], ArrowUp: [0, -16], ArrowDown: [0, 16] };
      var shift = shifts[e.key];
      if (!shift && e.key !== 'Home') return;
      e.preventDefault();
      e.stopPropagation();
      if (shift) {
        var origin = currentPosition();
        place(origin.x + shift[0], origin.y + shift[1]);
      } else {
        position = null;
        panel.classList.remove('is-positioned');
        panel.style.removeProperty('left');
        panel.style.removeProperty('top');
      }
    });

    var observer = new ResizeObserver(syncLayout);
    observer.observe(stage);
    observer.observe(tools);
    observer.observe(panel);
    syncLayout();
  }

  // ---------------- 绑定按钮与键盘 ----------------
  function bind() {
    var start = $('teachStart'), prev = $('teachPrev'),
        next = $('teachNext'), exit = $('teachExit');
    if (start) start.addEventListener('click', function () { show(0); });
    if (prev) prev.addEventListener('click', function () { TEACH_UI.prev(); });
    if (next) next.addEventListener('click', function () { TEACH_UI.next({ manual: true }); });
    if (exit) exit.addEventListener('click', goExit);

    document.addEventListener('keydown', function (e) {
      if (idx < 0) return;
      if (e.key === 'Escape') { goExit(); }
      else if (e.key === 'ArrowRight') { TEACH_UI.next({ manual: true }); }
      else if (e.key === 'ArrowLeft') { TEACH_UI.prev(); }
    });

    bindWindowDrag();
    bindVoiceListener();
    setButtons(false);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bind);
  } else {
    bind();
  }
})();
