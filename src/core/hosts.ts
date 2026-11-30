/**
 * Injectable access to the outside world.
 *
 * Every filesystem read, subprocess call, and environment lookup passes
 * through one of these interfaces so that commands are testable without
 * touching the machine they run on. See ADR 0003.
 */
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { spawnSync } from "node:child_process";

export interface DirEntry {
  readonly name: string;
  readonly isDirectory: boolean;
}

// `this: void` throughout: hosts are plain objects built from closures, so the
// methods never depend on their receiver and are safe to pass around.
export interface FileSystemHost {
  exists(this: void, path: string): boolean;
  readFile(this: void, path: string): string;
  writeFile(this: void, path: string, content: string): void;
  /** Creates the directory and any missing parents. */
  mkdir(this: void, path: string): void;
  /** Immediate children of a directory. Order is not guaranteed. */
  readDir(this: void, path: string): readonly DirEntry[];
  /** Size in bytes. Returns 0 for anything unreadable. */
  size(this: void, path: string): number;
}

export interface ProcessResult {
  readonly ok: boolean;
  /** Exit code, or null when the process was killed or never started. */
  readonly code: number | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly timedOut: boolean;
}

export interface ProcessOptions {
  /** Kill the process after this many milliseconds. */
  readonly timeoutMs?: number;
}

export interface ProcessHost {
  /** Runs a command without a shell. Never throws on a non-zero exit. */
  run(
    command: string,
    args: readonly string[],
    cwd: string,
    options?: ProcessOptions,
  ): ProcessResult;
}

/** Injectable clock, so durations and timestamps are deterministic in tests. */
export interface ClockHost {
  now(): number;
}

export type EnvHost = Readonly<Record<string, string | undefined>>;

export interface HttpRequest {
  readonly url: string;
  readonly method: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
  /** Abort the request after this many milliseconds. */
  readonly timeoutMs?: number;
}

export interface HttpResponse {
  readonly status: number;
  readonly ok: boolean;
  /** Response headers, lower cased. Carries `retry-after` on a 429. */
  readonly headers: Readonly<Record<string, string>>;
  text(): Promise<string>;
  /** Response body as newline delimited chunks, for server sent events. */
  lines(): AsyncIterable<string>;
}

export interface HttpHost {
  send(request: HttpRequest): Promise<HttpResponse>;
}

export interface Hosts {
  readonly fs: FileSystemHost;
  readonly proc: ProcessHost;
  readonly env: EnvHost;
  readonly http: HttpHost;
  readonly clock: ClockHost;
}

export const nodeFileSystem: FileSystemHost = {
  exists: (path: string): boolean => existsSync(path),
  readFile: (path: string): string => readFileSync(path, "utf8"),
  writeFile: (path: string, content: string): void => {
    writeFileSync(path, content, "utf8");
  },
  mkdir: (path: string): void => {
    mkdirSync(path, { recursive: true });
  },
  readDir: (path: string): readonly DirEntry[] => {
    try {
      return readdirSync(path, { withFileTypes: true }).map((entry) => ({
        name: entry.name,
        isDirectory: entry.isDirectory(),
      }));
    } catch {
      return [];
    }
  },
  size: (path: string): number => {
    try {
      return statSync(path).size;
    } catch {
      return 0;
    }
  },
};

export const nodeProcessHost: ProcessHost = {
  run(
    command: string,
    args: readonly string[],
    cwd: string,
    options: ProcessOptions = {},
  ): ProcessResult {
    const spawnOptions = {
      cwd,
      encoding: "utf8" as const,
      shell: false,
      maxBuffer: 32 * 1024 * 1024,
      ...(options.timeoutMs === undefined ? {} : { timeout: options.timeoutMs }),
    };

    let result = spawnSync(command, [...args], spawnOptions);

    // On Windows npm, npx, pnpm and yarn are `.cmd` shims, which cannot be
    // started without a shell, so every npm-based gate failed before it ran.
    // Only a command that was not found is retried through cmd.exe; anything
    // that is a real executable, git included, still runs shell-free.
    if (
      process.platform === "win32" &&
      result.error !== undefined &&
      (result.error as NodeJS.ErrnoException).code === "ENOENT"
    ) {
      result = spawnSync(
        process.env["ComSpec"] ?? "cmd.exe",
        ["/d", "/s", "/c", command, ...args],
        spawnOptions,
      );
    }

    const timedOut =
      result.error !== undefined &&
      (result.error as NodeJS.ErrnoException).code === "ETIMEDOUT";

    return {
      ok: result.error === undefined && result.status === 0,
      code: result.status,
      stdout: result.stdout ?? "",
      stderr: result.stderr ?? "",
      timedOut,
    };
  },
};

export const nodeClock: ClockHost = {
  now: (): number => Date.now(),
};

async function* decodeLines(
  response: Response,
): AsyncGenerator<string, void, undefined> {
  if (response.body === null) {
    return;
  }

  const decoder = new TextDecoder();
  let buffer = "";

  for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
    buffer += decoder.decode(chunk, { stream: true });

    let newline = buffer.indexOf("\n");
    while (newline >= 0) {
      yield buffer.slice(0, newline);
      buffer = buffer.slice(newline + 1);
      newline = buffer.indexOf("\n");
    }
  }

  if (buffer.length > 0) {
    yield buffer;
  }
}

export const nodeHttpHost: HttpHost = {
  async send(request: HttpRequest): Promise<HttpResponse> {
    const response = await fetch(request.url, {
      method: request.method,
      headers: { ...request.headers },
      body: request.body,
      ...(request.timeoutMs === undefined
        ? {}
        : { signal: AbortSignal.timeout(request.timeoutMs) }),
    });

    const headers: Record<string, string> = {};
    response.headers.forEach((value, key) => {
      headers[key.toLowerCase()] = value;
    });

    return {
      status: response.status,
      ok: response.ok,
      headers,
      text: () => response.text(),
      lines: () => decodeLines(response),
    };
  },
};

export function nodeHosts(): Hosts {
  return {
    fs: nodeFileSystem,
    proc: nodeProcessHost,
    env: process.env,
    http: nodeHttpHost,
    clock: nodeClock,
  };
}
