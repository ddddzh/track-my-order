import { afterEach } from 'vitest';

export function createInMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
}

export type SavedGlobalDescriptors = Map<string, PropertyDescriptor | undefined>;

export function saveGlobalDescriptors(keys: readonly string[]): SavedGlobalDescriptors {
  const saved: SavedGlobalDescriptors = new Map();
  for (const key of keys) {
    saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  }
  return saved;
}

export function restoreGlobalDescriptors(saved: SavedGlobalDescriptors): void {
  for (const [key, desc] of saved.entries()) {
    if (desc) {
      Object.defineProperty(globalThis, key, desc);
    } else {
      Reflect.deleteProperty(globalThis, key);
    }
  }
}

function installFreshWebStorageGlobals(): void {
  Object.defineProperty(globalThis, 'localStorage', {
    value: createInMemoryStorage(),
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, 'sessionStorage', {
    value: createInMemoryStorage(),
    configurable: true,
    writable: true,
  });
}

// Install clean Web Storage before any module-level code accesses `globalThis.localStorage`
// (prevents Node 22+/26 `--localstorage-file` ExperimentalWarning across worker threads).
installFreshWebStorageGlobals();

afterEach(() => {
  installFreshWebStorageGlobals();
});
