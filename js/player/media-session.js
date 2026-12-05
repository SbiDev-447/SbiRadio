/*
  SbiRadio - Tu Emisora · Media Session (identidad en pantalla bloqueada).
*/

'use strict';

import { audio } from "./elements.js";
import {
  attempt,
  cancelPendingRecovery,
} from "./resilience.js";

/* Resolve Media Session once so playback controls can register system actions. */
export const mediaSession =
  "mediaSession" in navigator && typeof MediaMetadata === "function"
    ? navigator.mediaSession
    : null;

export const initMediaSession = () => {
  if (!mediaSession || !audio) return;

  const setMetadata = () => {
    try {
      mediaSession.metadata = new MediaMetadata({
        title: "SbiRadio - Tu Emisora",
        artist: "Radio Comunitaria",
        artwork: [
          {
            src: "./assets/img/disco.webp",
            sizes: "1307x736",
            type: "image/webp",
          },
        ],
      });
    } catch {
      /* el artwork no es crítico: se degrada en silencio */
    }
  };

  setMetadata();
  /* algunos browsers requieren metadata cerca del inicio de reproducción */
  audio.addEventListener("play", setMetadata);

  try {
    mediaSession.setActionHandler("play", () => {
      cancelPendingRecovery();
      if (audio.error) {
        attempt();
        return;
      }

      const played = audio.play();
      if (played && typeof played.catch === "function") played.catch(() => {});
    });
    const pause = () => {
      cancelPendingRecovery();
      audio.pause();
    };
    mediaSession.setActionHandler("pause", pause);
    mediaSession.setActionHandler("stop", pause);
  } catch {
    /* acciones no soportadas: los controles nativos siguen operando */
  }

  audio.addEventListener("error", () => {
    mediaSession.playbackState = "none";
  });

  audio.addEventListener("playing", () => {
    mediaSession.playbackState = "playing";
  });

  audio.addEventListener("pause", () => {
    mediaSession.playbackState = "paused";
  });
};
