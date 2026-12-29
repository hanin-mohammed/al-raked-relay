const entriesElement = document.getElementById("entries");
const emptyState = document.getElementById("empty-state");
const entryTemplate = document.getElementById("entry-template");
const connection = document.querySelector(".connection");
const connectionText = document.getElementById("connection-text");
const clockDate = document.getElementById("clock-date");
const clockHijriDate = document.getElementById("clock-hijri-date");
const clockHours = document.getElementById("clock-hours");
const clockMinutes = document.getElementById("clock-minutes");
const promoPlayer = document.getElementById("promo-player");
const promoVideo = document.getElementById("promo-video");
const startupSound = document.getElementById("startup-sound");
const soundPrompt = document.getElementById("sound-prompt");
const soundEnable = document.getElementById("sound-enable");
const readyAlert = document.getElementById("ready-alert");
const readyAlertPlate = document.getElementById("ready-alert-plate");

const PROMO_INITIAL_DELAY_MS = 20_000;
const PROMO_INTERVAL_MS = 90_000;
const PROMO_RESUME_DELAY_MS = 20_000;
const PROMO_FADE_MS = 900;
const PROMO_STALL_TIMEOUT_MS = 7_000;
const PROMO_RETRY_DELAY_MS = 350;
const DISPLAY_ENTRY_LIMIT = 13;
const TRACKED_ENTRY_LIMIT = 30;
const READY_ALERT_DURATION_MS = 5_000;
const READY_ALERT_FADE_MS = 450;
const STARTUP_SOUND_MAX_MS = 12_000;
// One control for every Relay sound. Use a value from 0 (silent) to 1 (full volume).
const MASTER_AUDIO_VOLUME = 0.2;
const READY_CHIME_SRC = "/media/ready-chime.mp3?v=20261004-normalized";
const READY_SEQUENCE_SRCS = [
  "/media/ready-sequence-1.mp3?v=20261004-normalized",
  "/media/ready-sequence-2.mp3?v=20261004-normalized",
  "/media/ready-sequence-3.mp3?v=20261004-normalized",
];
const READY_SEQUENCE_MAX_MS = 20_000;
const READY_EVENT_MAX_AGE_MS = 10 * 60 * 1000;
const READY_EVENT_STORAGE_KEY = "al-raked-seen-ready-events-v1";
const RELAY_APP_VERSION = "20261229-audio1";
const RELAY_LOAD_ID = typeof globalThis.crypto?.randomUUID === "function"
  ? globalThis.crypto.randomUUID()
  : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
const RELAY_RECOVERY_LOG_KEY = "al-raked-recovery-log-v1";
const RELAY_RELOAD_HISTORY_KEY = "al-raked-reload-history-v1";
const RELAY_RELOAD_REASON_KEY = "al-raked-last-reload-reason-v1";
const RELAY_SILENT_RELOAD_KEY = "al-raked-silent-reload-v1";
const FIREBASE_REQUEST_TIMEOUT_MS = 15_000;
const FIREBASE_SNAPSHOT_DEADLINE_MS = 60_000;
const FIREBASE_HEARTBEAT_INTERVAL_MS = 60_000;
const RELAY_MONITOR_START_HHMM = 700;
const RELAY_MONITOR_END_HHMM = 2220;
const FIREBASE_SUPERVISOR_INTERVAL_MS = 15_000;
const FIREBASE_SUSPEND_GAP_MS = 2 * 60 * 1000;
const PREVENTIVE_RELOAD_INTERVAL_MS = 60 * 60 * 1000;
const AUTOMATIC_RELOAD_WINDOW_MS = 15 * 60 * 1000;
const AUTOMATIC_RELOAD_LIMIT = 3;
const SOUND_PROMPT_TIMEOUT_MS = 2 * 60 * 1000;
// Keep the chime active while temporarily hiding its TV activation prompt.
const READY_CHIME_ENABLED = true;
const READY_CHIME_PROMPT_ENABLED = false;
const READY_FULLSCREEN_ALERT_ENABLED = true;
const DEFAULT_PROMO_GROUPS = [
  {
    videos: ["/media/raked-relay.mp4"],
    finalFrameHoldMs: 0,
  },
  { videos: ["/media/oil.mp4"], finalFrameHoldMs: 3_500 },
];

const promoState = {
  groups: DEFAULT_PROMO_GROUPS,
  groupIndex: 0,
  videoIndex: 0,
  intervalTimer: null,
  holdTimer: null,
  cleanupTimer: null,
  stallTimer: null,
  retryTimer: null,
  retryCount: 0,
  playToken: 0,
  resumePending: false,
  resumeTime: 0,
  handlingFailure: false,
  running: false,
};

const readyAlertState = {
  active: false,
  queue: [],
  timer: null,
};

const seenReadyEvents = loadSeenReadyEvents();

let entries = [];
let trackedEntries = [];
let hasLoadedSnapshot = false;
let hasPlayedStartupSound = false;
let overflowRefreshFrame = 0;

function displayTime(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "-";
  return new Intl.DateTimeFormat("en-AE", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
    timeZone: "Asia/Dubai",
  }).format(date);
}

function plateParts(value) {
  const plate = String(value || "-").trim().toUpperCase();
  const letters = (plate.match(/[A-Z]/g) || []).join("");
  const digits = (plate.match(/\d/g) || []).join("");

  if (letters) {
    return {
      style: "dubai",
      code: letters,
      number: digits || "-",
    };
  }

  const separated = plate.match(/^([A-Z0-9]{1,2})\s*[\\/]\s*(.+)$/);

  if (separated) {
    return {
      style: "abu-dhabi",
      code: separated[1],
      number: separated[2].trim() || "-",
    };
  }

  return { style: "abu-dhabi", code: "AD", number: plate || "-" };
}

function isCompanyService(value) {
  const company = String(value || "").trim();
  return company !== "" && company !== "-";
}

function updateClock() {
  const now = new Date();
  const parts = new Intl.DateTimeFormat("en-AE", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: "Asia/Dubai",
  }).formatToParts(now);
  clockDate.textContent = new Intl.DateTimeFormat("en-AE", {
    day: "2-digit",
    month: "short",
    timeZone: "Asia/Dubai",
  }).format(now).toUpperCase();
  clockHijriDate.textContent = new Intl.DateTimeFormat(
    "ar-AE-u-ca-islamic-umalqura-nu-arab",
    {
      day: "numeric",
      month: "long",
      timeZone: "Asia/Dubai",
    },
  ).format(now);
  clockHours.textContent = parts.find((part) => part.type === "hour")?.value || "00";
  clockMinutes.textContent = parts.find((part) => part.type === "minute")?.value || "00";
}

let readyAudioContext = null;
let readyAudioGainNode = null;
let readyChimeBuffer = null;
let readyChimeUnlockPromise = null;
let readyChime = null;
let activeReadyChimeSource = null;
let readySequencePlayers = null;
let readySequenceIndex = 0;
let timedVoiceIndex = 0;
const NORMALS_PER_SPECIAL = 5;
const ROTATION_KEY = "relay-ready-rotation-v1";
let normalCount = 0;
try {
  const saved = JSON.parse(localStorage.getItem(ROTATION_KEY));
  if (saved && [saved.normalCount, saved.readySequenceIndex, saved.timedVoiceIndex]
    .every(value => Number.isSafeInteger(value) && value >= 0)) {
    normalCount = Math.min(saved.normalCount, NORMALS_PER_SPECIAL);
    readySequenceIndex = saved.readySequenceIndex % READY_SEQUENCE_SRCS.length;
    timedVoiceIndex = saved.timedVoiceIndex;
  }
} catch {
  // The TV can still rotate in memory when storage is unavailable.
}

function saveRotation() {
  try {
    localStorage.setItem(ROTATION_KEY, JSON.stringify({ normalCount, readySequenceIndex, timedVoiceIndex }));
  } catch {
    // Storage failures must never interrupt an announcement.
  }
}
const abuDhabiHour = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Dubai", hour: "2-digit", hourCycle: "h23",
});

function scheduledVoices(hour) {
  if (hour < 8) return [];
  if (hour < 12) return ["morning-en-ar", "inshallah"];
  if (hour < 18) return ["inshallah"];
  if (hour === 18) return ["corniche", "city"];
  if (hour < 21) return ["city", "inshallah"];
  return ["night", "quiet", "inshallah"];
}

const timedPlayers = new Map();

// Keep the complete announcement local before the TV begins playback.
function prepareVoice(url) {
  const player = new Audio();
  player.preload = "auto";
  player.volume = MASTER_AUDIO_VOLUME;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  const loaded = fetch(url, { signal: controller.signal, cache: "force-cache" })
    .then(async (response) => {
      if (!response.ok) throw new Error("Voice HTTP " + response.status);
      const blob = await response.blob();
      if (!blob.size) throw new Error("Empty voice file");
      player.src = URL.createObjectURL(blob);
      player.load();
      return true;
    })
    .catch((error) => {
      console.warn("Relay voice preload failed", url, error);
      player.src = url;
      return false;
    })
    .finally(() => clearTimeout(timer));
  return { player, loaded };
}

function prepareTimedVoices() {
  const voices = scheduledVoices(Number(abuDhabiHour.format(new Date())));
  for (const name of voices) {
    if (!timedPlayers.has(name)) {
      timedPlayers.set(name, prepareVoice("/media/ready-" + name + ".mp3"));
    }
  }
  return voices;
}

function nextReadyPlayer(players) {
  if (normalCount >= NORMALS_PER_SPECIAL) {
    const voices = prepareTimedVoices();
    if (voices.length) {
      const voice = timedPlayers.get(voices[timedVoiceIndex % voices.length]);
      const matchesScene = voices[timedVoiceIndex % voices.length] !== "corniche" || readyAlert.dataset.corniche === "true";
      if (matchesScene && !voice.player.error) {
        timedVoiceIndex++;
        normalCount = 0;
        saveRotation();
        return voice;
      }
    }
  }
  const player = players[readySequenceIndex];
  readySequenceIndex = (readySequenceIndex + 1) % players.length;
  normalCount = Math.min(normalCount + 1, NORMALS_PER_SPECIAL);
  saveRotation();
  return player;
}

let activeReadySequence = null;
let activeReadySequenceFinish = null;
let soundPromptTimer = null;
let soundPromptExpired = false;
let startupSoundActive = true;
let readyChimeArmed = false;
let startupSoundWatchdog = null;

function ensureReadyChimePlayer() {
  if (readyChime) return readyChime;
  readyChime = new Audio(READY_CHIME_SRC);
  readyChime.preload = "auto";
  readyChime.volume = MASTER_AUDIO_VOLUME;
  readyChime.load();
  return readyChime;
}

function ensureReadySequencePlayers() {
  if (readySequencePlayers) return readySequencePlayers;
  readySequencePlayers = READY_SEQUENCE_SRCS.map(prepareVoice);
  return readySequencePlayers;
}

async function playReadySequence() {
  if (!READY_CHIME_ENABLED || !readyChimeArmed || startupSoundActive) {
    return Promise.resolve(false);
  }

  const players = ensureReadySequencePlayers();
  const selected = nextReadyPlayer(players);
  let timer;
  const local = await Promise.race([
    selected.loaded,
    new Promise((resolve) => { timer = setTimeout(() => resolve(false), 1500); }),
  ]);
  clearTimeout(timer);
  if (!readyChimeArmed || startupSoundActive) return false;
  const fallback = players.find(({ player }) => player.src.startsWith("blob:") && !player.error);
  const player = local && !selected.player.error ? selected.player : fallback?.player;
  if (!player) {
    if (!selected.player.src) return false;
    return playAnnouncement(selected.player);
  }
  return playAnnouncement(player);
}

function playAnnouncement(player) {
  if (activeReadySequenceFinish) activeReadySequenceFinish(false);
  activeReadySequence = player;
  if (player.currentTime > 0) player.currentTime = 0;

  return new Promise((resolve) => {
    let settled = false;
    const timeout = window.setTimeout(() => finish(false), READY_SEQUENCE_MAX_MS);

    function finish(playedToEnd) {
      if (settled) return;
      settled = true;
      window.clearTimeout(timeout);
      player.removeEventListener("ended", handleEnded);
      player.removeEventListener("error", handleError);
      if (activeReadySequence === player) activeReadySequence = null;
      if (activeReadySequenceFinish === finish) activeReadySequenceFinish = null;
      resolve(playedToEnd);
    }

    function handleEnded() {
      finish(true);
    }

    function handleError() {
      console.warn("Ready chime and voice sequence could not play.");
      setSoundPromptVisible(true);
      finish(false);
    }

    activeReadySequenceFinish = finish;
    player.addEventListener("ended", handleEnded, { once: true });
    player.addEventListener("error", handleError, { once: true });
    player.play().catch((error) => {
      console.warn("Ready chime and voice sequence needs TV permission.", error);
      setSoundPromptVisible(true);
      finish(false);
    });
  });
}

function setSoundPromptVisible(visible) {
  const shouldShow = READY_CHIME_PROMPT_ENABLED && visible && !soundPromptExpired;
  soundPrompt.classList.toggle("is-hidden", !shouldShow);
  soundPrompt.setAttribute("aria-hidden", String(!shouldShow));
}

async function enableReadyChime() {
  ensureReadyChimePlayer();
  if (!READY_CHIME_ENABLED || readyChimeBuffer) return;
  if (readyChimeUnlockPromise) return readyChimeUnlockPromise;

  readyChimeUnlockPromise = (async () => {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) throw new Error("Web Audio is unavailable");

    readyAudioContext ||= new AudioContextClass();
    if (!readyAudioGainNode) {
      readyAudioGainNode = readyAudioContext.createGain();
      readyAudioGainNode.connect(readyAudioContext.destination);
    }
    readyAudioGainNode.gain.value = MASTER_AUDIO_VOLUME;
    await readyAudioContext.resume();
    const response = await fetch(readyChime.currentSrc || readyChime.src, {
      cache: "force-cache",
    });
    if (!response.ok) throw new Error(`Chime request returned HTTP ${response.status}`);
    readyChimeBuffer = await readyAudioContext.decodeAudioData(
      await response.arrayBuffer(),
    );
    window.clearTimeout(soundPromptTimer);
    setSoundPromptVisible(false);
  })();

  try {
    await readyChimeUnlockPromise;
  } catch (error) {
    console.warn("Completion sound could not be enabled.", error);
    setSoundPromptVisible(true);
  } finally {
    readyChimeUnlockPromise = null;
  }
}

function playReadyChime() {
  if (!READY_CHIME_ENABLED || !readyChimeArmed || startupSoundActive) return;
  ensureReadyChimePlayer();

  if (readyAudioContext && readyChimeBuffer) {
    readyAudioContext.resume()
      .then(() => {
        if (!readyChimeArmed || startupSoundActive) return;
        const source = readyAudioContext.createBufferSource();
        source.buffer = readyChimeBuffer;
        source.connect(readyAudioGainNode);
        activeReadyChimeSource = source;
        source.addEventListener("ended", () => {
          if (activeReadyChimeSource === source) activeReadyChimeSource = null;
        });
        source.start(0);
      })
      .catch((error) => {
        console.warn("Ready chime could not play.", error);
        setSoundPromptVisible(true);
      });
    return;
  }

  readyChime.volume = MASTER_AUDIO_VOLUME;
  readyChime.currentTime = 0;
  readyChime.play().catch((error) => {
    console.warn("Ready chime needs TV permission.", error);
    setSoundPromptVisible(true);
  });
}

function stopReadyChimePlayback() {
  if (activeReadyChimeSource) {
    try {
      activeReadyChimeSource.stop(0);
    } catch {
      // The source may already have stopped.
    }
    activeReadyChimeSource.disconnect();
    activeReadyChimeSource = null;
  }

  if (readyChime) {
    readyChime.pause();
    readyChime.currentTime = 0;
  }

  if (activeReadySequence) {
    activeReadySequence.pause();
    activeReadySequence.currentTime = 0;
  }
  if (activeReadySequenceFinish) activeReadySequenceFinish(false);
}

function releaseStartupSoundLock() {
  window.clearTimeout(startupSoundWatchdog);
  startupSoundWatchdog = null;
  startupSoundActive = false;
  ensureReadyChimePlayer();
  prepareTimedVoices();
  ensureReadySequencePlayers();
  readyChimeArmed = true;
  showNextReadyAlert();
}

startupSound.addEventListener("playing", () => {
  startupSoundActive = true;
  readyChimeArmed = false;
  stopReadyChimePlayback();
});
startupSound.addEventListener("ended", releaseStartupSoundLock);
startupSound.addEventListener("error", releaseStartupSoundLock);
startupSound.addEventListener("abort", releaseStartupSoundLock);

function playStartupSoundOnce() {
  if (hasPlayedStartupSound) return;
  hasPlayedStartupSound = true;
  startupSoundActive = true;
  readyChimeArmed = false;
  stopReadyChimePlayback();
  startupSound.volume = MASTER_AUDIO_VOLUME;
  startupSound.currentTime = 0;
  startupSoundWatchdog = window.setTimeout(() => {
    startupSound.pause();
    releaseStartupSoundLock();
  }, STARTUP_SOUND_MAX_MS);
  startupSound.play().catch((error) => {
    releaseStartupSoundLock();
    console.warn("Startup sound could not play.", error);
  });
}

if (READY_CHIME_ENABLED && READY_CHIME_PROMPT_ENABLED) {
  setSoundPromptVisible(true);
  soundEnable.addEventListener("click", enableReadyChime);
  window.setTimeout(() => soundEnable.focus(), 250);
  soundPromptTimer = window.setTimeout(() => {
    soundPromptExpired = true;
    setSoundPromptVisible(false);
  }, SOUND_PROMPT_TIMEOUT_MS);
} else {
  setSoundPromptVisible(false);
}

function schedulePromo(delay = PROMO_INTERVAL_MS) {
  window.clearTimeout(promoState.intervalTimer);
  promoState.intervalTimer = window.setTimeout(startPromo, delay);
}

function postponePromoForLiveUpdate() {
  if (window.relaySeasonal?.blocksReady) return;
  if (window.relaySeasonal?.busy) window.relaySeasonal.cancel("live-update");
  if (!promoState.running) return;

  window.clearTimeout(promoState.holdTimer);
  window.clearTimeout(promoState.cleanupTimer);
  window.clearTimeout(promoState.retryTimer);
  clearPromoStallTimer();
  promoState.playToken += 1;
  promoState.resumeTime = Number.isFinite(promoVideo.currentTime)
    ? promoVideo.currentTime
    : 0;
  promoState.resumePending = true;
  promoState.handlingFailure = false;
  promoState.running = false;
  promoVideo.pause();
  promoVideo.classList.remove("is-active");
  promoPlayer.classList.remove("is-visible");
  schedulePromo(PROMO_RESUME_DELAY_MS);
}

function normalizePromoGroups(value) {
  if (!Array.isArray(value?.groups)) return [];

  return value.groups
    .map((group) => {
      const videos = Array.isArray(group?.videos)
        ? group.videos
          .map((source) => String(source || "").trim())
          .filter(Boolean)
        : [];
      const requestedHold = Number(group?.finalFrameHoldMs || 0);
      return {
        videos,
        finalFrameHoldMs: Number.isFinite(requestedHold)
          ? Math.max(0, Math.min(requestedHold, 10_000))
          : 0,
      };
    })
    .filter((group) => group.videos.length > 0);
}

async function loadPromoGroups() {
  try {
    const response = await fetch("/promos.json", { cache: "no-cache" });
    if (!response.ok) throw new Error(`Promo playlist returned HTTP ${response.status}`);
    const groups = normalizePromoGroups(await response.json());
    if (!groups.length) throw new Error("Promo playlist has no playable groups.");
    return groups;
  } catch (error) {
    console.warn("Using the built-in promo playlist.", error);
    return DEFAULT_PROMO_GROUPS;
  }
}

function currentPromoGroup() {
  return promoState.groups[promoState.groupIndex] || promoState.groups[0];
}

function currentPromoSource() {
  return currentPromoGroup()?.videos[promoState.videoIndex] || "";
}

function clearPromoStallTimer() {
  window.clearTimeout(promoState.stallTimer);
  promoState.stallTimer = null;
}

function armPromoStallTimer() {
  if (!promoState.running) return;
  clearPromoStallTimer();
  promoState.stallTimer = window.setTimeout(() => {
    promoState.stallTimer = null;
    if (!promoState.running) return;
    handlePromoFailure();
  }, PROMO_STALL_TIMEOUT_MS);
}

function playVideoWhenReady(video) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let frameRequested = false;
    let frameFallbackTimer = null;

    const cleanup = () => {
      window.clearTimeout(timeoutTimer);
      window.clearTimeout(frameFallbackTimer);
      video.removeEventListener("playing", confirmFrame);
      video.removeEventListener("error", fail);
    };

    const finish = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve();
    };

    const fail = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error("Video could not begin playback."));
    };

    const confirmFrame = () => {
      if (frameRequested || settled) return;
      frameRequested = true;

      if (typeof video.requestVideoFrameCallback === "function") {
        frameFallbackTimer = window.setTimeout(finish, 700);
        video.requestVideoFrameCallback(finish);
      } else {
        window.requestAnimationFrame(() => window.requestAnimationFrame(finish));
      }
    };

    const timeoutTimer = window.setTimeout(fail, 5_000);
    video.addEventListener("playing", confirmFrame, { once: true });
    video.addEventListener("error", fail, { once: true });
    video.play().catch(fail);

    if (!video.paused && video.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA) {
      confirmFrame();
    }
  });
}

function startPromo() {
  if (window.relaySeasonal?.busy || readyAlertState.active || readyAlertState.queue.length) { schedulePromo(20000); return; }
  if (promoState.running) return;
  if (document.visibilityState === "hidden") {
    schedulePromo();
    return;
  }

  promoState.running = true;
  playCurrentPromo();
}

function playCurrentPromo() {
  if (!promoState.running) return;
  const source = currentPromoSource();
  if (!source) {
    finishPromo();
    return;
  }

  const token = ++promoState.playToken;
  const sourceChanged = promoVideo.getAttribute("src") !== source;
  promoState.handlingFailure = false;
  clearPromoStallTimer();
  promoVideo.classList.remove("is-active");

  if (sourceChanged) {
    promoVideo.src = source;
    promoVideo.load();
  } else if (promoState.resumePending && Number.isFinite(promoVideo.duration)) {
    const finalPlayableTime = Math.max(0, promoVideo.duration - 0.25);
    promoVideo.currentTime = Math.min(promoState.resumeTime, finalPlayableTime);
  }

  playVideoWhenReady(promoVideo)
    .then(() => {
      if (!promoState.running || promoState.playToken !== token) return;
      promoState.resumePending = false;
      promoState.resumeTime = 0;
      promoState.handlingFailure = false;
      promoVideo.classList.add("is-active");
      window.requestAnimationFrame(() => promoPlayer.classList.add("is-visible"));
    })
    .catch(handlePromoFailure);
}

function handlePromoFailure() {
  if (!promoState.running || promoState.handlingFailure) return;
  promoState.handlingFailure = true;
  clearPromoStallTimer();
  promoState.playToken += 1;

  if (promoState.retryCount < 1) {
    promoState.retryCount += 1;
    promoState.resumePending = false;
    promoState.resumeTime = 0;
    promoVideo.pause();
    promoVideo.currentTime = 0;
    promoVideo.load();
    promoState.retryTimer = window.setTimeout(() => {
      promoState.handlingFailure = false;
      playCurrentPromo();
    }, PROMO_RETRY_DELAY_MS);
    return;
  }

  promoState.handlingFailure = false;
  advancePromo();
}

function handlePromoEnded() {
  if (!promoState.running) return;
  clearPromoStallTimer();

  const group = currentPromoGroup();
  const isLastVideo = promoState.videoIndex === group.videos.length - 1;
  if (isLastVideo && group.finalFrameHoldMs > 0) {
    promoState.holdTimer = window.setTimeout(finishPromo, group.finalFrameHoldMs);
    return;
  }

  advancePromo();
}

function advancePromo() {
  if (!promoState.running) return;
  clearPromoStallTimer();
  window.clearTimeout(promoState.retryTimer);
  const group = currentPromoGroup();
  const nextIndex = promoState.videoIndex + 1;
  if (nextIndex < group.videos.length) {
    promoState.videoIndex = nextIndex;
    promoState.retryCount = 0;
    promoState.resumePending = false;
    promoState.resumeTime = 0;
    playCurrentPromo();
  } else {
    finishPromo();
  }
}

function finishPromo() {
  window.clearTimeout(promoState.holdTimer);
  window.clearTimeout(promoState.cleanupTimer);
  window.clearTimeout(promoState.retryTimer);
  clearPromoStallTimer();
  promoState.playToken += 1;
  promoState.running = false;
  promoState.handlingFailure = false;
  promoState.resumePending = false;
  promoState.resumeTime = 0;
  promoState.retryCount = 0;
  promoState.videoIndex = 0;
  promoState.groupIndex = (promoState.groupIndex + 1) % promoState.groups.length;
  promoPlayer.classList.remove("is-visible");

  promoState.cleanupTimer = window.setTimeout(() => {
    promoVideo.pause();
    promoVideo.classList.remove("is-active");
    promoVideo.removeAttribute("src");
    promoVideo.load();
    schedulePromo();
  }, PROMO_FADE_MS);
}

async function initPromoPlayer() {
  promoVideo.defaultMuted = true;
  promoVideo.addEventListener("ended", handlePromoEnded);
  promoVideo.addEventListener("error", handlePromoFailure);
  promoVideo.addEventListener("playing", clearPromoStallTimer);
  promoVideo.addEventListener("canplay", clearPromoStallTimer);
  promoVideo.addEventListener("waiting", armPromoStallTimer);
  promoVideo.addEventListener("stalled", armPromoStallTimer);

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && promoState.running) {
      promoVideo.play().catch(handlePromoFailure);
    }
  });

  promoState.groups = await loadPromoGroups();
  schedulePromo(PROMO_INITIAL_DELAY_MS);
}

function entryIsReady(entry) {
  return entry?.ready === true || String(entry?.ready || "").toLowerCase() === "true";
}

function loadSeenReadyEvents() {
  try {
    const stored = JSON.parse(localStorage.getItem(READY_EVENT_STORAGE_KEY) || "[]");
    return new Set(Array.isArray(stored) ? stored.slice(-100) : []);
  } catch {
    return new Set();
  }
}

function readyEventKey(entry) {
  if (!entry?.id || !entryIsReady(entry)) return "";
  return String(entry.readyEventId || `${entry.id}:${entry.readyAt || "ready"}`);
}

function markReadyEventSeen(eventKey) {
  if (!eventKey) return;
  seenReadyEvents.add(eventKey);
  const retained = Array.from(seenReadyEvents).slice(-100);
  localStorage.setItem(READY_EVENT_STORAGE_KEY, JSON.stringify(retained));
}

function queueFreshUnseenReadyAlerts(nextEntries) {
  const now = Date.now();
  nextEntries
    .filter((entry) => {
      if (!entryIsReady(entry) || !entry.readyAt) return false;
      const readyTime = new Date(entry.readyAt).getTime();
      const age = now - readyTime;
      const eventKey = readyEventKey(entry);
      return (
        Number.isFinite(readyTime) &&
        age >= -2 * 60 * 1000 &&
        age <= READY_EVENT_MAX_AGE_MS &&
        eventKey &&
        !seenReadyEvents.has(eventKey)
      );
    })
    .sort((first, second) => {
      return new Date(first.readyAt).getTime() - new Date(second.readyAt).getTime();
    })
    .forEach((entry) => queueReadyAlert(entry, true));
}

function queueReadyAlert(entry, suppressChime = false) {
  if (!entry || !entry.id || !entryIsReady(entry)) return;

  const alertKey = readyEventKey(entry);
  if (!alertKey || seenReadyEvents.has(alertKey)) return;
  const alreadyQueued = readyAlertState.queue.some(
    (queuedEntry) => queuedEntry.alertKey === alertKey,
  );
  if (alreadyQueued) return;

  markReadyEventSeen(alertKey);
  if (!READY_FULLSCREEN_ALERT_ENABLED) {
    postponePromoForLiveUpdate();
    if (!suppressChime) playReadyChime();
    return;
  }

  readyAlertState.queue.push({ ...entry, alertKey, suppressChime });
  showNextReadyAlert();
}

const readyScenes = [
  [8, "Eastern Mangroves · Abu Dhabi"],
  [10.5, "Al Bahr Towers · Al Saada Street"],
  [13, "Louvre Abu Dhabi · Saadiyat Island"],
  [15.5, "Zayed National Museum · Saadiyat Cultural District"],
  [17.5, "Etihad Towers · West Corniche"],
  [19.5, "Capital Gate · Al Rawdah"],
  [21.5, "Sheikh Zayed Grand Mosque · Abu Dhabi"],
];
let sceneImage;
let sceneIndex = -1;
let sceneTimer;

function sceneForHour(hour) {
  for (let i = readyScenes.length - 1; i >= 0; i--) {
    if (hour >= readyScenes[i][0]) return i;
  }
  return -1;
}

function prepareScene() {
  const now = new Date();
  const elapsed = now.getTime() % 3600000;
  const hour = Number(abuDhabiHour.format(now)) + elapsed / 3600000;
  const index = sceneForHour(hour);
  if (index !== sceneIndex || !sceneImage) {
    clearTimeout(sceneTimer);
    const nextHour = readyScenes[index + 1]?.[0] ?? 24;
    sceneTimer = setTimeout(prepareScene, Math.ceil((nextHour - hour) * 3600000));
    sceneIndex = index;
    if (index < 0) {
      sceneImage = null;
      return;
    }
    const image = new Image();
    image.onerror = () => {
      if (sceneImage === image) {
        clearTimeout(sceneTimer);
        sceneTimer = setTimeout(() => {
          sceneImage = null;
          prepareScene();
        }, 60000);
      }
    };
    image.decoding = "async";
    image.src = "/media/skyline-" + (index + 1) + ".jpg?v=20261225-pair-v9";
    sceneImage = image;
    image.decode?.().catch(() => {});
  }
}

function displayScene() {
  prepareScene();
  const loaded = !!sceneImage && sceneImage.complete && sceneImage.naturalWidth > 0;
  readyAlert.classList.toggle("has-scene", loaded);
  readyAlert.dataset.corniche = String(loaded && sceneIndex === 4);
  readyAlert.querySelector(".ready-scene")?.remove();
  if (loaded) {
    sceneImage.alt = "";
    sceneImage.className = "ready-scene";
    readyAlert.prepend(sceneImage);
  }
  document.querySelector("#ready-location span").textContent = readyScenes[sceneIndex]?.[1] ?? "";
}

prepareScene();


async function showNextReadyAlert() {
  if (window.relaySeasonal?.blocksReady) return;
  if (
    !readyChimeArmed ||
    startupSoundActive ||
    readyAlertState.active ||
    readyAlertState.queue.length === 0
  ) {
    return;
  }

  const entry = readyAlertState.queue.shift();
  readyAlertState.active = true;
  postponePromoForLiveUpdate();

  displayScene();
  readyAlertPlate.textContent = String(entry.licensePlate || "Vehicle").trim();
  readyAlert.setAttribute("aria-hidden", "false");
  requestAnimationFrame(() => readyAlert.classList.add("is-visible"));
  const visibleSince = Date.now();
  if (!entry.suppressChime) await playReadySequence();
  const remainingMinimum = Math.max(
    0,
    READY_ALERT_DURATION_MS - (Date.now() - visibleSince),
  );

  readyAlertState.timer = window.setTimeout(() => {
    readyAlert.classList.remove("is-visible");
    window.setTimeout(() => {
      readyAlert.setAttribute("aria-hidden", "true");
      readyAlert.querySelector(".ready-scene")?.remove();
      readyAlert.classList.remove("has-scene");
      readyAlertState.active = false;
      showNextReadyAlert();
    }, READY_ALERT_FADE_MS);
  }, remainingMinimum);
}

function fillCell(node, selector, value) {
  node.querySelector(selector).textContent = value || "-";
}

function fillScrollingCell(node, selector, value) {
  const cell = node.querySelector(selector);
  const text = String(value || "-");
  const scrollWindow = document.createElement("span");
  const track = document.createElement("span");
  const copy = document.createElement("span");

  scrollWindow.className = "cell-scroll-window";
  track.className = "cell-scroll-track";
  copy.className = "cell-scroll-copy";
  copy.textContent = text;
  track.append(copy);
  scrollWindow.append(track);
  cell.replaceChildren(scrollWindow);
  cell.setAttribute("aria-label", text);
}

function fillFittingCell(node, selector, value) {
  const cell = node.querySelector(selector);
  const text = String(value || "-");
  const content = document.createElement("span");

  content.className = "cell-fit-text";
  content.textContent = text;
  cell.replaceChildren(content);
  cell.setAttribute("aria-label", text);
}

function refreshForemanFits() {
  entriesElement.querySelectorAll(".foreman-cell").forEach((cell) => {
    const content = cell.querySelector(".cell-fit-text");
    if (!content) return;

    cell.classList.remove("is-condensed", "is-extra-condensed");
    if (content.scrollWidth <= content.clientWidth + 1) return;

    cell.classList.add("is-condensed");
    if (content.scrollWidth <= content.clientWidth + 1) return;

    cell.classList.add("is-extra-condensed");
  });
}

function refreshOverflowScrolls() {
  const cells = entriesElement.querySelectorAll(".scrollable-cell");

  cells.forEach((cell) => {
    const scrollWindow = cell.querySelector(".cell-scroll-window");
    const track = cell.querySelector(".cell-scroll-track");
    const copy = cell.querySelector(".cell-scroll-copy");
    if (!scrollWindow || !track || !copy) return;

    cell.classList.remove("is-scrolling");
    track.querySelectorAll("[data-scroll-clone]").forEach((clone) => clone.remove());
    track.style.removeProperty("--scroll-distance");
    track.style.removeProperty("--scroll-duration");
    track.style.removeProperty("--scroll-gap");

    if (copy.scrollWidth <= scrollWindow.clientWidth + 1) return;

    const gap = Math.max(40, Math.round(scrollWindow.clientWidth * 0.16));
    const clone = copy.cloneNode(true);
    const distance = copy.getBoundingClientRect().width + gap;
    const duration = Math.max(8, distance / 46);

    clone.dataset.scrollClone = "";
    clone.setAttribute("aria-hidden", "true");
    track.append(clone);
    track.style.setProperty("--scroll-gap", `${gap}px`);
    track.style.setProperty("--scroll-distance", `${distance}px`);
    track.style.setProperty("--scroll-duration", `${duration}s`);
    cell.classList.add("is-scrolling");
  });
}

function scheduleOverflowRefresh() {
  cancelAnimationFrame(overflowRefreshFrame);
  overflowRefreshFrame = requestAnimationFrame(() => {
    refreshOverflowScrolls();
    refreshForemanFits();
  });
}

function makeEntryNode(entry, isNew, pulseReady = false) {
  const node = entryTemplate.content.firstElementChild.cloneNode(true);
  node.dataset.id = entry.id;
  if (isNew) node.classList.add("is-new");
  if (pulseReady) node.classList.add("is-ready-pulse");

  fillCell(node, ".entry-time", displayTime(entry.timestamp));
  fillScrollingCell(node, ".employee-cell", entry.employee);
  fillScrollingCell(node, ".service-cell", entry.service);
  updatePrice(node, entry.price);

  const ready = entryIsReady(entry);
  const statusCell = node.querySelector(".status-cell");
  statusCell.dataset.ready = String(ready);
  fillCell(node, ".status-value", ready ? "Ready" : "In Progress");

  const plate = plateParts(entry.licensePlate);
  const companyService = isCompanyService(entry.company);
  const displayedPlateStyle = companyService ? "abu-dhabi" : plate.style;
  const plateElement = node.querySelector(".vehicle-plate");
  plateElement.classList.toggle("is-dubai", displayedPlateStyle === "dubai");
  plateElement.classList.toggle("is-abu-dhabi", displayedPlateStyle === "abu-dhabi");
  plateElement.classList.toggle("is-commercial", companyService);
  fillCell(node, ".plate-code", plate.code);
  fillCell(node, ".plate-letters", plate.code);
  fillScrollingCell(node, ".plate-number", plate.number);
  plateElement.setAttribute(
    "aria-label",
    `${companyService ? "Abu Dhabi commercial" : displayedPlateStyle === "dubai" ? "Dubai" : "Abu Dhabi"} plate ${plate.code} ${plate.number}`,
  );


  return node;
}

function makePlaceholderNode(index) {
  const node = makeEntryNode({
    id: `placeholder-${index}`,
    timestamp: "",
    employee: "-",
    licensePlate: "-",
    service: "-",
    price: "-",
    ready: false,
  }, false);

  node.classList.add("is-placeholder");
  node.setAttribute("aria-hidden", "true");
  return node;
}

function updatePrice(node, price) {
  const value = String(price ?? "").trim() || "-";
  const label = node.querySelector(".price-value");
  if (label.textContent === value) return;
  label.textContent = value;
  node.querySelector(".price-cell").dataset.free = String(value.toLowerCase() === "free");
}

function sameRowExceptPrice(previous, next) {
  return previous.id === next.id &&
    previous.timestamp === next.timestamp &&
    previous.employee === next.employee &&
    previous.service === next.service &&
    previous.licensePlate === next.licensePlate &&
    previous.company === next.company &&
    entryIsReady(previous) === entryIsReady(next);
}

function render(nextEntries, newEntryId = "", readyPulseIds = new Set()) {
  const previousEntries = entries;
  trackedEntries = nextEntries.slice(0, TRACKED_ENTRY_LIMIT);
  entries = trackedEntries.slice(0, DISPLAY_ENTRY_LIMIT);

  // Preserve running row animations and scrolling text during price checks.
  if (!newEntryId && !readyPulseIds.size &&
      entriesElement.children.length === DISPLAY_ENTRY_LIMIT &&
      previousEntries.length === entries.length &&
      entries.every((entry, index) => sameRowExceptPrice(previousEntries[index], entry))) {
    entries.forEach((entry, index) => {
      if (entry.price !== previousEntries[index].price) {
        updatePrice(entriesElement.children[index], entry.price);
      }
    });
    return;
  }

  const previousPositions = new Map(
    Array.from(entriesElement.children).map((node) => [node.dataset.id, node.getBoundingClientRect()]),
  );
  const fragment = document.createDocumentFragment();
  entries.forEach((entry) => {
    fragment.append(
      makeEntryNode(entry, entry.id === newEntryId, readyPulseIds.has(entry.id)),
    );
  });
  for (let index = entries.length; index < DISPLAY_ENTRY_LIMIT; index += 1) {
    fragment.append(makePlaceholderNode(index));
  }
  entriesElement.replaceChildren(fragment);
  emptyState.hidden = true;

  requestAnimationFrame(() => {
    refreshOverflowScrolls();
    refreshForemanFits();
    for (const node of entriesElement.children) {
      const previous = previousPositions.get(node.dataset.id);
      if (!previous) continue;
      const current = node.getBoundingClientRect();
      const offset = previous.top - current.top;
      if (!offset) continue;
      node.animate(
        [{ transform: `translateY(${offset}px)` }, { transform: "translateY(0)" }],
        { duration: 420, easing: "cubic-bezier(0.22, 1, 0.36, 1)" },
      );
    }
  });
}

window.addEventListener("resize", scheduleOverflowRefresh);
document.fonts?.ready.then(scheduleOverflowRefresh);

function setConnection(isLive, message) {
  connection.dataset.live = String(isLive);
  connectionText.textContent = message;
}

function sortedFirebaseEntries(value) {
  return Object.values(value || {})
    .filter((entry) => entry && typeof entry === "object")
    .sort((first, second) => {
      return new Date(second.timestamp).getTime() - new Date(first.timestamp).getTime();
    })
    .slice(0, TRACKED_ENTRY_LIMIT);
}

const FIREBASE_REFRESH_TOKEN_KEY = "al-raked-firebase-refresh-token-v1";
const FIREBASE_REMOTE_COMMAND_KEY = "al-raked-last-remote-command-v1";
const FIREBASE_RECONNECT_BASE_MS = 3_000;
const FIREBASE_RECONNECT_MAX_MS = 60_000;
const FIREBASE_EMPTY_RECONNECT_MS = 60_000;
const FIREBASE_HEALTH_RECONNECT_MS = 5 * 60 * 1000;
let firebaseSlots = {};
let firebaseControlCommand = {};
let firebaseStream = null;
let firebaseControlStream = null;
let firebaseRefreshTimer = null;
let firebaseReconnectTimer = null;
let firebaseHealthTimer = null;
let firebaseConnectController = null;
let firebaseReconnectAttempts = 0;
let firebaseRecoveryFailures = 0;
let firebaseSession = null;
let firebaseConnectionState = "connecting";
let firebaseConnectStartedAt = 0;
let firebaseSnapshotDeadlineAt = 0;
let firebaseSnapshotReceivedForConnection = false;
let firebaseLastServerContactAt = 0;
let firebaseLastSnapshotAt = 0;
let firebaseHeartbeatTimer = null;
let firebaseHeartbeatFailures = 0;
let firebaseSupervisorTimer = null;
let firebaseLastSupervisorTick = Date.now();
let preventiveReloadAt = Date.now() + PREVENTIVE_RELOAD_INTERVAL_MS;
let pendingAutomaticReloadTimer = null;

function dubaiClockNumber(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: "Asia/Dubai",
  }).formatToParts(date);
  const hour = Number(parts.find((part) => part.type === "hour")?.value || 0);
  const minute = Number(parts.find((part) => part.type === "minute")?.value || 0);
  return hour * 100 + minute;
}

function inRelayMonitoringWindow(date = new Date()) {
  const currentTime = dubaiClockNumber(date);
  return (
    currentTime >= RELAY_MONITOR_START_HHMM &&
    currentTime < RELAY_MONITOR_END_HHMM
  );
}

function recordRecoveryEvent(reason, details = {}) {
  try {
    const retained = JSON.parse(
      localStorage.getItem(RELAY_RECOVERY_LOG_KEY) || "[]",
    );
    const history = Array.isArray(retained) ? retained.slice(-19) : [];
    history.push({
      at: new Date().toISOString(),
      reason: String(reason || "unknown").slice(0, 120),
      loadId: RELAY_LOAD_ID,
      appVersion: RELAY_APP_VERSION,
      connectionState: firebaseConnectionState,
      ...details,
    });
    localStorage.setItem(RELAY_RECOVERY_LOG_KEY, JSON.stringify(history));
  } catch {
    // Diagnostics must never interrupt the display.
  }
}

async function fetchWithTimeout(
  url,
  options = {},
  timeoutMs = FIREBASE_REQUEST_TIMEOUT_MS,
  externalSignal,
) {
  const controller = new AbortController();
  let timedOut = false;
  const abortFromExternal = () => controller.abort();
  if (externalSignal?.aborted) controller.abort();
  externalSignal?.addEventListener("abort", abortFromExternal, { once: true });
  const timeout = window.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } catch (error) {
    if (timedOut) throw new Error(`Request timed out after ${timeoutMs} ms`);
    throw error;
  } finally {
    window.clearTimeout(timeout);
    externalSignal?.removeEventListener("abort", abortFromExternal);
  }
}

function recentAutomaticReloads(now = Date.now()) {
  try {
    const stored = JSON.parse(
      localStorage.getItem(RELAY_RELOAD_HISTORY_KEY) || "[]",
    );
    return (Array.isArray(stored) ? stored : []).filter(
      (timestamp) => Number.isFinite(timestamp) && now - timestamp < AUTOMATIC_RELOAD_WINDOW_MS,
    );
  } catch {
    return [];
  }
}

function requestAutomaticReload(reason, deferUntil = Date.now() + 30_000) {
  if (pendingAutomaticReloadTimer !== null) return false;

  if (window.relaySeasonal?.blocksReady || (readyAlertState.active && Date.now() < deferUntil)) {
    pendingAutomaticReloadTimer = window.setTimeout(() => {
      pendingAutomaticReloadTimer = null;
      requestAutomaticReload(reason, deferUntil);
    }, 1_000);
    return true;
  }

  const now = Date.now();
  const history = recentAutomaticReloads(now);
  if (history.length >= AUTOMATIC_RELOAD_LIMIT) {
    recordRecoveryEvent("reload-loop-blocked", { requestedReason: reason });
    return false;
  }

  history.push(now);
  localStorage.setItem(RELAY_RELOAD_HISTORY_KEY, JSON.stringify(history));
  localStorage.setItem(RELAY_RELOAD_REASON_KEY, String(reason || "automatic"));
  sessionStorage.setItem(RELAY_SILENT_RELOAD_KEY, "1");
  recordRecoveryEvent("page-reload", { requestedReason: reason });
  pendingAutomaticReloadTimer = window.setTimeout(() => {
    window.location.reload();
  }, 250);
  return true;
}

function markFirebaseContact(snapshot = false) {
  const now = Date.now();
  firebaseLastServerContactAt = now;
  if (snapshot) {
    firebaseLastSnapshotAt = now;
    firebaseSnapshotReceivedForConnection = true;
    firebaseSnapshotDeadlineAt = 0;
    firebaseRecoveryFailures = 0;
  }
}

async function connectFirebase() {
  firebaseConnectController?.abort();
  firebaseConnectController = new AbortController();
  const controller = firebaseConnectController;

  closeFirebaseStreams();
  clearTimeout(firebaseRefreshTimer);
  clearTimeout(firebaseHealthTimer);
  clearTimeout(firebaseReconnectTimer);
  firebaseReconnectTimer = null;
  firebaseConnectStartedAt = Date.now();
  firebaseConnectionState = "connecting";
  setConnection(false, "Connecting");

  try {
    const config = window.AL_RAKED_FIREBASE_CONFIG;
    const session = await getFirebaseAnonymousSession(
      config.apiKey,
      controller.signal,
    );
    if (controller.signal.aborted) return;
    firebaseSession = session;
    openFirebaseStreams(config, session);
  } catch (error) {
    if (controller.signal.aborted) return;
    console.error(error);
    firebaseConnectionState = "failed";
    setConnection(false, "Connection failed");
    firebaseReconnectAttempts += 1;
    firebaseRecoveryFailures += 1;
    recordRecoveryEvent("firebase-connect-failed", {
      message: String(error?.message || error).slice(0, 180),
      failures: firebaseRecoveryFailures,
    });
    if (firebaseRecoveryFailures >= 3) {
      requestAutomaticReload("firebase-connect-failed");
    }
    scheduleFirebaseReconnect();
  } finally {
    if (firebaseConnectController === controller) {
      firebaseConnectController = null;
    }
  }
}

function closeFirebaseStreams() {
  firebaseStream?.close();
  firebaseControlStream?.close();
  firebaseStream = null;
  firebaseControlStream = null;
}

function scheduleFirebaseReconnect(delayOverride) {
  if (firebaseReconnectTimer !== null) {
    if (delayOverride !== 0) return;
    clearTimeout(firebaseReconnectTimer);
    firebaseReconnectTimer = null;
  }

  const calculatedDelay = Math.min(
    FIREBASE_RECONNECT_BASE_MS * (2 ** Math.max(0, firebaseReconnectAttempts - 1)),
    FIREBASE_RECONNECT_MAX_MS,
  );
  const delay = Number.isFinite(delayOverride)
    ? Math.max(0, delayOverride)
    : calculatedDelay;

  firebaseReconnectTimer = window.setTimeout(() => {
    firebaseReconnectTimer = null;
    if (document.visibilityState === "hidden") {
      scheduleFirebaseReconnect(FIREBASE_RECONNECT_BASE_MS);
      return;
    }

    firebaseConnectionState = "recovering";
    setConnection(false, "Reconnecting");
    connectFirebase();
  }, delay);
}

function scheduleFirebaseHealthReconnect() {
  clearTimeout(firebaseHealthTimer);
  const delay = hasLoadedSnapshot && sortedFirebaseEntries(firebaseSlots).length > 0
    ? FIREBASE_HEALTH_RECONNECT_MS
    : FIREBASE_EMPTY_RECONNECT_MS;
  firebaseHealthTimer = window.setTimeout(() => {
    if (document.visibilityState === "hidden") {
      scheduleFirebaseHealthReconnect();
      return;
    }

    firebaseConnectionState = "recovering";
    setConnection(false, "Refreshing");
    connectFirebase();
  }, delay);
}

async function getFirebaseAnonymousSession(apiKey, signal) {
  const storedRefreshToken = localStorage.getItem(FIREBASE_REFRESH_TOKEN_KEY);
  if (storedRefreshToken) {
    try {
      return await refreshFirebaseSession(apiKey, storedRefreshToken, signal);
    } catch (error) {
      if (signal.aborted) throw error;
      localStorage.removeItem(FIREBASE_REFRESH_TOKEN_KEY);
      console.warn("Saved Firebase session could not be refreshed.", error);
    }
  }

  const response = await fetchWithTimeout(
    `https://identitytoolkit.googleapis.com/v1/accounts:signUp?key=${encodeURIComponent(apiKey)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ returnSecureToken: true }),
    },
    FIREBASE_REQUEST_TIMEOUT_MS,
    signal,
  );
  const result = await response.json();
  if (!response.ok || !result.idToken || !result.refreshToken) {
    throw new Error(`Firebase anonymous sign-in failed with HTTP ${response.status}`);
  }

  localStorage.setItem(FIREBASE_REFRESH_TOKEN_KEY, result.refreshToken);
  return {
    idToken: result.idToken,
    refreshToken: result.refreshToken,
    expiresIn: Number(result.expiresIn || 3600),
  };
}

async function refreshFirebaseSession(apiKey, refreshToken, signal) {
  const response = await fetchWithTimeout(
    `https://securetoken.googleapis.com/v1/token?key=${encodeURIComponent(apiKey)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: refreshToken,
      }),
    },
    FIREBASE_REQUEST_TIMEOUT_MS,
    signal,
  );
  const result = await response.json();
  if (!response.ok || !result.id_token || !result.refresh_token) {
    throw new Error(`Firebase session refresh failed with HTTP ${response.status}`);
  }

  localStorage.setItem(FIREBASE_REFRESH_TOKEN_KEY, result.refresh_token);
  return {
    idToken: result.id_token,
    refreshToken: result.refresh_token,
    expiresIn: Number(result.expires_in || 3600),
  };
}

function applyFirebaseStreamChange(eventType, payload) {
  markFirebaseContact(true);
  const previousEntries = sortedFirebaseEntries(firebaseSlots);
  const path = payload?.path || "/";
  if (path === "/") {
    firebaseSlots = eventType === "patch"
      ? { ...firebaseSlots, ...(payload.data || {}) }
      : payload.data || {};
  } else {
    const slot = path.replace(/^\//, "").split("/")[0];
    if (!slot) return;

    if (payload.data === null) {
      delete firebaseSlots[slot];
    } else {
      firebaseSlots[slot] = eventType === "patch"
        ? { ...(firebaseSlots[slot] || {}), ...payload.data }
        : payload.data;
    }
  }

  const nextEntries = sortedFirebaseEntries(firebaseSlots);
  const previousNewestId = entries[0]?.id || "";
  const nextNewestId = nextEntries[0]?.id || "";
  const previousById = new Map(
    previousEntries.map((entry) => [entry.id, entry]),
  );
  const newlyReadyIds = new Set(
    nextEntries
      .filter((entry) => {
        const previousEntry = previousById.get(entry.id);
        return (
          hasLoadedSnapshot &&
          previousEntry &&
          !entryIsReady(previousEntry) &&
          entryIsReady(entry)
        );
      })
      .map((entry) => entry.id),
  );
  const hasLiveChange =
    nextNewestId !== previousNewestId ||
    nextEntries.some((entry) => {
      const previousEntry = previousById.get(entry.id);
      return (
        previousEntry &&
        entryIsReady(previousEntry) !== entryIsReady(entry)
      );
    });

  if (hasLoadedSnapshot && hasLiveChange) postponePromoForLiveUpdate();
  render(
    nextEntries,
    hasLoadedSnapshot && nextNewestId !== previousNewestId ? nextNewestId : "",
    newlyReadyIds,
  );
  if (hasLoadedSnapshot) {
    nextEntries.forEach((entry) => {
      const previousEntry = previousById.get(entry.id);
      if (
        previousEntry &&
        !entryIsReady(previousEntry) &&
        entryIsReady(entry)
      ) {
        queueReadyAlert(entry);
      }
    });
  } else {
    queueFreshUnseenReadyAlerts(nextEntries);
  }
  hasLoadedSnapshot = true;
  firebaseConnectionState = "live";
  setConnection(true, "Live");
  scheduleFirebaseHealthReconnect();
}

function applyFirebaseControlChange(eventType, payload) {
  markFirebaseContact(false);
  const path = payload?.path || "/";
  if (path === "/") {
    firebaseControlCommand = eventType === "patch"
      ? { ...firebaseControlCommand, ...(payload.data || {}) }
      : payload.data || {};
  } else {
    const field = path.replace(/^\//, "").split("/")[0];
    if (!field) return;
    if (payload.data === null) {
      delete firebaseControlCommand[field];
    } else {
      firebaseControlCommand[field] = payload.data;
    }
  }

  const command = firebaseControlCommand;
  const commandId = String(command.id || "").trim();
  const previousLoadId = String(command.previousLoadId || "").trim();
  const issuedAt = new Date(command.issuedAt).getTime();
  const expiresAt = new Date(command.expiresAt).getTime();
  const lastCommandId = localStorage.getItem(FIREBASE_REMOTE_COMMAND_KEY) || "";
  if (
    command.type !== "reload" ||
    !commandId ||
    commandId === lastCommandId ||
    !Number.isFinite(issuedAt) ||
    !Number.isFinite(expiresAt) ||
    issuedAt > Date.now() + 60_000 ||
    expiresAt <= Date.now() ||
    (previousLoadId && previousLoadId !== RELAY_LOAD_ID)
  ) {
    return;
  }

  localStorage.setItem(FIREBASE_REMOTE_COMMAND_KEY, commandId);
  requestAutomaticReload(`remote:${String(command.reason || "reload")}`);
}

function handleFirebaseEvent(eventType, event, callback) {
  try {
    callback(eventType, JSON.parse(event.data));
  } catch (error) {
    console.error("Firebase stream event could not be processed.", error);
    firebaseRecoveryFailures += 1;
    recordRecoveryEvent("firebase-event-invalid", {
      eventType,
      failures: firebaseRecoveryFailures,
    });
    scheduleFirebaseReconnect(0);
  }
}

async function sendFirebaseHeartbeat() {
  window.clearTimeout(firebaseHeartbeatTimer);
  firebaseHeartbeatTimer = null;

  if (!firebaseSession || !inRelayMonitoringWindow()) {
    scheduleFirebaseHeartbeat();
    return;
  }

  const config = window.AL_RAKED_FIREBASE_CONFIG;
  const databaseUrl = config.databaseURL.replace(/\/$/, "");
  const payload = {
    lastSeen: { ".sv": "timestamp" },
    loadId: RELAY_LOAD_ID,
    appVersion: RELAY_APP_VERSION,
    connectionState: firebaseConnectionState,
    lastSnapshotAt: firebaseLastSnapshotAt || 0,
    lastServerContactAt: firebaseLastServerContactAt || 0,
    lastReloadReason: String(
      localStorage.getItem(RELAY_RELOAD_REASON_KEY) || "",
    ).slice(0, 120),
    lastCommandId: String(
      localStorage.getItem(FIREBASE_REMOTE_COMMAND_KEY) || "",
    ).slice(0, 120),
  };

  try {
    const response = await fetchWithTimeout(
      `${databaseUrl}/displayHealth/main.json?auth=${encodeURIComponent(firebaseSession.idToken)}&print=silent`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      },
      FIREBASE_REQUEST_TIMEOUT_MS,
    );
    if (!response.ok) {
      const error = new Error(`Heartbeat returned HTTP ${response.status}`);
      error.status = response.status;
      throw error;
    }
    firebaseHeartbeatFailures = 0;
  } catch (error) {
    firebaseHeartbeatFailures += 1;
    console.warn("Relay heartbeat failed.", error);
    recordRecoveryEvent("heartbeat-failed", {
      failures: firebaseHeartbeatFailures,
      message: String(error?.message || error).slice(0, 180),
    });
    if (
      firebaseHeartbeatFailures >= 2 &&
      error?.status !== 401 &&
      error?.status !== 403
    ) {
      scheduleFirebaseReconnect(0);
    }
  } finally {
    scheduleFirebaseHeartbeat();
  }
}

function scheduleFirebaseHeartbeat(delay = FIREBASE_HEARTBEAT_INTERVAL_MS) {
  window.clearTimeout(firebaseHeartbeatTimer);
  firebaseHeartbeatTimer = window.setTimeout(sendFirebaseHeartbeat, delay);
}

function runFirebaseSupervisor() {
  window.clearTimeout(firebaseSupervisorTimer);
  const now = Date.now();
  const elapsed = now - firebaseLastSupervisorTick;
  firebaseLastSupervisorTick = now;

  if (elapsed > FIREBASE_SUSPEND_GAP_MS && inRelayMonitoringWindow()) {
    recordRecoveryEvent("browser-resumed", { suspendedForMs: elapsed });
    requestAutomaticReload("browser-resumed");
  }

  if (
    firebaseSnapshotDeadlineAt &&
    !firebaseSnapshotReceivedForConnection &&
    now >= firebaseSnapshotDeadlineAt
  ) {
    firebaseSnapshotDeadlineAt = 0;
    firebaseRecoveryFailures += 1;
    recordRecoveryEvent("snapshot-deadline-missed", {
      failures: firebaseRecoveryFailures,
    });
    if (firebaseRecoveryFailures >= 2) {
      requestAutomaticReload("snapshot-deadline-missed");
    } else {
      scheduleFirebaseReconnect(0);
    }
  }

  if (
    firebaseConnectStartedAt &&
    firebaseConnectionState === "connecting" &&
    now - firebaseConnectStartedAt > FIREBASE_REQUEST_TIMEOUT_MS * 3
  ) {
    firebaseConnectController?.abort();
    firebaseRecoveryFailures += 1;
    recordRecoveryEvent("connection-attempt-stalled", {
      failures: firebaseRecoveryFailures,
    });
    if (firebaseRecoveryFailures >= 2) {
      requestAutomaticReload("connection-attempt-stalled");
    } else {
      scheduleFirebaseReconnect(0);
    }
  }

  if (now >= preventiveReloadAt && inRelayMonitoringWindow()) {
    preventiveReloadAt = now + PREVENTIVE_RELOAD_INTERVAL_MS;
    requestAutomaticReload("scheduled-refresh");
  }

  firebaseSupervisorTimer = window.setTimeout(
    runFirebaseSupervisor,
    FIREBASE_SUPERVISOR_INTERVAL_MS,
  );
}

function openFirebaseStreams(config, session) {
  closeFirebaseStreams();
  clearTimeout(firebaseRefreshTimer);
  clearTimeout(firebaseReconnectTimer);
  firebaseReconnectTimer = null;
  firebaseSession = session;
  firebaseSnapshotReceivedForConnection = false;
  firebaseSnapshotDeadlineAt = Date.now() + FIREBASE_SNAPSHOT_DEADLINE_MS;
  firebaseConnectionState = "connecting";

  const databaseUrl = config.databaseURL.replace(/\/$/, "");
  firebaseStream = new EventSource(
    `${databaseUrl}/liveDisplay.json?auth=${encodeURIComponent(session.idToken)}`,
  );
  firebaseControlStream = new EventSource(
    `${databaseUrl}/displayControl/main.json?auth=${encodeURIComponent(session.idToken)}`,
  );
  firebaseStream.addEventListener("open", () => {
    markFirebaseContact(false);
    firebaseReconnectAttempts = 0;
    firebaseConnectionState = "live";
    setConnection(true, "Live");
    scheduleFirebaseHealthReconnect();
    scheduleFirebaseHeartbeat(0);
  });
  firebaseStream.addEventListener("put", (event) => {
    handleFirebaseEvent("put", event, applyFirebaseStreamChange);
  });
  firebaseStream.addEventListener("patch", (event) => {
    handleFirebaseEvent("patch", event, applyFirebaseStreamChange);
  });
  firebaseStream.addEventListener("keep-alive", () => {
    markFirebaseContact(false);
  });
  firebaseStream.addEventListener("cancel", (event) => {
    console.error("Firebase stream cancelled.", event.data);
    firebaseConnectionState = "failed";
    setConnection(false, "Connection failed");
    firebaseReconnectAttempts += 1;
    scheduleFirebaseReconnect();
  });
  firebaseStream.addEventListener("auth_revoked", () => {
    localStorage.removeItem(FIREBASE_REFRESH_TOKEN_KEY);
    firebaseConnectionState = "recovering";
    setConnection(false, "Reconnecting");
    scheduleFirebaseReconnect(0);
  });
  firebaseStream.onerror = () => {
    firebaseConnectionState = "recovering";
    setConnection(false, "Reconnecting");
    firebaseReconnectAttempts += 1;
    scheduleFirebaseReconnect();
  };

  firebaseControlStream.addEventListener("put", (event) => {
    handleFirebaseEvent("put", event, applyFirebaseControlChange);
  });
  firebaseControlStream.addEventListener("patch", (event) => {
    handleFirebaseEvent("patch", event, applyFirebaseControlChange);
  });
  firebaseControlStream.addEventListener("keep-alive", () => {
    markFirebaseContact(false);
  });
  firebaseControlStream.addEventListener("cancel", (event) => {
    console.warn("Remote display control is unavailable.", event.data);
  });
  firebaseControlStream.addEventListener("auth_revoked", () => {
    localStorage.removeItem(FIREBASE_REFRESH_TOKEN_KEY);
    firebaseConnectionState = "recovering";
    scheduleFirebaseReconnect(0);
  });
  firebaseControlStream.onerror = () => {
    firebaseConnectionState = "recovering";
    firebaseReconnectAttempts += 1;
    scheduleFirebaseReconnect();
  };

  const refreshAfterSeconds = Math.max(60, session.expiresIn - 300);
  firebaseRefreshTimer = window.setTimeout(async () => {
    try {
      const refreshed = await refreshFirebaseSession(
        config.apiKey,
        session.refreshToken,
      );
      openFirebaseStreams(config, refreshed);
    } catch (error) {
      console.error(error);
      localStorage.removeItem(FIREBASE_REFRESH_TOKEN_KEY);
      firebaseReconnectAttempts += 1;
      scheduleFirebaseReconnect();
    }
  }, refreshAfterSeconds * 1000);
}

function connectLocal() {
  const stream = new EventSource("/api/stream");

  stream.addEventListener("open", () => setConnection(true, "Live"));
  stream.addEventListener("snapshot", (event) => {
    const payload = JSON.parse(event.data);
    const nextEntries = payload.entries || [];
    render(nextEntries);
    queueFreshUnseenReadyAlerts(nextEntries);
    hasLoadedSnapshot = true;
  });
  stream.addEventListener("entry", (event) => {
    const payload = JSON.parse(event.data);
    if (hasLoadedSnapshot) postponePromoForLiveUpdate();
    render(payload.entries || [], hasLoadedSnapshot ? payload.entry?.id : "");
    hasLoadedSnapshot = true;
  });
  stream.addEventListener("status", (event) => {
    const payload = JSON.parse(event.data);
    const previousEntry = trackedEntries.find((entry) => entry.id === payload.entry?.id);
    const becameReady = Boolean(
      hasLoadedSnapshot &&
      previousEntry &&
      !entryIsReady(previousEntry) &&
      entryIsReady(payload.entry),
    );
    if (hasLoadedSnapshot) postponePromoForLiveUpdate();
    render(
      payload.entries || [],
      "",
      becameReady ? new Set([payload.entry.id]) : new Set(),
    );
    if (becameReady) {
      queueReadyAlert(payload.entry);
    }
    hasLoadedSnapshot = true;
  });
  stream.addEventListener("error", () => setConnection(false, "Reconnecting"));
}

const localHostnames = new Set(["localhost", "127.0.0.1", "::1"]);
const sourceOverride = new URLSearchParams(window.location.search).get("source");
const useFirebase =
  sourceOverride === "firebase" ||
  (sourceOverride !== "local" && !localHostnames.has(window.location.hostname));

const silentRecoveryReload = sessionStorage.getItem(RELAY_SILENT_RELOAD_KEY) === "1";
sessionStorage.removeItem(RELAY_SILENT_RELOAD_KEY);
if (silentRecoveryReload) {
  hasPlayedStartupSound = true;
  releaseStartupSoundLock();
} else {
  playStartupSoundOnce();
}
render([]);

if (useFirebase) {
  connectFirebase();
  runFirebaseSupervisor();
  window.addEventListener("pageshow", (event) => {
    if (event.persisted || document.wasDiscarded) scheduleFirebaseReconnect(0);
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      scheduleFirebaseReconnect(0);
      scheduleFirebaseHeartbeat(0);
    }
  });
  window.addEventListener("online", () => scheduleFirebaseReconnect(0));
  document.addEventListener("freeze", () => {
    recordRecoveryEvent("browser-freeze");
  });
  document.addEventListener("resume", () => {
    scheduleFirebaseReconnect(0);
    scheduleFirebaseHeartbeat(0);
  });
} else {
  connectLocal();
}

updateClock();
window.setInterval(updateClock, 1000);
initPromoPlayer();


// Seasonal overlays share the existing Ready queue. Never publish preview rows.
let seasonalTimer=null;
let seasonalRotation=0;
function scheduleSeasonal(delay=window.RELAY_COUNTDOWNS.intervalMs) {
  clearTimeout(seasonalTimer);
  if (!window.RELAY_COUNTDOWNS.enabled || !window.relaySeasonal?.eligible().length) return;
  seasonalTimer=setTimeout(async()=>{
    const events=window.relaySeasonal.eligible();
    if(!events.length)return;
    const chosen=events[seasonalRotation%events.length];
    const shown=await window.relaySeasonal.show(chosen.id);
    if(shown)seasonalRotation++;
    else scheduleSeasonal(20000);
  },delay);
}
window.relaySeasonal=window.createRelayCountdown(window.RELAY_COUNTDOWNS,{
  volume:MASTER_AUDIO_VOLUME,
  canStart:()=>document.visibilityState==='visible' && !promoState.running &&
    !readyAlertState.active && !readyAlertState.queue.length && !startupSoundActive,
  onStart:()=>clearTimeout(promoState.intervalTimer),
  onFinish:()=>{
    if(!document.hidden)showNextReadyAlert();
    schedulePromo(20000);
    scheduleSeasonal();
  }
});
scheduleSeasonal();
document.addEventListener('visibilitychange',()=>{
  if(!document.hidden){showNextReadyAlert();scheduleSeasonal();}
});
