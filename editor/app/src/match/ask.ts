// Questions to a worker, answered in order.

interface Reply {
  readonly id: number;
  readonly result?: unknown;
  readonly error?: string;
}

/** A worker that answers {id, input} with {id, result} or {id, error}. It is started by the first question. */
export class Asker<Q extends { readonly ask: string }, A extends { readonly [K in Q["ask"]]: unknown }> {
  private worker: Worker | null = null;
  private readonly waiting = new Map<number, { resolve: (v: never) => void; reject: (e: Error) => void }>();
  private last = 0;

  constructor(private readonly start: () => Worker) {}

  ask<K extends Q["ask"]>(input: Q & { readonly ask: K }): Promise<A[K]> {
    this.worker ??= this.started();
    const id = ++this.last;
    return new Promise((resolve, reject) => {
      this.waiting.set(id, { resolve, reject });
      this.worker!.postMessage({ id, input });
    });
  }

  private started(): Worker {
    const w = this.start();
    w.onmessage = ({ data }: MessageEvent<Reply>) => {
      const q = this.waiting.get(data.id);
      this.waiting.delete(data.id);
      if (data.error !== undefined) q?.reject(new Error(data.error));
      else q?.resolve(data.result as never);
    };
    // it is gone, with whatever it held: the next question starts another
    w.onerror = () => {
      this.worker = null;
      for (const q of this.waiting.values()) q.reject(new Error("Reading it failed. Try opening it again."));
      this.waiting.clear();
    };
    return w;
  }
}
