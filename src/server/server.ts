import { readFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { createClockDriver } from "../clock-driver/clock-driver.js";
import type { Desk } from "../desk/desk.js";
import { createHandler, type HttpResponse } from "../http/handle.js";

export type ServerOptions = {
  /** 0 picks a free port. */
  port: number;
  /** Real time in milliseconds, for the clock driver. */
  now: () => number;
  /** Saves the desk; every change is saved before its reply. Nothing is saved if left out. */
  save?: () => void | Promise<void>;
  /** Called once when a save fails; requests then get the error until Order Desk stops. */
  onSaveFailed?: (error: Error) => void;
  /** A desk made (or restored) by the entry point, or by a test. */
  desk: Desk;
};

export type RunningServer = {
  url: string;
  /** The clock tick: advances the desk to now and saves (see Handler.tick). */
  tick(): Promise<void>;
  close(): Promise<void>;
};

const HOST = "127.0.0.1";

/** The page's static files, by URL path. Only these are served. */
const pageFiles: Record<string, { file: string; type: string }> = {
  "/": { file: "index.html", type: "text/html; charset=utf-8" },
  "/page.css": { file: "page.css", type: "text/css; charset=utf-8" },
};
const pageDir = new URL("../page/", import.meta.url);

/** The page's script: page.ts and what it imports, bundled for the browser by esbuild. */
async function bundlePage(): Promise<string> {
  const result = await build({
    entryPoints: [fileURLToPath(new URL("page.ts", pageDir))],
    bundle: true,
    write: false,
    format: "iife",
    platform: "browser",
    target: "es2022",
    logLevel: "silent",
  });
  return result.outputFiles[0]!.text;
}

/** Wires the desk, the clock driver and the HTTP layer into node:http, listening only on 127.0.0.1. */
export async function startServer(options: ServerOptions): Promise<RunningServer> {
  const { port, now, desk, save = () => {}, onSaveFailed } = options;
  const driver = createClockDriver({ now, desk });
  const { handle, tick } = createHandler({ desk, driver, save, ...(onSaveFailed ? { onSaveFailed } : {}) });

  const server = createServer((request, response) => {
    serve(request, response).catch((error: unknown) => {
      console.error(error);
      if (!response.headersSent) send(response, { status: 500, body: { error: "Something went wrong in Order Desk." } });
      else response.end();
    });
  });

  // Bundled once, on the first request for /page.js.
  let pageScript: Promise<string> | null = null;

  async function serve(request: IncomingMessage, response: ServerResponse) {
    const path = new URL(request.url ?? "/", "http://localhost").pathname;
    const method = request.method ?? "GET";
    if (method === "GET" && path === "/page.js") {
      pageScript ??= bundlePage();
      const script = await pageScript;
      response.writeHead(200, { "content-type": "text/javascript; charset=utf-8", "cache-control": "no-store" });
      response.end(script);
      return;
    }
    const page = pageFiles[path];
    if (method === "GET" && page) {
      const content = await readFile(new URL(page.file, pageDir));
      response.writeHead(200, { "content-type": page.type, "cache-control": "no-store" });
      response.end(content);
      return;
    }
    const body = method === "POST" ? await readBody(request) : undefined;
    send(response, await handle(body === undefined ? { method, path } : { method, path, body }));
  }

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, HOST, () => resolve());
  });
  const { port: actualPort } = server.address() as AddressInfo;

  return {
    url: `http://${HOST}:${actualPort}`,
    tick,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
        server.closeAllConnections();
      }),
  };
}

function send(response: ServerResponse, { status, body }: HttpResponse) {
  response.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  response.end(JSON.stringify(body));
}

async function readBody(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}
