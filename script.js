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
  
  // 模式与时间段 DOM
  const modeDurationRadio = document.getElementById('modeDuration');
  const modeScheduleRadio = document.getElementById('modeSchedule');
  const durationsFieldset = document.querySelector('fieldset.durations');
  const scheduleFieldset = document.querySelector('fieldset.schedule');
  const startTimeInput = document.getElementById('startTime');
  const endTimeInput = document.getElementById('endTime');

  // 表盘基础时间输入
  const clockBaseInput = document.getElementById('clockBase');

  // 模拟时钟 DOM
  const handHour = document.getElementById('handHour');
  const handMinute = document.getElementById('handMinute');
  const handSecond = document.getElementById('handSecond');
  const ticksGroup = document.getElementById('ticksGroup');

  // SVG 环形参数
  const R = 54; // 半径（与 SVG r 对应）
  const CIRCUMFERENCE = 2 * Math.PI * R;
  ringProgress.style.strokeDasharray = String(CIRCUMFERENCE);
  ringProgress.style.strokeDashoffset = String(CIRCUMFERENCE); // 进度 0

  // 模拟时钟：刻度
  function renderClockTicks() {
    if (!ticksGroup) return;
    while (ticksGroup.firstChild) ticksGroup.removeChild(ticksGroup.firstChild);
    for (let i = 0; i < 12; i++) {
      const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
      line.setAttribute('x1', '60');
      line.setAttribute('y1', '10');
      line.setAttribute('x2', '60');
      line.setAttribute('y2', '16');
      line.setAttribute('transform', `rotate(${i * 30} 60 60)`);
      ticksGroup.appendChild(line);
    }
  }

  // 状态
  let state = {
    durationMs: 0,
    endTime: null, // epoch 毫秒
    isRunning: false,
    isPaused: false,
    pausedAt: null, // epoch 毫秒
    startedAt: null, // 实际启动时间（epoch）
    pauseAccumMs: 0, // 累计暂停时长（毫秒）
    clockBaseHM: '', // 表盘基础时间 HH:MM
    mode: 'duration',
    scheduledStart: null, // 用于显示的计划开始时间（当日时刻）
    scheduledEnd: null,   // 用于显示的计划结束时间（当日时刻）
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

  // 解析今天 HH:MM 到时间戳（本地时区）
  function parseTodayTimeToTs(hm) {
    if (!hm || typeof hm !== 'string' || !hm.includes(':')) return null;
    const [hhStr, mmStr] = hm.split(':');
    const hh = clamp(parseInt(hhStr, 10), 0, 23);
    const mm = clamp(parseInt(mmStr, 10), 0, 59);
    const d = new Date();
    d.setHours(hh, mm, 0, 0);
    return d.getTime();
  }
  function tsToHM(ts) {
    if (typeof ts !== 'number') return '';
    const d = new Date(ts);
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    return `${hh}:${mm}`;
  }
  function hmToMs(hm) {
    if (!hm || typeof hm !== 'string' || !hm.includes(':')) return 0;
    const [hhStr, mmStr] = hm.split(':');
    const hh = clamp(parseInt(hhStr, 10), 0, 23);
    const mm = clamp(parseInt(mmStr, 10), 0, 59);
    return (hh * 60 + mm) * 60 * 1000;
  }
  function getClockBaseMs() {
    if (state.clockBaseHM && typeof state.clockBaseHM === 'string') {
      return hmToMs(state.clockBaseHM);
    }
    if (state.mode === 'schedule' && startTimeInput && startTimeInput.value) {
      return hmToMs(startTimeInput.value);
    }
    return 0;
  }

  function updateModeVisibility() {
    const isSchedule = state.mode === 'schedule';
    if (durationsFieldset) durationsFieldset.classList.toggle('hidden', isSchedule);
    const presetsEl = document.querySelector('.presets');
    if (presetsEl) presetsEl.classList.toggle('hidden', isSchedule);
    if (scheduleFieldset) scheduleFieldset.classList.toggle('hidden', !isSchedule);
  }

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
    // 显示模式相关的结束/计划信息
    if (state.mode === 'schedule') {
      const startStr = state.scheduledStart ? tsToHM(state.scheduledStart) : '—';
      const endStr = state.scheduledEnd ? tsToHM(state.scheduledEnd) : '—';
      endsAtEl.textContent = `开始：${startStr} | 结束：${endStr}`;
      return;
    }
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
    const disabledRun = state.isRunning; // 运行中禁用对应输入，避免混淆
    if (state.mode === 'schedule') {
      [startTimeInput, endTimeInput].forEach(i => { if (i) i.disabled = disabledRun; });
      [hoursInput, minutesInput, secondsInput].forEach(i => i.disabled = true);
    } else {
      [hoursInput, minutesInput, secondsInput].forEach(i => i.disabled = disabledRun);
      [startTimeInput, endTimeInput].forEach(i => { if (i) i.disabled = true; });
    }
    // 表盘基础时间允许随时调整，不禁用
    if (clockBaseInput) clockBaseInput.disabled = false;
  }

  function updateButtons() {
    pauseResumeBtn.textContent = state.isPaused ? '继续' : '暂停';
    startBtn.disabled = state.isRunning; // 已启动后禁用“开始”
    pauseResumeBtn.disabled = !state.isRunning; // 未开始禁用
  }

  // 虚拟模拟时钟：基于表盘基础时间与倒计时进度
  function updateAnalogClock() {
    if (!handHour || !handMinute || !handSecond) return;
    const baseMs = getClockBaseMs();
    let elapsedMs = 0;
    if (state.startedAt) {
      if (state.isPaused && typeof state.pausedAt === 'number') {
        elapsedMs = Math.max(0, (state.pausedAt - state.startedAt) - (state.pauseAccumMs || 0));
      } else {
        elapsedMs = Math.max(0, (Date.now() - state.startedAt) - (state.pauseAccumMs || 0));
      }
    }
    const dayMs = 24 * 60 * 60 * 1000;
    const virtualMs = (baseMs + elapsedMs) % dayMs;
    const totalSeconds = Math.floor(virtualMs / 1000);
    const s = totalSeconds % 60;
    const m = Math.floor((totalSeconds % 3600) / 60);
    const h = Math.floor(totalSeconds / 3600);
    const hourAngle = (h % 12) * 30 + m * 0.5 + s * (0.5 / 60);
    const minuteAngle = m * 6 + s * 0.1;
    const secondAngle = s * 6;
    handHour.setAttribute('transform', `rotate(${hourAngle} 60 60)`);
    handMinute.setAttribute('transform', `rotate(${minuteAngle} 60 60)`);
    handSecond.setAttribute('transform', `rotate(${secondAngle} 60 60)`);
  }

  function updateDisplay() {
    if (state.mode === 'schedule') {
      if (!state.isRunning || !state.endTime || !state.startedAt) {
        timeText.textContent = '00:00:00';
        setProgress(0);
        updateEndsAt();
        updateButtons();
        updateInputsDisabled();
        updateAnalogClock();
        return;
      }
      const now = Date.now();
      const endRef = state.isPaused ? state.pausedAt : state.endTime;
      let remaining = Math.max(0, endRef - now);
      timeText.textContent = formatTime(remaining);
      const progress = state.durationMs > 0 ? clamp((state.durationMs - remaining) / state.durationMs, 0, 1) : 0;
      setProgress(progress);
      updateEndsAt();
      updateButtons();
      updateInputsDisabled();
      updateAnalogClock();
      return;
    }

    // 原按时长模式
    if (!state.isRunning) {
      timeText.textContent = '00:00:00';
      setProgress(0);
      updateEndsAt();
      updateButtons();
      updateInputsDisabled();
      updateAnalogClock();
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
    updateAnalogClock();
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
        startedAt: state.startedAt,
        pauseAccumMs: state.pauseAccumMs,
        clockBaseHM: state.clockBaseHM,
        mode: state.mode,
        scheduledStart: state.scheduledStart,
        scheduledEnd: state.scheduledEnd,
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
      state.startedAt = typeof s.startedAt === 'number' ? s.startedAt : null;
      state.pauseAccumMs = Number(s.pauseAccumMs) || 0;
      state.clockBaseHM = typeof s.clockBaseHM === 'string' ? s.clockBaseHM : '';
      state.mode = s.mode === 'schedule' ? 'schedule' : 'duration';
      state.scheduledStart = typeof s.scheduledStart === 'number' ? s.scheduledStart : null;
      state.scheduledEnd = typeof s.scheduledEnd === 'number' ? s.scheduledEnd : null;
      state.soundEnabled = !!s.soundEnabled;
      state.vibrateEnabled = !!s.vibrateEnabled;

      // 若缺少 startedAt 且存在 endTime 与 durationMs，则推断
      if (!state.startedAt && typeof state.endTime === 'number' && typeof state.durationMs === 'number' && state.durationMs > 0) {
        state.startedAt = state.endTime - state.durationMs;
      }

      soundToggle.checked = state.soundEnabled;
      vibrateToggle.checked = state.vibrateEnabled;
      // 同步单选框
      if (modeDurationRadio) modeDurationRadio.checked = state.mode === 'duration';
      if (modeScheduleRadio) modeScheduleRadio.checked = state.mode === 'schedule';
      updateModeVisibility();
      // 同步时间输入框值
      if (startTimeInput && state.scheduledStart) startTimeInput.value = tsToHM(state.scheduledStart);
      if (endTimeInput && state.scheduledEnd) endTimeInput.value = tsToHM(state.scheduledEnd);
      if (clockBaseInput && state.clockBaseHM) clockBaseInput.value = state.clockBaseHM;

      // 恢复计时
      if (state.isRunning) {
        const now = Date.now();
        if (state.mode === 'schedule') {
          if (state.endTime && now >= state.endTime) {
            finishTimer(true);
          } else {
            startTick();
          }
        } else {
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
      // 时间段模式：到达结束时间后结束；否则更新显示
      if (state.mode === 'schedule') {
        const now = Date.now();
        if (state.endTime && now >= state.endTime) { finishTimer(); return; }
        updateDisplay();
        saveState(true);
        return;
      }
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

  function startFromSchedule() {
    setMessage('');
    const startVal = startTimeInput?.value || '';
    const endVal = endTimeInput?.value || '';
    const startTs = parseTodayTimeToTs(startVal);
    const endTs = parseTodayTimeToTs(endVal);
    if (!startTs || !endTs) { setMessage('请设置开始时间与结束时间'); return; }
    if (endTs <= startTs) { setMessage('结束时间必须晚于开始时间（同一天）'); return; }

    const totalMs = Math.max(0, endTs - startTs);
    state.mode = 'schedule';
    state.durationMs = totalMs;
    state.startedAt = Date.now();
    state.pauseAccumMs = 0;
    state.endTime = state.startedAt + totalMs;
    state.isRunning = true;
    state.isPaused = false;
    state.pausedAt = null;
    state.soundEnabled = !!soundToggle.checked;
    state.vibrateEnabled = !!vibrateToggle.checked;
    state.clockBaseHM = (clockBaseInput && clockBaseInput.value && clockBaseInput.value.includes(':'))
      ? clockBaseInput.value
      : (startVal || state.clockBaseHM || '09:00');
    // 用于显示
    state.scheduledStart = startTs;
    state.scheduledEnd = endTs;

    updateModeVisibility();
    updateDisplay();
    saveState();
    startTick();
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

    state.mode = 'duration';
    state.durationMs = totalMs;
    state.startedAt = Date.now();
    state.pauseAccumMs = 0;
    state.endTime = state.startedAt + totalMs;
    state.isRunning = true;
    state.isPaused = false;
    state.pausedAt = null;
    state.soundEnabled = !!soundToggle.checked;
    state.vibrateEnabled = !!vibrateToggle.checked;
    state.clockBaseHM = (clockBaseInput && clockBaseInput.value && clockBaseInput.value.includes(':'))
      ? clockBaseInput.value
      : (state.clockBaseHM || '09:00');

    updateModeVisibility();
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
      // 若为时间段模式，同时顺延计划结束时间
      if (state.mode === 'schedule' && typeof state.scheduledEnd === 'number') {
        state.scheduledEnd = state.scheduledEnd + pauseDuration;
      }
      // 累计暂停时长用于表盘推进
      state.pauseAccumMs = (state.pauseAccumMs || 0) + pauseDuration;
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
    state.startedAt = null;
    state.pauseAccumMs = 0;
    state.endTime = null;
    state.durationMs = 0;
    // 清除时间段信息
    state.scheduledStart = null;
    state.scheduledEnd = null;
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

  startBtn.addEventListener('click', () => {
    if (state.mode === 'schedule') startFromSchedule();
    else startFromInputs();
  });
  pauseResumeBtn.addEventListener('click', pauseOrResume);
  resetBtn.addEventListener('click', resetAll);
  soundToggle.addEventListener('change', () => { state.soundEnabled = !!soundToggle.checked; saveState(); });
  vibrateToggle.addEventListener('change', () => { state.vibrateEnabled = !!vibrateToggle.checked; saveState(); });
  if (modeDurationRadio) modeDurationRadio.addEventListener('change', () => { if (modeDurationRadio.checked) { state.mode = 'duration'; updateModeVisibility(); updateDisplay(); saveState(); } });
  if (modeScheduleRadio) modeScheduleRadio.addEventListener('change', () => { if (modeScheduleRadio.checked) { state.mode = 'schedule'; updateModeVisibility(); updateDisplay(); saveState(); } });
  if (clockBaseInput) clockBaseInput.addEventListener('change', () => { state.clockBaseHM = clockBaseInput.value || ''; saveState(); updateAnalogClock(); });

  // 初始加载
  renderClockTicks();
  loadState();
  // 首次渲染
  updateDisplay();
})();
