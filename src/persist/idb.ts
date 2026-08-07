/**
 * Thin IndexedDB helpers — no wrapper libraries. Injected `IDBFactory` keeps
 * the production path on `indexedDB` while tests supply a fake.
 */

import { classifyIdbError, PersistUpgradeBlockedError } from "./errors";
import {
  PERSIST_DB_NAME,
  PERSIST_DB_VERSION,
  STORE_CONTAINERS,
  STORE_EDITS,
  STORE_PLAYER,
  STORE_WORLD,
} from "./types";

export type IdbFactory = IDBFactory;

export interface OpenDatabaseOptions {
  readonly name?: string;
  readonly version?: number;
  readonly factory?: IdbFactory;
  /** Reject open when the upgrade is blocked for longer than this (ms). */
  readonly upgradeBlockTimeoutMs?: number;
}

function requireFactory(factory?: IdbFactory): IdbFactory {
  const resolved = factory ?? (typeof indexedDB !== "undefined" ? indexedDB : undefined);
  if (!resolved) {
    throw classifyIdbError(new Error("IndexedDB is not available in this environment"));
  }
  return resolved;
}

function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(classifyIdbError(request.error ?? new Error("IndexedDB request failed")));
  });
}

function upgradeSchema(db: IDBDatabase): void {
  if (!db.objectStoreNames.contains(STORE_WORLD)) {
    db.createObjectStore(STORE_WORLD, { keyPath: "key" });
  }
  if (!db.objectStoreNames.contains(STORE_EDITS)) {
    db.createObjectStore(STORE_EDITS, { keyPath: "key" });
  }
  if (!db.objectStoreNames.contains(STORE_PLAYER)) {
    db.createObjectStore(STORE_PLAYER, { keyPath: "key" });
  }
  if (!db.objectStoreNames.contains(STORE_CONTAINERS)) {
    db.createObjectStore(STORE_CONTAINERS, { keyPath: "key" });
  }
}

/** Open (and create/upgrade) the game database. */
export function openDatabase(options: OpenDatabaseOptions = {}): Promise<IDBDatabase> {
  const factory = requireFactory(options.factory);
  const name = options.name ?? PERSIST_DB_NAME;
  const version = options.version ?? PERSIST_DB_VERSION;
  const blockTimeout = options.upgradeBlockTimeoutMs ?? 5_000;

  return new Promise<IDBDatabase>((resolve, reject) => {
    let settled = false;
    let blockTimer: ReturnType<typeof setTimeout> | undefined;

    const settle = (fn: () => void): void => {
      if (settled) return;
      settled = true;
      if (blockTimer !== undefined) clearTimeout(blockTimer);
      fn();
    };

    let request: IDBOpenDBRequest;
    try {
      request = factory.open(name, version);
    } catch (error) {
      settle(() => reject(classifyIdbError(error)));
      return;
    }

    request.onupgradeneeded = () => {
      const db = request.result;
      try {
        upgradeSchema(db);
      } catch (error) {
        settle(() => reject(classifyIdbError(error)));
      }
    };

    request.onsuccess = () => {
      settle(() => resolve(request.result));
    };

    request.onerror = () => {
      settle(() => reject(classifyIdbError(request.error ?? new Error("Failed to open IndexedDB"))));
    };

    request.onblocked = () => {
      // Another connection holds the old version. Fail closed with a typed error
      // rather than hanging forever or partially migrating.
      if (blockTimer !== undefined) return;
      blockTimer = setTimeout(() => {
        settle(() => {
          try {
            request.result?.close();
          } catch {
            // ignore
          }
          reject(new PersistUpgradeBlockedError());
        });
      }, blockTimeout);
    };
  });
}

export function deleteDatabase(options: OpenDatabaseOptions = {}): Promise<void> {
  const factory = requireFactory(options.factory);
  const name = options.name ?? PERSIST_DB_NAME;
  return new Promise<void>((resolve, reject) => {
    let request: IDBOpenDBRequest;
    try {
      request = factory.deleteDatabase(name) as unknown as IDBOpenDBRequest;
    } catch (error) {
      reject(classifyIdbError(error));
      return;
    }
    // deleteDatabase returns IDBOpenDBRequest in the spec.
    request.onsuccess = () => resolve();
    request.onerror = () => reject(classifyIdbError(request.error ?? new Error("deleteDatabase failed")));
    request.onblocked = () => {
      // Treat prolonged blocks as the typed upgrade-blocked class of failure.
      reject(new PersistUpgradeBlockedError("IndexedDB delete blocked by another connection"));
    };
  });
}

export function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(classifyIdbError(tx.error ?? new Error("IndexedDB transaction failed")));
    tx.onabort = () => reject(classifyIdbError(tx.error ?? new Error("IndexedDB transaction aborted")));
  });
}

export function idbPut(store: IDBObjectStore, value: unknown): Promise<IDBValidKey> {
  return requestToPromise(store.put(value));
}

export function idbGet<T>(store: IDBObjectStore, key: IDBValidKey): Promise<T | undefined> {
  return requestToPromise(store.get(key) as IDBRequest<T | undefined>);
}

export function idbGetAll<T>(store: IDBObjectStore): Promise<T[]> {
  return requestToPromise(store.getAll() as IDBRequest<T[]>);
}

export function idbClear(store: IDBObjectStore): Promise<undefined> {
  return requestToPromise(store.clear());
}

export function idbDelete(store: IDBObjectStore, key: IDBValidKey): Promise<undefined> {
  return requestToPromise(store.delete(key));
}
