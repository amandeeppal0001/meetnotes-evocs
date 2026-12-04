chrome.runtime.onMessage.addListener((message) => {
  if (
    !message ||
    (message.type !== "MEETNOTES_SPEAKER" &&
      message.type !== "MEETNOTES_PARTICIPANTS" &&
      message.type !== "MEETNOTES_SELF" &&
      message.type !== "MEETNOTES_PING")
  ) {
    return;
  }

  window.postMessage(
    {
      ...message,
      source: "meetnotes-extension",
    },
    window.location.origin
  );
});
