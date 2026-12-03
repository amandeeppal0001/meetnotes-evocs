chrome.runtime.onMessage.addListener((message) => {
  if (
    !message ||
    (message.type !== "MEETNOTES_SPEAKER" &&
      message.type !== "MEETNOTES_PARTICIPANTS")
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
