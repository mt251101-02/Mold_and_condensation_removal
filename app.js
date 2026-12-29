(() => {
  "use strict";

  const STORAGE_KEY = "moldguard_notifications_v2";
  const FOCUS_ZONE = "창문 · 외벽";

  const HYSTERESIS = {
    rhEnter: 65,
    rhExit: 58,
    marginEnter: 1.0,
    marginExit: 2.5,
  };

  // ------------------------------------------------------------------
  // 상태
  // ------------------------------------------------------------------
  const state = {
    connection: "disconnected", // disconnected | connected | simulating
    mode: "AUTO",               // AUTO | MANUAL

    ep: 0,
    stage: 0,                   // 0: IDLE, 1: WATCH, 2: CLEANING, 3: POST_CARE
    t: 23.0,
    h: 52,
    surfaceTemp: 19.5,
    surfaceTempFromHardware: false,
    cam: "OFF",                 // OFF | ON
    detect: "NONE",             // NONE | MOLD | CONDENSATION
    servo: "IDLE",              // IDLE | CLEANING | DONE
    careWarning: false,
    lastCareIso: null,
    pendingManualOverride: false,

    lastRx: null,
    rxCount: 0,
    txCount: 0,
    parseErrors: 0,
    suppressedCount: 0,

    notifiedKeys: new Set(),
    timeline: loadSavedTimeline(),
    logs: [],
    simTimers: [],

    // Web Serial 핸들
    port: null,
    reader: null,
    readAbort: false,
    lineBuffer: "",
  };

  // ------------------------------------------------------------------
  // DOM 캐시
  // ------------------------------------------------------------------
  const $ = (id) => document.getElementById(id);
  const el = {
    portStatusBadge: $("portStatusBadge"),
    portStatusText: $("portStatusText"),
    btnConnect: $("btnConnect"),
    btnDisconnect: $("btnDisconnect"),
    btnSimToggle: $("btnSimToggle"),
    btnDrawerToggle: $("btnDrawerToggle"),
    parseErrBadge: $("parseErrBadge"),

    systemBanner: $("systemBanner"),
    systemBannerTitle: $("systemBannerTitle"),
    systemBannerText: $("systemBannerText"),
    btnBannerReconnect: $("btnBannerReconnect"),
    btnBannerClose: $("btnBannerClose"),

    simBar: $("simBar"),
    btnSimMoldAuto: $("btnSimMoldAuto"),
    btnSimCondAuto: $("btnSimCondAuto"),
    btnSimStop: $("btnSimStop"),
    btnSimStage1: $("btnSimStage1"),
    btnSimStage2Cond: $("btnSimStage2Cond"),
    btnSimStage2Mold: $("btnSimStage2Mold"),
    btnSimStage3: $("btnSimStage3"),
    btnSimDupTest: $("btnSimDupTest"),
    btnSimErrTest: $("btnSimErrTest"),
    simTemp: $("simTemp"),
    simTempVal: $("simTempVal"),
    simHum: $("simHum"),
    simHumVal: $("simHumVal"),
    simSurfTemp: $("simSurfTemp"),
    simSurfTempVal: $("simSurfTempVal"),
    btnApplyEnv: $("btnApplyEnv"),
    chkAutoEval: $("chkAutoEval"),

    toastStack: $("toastStack"),

    heroCard: $("heroCard"),
    heroIcon: $("heroIcon"),
    stageChip: $("stageChip"),
    epChip: $("epChip"),
    heroTitle: $("heroTitle"),
    heroSub: $("heroSub"),
    modeBadge: $("modeBadge"),
    stepper: $("stepper"),

    valTemp: $("valTemp"),
    valHum: $("valHum"),
    humStatusText: $("humStatusText"),
    valDew: $("valDew"),
    dewStatusText: $("dewStatusText"),
    surfSummaryTitle: $("surfSummaryTitle"),
    surfTempNote: $("surfTempNote"),
    riskBadge: $("riskBadge"),
    moldIndexBar: $("moldIndexBar"),
    moldIndexText: $("moldIndexText"),

    camDot: $("camDot"),
    camTag: $("camTag"),
    servoDot: $("servoDot"),
    servoTag: $("servoTag"),
    detectDot: $("detectDot"),
    detectTag: $("detectTag"),

    zoneStateBadge: $("zoneStateBadge"),
    wallStatusHint: $("wallStatusHint"),
    condHighlight: $("condHighlight"),
    moldHighlight: $("moldHighlight"),
    condDrops: $("condDrops"),
    moldSpots: $("moldSpots"),
    lensOverlay: $("lensOverlay"),
    lensEye: $("lensEye"),
    servoArm: $("servoArm"),
    servoArmRotor: $("servoArmRotor"),
    armShaft: $("armShaft"),
    armHead: $("armHead"),
    svgCaption: $("svgCaption"),

    btnModeAuto: $("btnModeAuto"),
    btnModeManual: $("btnModeManual"),
    btnCleanCond: $("btnCleanCond"),
    btnCleanMold: $("btnCleanMold"),
    btnRescan: $("btnRescan"),
    btnResetEp: $("btnResetEp"),

    unreadBadge: $("unreadBadge"),
    btnMarkAllRead: $("btnMarkAllRead"),
    btnClearTimeline: $("btnClearTimeline"),
    postCareCard: $("postCareCard"),
    careCardTime: $("careCardTime"),
    careChecklist: $("careChecklist"),
    btnCareRescan: $("btnCareRescan"),
    btnCareClean2: $("btnCareClean2"),
    btnCareReset: $("btnCareReset"),
    timelineList: $("timelineList"),
    timelineEmpty: $("timelineEmpty"),

    serialDrawer: $("serialDrawer"),
    btnDrawerClose: $("btnDrawerClose"),
    statRx: $("statRx"),
    statTx: $("statTx"),
    statErr: $("statErr"),
    dedupCount: $("dedupCount"),
    btnCopyLog: $("btnCopyLog"),
    btnClearLog: $("btnClearLog"),
    manualJsonInput: $("manualJsonInput"),
    btnInjectJson: $("btnInjectJson"),
    logView: $("logView"),
  };

  // ------------------------------------------------------------------
  // 날짜·시간 포맷 & 저장소
  // ------------------------------------------------------------------
  function pad2(n) {
    return String(n).padStart(2, "0");
  }

  function formatDateTime(date = new Date()) {
    const y = date.getFullYear();
    const m = pad2(date.getMonth() + 1);
    const d = pad2(date.getDate());
    const hh = pad2(date.getHours());
    const mm = pad2(date.getMinutes());
    const ss = pad2(date.getSeconds());
    return `${y}.${m}.${d} ${hh}:${mm}:${ss}`;
  }

  function formatTime(date = new Date()) {
    return `${pad2(date.getHours())}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())}`;
  }

  function loadSavedTimeline() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.slice(0, 80) : [];
    } catch (_) {
      return [];
    }
  }

  function saveTimeline() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state.timeline.slice(0, 80)));
    } catch (_) {}
  }

  // ------------------------------------------------------------------
  // Magnus 이슬점 계산
  // ------------------------------------------------------------------
  function calcDewPoint(tempC, rhPct) {
    const safeRh = Math.min(100, Math.max(1, Number(rhPct)));
    const t = Number(tempC);
    const gamma = Math.log(safeRh / 100) + (17.62 * t) / (243.12 + t);
    return (243.12 * gamma) / (17.62 - gamma);
  }

  function calcRiskInfo(t, rh, ts, stage) {
    const td = calcDewPoint(t, rh);
    const margin = ts - td;
    const rhScore = Math.max(0, Math.min(100, ((rh - 35) / 55) * 100));
    const condBoost = margin <= 0 ? 35 : margin <= 1.5 ? 20 : margin <= 3 ? 8 : 0;
    const index = Math.round(Math.min(100, Math.max(rhScore, rhScore * 0.78 + condBoost)));

    if (stage === 3) return { code: "POST_CARE", label: "추가 관리", td, margin, index };
    if (stage === 2) return { code: "CRITICAL", label: "청소 중", td, margin, index };
    if (stage === 1 || rh >= HYSTERESIS.rhEnter || margin <= HYSTERESIS.marginEnter) {
      return {
        code: rh >= 75 || margin <= 0 ? "HIGH" : "WATCH",
        label: rh >= 75 || margin <= 0 ? "위험" : "주의",
        td,
        margin,
        index,
      };
    }
    return { code: "SAFE", label: "안전", td, margin, index };
  }

  // ------------------------------------------------------------------
  // 알림 문구 (앱 사용자 친화 한국어)
  // ------------------------------------------------------------------
  function stageMeta(stage, detect, manualOverride) {
    const manualPrefix = manualOverride ? "[수동] " : "";
    if (stage === 1) {
      return {
        icon: "👀",
        chip: "1단계 · 주의 및 렌즈 ON",
        heroTitle: "습도가 올라가 렌즈를 켰어요",
        heroSub: "창문·벽 주변 결로·곰팡이 조건이 감지돼 허스키렌즈로 확인 중이에요. 주의해 주세요.",
        title: `${manualPrefix}습도 주의 · 렌즈 켜짐`,
        msg: "온·습도 위험 조건이 감지되어 허스키렌즈를 켰어요. 창문·벽 구역에 주의하세요.",
      };
    }
    if (stage === 2) {
      const isCond = detect === "CONDENSATION";
      return {
        icon: isCond ? "💧" : "🧹",
        chip: isCond ? "2단계 · 결로 닦기 중" : "2단계 · 곰팡이 청소 중",
        heroTitle: isCond ? "결로를 감지해 닦고 있어요" : "곰팡이를 감지해 청소 중이에요",
        heroSub: "1차 자동 청소가 진행 중이니 잠시 이 구역에 머무르지 마세요.",
        title: `${manualPrefix}${isCond ? "결로" : "곰팡이"} 감지 · 1차 청소 시작`,
        msg: `허스키렌즈에 ${isCond ? "결로" : "곰팡이"}가 감지되어 창문·외벽 구역에 1차 청소를 시작했어요. 잠시 머무르지 마세요.`,
      };
    }
    if (stage === 3) {
      return {
        icon: "✨",
        chip: "3단계 · 완료 및 관리 안내",
        heroTitle: "1차 청소 완료 · 환기해 주세요",
        heroSub: "잔여 포자나 결로가 남을 수 있어요. 오른쪽 체크리스트로 마무리 관리를 확인해 주세요.",
        title: `${manualPrefix}1차 청소 완료 · 추가 관리 권장`,
        msg: "1차 청소를 완료했어요. 잔여 포자나 결로가 남을 수 있으니 추가 청소 및 환기·제습 관리를 권장합니다.",
      };
    }
    return {
      icon: "✓",
      chip: "평상시 · 절전 대기",
      heroTitle: "지금은 쾌적하고 안전해요",
      heroSub: "전력을 아끼기 위해 허스키렌즈는 꺼져 있고, 온·습도만 조용히 확인 중이에요.",
      title: "대기 상태",
      msg: "",
    };
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  // ------------------------------------------------------------------
  // 로그 / 배너 / 푸시 알림
  // ------------------------------------------------------------------
  function addLog(dir, text) {
    state.logs.push(`[${formatDateTime()}] ${dir}: ${text}`);
    if (state.logs.length > 300) state.logs.shift();
    el.logView.textContent = state.logs.join("\n");
    el.logView.scrollTop = el.logView.scrollHeight;
    renderLogMeta();
  }

  function showBanner(title, text, { showReconnect = false } = {}) {
    el.systemBannerTitle.textContent = title;
    el.systemBannerText.textContent = text;
    el.btnBannerReconnect.classList.toggle("hidden", !showReconnect);
    el.systemBanner.classList.remove("hidden");
  }

  function hideBanner() {
    el.systemBanner.classList.add("hidden");
  }

  function showPush(title, msg, { icon = "🔔", stage = 0, timeText = formatTime(), durationMs = 5200 } = {}) {
    const toast = document.createElement("div");
    toast.className = "push-toast";
    toast.dataset.stage = String(stage);
    toast.innerHTML = `
      <div class="push-icon" aria-hidden="true">${icon}</div>
      <div class="push-content">
        <div class="push-head">
          <strong>${escapeHtml(title)}</strong>
          <span>${escapeHtml(timeText)}</span>
        </div>
        <p class="push-msg">${escapeHtml(msg)}</p>
      </div>
      <button class="push-close" aria-label="알림 닫기">×</button>
    `;
    toast.querySelector(".push-close").addEventListener("click", () => toast.remove());
    el.toastStack.prepend(toast);
    if (el.toastStack.children.length > 3) {
      el.toastStack.lastElementChild.remove();
    }
    if (durationMs > 0) {
      setTimeout(() => {
        if (toast.isConnected) toast.remove();
      }, durationMs);
    }
  }

  // ------------------------------------------------------------------
  // 핵심 상태머신
  // ------------------------------------------------------------------
  function processPacket(packet, { manualOverride = false } = {}) {
    if (!packet || typeof packet !== "object") return;

    const ep = Number.isFinite(Number(packet.ep)) ? Number(packet.ep) : state.ep;
    const stage = Number.isFinite(Number(packet.stage)) ? Number(packet.stage) : state.stage;

    if (Number.isFinite(Number(packet.t))) state.t = Number(packet.t);
    if (Number.isFinite(Number(packet.h))) state.h = Number(packet.h);
    if (Number.isFinite(Number(packet.ts))) {
      state.surfaceTemp = Number(packet.ts);
      state.surfaceTempFromHardware = true;
    }
    if (packet.cam === "ON" || packet.cam === "OFF") state.cam = packet.cam;
    if (["NONE", "MOLD", "CONDENSATION"].includes(packet.detect)) state.detect = packet.detect;
    if (["IDLE", "CLEANING", "DONE"].includes(packet.servo)) state.servo = packet.servo;
    if (typeof packet.careWarning === "boolean") state.careWarning = packet.careWarning;

    const now = new Date();
    const dtStr = formatDateTime(now);
    state.lastRx = now;
    state.ep = ep;
    state.stage = stage;

    if (stage >= 1 && stage <= 3) {
      const effectiveManual = manualOverride || (state.pendingManualOverride && (stage === 2 || stage === 3));
      const key = `${ep}:${stage}`;
      if (state.notifiedKeys.has(key)) {
        state.suppressedCount += 1;
        addLog("DEDUP", `중복 알림 억제 (${key})`);
      } else {
        state.notifiedKeys.add(key);
        const meta = stageMeta(stage, state.detect, effectiveManual);
        const entry = {
          id: `${Date.now()}-${Math.random().toString(16).slice(2, 6)}`,
          dateTime: dtStr,
          timeOnly: formatTime(now),
          ep,
          stage,
          detect: state.detect,
          zone: FOCUS_ZONE,
          manualOverride: effectiveManual,
          read: false,
          icon: meta.icon,
          title: meta.title,
          msg: meta.msg,
          t: state.t,
          h: state.h,
        };
        state.timeline.unshift(entry);
        if (state.timeline.length > 80) state.timeline.pop();
        saveTimeline();

        if (stage === 3) {
          state.careWarning = true;
          state.lastCareIso = dtStr;
          state.pendingManualOverride = false;
        }

        showPush(meta.title, meta.msg, {
          icon: meta.icon,
          stage,
          timeText: formatTime(now),
          durationMs: stage === 3 ? 7500 : 5000,
        });
      }
    }

    renderAll();
  }

  function resetEpisode({ sendCmd = true, reason = "초기화" } = {}) {
    clearSimTimers();
    if (sendCmd) sendCommand("CMD:RESET_EP");
    state.stage = 0;
    state.cam = "OFF";
    state.detect = "NONE";
    state.servo = "IDLE";
    state.careWarning = false;
    el.careChecklist.querySelectorAll('input[type="checkbox"]').forEach((c) => (c.checked = false));
    updateCareResetButton();
    addLog("SYS", `에피소드 초기화 (${reason})`);
    showPush("대기 상태로 돌아갔어요", "온·습도 감지 모드로 다시 시작합니다.", { icon: "✓", stage: 0, durationMs: 3000 });
    renderAll();
  }

  function setMode(nextMode) {
    state.mode = nextMode;
    sendCommand(nextMode === "AUTO" ? "CMD:MODE_AUTO" : "CMD:MODE_MANUAL");
    renderAll();
  }

  function triggerManualClean(targetType) {
    clearSimTimers();
    sendCommand(targetType === "MOLD" ? "CMD:CLEAN_MOLD" : "CMD:CLEAN_COND");

    // 실제 USB 연결 중이면 아두이노가 서보 동작 시작(stage 2) / 종료(stage 3)를 보내도록 기다림
    if (state.connection === "connected") {
      state.pendingManualOverride = true;
      showPush(
        `${targetType === "MOLD" ? "곰팡이" : "결로"} 청소 명령 전송`,
        "아두이노 서보모터가 작동하면 진행 상태가 실시간으로 표시됩니다.",
        { icon: targetType === "MOLD" ? "🧹" : "💧", stage: 2, durationMs: 2800 }
      );
      return;
    }

    const targetEp = state.stage === 1 && state.ep > 0 ? state.ep : state.ep + 1;
    state.connection = "simulating";

    processPacket(
      {
        ep: targetEp,
        stage: 2,
        t: state.t,
        h: Math.max(state.h, 72),
        cam: "ON",
        detect: targetType,
        servo: "CLEANING",
      },
      { manualOverride: true }
    );

    state.simTimers.push(
      setTimeout(() => {
        processPacket(
          {
            ep: targetEp,
            stage: 3,
            t: Number((state.t - 0.3).toFixed(1)),
            h: Math.max(state.h - 3, 68),
            cam: "ON",
            detect: targetType,
            servo: "DONE",
            careWarning: true,
          },
          { manualOverride: true }
        );
      }, 2400)
    );
  }

  function triggerRescan() {
    sendCommand("CMD:RESCAN");
    addLog("SYS", "허스키렌즈 재확인 요청");
    if (state.cam === "OFF") state.cam = "ON";
    showPush("다시 확인 중이에요", "허스키렌즈로 창문·외벽 상태를 다시 점검하고 있어요.", { icon: "👀", stage: 1, durationMs: 3200 });
    renderAll();
  }

  // ------------------------------------------------------------------
  // Web Serial API (already open 자동 복구 + 종료 시 깔끔히 닫기)
  // ------------------------------------------------------------------
  function isWebSerialSupported() {
    return typeof navigator !== "undefined" && "serial" in navigator;
  }

  function handleSerialDataLine(rawLine) {
    const line = rawLine.trim();
    if (!line) return;
    state.rxCount += 1;
    addLog("RX", line);
    try {
      const data = JSON.parse(line);
      processPacket(data);
    } catch (err) {
      state.parseErrors += 1;
      addLog("ERR", `JSON 파싱 실패: ${err.message} | ${line}`);
      renderLogMeta();
    }
  }

  function attachConnectedPort(port) {
    state.port = port;
    state.readAbort = false;
    state.lineBuffer = "";
    state.connection = "connected";
    hideBanner();
    renderAll();
    readSerialLoop(port);
  }

  async function connectUsb() {
    if (!window.isSecureContext && location.hostname !== "localhost" && location.hostname !== "127.0.0.1") {
      showBanner("연결 안내", "USB 연결은 http://localhost 또는 HTTPS 환경에서만 동작해요. 지금은 [시연하기]로 테스트할 수 있어요.");
      return;
    }
    if (!isWebSerialSupported()) {
      showBanner("브라우저 안내", "데스크톱 Chrome 또는 Edge에서 USB 연결이 가능해요.");
      return;
    }
    if (state.connection === "connected" && state.port) {
      showPush("이미 연결되어 있어요", "아두이노와 정상 통신 중입니다.", { icon: "✓", stage: 0, durationMs: 2500 });
      return;
    }

    try {
      clearSimTimers();
      const port = await navigator.serial.requestPort();

      // 같은 탭에서 이미 열려있는 포트면 에러 대신 그대로 재사용
      if (port.readable) {
        addLog("SYS", "이미 열려 있는 포트를 재사용해 수신을 재개합니다.");
        attachConnectedPort(port);
        showPush("USB 연결됨", "열려 있던 포트에 다시 연결했어요.", { icon: "🔌", stage: 0, durationMs: 3000 });
        return;
      }

      await port.open({ baudRate: 115200 });
      addLog("SYS", "USB 시리얼 포트 연결됨 (115200 baud)");
      attachConnectedPort(port);
      showPush("USB 연결 완료", "아두이노 데이터를 실시간으로 받기 시작했어요.", { icon: "🔌", stage: 0, durationMs: 3200 });
    } catch (err) {
      const msg = String((err && err.message) || err || "");
      addLog("ERR", `USB 연결 실패: ${msg}`);

      if (msg.toLowerCase().includes("already open")) {
        showBanner(
          "포트가 다른 곳에서 사용 중이에요",
          "① Arduino IDE의 시리얼 모니터·플로터를 닫고, ② 다른 브라우저 탭을 닫은 뒤 다시 눌러 주세요. (안 되면 USB를 뺐다 3초 뒤 다시 꽂기)",
          { showReconnect: true }
        );
      } else if (err && err.name === "NotFoundError") {
        // 사용자가 포트 선택 창을 취소함
      } else {
        showBanner("USB 연결 실패", `${msg} — 케이블과 포트 점유 상태를 확인해 주세요.`, { showReconnect: true });
      }
      state.connection = "disconnected";
      renderAll();
    }
  }

  async function readSerialLoop(port) {
    const decoder = new TextDecoder();
    while (port.readable && !state.readAbort) {
      let reader;
      try {
        reader = port.readable.getReader();
      } catch (err) {
        addLog("ERR", `Reader 획득 실패: ${err.message || err}`);
        break;
      }
      state.reader = reader;
      try {
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          if (!value) continue;
          state.lineBuffer += decoder.decode(value, { stream: true });
          const lines = state.lineBuffer.split(/\r?\n/);
          state.lineBuffer = lines.pop() || "";
          for (const line of lines) handleSerialDataLine(line);
        }
      } catch (err) {
        if (!state.readAbort) {
          addLog("ERR", `수신 중단: ${err.message || err}`);
          handleUnexpectedDisconnect();
        }
        break;
      } finally {
        try { reader.releaseLock(); } catch (_) {}
        state.reader = null;
      }
    }
  }

  function handleUnexpectedDisconnect() {
    state.port = null;
    state.connection = "disconnected";
    state.lineBuffer = "";
    showBanner("USB 연결이 끊어졌어요", "케이블이 분리되었는지 확인한 뒤 다시 연결해 주세요.", { showReconnect: true });
    renderAll();
  }

  async function disconnectUsb() {
    state.readAbort = true;
    try { if (state.reader) await state.reader.cancel(); } catch (_) {}
    try { if (state.port) await state.port.close(); } catch (_) {}
    state.port = null;
    state.connection = "disconnected";
    addLog("SYS", "USB 연결 해제됨");
    renderAll();
  }

  async function sendCommand(cmd) {
    state.txCount += 1;
    addLog("TX", cmd);
    if (state.port && state.port.writable) {
      const encoder = new TextEncoder();
      const writer = state.port.writable.getWriter();
      try {
        await writer.write(encoder.encode(cmd + "\n"));
      } catch (err) {
        addLog("ERR", `TX 실패: ${err.message || err}`);
      } finally {
        writer.releaseLock();
      }
    }
  }

  if (isWebSerialSupported()) {
    navigator.serial.addEventListener("disconnect", () => {
      if (state.connection === "connected") handleUnexpectedDisconnect();
    });
  }

  // 탭 새로고침/종료 시 포트가 "already open"으로 남지 않도록 정리
  window.addEventListener("beforeunload", () => {
    if (state.port) {
      state.readAbort = true;
      try { if (state.reader) state.reader.cancel(); } catch (_) {}
      try { state.port.close(); } catch (_) {}
    }
  });

  // ------------------------------------------------------------------
  // 시뮬레이터
  // ------------------------------------------------------------------
  function clearSimTimers() {
    state.simTimers.forEach((id) => clearTimeout(id));
    state.simTimers = [];
  }

  function simulatePacket(payload) {
    if (state.connection !== "connected") state.connection = "simulating";
    handleSerialDataLine(JSON.stringify(payload));
  }

  function runAutoScenario(detectType) {
    clearSimTimers();
    const ep = state.ep + 1;
    const isMold = detectType === "MOLD";
    const t1 = isMold ? 23.1 : 21.8;
    const h1 = isMold ? 82 : 79;

    simulatePacket({ ep, stage: 1, t: t1, h: h1, cam: "ON", detect: "NONE", servo: "IDLE" });
    state.simTimers.push(setTimeout(() => {
      simulatePacket({
        ep, stage: 2, t: Number((t1 + 0.3).toFixed(1)), h: h1 + 2,
        cam: "ON", detect: detectType, servo: "CLEANING",
      });
    }, 2400));
    state.simTimers.push(setTimeout(() => {
      simulatePacket({
        ep, stage: 3, t: Number((t1 - 0.3).toFixed(1)), h: h1 - 3,
        cam: "ON", detect: detectType, servo: "DONE", careWarning: true,
      });
    }, 5400));
  }

  function applySliderEnv() {
    const t = Number(el.simTemp.value);
    const h = Number(el.simHum.value);
    const ts = Number(el.simSurfTemp.value);
    state.t = t;
    state.h = h;
    state.surfaceTemp = ts;
    state.surfaceTempFromHardware = false;

    const td = calcDewPoint(t, h);
    const margin = ts - td;
    const enterHit = h >= HYSTERESIS.rhEnter || margin <= HYSTERESIS.marginEnter;
    const exitHit = h <= HYSTERESIS.rhExit && margin >= HYSTERESIS.marginExit;

    if (el.chkAutoEval.checked) {
      if (state.stage === 0 && enterHit) {
        simulatePacket({ ep: state.ep + 1, stage: 1, t, h, cam: "ON", detect: "NONE", servo: "IDLE" });
      } else if (state.stage === 1 && exitHit) {
        resetEpisode({ sendCmd: false, reason: "안전 범위 복귀" });
      }
    }
    renderAll();
  }

  // ------------------------------------------------------------------
  // 렌더링
  // ------------------------------------------------------------------
  function renderLogMeta() {
    el.statRx.textContent = String(state.rxCount);
    el.statTx.textContent = String(state.txCount);
    el.statErr.textContent = String(state.parseErrors);
    el.dedupCount.textContent = String(state.suppressedCount);
    el.parseErrBadge.textContent = String(state.parseErrors);
    el.parseErrBadge.classList.toggle("hidden", state.parseErrors === 0);
  }

  function renderWallSvg() {
    const isCond = state.detect === "CONDENSATION";
    const isMold = state.detect === "MOLD";
    const active = state.stage >= 1;

    el.lensOverlay.classList.toggle("hidden", state.cam !== "ON");
    el.lensEye.setAttribute("fill", state.cam === "ON" ? "#f59e0b" : "#64748b");

    el.condHighlight.classList.toggle("hidden", !(active && isCond));
    el.moldHighlight.classList.toggle("hidden", !(active && isMold));
    el.condDrops.classList.toggle("hidden", !(active && isCond));
    el.moldSpots.classList.toggle("hidden", !(active && isMold));

    el.wallStatusHint.textContent =
      active && isMold
        ? state.stage === 2 ? "곰팡이 1차 청소 중..." : "추가 관리 권장"
        : "깨끗하게 유지 중";

    const showArm = state.servo === "CLEANING" || state.servo === "DONE";
    el.servoArm.classList.toggle("hidden", !showArm);
    if (showArm) {
      const armX = isCond ? 170 : 470;
      el.servoArm.setAttribute("transform", `translate(${armX}, 186)`);
      el.armShaft.setAttribute("stroke", isCond ? "#0284c7" : "#e11d48");
      el.armHead.setAttribute("fill", isCond ? "#0369a1" : "#be123c");
    }
    el.servoArmRotor.classList.toggle("sweeping", state.servo === "CLEANING");

    el.zoneStateBadge.dataset.stage = String(state.stage);
    el.zoneStateBadge.textContent =
      state.stage === 1 ? "렌즈 확인 중"
      : state.stage === 2 ? (isCond ? "결로 닦는 중" : "곰팡이 청소 중")
      : state.stage === 3 ? "관리 필요"
      : "대기 중";

    el.svgCaption.textContent =
      state.stage === 0 ? "허스키렌즈가 절전(OFF) 상태로 창문 · 외벽을 대기 중입니다"
      : state.stage === 1 ? "온·습도 조건 충족으로 허스키렌즈가 켜져 창문과 벽면을 살피고 있어요"
      : state.stage === 2 ? (isCond ? "창문 결로가 감지돼 와이퍼 모형이 닦고 있어요" : "벽면 곰팡이가 감지돼 청소 모형이 작동 중이에요")
      : "1차 청소가 끝났지만 잔여 포자·결로가 남을 수 있어 추가 관리가 필요해요";
  }

  function renderTimeline() {
    const unread = state.timeline.filter((x) => !x.read).length;
    el.unreadBadge.textContent = String(unread);
    el.unreadBadge.classList.toggle("hidden", unread === 0);
    el.timelineEmpty.classList.toggle("hidden", state.timeline.length > 0);

    Array.from(el.timelineList.querySelectorAll(".notif-item")).forEach((n) => n.remove());
    if (!state.timeline.length) return;

    const html = state.timeline
      .map((item) => {
        const targetTag =
          item.detect === "MOLD"
            ? `<span class="n-tag mold">벽면 · 곰팡이</span>`
            : item.detect === "CONDENSATION"
            ? `<span class="n-tag cond">창문 · 결로</span>`
            : `<span class="n-tag">창문 · 외벽</span>`;
        const manualTag = item.manualOverride ? `<span class="n-tag manual">수동</span>` : "";
        return `
          <article class="notif-item ${item.read ? "" : "unread"}" data-id="${item.id}" data-stage="${item.stage}" data-detect="${item.detect}">
            <div class="notif-icon" aria-hidden="true">${item.icon || "🔔"}</div>
            <div class="notif-body">
              <div class="notif-top">
                <span class="notif-title">
                  ${item.read ? "" : `<span class="unread-dot" aria-label="읽지 않음"></span>`}
                  ${escapeHtml(item.title)}
                </span>
              </div>
              <p class="notif-msg">${escapeHtml(item.msg)}</p>
              <div class="notif-meta">
                <span class="notif-datetime">${escapeHtml(item.dateTime || item.timeOnly || "")}</span>
                <div class="notif-tags">
                  ${targetTag}
                  ${manualTag}
                </div>
              </div>
            </div>
          </article>
        `;
      })
      .join("");
    el.timelineList.insertAdjacentHTML("beforeend", html);
  }

  function updateCareResetButton() {
    const checked = el.careChecklist.querySelectorAll('input[type="checkbox"]:checked').length;
    el.btnCareReset.disabled = checked === 0;
  }

  function renderAll() {
    // 헤더 상태
    el.portStatusBadge.dataset.state = state.connection;
    el.portStatusText.textContent =
      state.connection === "connected" ? "USB 연결됨"
      : state.connection === "simulating" ? "시연 모드"
      : "연결 안 됨";
    el.btnConnect.classList.toggle("hidden", state.connection === "connected");
    el.btnDisconnect.classList.toggle("hidden", state.connection !== "connected");

    // 히어로 카드
    const meta = stageMeta(state.stage, state.detect, false);
    el.heroCard.dataset.stage = String(state.stage);
    el.heroIcon.textContent = meta.icon;
    el.stageChip.textContent = meta.chip;
    el.heroTitle.textContent = meta.heroTitle;
    el.heroSub.textContent = meta.heroSub;
    el.epChip.textContent = state.lastRx ? `최근 수신 ${formatTime(state.lastRx)}` : "아직 수신 없음";
    el.modeBadge.textContent = state.mode === "AUTO" ? "자동 관리" : "수동 제어";

    // 진행 바
    el.stepper.querySelectorAll(".flow-step").forEach((node) => {
      const s = Number(node.dataset.step);
      node.classList.toggle("active", s === state.stage);
      node.classList.toggle("done", state.stage > s);
    });

    // 핵심 수치 & 결로 여유
    const risk = calcRiskInfo(state.t, state.h, state.surfaceTemp, state.stage);
    el.valTemp.textContent = state.t.toFixed(1);
    el.valHum.textContent = String(Math.round(state.h));
    el.humStatusText.textContent =
      state.h >= 75 ? "곰팡이 번식 경계" : state.h >= 60 ? "주의 (60% 이상)" : "권장 30–50%";
    el.valDew.textContent = risk.td.toFixed(1);
    el.dewStatusText.textContent = risk.td > 15 ? "습기 많음 (>15°C)" : "결로 기준 온도";

    const marginAbs = Math.abs(risk.margin).toFixed(1);
    if (risk.margin <= 0) {
      el.surfSummaryTitle.textContent = "결로 위험! 표면이 이슬점보다 차가워요";
      el.surfTempNote.textContent = `표면 ${state.surfaceTemp.toFixed(1)}°C (이슬점보다 ${marginAbs}°C 낮음)`;
    } else if (risk.margin <= 1.5) {
      el.surfSummaryTitle.textContent = "결로 임박 · 창문 주변 주의";
      el.surfTempNote.textContent = `표면 ${state.surfaceTemp.toFixed(1)}°C (여유 ${marginAbs}°C)`;
    } else {
      el.surfSummaryTitle.textContent = "창문·벽 결로 안심";
      el.surfTempNote.textContent = `표면 ${state.surfaceTemp.toFixed(1)}°C · 이슬점보다 ${marginAbs}°C 높아요`;
    }

    el.riskBadge.dataset.risk = risk.code;
    el.riskBadge.textContent = risk.label;
    el.moldIndexBar.style.width = `${Math.max(4, risk.index)}%`;
    el.moldIndexText.textContent = `곰팡이 환경 지수 ${risk.index}%`;

    // 기기 상태
    el.camDot.className = `dev-dot ${state.cam === "ON" ? "on" : ""}`;
    el.camTag.textContent = state.cam === "ON" ? "확인 중 (ON)" : "절전 (OFF)";
    el.servoDot.className = `dev-dot ${state.servo === "CLEANING" ? "mold" : state.servo === "DONE" ? "care" : ""}`;
    el.servoTag.textContent = state.servo === "CLEANING" ? "청소 중" : state.servo === "DONE" ? "완료" : "대기 중";
    el.detectDot.className = `dev-dot ${state.detect === "MOLD" ? "mold" : state.detect === "CONDENSATION" ? "cond" : ""}`;
    el.detectTag.textContent = state.detect === "MOLD" ? "곰팡이" : state.detect === "CONDENSATION" ? "결로" : "없음";

    // 모드 버튼
    el.btnModeAuto.classList.toggle("active", state.mode === "AUTO");
    el.btnModeManual.classList.toggle("active", state.mode === "MANUAL");

    // 사후 관리 카드
    el.postCareCard.classList.toggle("hidden", !(state.stage === 3 || state.careWarning));
    el.careCardTime.textContent = state.lastCareIso || "";

    renderWallSvg();
    renderTimeline();
    renderLogMeta();
  }

  // ------------------------------------------------------------------
  // 이벤트 연결
  // ------------------------------------------------------------------
  el.btnConnect.addEventListener("click", connectUsb);
  el.btnDisconnect.addEventListener("click", disconnectUsb);
  el.btnBannerReconnect.addEventListener("click", connectUsb);
  el.btnBannerClose.addEventListener("click", hideBanner);

  el.btnSimToggle.addEventListener("click", () => {
    const open = el.simBar.classList.toggle("hidden") === false;
    el.btnSimToggle.setAttribute("aria-expanded", String(open));
  });
  el.btnDrawerToggle.addEventListener("click", () => {
    const open = el.serialDrawer.classList.toggle("hidden") === false;
    el.btnDrawerToggle.setAttribute("aria-expanded", String(open));
  });
  el.btnDrawerClose.addEventListener("click", () => {
    el.serialDrawer.classList.add("hidden");
    el.btnDrawerToggle.setAttribute("aria-expanded", "false");
  });

  // 시연
  el.btnSimMoldAuto.addEventListener("click", () => runAutoScenario("MOLD"));
  el.btnSimCondAuto.addEventListener("click", () => runAutoScenario("CONDENSATION"));
  el.btnSimStop.addEventListener("click", () => clearSimTimers());
  el.btnSimStage1.addEventListener("click", () => {
    const ep = state.stage === 0 || state.stage === 3 ? state.ep + 1 : state.ep;
    simulatePacket({ ep, stage: 1, t: 23.1, h: 82, cam: "ON", detect: "NONE", servo: "IDLE" });
  });
  el.btnSimStage2Cond.addEventListener("click", () => {
    simulatePacket({ ep: state.ep || 1, stage: 2, t: 21.8, h: 81, cam: "ON", detect: "CONDENSATION", servo: "CLEANING" });
  });
  el.btnSimStage2Mold.addEventListener("click", () => {
    simulatePacket({ ep: state.ep || 1, stage: 2, t: 23.4, h: 84, cam: "ON", detect: "MOLD", servo: "CLEANING" });
  });
  el.btnSimStage3.addEventListener("click", () => {
    simulatePacket({
      ep: state.ep || 1, stage: 3, t: 22.8, h: 79,
      cam: "ON", detect: state.detect === "NONE" ? "MOLD" : state.detect,
      servo: "DONE", careWarning: true,
    });
  });
  el.btnSimDupTest.addEventListener("click", () => {
    simulatePacket({
      ep: state.ep || 1, stage: state.stage || 1, t: state.t, h: state.h,
      cam: state.cam, detect: state.detect, servo: state.servo, careWarning: state.careWarning,
    });
  });
  el.btnSimErrTest.addEventListener("click", () => {
    handleSerialDataLine('{"ep":1,"stage":2,BROKEN_JSON');
    el.serialDrawer.classList.remove("hidden");
    el.btnDrawerToggle.setAttribute("aria-expanded", "true");
  });

  // 환경 슬라이더
  el.simTemp.addEventListener("input", () => (el.simTempVal.textContent = `${Number(el.simTemp.value).toFixed(1)}°C`));
  el.simHum.addEventListener("input", () => (el.simHumVal.textContent = `${el.simHum.value}%`));
  el.simSurfTemp.addEventListener("input", () => (el.simSurfTempVal.textContent = `${Number(el.simSurfTemp.value).toFixed(1)}°C`));
  el.btnApplyEnv.addEventListener("click", applySliderEnv);

  // 간편 제어
  el.btnModeAuto.addEventListener("click", () => setMode("AUTO"));
  el.btnModeManual.addEventListener("click", () => setMode("MANUAL"));
  el.btnCleanCond.addEventListener("click", () => triggerManualClean("CONDENSATION"));
  el.btnCleanMold.addEventListener("click", () => triggerManualClean("MOLD"));
  el.btnRescan.addEventListener("click", triggerRescan);
  el.btnResetEp.addEventListener("click", () => resetEpisode({ sendCmd: true }));

  // 사후 관리 카드
  el.careChecklist.addEventListener("change", updateCareResetButton);
  el.btnCareRescan.addEventListener("click", triggerRescan);
  el.btnCareClean2.addEventListener("click", () =>
    triggerManualClean(state.detect === "CONDENSATION" ? "CONDENSATION" : "MOLD")
  );
  el.btnCareReset.addEventListener("click", () => resetEpisode({ sendCmd: true, reason: "사후 관리 완료" }));

  // 알림 읽음 / 비우기
  el.timelineList.addEventListener("click", (e) => {
    const card = e.target.closest(".notif-item");
    if (!card) return;
    const item = state.timeline.find((x) => x.id === card.dataset.id);
    if (item && !item.read) {
      item.read = true;
      saveTimeline();
      renderTimeline();
    }
  });
  el.btnMarkAllRead.addEventListener("click", () => {
    state.timeline.forEach((x) => (x.read = true));
    saveTimeline();
    renderTimeline();
  });
  el.btnClearTimeline.addEventListener("click", () => {
    state.timeline = [];
    saveTimeline();
    renderTimeline();
  });

  // 시리얼 로그
  el.btnCopyLog.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(state.logs.join("\n"));
      showPush("복사 완료", "시리얼 로그를 클립보드에 복사했어요.", { icon: "📋", stage: 0, durationMs: 2200 });
    } catch (_) {}
  });
  el.btnClearLog.addEventListener("click", () => {
    state.logs = [];
    state.rxCount = 0;
    state.txCount = 0;
    state.parseErrors = 0;
    el.logView.textContent = "";
    renderLogMeta();
  });
  el.btnInjectJson.addEventListener("click", () => {
    const v = el.manualJsonInput.value.trim();
    if (!v) return;
    handleSerialDataLine(v);
    el.manualJsonInput.value = "";
  });
  el.manualJsonInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") el.btnInjectJson.click();
  });

  if (!window.isSecureContext && location.hostname !== "localhost" && location.hostname !== "127.0.0.1") {
    showBanner("로컬 파일로 열림", "시연하기는 바로 쓸 수 있어요. 실제 USB 연결은 VS Code Live Server 등 localhost로 열어 주세요.");
  }

  addLog("SYS", "곰팡이 케어 앱 시작 (저장된 알림 " + state.timeline.length + "건 복원)");
  renderAll();
})();
