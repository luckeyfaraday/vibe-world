import { installWorldgenWorker, type WorldgenWorkerScope } from "./worker-protocol";

declare const self: WorldgenWorkerScope;

installWorldgenWorker(self);
