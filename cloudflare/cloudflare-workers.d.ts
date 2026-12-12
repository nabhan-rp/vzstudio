declare module 'cloudflare:workers' {
  export interface ContainerTcpPort {
    fetch(input: Request | string, init?: RequestInit): Promise<Response>;
  }

  export interface ContainerController {
    readonly running: boolean;
    start(options?: {
      entrypoint?: string[];
      env?: Record<string, string>;
      enableInternet?: boolean;
    }): void;
    destroy(error?: unknown): Promise<void>;
    signal(signo: number): void;
    setInactivityTimeout?(timeout: string | number): void;
    getTcpPort(port: number): ContainerTcpPort;
  }

  export interface DurableObjectStateLike {
    readonly id: unknown;
    readonly storage: unknown;
    readonly container?: ContainerController;
    blockConcurrencyWhile<T>(callback: () => Promise<T>): Promise<T>;
    waitUntil(promise: Promise<unknown>): void;
  }

  export class DurableObject<Env = unknown> {
    protected readonly ctx: DurableObjectStateLike;
    protected readonly env: Env;
    constructor(ctx: DurableObjectStateLike, env: Env);
  }

  export class WorkerEntrypoint<Env = unknown> {
    protected readonly ctx: { waitUntil(promise: Promise<unknown>): void };
    protected readonly env: Env;
    constructor(ctx: { waitUntil(promise: Promise<unknown>): void }, env: Env);
  }
}
