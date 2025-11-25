// 考试倒计时核心逻辑（无第三方依赖）
(function () {
  const storageKey = 'examCountdownStateV1';

  // DOM 引用
  const timeText = document.getElementById('timeText');
  const endsAtEl = document.getElementById('endsAt');
  const hoursInput = document.getElementById('hours');
  const minutesInput = document.getElementById('minutes');
  const secondsInput = document.getElementById('seconds');
  const presets = Array.from(document.querySelectorAll('.presets button'));
  const startBtn = document.getElementById('startBtn');
  const pauseResumeBtn = document.getElementById('pauseResumeBtn');
  const resetBtn = document.getElementById('resetBtn');
  const soundToggle = document.getElementById('soundToggle');
  const vibrateToggle = document.getElementById('vibrateToggle');
  const messageEl = document.getElementById('message');
  const ringProgress = document.querySelector('.ring-progress');
  const ringTrack = document.querySelector('.ring-track');

  // SVG 环形参数
  const R = 54; // 半径（与 SVG r 对应）
  const CIRCUMFERENCE = 2 * Math.PI * R;
  ringProgress.style.strokeDasharray = String(CIRCUMFERENCE);
  ringProgress.style.strokeDashoffset = String(CIRCUMFERENCE); // 进度 0

  // 状态
  let state = {
    durationMs: 0,
    endTime: null, // epoch 毫秒
    isRunning: false,
    isPaused: false,
    pausedAt: null, // epoch 毫秒
    soundEnabled: true,
    vibrateEnabled: true,
  };

  let timerId = null;
  let lastSavedAt = 0;

  // 工具函数
  function clamp(n, min, max) { return Math.min(max, Math.max(min, n)); }
  function formatTime(ms) {
    ms = Math.max(0, Math.floor(ms));
    const totalSeconds = Math.floor(ms / 1000);
    const h = Math.floor(totalSeconds / 3600);
    const m = Math.floor((totalSeconds % 3600) / 60);
    const s = totalSeconds % 60;
    return [h, m, s].map(n => String(n).padStart(2, '0')).join(':');
  }
  function formatEndsAt(ts) {
    const d = new Date(ts);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    const ss = String(d.getSeconds()).padStart(2, '0');
    return `${y}-${m}-${day} ${hh}:${mm}:${ss}`;
  }
  function setMessage(text) { messageEl.textContent = text || ''; }

  // 进度更新（0~1）
  function setProgress(p) {
    const progress = clamp(p, 0, 1);
    const offset = CIRCUMFERENCE * (1 - progress);
    ringProgress.style.strokeDashoffset = String(offset);
    // 接近结束时变为杏黄强调
    if (progress > 0.8) {
      ringProgress.style.stroke = '#FFD6A5';
    } else {
      ringProgress.style.stroke = '#7EC8E3';
    }
  }

  function updateEndsAt() {
    if (!state.isRunning) {
      endsAtEl.textContent = '结束时间：—';
      return;
    }
    if (state.isPaused) {
      endsAtEl.textContent = '结束时间：暂停中';
      return;
    }
    endsAtEl.textContent = '结束时间：' + formatEndsAt(state.endTime);
  }

  function updateInputsDisabled() {
    const disabled = state.isRunning; // 运行中禁用输入，避免混淆
    [hoursInput, minutesInput, secondsInput].forEach(i => i.disabled = disabled);
  }

  function updateButtons() {
    pauseResumeBtn.textContent = state.isPaused ? '继续' : '暂停';
    startBtn.disabled = state.isRunning; // 已启动后禁用“开始”
  }

  function updateDisplay() {
    if (!state.isRunning) {
      timeText.textContent = '00:00:00';
      setProgress(0);
      updateEndsAt();
      updateButtons();
      updateInputsDisabled();
      return;
    }
    let remaining;
    if (state.isPaused) {
      // 冻结显示：在暂停时显示进入暂停瞬间的剩余
      remaining = Math.max(0, state.endTime - state.pausedAt);
    } else {
      remaining = Math.max(0, state.endTime - Date.now());
    }
    timeText.textContent = formatTime(remaining);
    const progress = state.durationMs > 0 ? (1 - remaining / state.durationMs) : 0;
    setProgress(progress);
    updateEndsAt();
    updateButtons();
    updateInputsDisabled();
  }

  // 声音提醒（Web Audio）
  function beep() {
    if (!state.soundEnabled) return;
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      const ctx = new AC();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = 880; // A5
      osc.connect(gain);
      gain.connect(ctx.destination);
      gain.gain.setValueAtTime(0.001, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.25, ctx.currentTime + 0.02);
      osc.start();
      osc.stop(ctx.currentTime + 0.35);
      osc.onended = () => ctx.close();
    } catch (e) {
      console.warn('AudioContext 不可用或被阻止', e);
    }
  }

  // 振动提醒
  function vibrate() {
    if (state.vibrateEnabled && navigator.vibrate) {
      try {
        navigator.vibrate([200, 100, 200]);
      } catch (e) {
        console.warn('vibrate 调用失败', e);
      }
    }
  }

  // 持久化
  function saveState(throttled = false) {
    const now = Date.now();
    if (throttled && now - lastSavedAt < 1000) return;
    lastSavedAt = now;
    try {
      const payload = {
        durationMs: state.durationMs,
        endTime: state.endTime,
        isRunning: state.isRunning,
        isPaused: state.isPaused,
        pausedAt: state.pausedAt,
        soundEnabled: state.soundEnabled,
        vibrateEnabled: state.vibrateEnabled,
      };
      localStorage.setItem(storageKey, JSON.stringify(payload));
    } catch (e) {
      console.warn('保存状态失败', e);
    }
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(storageKey);
      if (!raw) return;
      const s = JSON.parse(raw);
      // 基本校验与合并
      state.durationMs = Number(s.durationMs) || 0;
      state.endTime = typeof s.endTime === 'number' ? s.endTime : null;
      state.isRunning = !!s.isRunning;
      state.isPaused = !!s.isPaused;
      state.pausedAt = typeof s.pausedAt === 'number' ? s.pausedAt : null;
      state.soundEnabled = !!s.soundEnabled;
      state.vibrateEnabled = !!s.vibrateEnabled;

      soundToggle.checked = state.soundEnabled;
      vibrateToggle.checked = state.vibrateEnabled;

      // 恢复计时
      if (state.isRunning) {
        const now = Date.now();
        if (!state.isPaused) {
          if (state.endTime && state.endTime > now) {
            startTick();
          } else {
            // 已过期
            finishTimer(true);
          }
        } else {
          // 暂停中：显示冻结值
          updateDisplay();
        }
      } else {
        updateDisplay();
      }
    } catch (e) {
      console.warn('读取状态失败', e);
    }
  }

  function startTick() {
    clearInterval(timerId);
    timerId = setInterval(() => {
      if (!state.isRunning) { clearInterval(timerId); timerId = null; return; }
      if (state.isPaused) { updateDisplay(); saveState(true); return; }
      const remaining = state.endTime - Date.now();
      if (remaining <= 0) {
        finishTimer();
        return;
      }
      updateDisplay();
      saveState(true);
    }, 500);
  }

  function finishTimer(silent) {
    state.isRunning = false;
    state.isPaused = false;
    state.pausedAt = null;
    updateDisplay();
    if (!silent) {
      beep();
      vibrate();
      // 环形小脉冲效果（CSS 过渡已定义，这里只做颜色回退）
      ringProgress.style.stroke = '#FFD6A5';
      setTimeout(() => ringProgress.style.stroke = '#7EC8E3', 600);
    }
    saveState();
  }

  function startFromInputs() {
    setMessage('');
    const h = clamp(parseInt(hoursInput.value || '0', 10), 0, 12);
    const m = clamp(parseInt(minutesInput.value || '0', 10), 0, 59);
    const s = clamp(parseInt(secondsInput.value || '0', 10), 0, 59);

    const totalMs = (h * 3600 + m * 60 + s) * 1000;
    if (!Number.isFinite(totalMs) || totalMs <= 0) {
      setMessage('请设置一个大于 0 的有效时长');
      return;
    }
    if (h === 12 && (m > 0 || s > 0)) {
      setMessage('最长支持 12 小时，已自动截断。');
    }

    state.durationMs = totalMs;
    state.endTime = Date.now() + totalMs;
    state.isRunning = true;
    state.isPaused = false;
    state.pausedAt = null;
    state.soundEnabled = !!soundToggle.checked;
    state.vibrateEnabled = !!vibrateToggle.checked;

    updateDisplay();
    saveState();
    startTick();
  }

  function pauseOrResume() {
    if (!state.isRunning) return; // 未开始不处理
    if (!state.isPaused) {
      // 进入暂停
      state.isPaused = true;
      state.pausedAt = Date.now();
      updateDisplay();
      saveState();
    } else {
      // 从暂停恢复：结束时间顺延暂停时长
      const now = Date.now();
      const pauseDuration = now - (state.pausedAt || now);
      state.endTime = (state.endTime || now) + pauseDuration;
      state.isPaused = false;
      state.pausedAt = null;
      updateDisplay();
      saveState();
      startTick();
    }
  }

  function resetAll() {
    clearInterval(timerId);
    timerId = null;
    state.isRunning = false;
    state.isPaused = false;
    state.pausedAt = null;
    state.endTime = null;
    state.durationMs = 0;
    updateDisplay();
    endsAtEl.textContent = '结束时间：—';
    setMessage('');
    saveState();
  }

  function applyPreset(ms) {
    const total = clamp(ms, 0, 12 * 3600 * 1000);
    const h = Math.floor(total / 3600000);
    const m = Math.floor((total % 3600000) / 60000);
    const s = Math.floor((total % 60000) / 1000);
    hoursInput.value = String(h);
    minutesInput.value = String(m);
    secondsInput.value = String(s);
    setMessage('已填充预设时长，请点击开始');
  }

  // 事件绑定
  presets.forEach(btn => {
    btn.addEventListener('click', () => {
      const ms = parseInt(btn.getAttribute('data-preset') || '0', 10);
      applyPreset(ms);
    });
  });
  startBtn.addEventListener('click', startFromInputs);
  pauseResumeBtn.addEventListener('click', pauseOrResume);
  resetBtn.addEventListener('click', resetAll);
  soundToggle.addEventListener('change', () => { state.soundEnabled = !!soundToggle.checked; saveState(); });
  vibrateToggle.addEventListener('change', () => { state.vibrateEnabled = !!vibrateToggle.checked; saveState(); });

  // 初始加载
  loadState();
  // 首次渲染
  updateDisplay();
})();
