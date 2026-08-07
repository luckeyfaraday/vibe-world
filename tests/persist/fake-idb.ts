/**
 * Minimal in-memory IndexedDB for headless Vitest. jsdom has no IndexedDB.
 * Supports open/upgrade/put/get/getAll/clear/delete, blocked upgrades, and
 * optional quota exceeded on put.
 */

type StoreData = Map<IDBValidKey, unknown>;

interface FakeDbState {
  version: number;
  stores: Map<string, StoreData>;
  connections: Set<FakeIDBDatabase>;
}

const databases = new Map<string, FakeDbState>();

let quotaExceeded = false;
let blockUpgrade = false;

export function resetFakeIndexedDB(): void {
  for (const state of databases.values()) {
    for (const conn of [...state.connections]) conn.close();
  }
  databases.clear();
  quotaExceeded = false;
  blockUpgrade = false;
}

export function setFakeQuotaExceeded(value: boolean): void {
  quotaExceeded = value;
}

export function setFakeUpgradeBlocked(value: boolean, _delayMs = 0): void {
  blockUpgrade = value;
}

function asDOMStringList(names: string[]): DOMStringList {
  const list = [...names] as unknown as DOMStringList & {
    contains(name: string): boolean;
    item(index: number): string | null;
  };
  list.contains = (name: string) => names.includes(name);
  list.item = (index: number) => (index >= 0 && index < names.length ? names[index]! : null);
  // Array already exposes a correct `length`; do not redefine it.
  return list;
}

function cloneValue<T>(value: T): T {
  if (value === undefined) return value;
  return JSON.parse(JSON.stringify(value)) as T;
}

class FakeDOMException extends Error {
  override readonly name: string;
  readonly code: number;
  constructor(message: string, name: string) {
    super(message);
    this.name = name;
    this.code = 0;
  }
}

class FakeIDBRequest<T = unknown> {
  result!: T;
  error: DOMException | null = null;
  source: FakeIDBObjectStore | null = null;
  transaction: FakeIDBTransaction | null = null;
  readyState: IDBRequestReadyState = "pending";
  onsuccess: ((this: IDBRequest<T>, ev: Event) => unknown) | null = null;
  onerror: ((this: IDBRequest<T>, ev: Event) => unknown) | null = null;

  readonly addEventListener = (): void => undefined;
  readonly removeEventListener = (): void => undefined;
  readonly dispatchEvent = (): boolean => false;

  _finishSuccess(value: T): void {
    this.result = value;
    this.readyState = "done";
    // Fire after the current stack so callers can assign onsuccess.
    queueMicrotask(() => {
      try {
        this.onsuccess?.call(this as unknown as IDBRequest<T>, new Event("success"));
      } finally {
        this.transaction?._requestFinished(this as FakeIDBRequest<unknown>);
      }
    });
  }

  _finishError(error: DOMException): void {
    this.error = error;
    this.readyState = "done";
    queueMicrotask(() => {
      try {
        this.onerror?.call(this as unknown as IDBRequest<T>, new Event("error"));
      } finally {
        this.transaction?._requestFinished(this as FakeIDBRequest<unknown>, error);
      }
    });
  }
}

class FakeIDBOpenDBRequest extends FakeIDBRequest<FakeIDBDatabase | undefined> {
  onupgradeneeded: ((this: IDBOpenDBRequest, ev: IDBVersionChangeEvent) => unknown) | null = null;
  onblocked: ((this: IDBOpenDBRequest, ev: IDBVersionChangeEvent) => unknown) | null = null;
}

class FakeIDBObjectStore {
  readonly name: string;
  readonly keyPath: string;
  readonly indexNames = asDOMStringList([]);
  readonly autoIncrement = false;
  transaction: FakeIDBTransaction;
  private readonly data: StoreData;

  constructor(name: string, keyPath: string, data: StoreData, transaction: FakeIDBTransaction) {
    this.name = name;
    this.keyPath = keyPath;
    this.data = data;
    this.transaction = transaction;
  }

  put(value: unknown, key?: IDBValidKey): FakeIDBRequest<IDBValidKey> {
    const request = this.transaction._newRequest<IDBValidKey>(this);
    if (quotaExceeded) {
      request._finishError(new FakeDOMException("The quota has been exceeded.", "QuotaExceededError") as DOMException);
      return request;
    }
    try {
      const record = value as Record<string, unknown>;
      const resolvedKey = key ?? (record[this.keyPath] as IDBValidKey);
      if (resolvedKey === undefined || resolvedKey === null) {
        request._finishError(new FakeDOMException("No key provided", "DataError") as DOMException);
        return request;
      }
      this.data.set(resolvedKey, cloneValue(value));
      request._finishSuccess(resolvedKey);
    } catch (error) {
      request._finishError(new FakeDOMException(String(error), "DataError") as DOMException);
    }
    return request;
  }

  add(value: unknown, key?: IDBValidKey): FakeIDBRequest<IDBValidKey> {
    return this.put(value, key);
  }

  get(query: IDBValidKey | IDBKeyRange): FakeIDBRequest<unknown> {
    const request = this.transaction._newRequest<unknown>(this);
    const key = query as IDBValidKey;
    const value = this.data.has(key) ? cloneValue(this.data.get(key)) : undefined;
    request._finishSuccess(value);
    return request;
  }

  getAll(_query?: IDBValidKey | IDBKeyRange | null, _count?: number): FakeIDBRequest<unknown[]> {
    const request = this.transaction._newRequest<unknown[]>(this);
    const values = [...this.data.values()].map((value) => cloneValue(value));
    request._finishSuccess(values);
    return request;
  }

  clear(): FakeIDBRequest<undefined> {
    const request = this.transaction._newRequest<undefined>(this);
    this.data.clear();
    request._finishSuccess(undefined);
    return request;
  }

  delete(query: IDBValidKey | IDBKeyRange): FakeIDBRequest<undefined> {
    const request = this.transaction._newRequest<undefined>(this);
    this.data.delete(query as IDBValidKey);
    request._finishSuccess(undefined);
    return request;
  }

  count(): FakeIDBRequest<number> {
    const request = this.transaction._newRequest<number>(this);
    request._finishSuccess(this.data.size);
    return request;
  }

  createIndex(): never {
    throw new Error("indexes not implemented in fake IDB");
  }
  index(): never {
    throw new Error("indexes not implemented in fake IDB");
  }
  deleteIndex(): never {
    throw new Error("indexes not implemented in fake IDB");
  }
  openCursor(): never {
    throw new Error("cursors not implemented in fake IDB");
  }
  openKeyCursor(): never {
    throw new Error("cursors not implemented in fake IDB");
  }
  getKey(): never {
    throw new Error("getKey not implemented in fake IDB");
  }
  getAllKeys(): never {
    throw new Error("getAllKeys not implemented in fake IDB");
  }
}

class FakeIDBTransaction {
  readonly objectStoreNames: DOMStringList;
  readonly mode: IDBTransactionMode;
  readonly db: FakeIDBDatabase;
  readonly durability: IDBTransactionDurability = "default";
  error: DOMException | null = null;
  onabort: ((this: IDBTransaction, ev: Event) => unknown) | null = null;
  oncomplete: ((this: IDBTransaction, ev: Event) => unknown) | null = null;
  onerror: ((this: IDBTransaction, ev: Event) => unknown) | null = null;

  private pending = 0;
  private aborted = false;
  private completed = false;
  private readonly storeMap = new Map<string, FakeIDBObjectStore>();
  /** Requests still waiting to fire their success/error microtask. */
  private readonly live = new Set<FakeIDBRequest<unknown>>();

  readonly addEventListener = (): void => undefined;
  readonly removeEventListener = (): void => undefined;
  readonly dispatchEvent = (): boolean => false;

  constructor(db: FakeIDBDatabase, storeNames: string[], mode: IDBTransactionMode) {
    this.db = db;
    this.mode = mode;
    this.objectStoreNames = asDOMStringList(storeNames);
    for (const name of storeNames) {
      const data = db._state.stores.get(name);
      if (!data) throw new FakeDOMException(`store ${name} not found`, "NotFoundError");
      this.storeMap.set(name, new FakeIDBObjectStore(name, "key", data, this));
    }
    // Empty transactions complete on the next turn.
    queueMicrotask(() => this._maybeComplete());
  }

  objectStore(name: string): FakeIDBObjectStore {
    const store = this.storeMap.get(name);
    if (!store) throw new FakeDOMException(`store ${name} not in transaction`, "NotFoundError");
    return store;
  }

  abort(): void {
    if (this.completed || this.aborted) return;
    this.aborted = true;
    this.error = new FakeDOMException("aborted", "AbortError") as DOMException;
    queueMicrotask(() => {
      this.onabort?.call(this as unknown as IDBTransaction, new Event("abort"));
    });
  }

  commit(): void {
    this._maybeComplete();
  }

  _newRequest<T>(source: FakeIDBObjectStore): FakeIDBRequest<T> {
    if (this.aborted || this.completed) {
      throw new FakeDOMException("transaction finished", "TransactionInactiveError");
    }
    const request = new FakeIDBRequest<T>();
    request.source = source;
    request.transaction = this;
    this.pending += 1;
    this.live.add(request as FakeIDBRequest<unknown>);
    return request;
  }

  _requestFinished(request: FakeIDBRequest<unknown>, error?: DOMException): void {
    this.live.delete(request);
    this.pending -= 1;
    if (error && !this.aborted) {
      this.error = error;
      queueMicrotask(() => {
        this.onerror?.call(this as unknown as IDBTransaction, new Event("error"));
      });
    }
    this._maybeComplete();
  }

  private _maybeComplete(): void {
    if (this.completed || this.aborted) return;
    if (this.pending > 0 || this.live.size > 0) return;
    // Double-defer so clear().onsuccess can enqueue puts in the first microtask
    // after the clear request finishes, before the transaction completes.
    queueMicrotask(() => {
      if (this.completed || this.aborted) return;
      if (this.pending > 0 || this.live.size > 0) return;
      queueMicrotask(() => {
        if (this.completed || this.aborted) return;
        if (this.pending > 0 || this.live.size > 0) return;
        this.completed = true;
        this.oncomplete?.call(this as unknown as IDBTransaction, new Event("complete"));
      });
    });
  }
}

class FakeIDBDatabase {
  readonly name: string;
  version: number;
  readonly _state: FakeDbState;
  objectStoreNames: DOMStringList;
  onabort: ((this: IDBDatabase, ev: Event) => unknown) | null = null;
  onclose: ((this: IDBDatabase, ev: Event) => unknown) | null = null;
  onerror: ((this: IDBDatabase, ev: Event) => unknown) | null = null;
  onversionchange: ((this: IDBDatabase, ev: IDBVersionChangeEvent) => unknown) | null = null;
  private closed = false;

  readonly addEventListener = (): void => undefined;
  readonly removeEventListener = (): void => undefined;
  readonly dispatchEvent = (): boolean => false;

  constructor(name: string, state: FakeDbState) {
    this.name = name;
    this.version = state.version;
    this._state = state;
    this.objectStoreNames = asDOMStringList([...state.stores.keys()]);
    state.connections.add(this);
  }

  createObjectStore(name: string, options?: IDBObjectStoreParameters): FakeIDBObjectStore {
    if (this._state.stores.has(name)) {
      throw new FakeDOMException(`store ${name} exists`, "ConstraintError");
    }
    const data: StoreData = new Map();
    this._state.stores.set(name, data);
    this.objectStoreNames = asDOMStringList([...this._state.stores.keys()]);
    const dummyTx = {
      _newRequest: <T>(_source: FakeIDBObjectStore) => new FakeIDBRequest<T>(),
      _requestFinished: () => undefined,
    } as unknown as FakeIDBTransaction;
    return new FakeIDBObjectStore(name, String(options?.keyPath ?? "key"), data, dummyTx);
  }

  deleteObjectStore(name: string): void {
    this._state.stores.delete(name);
    this.objectStoreNames = asDOMStringList([...this._state.stores.keys()]);
  }

  transaction(storeNames: string | string[], mode?: IDBTransactionMode): FakeIDBTransaction {
    if (this.closed) throw new FakeDOMException("db closed", "InvalidStateError");
    const names = typeof storeNames === "string" ? [storeNames] : [...storeNames];
    return new FakeIDBTransaction(this, names, mode ?? "readonly");
  }

  close(): void {
    this.closed = true;
    this._state.connections.delete(this);
  }
}

class FakeIDBFactory {
  cmp(): number {
    return 0;
  }

  databases(): Promise<IDBDatabaseInfo[]> {
    return Promise.resolve(
      [...databases.entries()].map(([name, state]) => ({ name, version: state.version })),
    );
  }

  open(name: string, version?: number): FakeIDBOpenDBRequest {
    const request = new FakeIDBOpenDBRequest();
    const targetVersion = version ?? 1;

    queueMicrotask(() => {
      let state = databases.get(name);
      if (!state) {
        state = { version: 0, stores: new Map(), connections: new Set() };
        databases.set(name, state);
      }

      if (targetVersion < state.version) {
        request._finishError(new FakeDOMException("version downgrade", "VersionError") as DOMException);
        return;
      }

      if (targetVersion > state.version) {
        if (blockUpgrade && state.connections.size > 0) {
          // Stay pending; fire blocked. Production code times out.
          queueMicrotask(() => {
            request.onblocked?.call(
              request as unknown as IDBOpenDBRequest,
              new Event("blocked") as IDBVersionChangeEvent,
            );
          });
          return;
        }

        const db = new FakeIDBDatabase(name, state);
        const oldVersion = state.version;
        state.version = targetVersion;
        db.version = targetVersion;

        // upgradeneeded is synchronous relative to open success in real IDB
        // (fires before success). Run it, then succeed.
        const event = new Event("upgradeneeded") as IDBVersionChangeEvent;
        Object.defineProperty(event, "oldVersion", { value: oldVersion });
        Object.defineProperty(event, "newVersion", { value: targetVersion });
        request.result = db;
        try {
          request.onupgradeneeded?.call(request as unknown as IDBOpenDBRequest, event);
        } catch (error) {
          request._finishError(new FakeDOMException(String(error), "AbortError") as DOMException);
          return;
        }
        request.readyState = "done";
        queueMicrotask(() => {
          request.onsuccess?.call(request as unknown as IDBRequest<FakeIDBDatabase | undefined>, new Event("success"));
        });
        return;
      }

      const db = new FakeIDBDatabase(name, state);
      request._finishSuccess(db);
    });

    return request;
  }

  deleteDatabase(name: string): FakeIDBOpenDBRequest {
    const request = new FakeIDBOpenDBRequest();
    queueMicrotask(() => {
      const state = databases.get(name);
      if (state) {
        for (const conn of [...state.connections]) conn.close();
        databases.delete(name);
      }
      request.result = undefined;
      request.readyState = "done";
      request.onsuccess?.call(request as unknown as IDBRequest<FakeIDBDatabase | undefined>, new Event("success"));
    });
    return request;
  }
}

/** Install the fake factory on globalThis and return it. */
export function installFakeIndexedDB(): FakeIDBFactory {
  const factory = new FakeIDBFactory();
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = factory as unknown as IDBFactory;
  return factory;
}

export { FakeIDBFactory };
