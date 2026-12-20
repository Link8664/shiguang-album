type PreferenceSnapshot = {
  document: string;
  values: Record<string, string>;
  removed: string[];
};

type PreferenceMessage =
  | { kind: 'adopt'; values: Record<string, string> }
  | { kind: 'set'; key: string; value: string }
  | { kind: 'remove'; key: string };

// The iOS loopback address can change between launches. Read the app-owned
// settings before React initializes, then persist each explicit local edit.
export function restoreNativePreferences() {
  const bridge = (window as Window & { webkit?: { messageHandlers?: {
    albumPreferences?: { postMessage(message: PreferenceMessage & { document: string }): void };
  } } }).webkit?.messageHandlers?.albumPreferences;
  const metadata = document.querySelector<HTMLMetaElement>('meta[name=device-preferences]')?.content;
  if (!bridge || !metadata) return;

  let snapshot: PreferenceSnapshot;
  try {
    const json = new TextDecoder().decode(Uint8Array.from(atob(metadata), character => character.charCodeAt(0)));
    snapshot = JSON.parse(json);
  } catch { return; }
  const storage = window.localStorage;
  const set = Storage.prototype.setItem;
  const remove = Storage.prototype.removeItem;
  const isPreference = (key: string) => key.startsWith('shiguang-');
  const post = (message: PreferenceMessage) => {
    try { bridge.postMessage({ document: snapshot.document, ...message }); } catch { /* WebKit storage remains available. */ }
  };

  for (const [key, value] of Object.entries(snapshot.values)) {
    if (isPreference(key)) set.call(storage, key, value);
  }
  for (const key of snapshot.removed) {
    if (isPreference(key)) remove.call(storage, key);
  }
  const existing: Record<string, string> = {};
  for (let index = 0; index < storage.length; index++) {
    const key = storage.key(index);
    const value = key && storage.getItem(key);
    if (key && value !== null && isPreference(key)) existing[key] = value;
  }
  post({ kind: 'adopt', values: existing });

  Storage.prototype.setItem = function (key: string, value: string) {
    set.call(this, key, value);
    if (this === storage && isPreference(String(key))) post({ kind: 'set', key: String(key), value: String(value) });
  };
  Storage.prototype.removeItem = function (key: string) {
    remove.call(this, key);
    if (this === storage && isPreference(String(key))) post({ kind: 'remove', key: String(key) });
  };
}
