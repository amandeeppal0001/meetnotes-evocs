(function () {
  let lastSentName = "";
  let lastSentAt = 0;
  let lastParticipantsAt = 0;

  const IGNORED_TEXT = new Set([
    "mic",
    "mic_off",
    "videocam",
    "videocam_off",
    "more_vert",
    "push_pin",
    "keep",
    "keep_off",
    "frame_person",
    "visual_effects",
    "devices",
    "present_to_all",
    "front_hand",
    "back_hand",
    "call_end",
    "reframe",
    "backgrounds and effects",
    "apply visual effects",
    "more options",
    "pin",
    "unpin",
    "mute",
    "unmute",
    "turn on microphone",
    "turn off microphone",
    "turn on camera",
    "turn off camera",
    "raise hand",
    "lower hand",
    "add others",
    "you",
  ]);

  function cleanName(raw) {
    if (!raw) return "";
    const cleaned = raw
      .replace(/\s*\(You\)\s*$/i, "")
      .replace(/,\s*presenting.*$/i, "")
      .trim();
    if (!cleaned || IGNORED_TEXT.has(cleaned.toLowerCase())) {
      return "";
    }
    // Ignore snake_case material icon names
    if (/^[a-z0-9]+(_[a-z0-9]+)+$/.test(cleaned)) {
      return "";
    }
    return cleaned;
  }

  function extractTileName(tile) {
    if (!tile) return "";

    const selfName = tile.querySelector("[data-self-name]");
    if (selfName) {
      const attr = cleanName(
        selfName.getAttribute("data-self-name") || selfName.textContent || ""
      );
      if (attr) return attr;
    }

    // Google Meet renders the participant's display name at the bottom of the tile,
    // so scan leaf spans from bottom to top and skip buttons/tooltips/icons.
    const spans = Array.from(
      tile.querySelectorAll("span[dir='auto'], div[dir='auto'], span")
    ).reverse();

    for (const el of spans) {
      if (el.children.length > 0) continue;
      if (
        el.closest("button") ||
        el.closest("i") ||
        el.closest('[role="tooltip"]')
      ) {
        continue;
      }
      const cls = typeof el.className === "string" ? el.className : "";
      if (/icon|material/i.test(cls)) continue;

      const text = cleanName(el.textContent || "");
      if (text && text.length >= 2 && text.length <= 60) {
        return text;
      }
    }

    return cleanName(tile.getAttribute("aria-label") || "");
  }

  function getMeetTiles() {
    const primary = document.querySelectorAll("[data-participant-id]");
    if (primary.length > 0) return primary;
    return document.querySelectorAll("[data-requested-participant-id]");
  }

  function getGoogleMeetParticipants() {
    const tiles = getMeetTiles();
    const names = [];
    const seen = new Set();
    for (const tile of tiles) {
      const name = extractTileName(tile);
      if (name && !seen.has(name)) {
        seen.add(name);
        names.push(name);
      }
    }
    return names;
  }

  function isMeetTileSpeaking(tile) {
    if (
      tile.getAttribute("data-is-speaking") === "true" ||
      tile.getAttribute("data-speaking") === "true" ||
      tile.querySelector('[data-is-speaking="true"], [data-speaking="true"]')
    ) {
      return true;
    }

    const speakingAria = tile.querySelector('[aria-label*="speaking" i]');
    if (speakingAria) return true;

    const bars = tile.querySelectorAll(
      "div[style*='scaleY'], div[style*='height']"
    );
    for (const bar of bars) {
      const style = bar.getAttribute("style") || "";
      if (/scaleY\((?!0\b)[0-9.]+\)/.test(style)) {
        return true;
      }
    }

    return false;
  }

  function detectGoogleMeetSpeaker() {
    const tiles = getMeetTiles();
    for (const tile of tiles) {
      if (isMeetTileSpeaking(tile)) {
        const name = extractTileName(tile);
        if (name) return name;
      }
    }
    return "";
  }

  function detectTeamsSpeaker() {
    const speakingEl =
      document.querySelector('[data-is-speaking="true"]') ||
      document.querySelector(
        '[data-tid="voice-level-indicator"][aria-hidden="false"]'
      );

    if (!speakingEl) return "";

    const tile =
      speakingEl.closest('[data-tid="participant-item"]') ||
      speakingEl.closest('[data-cid="roster-participant"]') ||
      speakingEl.parentElement;

    const nameEl =
      tile?.querySelector('[data-tid="participant-name"]') ||
      tile?.querySelector("span[dir='auto']");

    return cleanName(
      nameEl?.textContent || tile?.getAttribute("aria-label") || ""
    );
  }

  function detectActiveSpeaker() {
    const host = window.location.hostname;
    if (host.includes("meet.google.com")) {
      return detectGoogleMeetSpeaker();
    }
    if (
      host.includes("teams.microsoft.com") ||
      host.includes("teams.live.com")
    ) {
      return detectTeamsSpeaker();
    }
    return "";
  }

  let timerId = null;

  function safeSendMessage(payload) {
    try {
      if (!chrome?.runtime?.id) {
        if (timerId !== null) clearInterval(timerId);
        return;
      }
      chrome.runtime.sendMessage(payload).catch(() => {});
    } catch {
      // Extension was reloaded; stop polling in this stale content script.
      if (timerId !== null) clearInterval(timerId);
    }
  }

  timerId = setInterval(() => {
    const now = Date.now();
    const host = window.location.hostname;

    if (host.includes("meet.google.com") && now - lastParticipantsAt >= 3000) {
      const participants = getGoogleMeetParticipants();
      if (participants.length > 0) {
        lastParticipantsAt = now;
        safeSendMessage({
          type: "MEETNOTES_PARTICIPANTS",
          names: participants,
          ts: now,
        });
      }
    }

    const name = detectActiveSpeaker();
    if (!name) return;

    if (name !== lastSentName || now - lastSentAt > 2000) {
      lastSentName = name;
      lastSentAt = now;
      safeSendMessage({
        type: "MEETNOTES_SPEAKER",
        name,
        ts: now,
      });
    }
  }, 500);
})();
