const channel = "tern-money-ended";
export function clearMoney() {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(channel));
  if (typeof BroadcastChannel !== "undefined") {
    const tabs = new BroadcastChannel(channel);
    tabs.postMessage(null);
    tabs.close();
  }
}

export function onMoneyClear(leave: () => void) {
  window.addEventListener(channel, leave);
  const tabs = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel(channel) : null;
  if (tabs) tabs.onmessage = leave;
  return () => {
    tabs?.close();
    window.removeEventListener(channel, leave);
  };
}
