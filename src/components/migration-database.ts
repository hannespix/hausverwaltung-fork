"use client";

import type { DbSummary, WorkerReply, WorkerRequest } from "@/lib/migrate-firebird.worker";

// Verbindung zum Hintergrund-Leser: Datei öffnen, danach einzelne Listen als CSV holen.
export class DatabaseReader {
  private worker = new Worker(new URL("../lib/migrate-firebird.worker.ts", import.meta.url), { type: "module" });
  private next = 0;
  private waiting = new Map<number, (r: WorkerReply) => void>();

  constructor() {
    this.worker.onmessage = (e: MessageEvent<WorkerReply>) => {
      this.waiting.get(e.data.id)?.(e.data);
      this.waiting.delete(e.data.id);
    };
    this.worker.onerror = () => {
      for (const done of this.waiting.values()) done({ id: -1, error: "tooBig" });
      this.waiting.clear();
    };
  }
  private ask(m: { file: File } | { csv: number; limit: number }): Promise<WorkerReply> {
    const id = this.next++;
    return new Promise((resolve) => {
      this.waiting.set(id, resolve);
      this.worker.postMessage({ ...m, id } as WorkerRequest);
    });
  }
  async open(file: File): Promise<DbSummary | { error: string }> {
    const r = await this.ask({ file });
    return r.summary ?? { error: r.error ?? "damaged" };
  }
  async csv(index: number, limit: number): Promise<string | null> {
    return (await this.ask({ csv: index, limit })).csv ?? null;
  }
  close() {
    this.worker.terminate();
  }
}
