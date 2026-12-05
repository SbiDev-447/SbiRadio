/*
  SbiRadio - Tu Emisora · resiliencia del stream.

  El <audio> nativo nunca reintenta: cuando el stream en vivo cae dispara
  `error` y el reproductor queda muerto sin feedback.
  Estrategia: backoff de 1s/3s con 2 intentos automáticos; si siguen
  fallando dejamos el hint para que el usuario vuelva a disparar.
*/

'use strict';

import { audio, statusText } from "./elements.js";
import {
  LIVE_TEXT,
  RETRY_HINT,
  hideStatus,
  isStatusVisible,
  showStatus,
} from "./status.js";

const MAX_RETRIES = 2;
const RETRY_DELAYS_MS = [1000, 3000];
const STABLE_PLAYBACK_MS = 30000;
const STALLED_RETRY_MS = 15000;
const ONLINE_COOLDOWN_MS = 5000;

const CONNECTING_TEXT = "Conectando…";
/* Un corte más breve que esto no amerita cartel: evita parpadeos con el
   jitter normal de un stream en vivo. */
const CONNECTING_DELAY_MS = 600;

let retries = 0;
let retryTimer = 0;
let onlineTimer = 0;
let stableTimer = 0;
let stalledTimer = 0;
let connecting = false;
let connectingTimer = 0;
let recoveryInProgress = false;
let attemptId = 0;

const clearRetry = () => {
  if (retryTimer) {
    clearTimeout(retryTimer);
    retryTimer = 0;
  }
};

const clearOnline = () => {
  if (onlineTimer) {
    clearTimeout(onlineTimer);
    onlineTimer = 0;
  }
};

const clearStable = () => {
  if (stableTimer) {
    clearTimeout(stableTimer);
    stableTimer = 0;
  }
};

const clearStalled = () => {
  if (stalledTimer) {
    clearTimeout(stalledTimer);
    stalledTimer = 0;
  }
};

const clearConnecting = () => {
  if (connectingTimer) {
    clearTimeout(connectingTimer);
    connectingTimer = 0;
  }
};

export const cancelPendingRecovery = () => {
  clearRetry();
  clearOnline();
  clearStable();
  clearStalled();
  clearConnecting();
  connecting = false;
  recoveryInProgress = false;
  attemptId += 1;
  hideStatus();
};

export const attempt = () => {
  const currentAttempt = ++attemptId;
  recoveryInProgress = true;

  try {
    audio.load();
    const played = audio.play();
    if (played && typeof played.catch === "function") {
      played.catch((error) => {
        if (currentAttempt !== attemptId) return;
        recoveryInProgress = false;
        if (error?.name !== "AbortError") showStatus(RETRY_HINT);
      });
    }
  } catch (error) {
    recoveryInProgress = false;
    if (error?.name !== "AbortError") showStatus(RETRY_HINT);
  }
};

export const initResilience = () => {
  if (!audio) return;

  const scheduleStableReset = () => {
    if (stableTimer) return;
    stableTimer = setTimeout(() => {
      stableTimer = 0;
      retries = 0;
    }, STABLE_PLAYBACK_MS);
  };

  const scheduleRetry = () => {
    if (retryTimer) return;
    if (retries >= MAX_RETRIES) {
      showStatus(RETRY_HINT);
      return;
    }

    retries += 1;
    showStatus(`Se cortó el stream. Reintentando (${retries}/${MAX_RETRIES})…`);
    retryTimer = setTimeout(() => {
      retryTimer = 0;
      attempt();
    }, RETRY_DELAYS_MS[retries - 1]);
  };

  const scheduleConnecting = () => {
    clearStable();

    if (!connecting && !connectingTimer) {
      connectingTimer = setTimeout(() => {
        connectingTimer = 0;
        if (audio.paused || audio.error) return;
        connecting = true;
        showStatus(CONNECTING_TEXT);
      }, CONNECTING_DELAY_MS);
    }

    if (!stalledTimer) {
      stalledTimer = setTimeout(() => {
        stalledTimer = 0;
        if (audio.paused || audio.error) return;
        connecting = true;
        scheduleRetry();
      }, STALLED_RETRY_MS);
    }
  };

  const markPlaying = () => {
    if (audio.paused) return;

    clearConnecting();
    clearStalled();
    clearRetry();
    clearOnline();
    scheduleStableReset();
    connecting = false;
    if (statusText?.textContent !== LIVE_TEXT) {
      showStatus(LIVE_TEXT, "live");
    }
  };

  audio.addEventListener("playing", () => {
    recoveryInProgress = false;
    connecting = false;
    clearConnecting();
    clearStalled();
    clearRetry();
    clearOnline();
    scheduleStableReset();
    showStatus(LIVE_TEXT, "live");
  });

  audio.addEventListener("waiting", () => {
    if (!audio.paused) scheduleConnecting();
  });

  audio.addEventListener("stalled", () => {
    if (!audio.paused) scheduleConnecting();
  });

  audio.addEventListener("timeupdate", markPlaying);

  audio.addEventListener("pause", () => {
    if (audio.error || recoveryInProgress) return;
    connecting = false;
    clearConnecting();
    clearStalled();
    clearStable();
    clearRetry();
    clearOnline();
    hideStatus();
  });

  audio.addEventListener("error", () => {
    recoveryInProgress = false;
    connecting = false;
    clearConnecting();
    clearStalled();
    clearStable();
    scheduleRetry();
  });

  window.addEventListener("online", () => {
    if (!isStatusVisible() || !audio.paused || onlineTimer || retryTimer) return;
    onlineTimer = setTimeout(() => {
      onlineTimer = 0;
      if (!isStatusVisible() || !audio.paused || retryTimer) return;
      scheduleRetry();
    }, ONLINE_COOLDOWN_MS);
  });
};
