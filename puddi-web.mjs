import { hasJSPI, load, panicMessage } from "./puddi.mjs";

const SYNC_OP = 26010;
const ASYNC_OP = 26011;
const LONE_SURROGATE = /[\uD800-\uDFFF]/u;

export class PuddiCallError extends Error {
  constructor(exportName, code, message, options) {
    super(exportName + ": " + message, options);
    this.name = "PuddiCallError";
    this.exportName = exportName;
    this.code = code;
  }
}

function encodeJson(value) {
  return JSON.stringify(value, (key, item) => {
    if (LONE_SURROGATE.test(key) || (typeof item === "string" && LONE_SURROGATE.test(item))) {
      throw new TypeError("bridge strings must contain valid Unicode");
    }
    if (item === null || typeof item === "string" || typeof item === "boolean" || Number.isFinite(item)) {
      return item;
    }
    if (Array.isArray(item)) return item;
    if (typeof item === "object") {
      const prototype = Object.getPrototypeOf(item);
      if (prototype === null || Object.getPrototypeOf(prototype) === null) return item;
    }
    throw new TypeError("bridge values must be JSON data");
  });
}

function callBinding(bindings, [name, args], asynchronous) {
  const binding = bindings.get(name);
  if (!binding) throw new Error("no JavaScript binding named " + name);

  const encodeResult = (value) => encodeJson(value === undefined ? null : value);
  const fail = (error) => {
    throw new Error(name + ": " + (error?.message ?? String(error)), { cause: error });
  };
  try {
    const value = binding(...args);
    if (typeof value?.then !== "function") return encodeResult(value);

    const pending = Promise.resolve(value);
    if (asynchronous && hasJSPI) return pending.then(encodeResult).catch(fail);
    void pending.catch(() => {});
    throw new Error(asynchronous
      ? "JavaScript promises require WebAssembly JSPI"
      : "use js.call_async for a JavaScript promise");
  } catch (error) {
    fail(error);
  }
}

function describeUrl(url) {
  return {
    href: url.href,
    origin: url.origin,
    path: url.pathname,
    search: url.search,
    fragment: url.hash,
    parameters: [...url.searchParams],
  };
}

function storage(kind) {
  return kind === "local" ? window.localStorage : window.sessionStorage;
}

function storageKey(namespace, key) {
  return "puddi-web:" + JSON.stringify([namespace, key]);
}

function sync(operation, args) {
  switch (operation) {
    case "url.current":
      return describeUrl(new URL(window.location.href));
    case "url.resolve":
      return describeUrl(new URL(args[0], document.baseURI));
    case "url.query": {
      const [href, name, value] = args;
      const url = new URL(href);
      if (value === null) url.searchParams.delete(name);
      else url.searchParams.set(name, value);
      return describeUrl(url);
    }
    case "history.push":
      window.history.pushState(null, "", args[0]);
      return null;
    case "history.replace":
      window.history.replaceState(window.history.state, "", args[0]);
      return null;
    case "storage.get":
      return storage(args[0]).getItem(storageKey(args[1], args[2]));
    case "storage.set":
      storage(args[0]).setItem(storageKey(args[1], args[2]), args[3]);
      return null;
    case "storage.remove":
      storage(args[0]).removeItem(storageKey(args[1], args[2]));
      return null;
    default:
      throw new Error("unsupported Puddi Web operation " + operation);
  }
}

async function fetchText([method, input, headers, body, timeoutText, credentials]) {
  const url = new URL(input, document.baseURI);
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("request URL must use HTTP or HTTPS");
  }
  const timeout = Number(timeoutText);
  if (!Number.isInteger(timeout) || timeout < 0 || timeout > 2_147_483_647) {
    throw new Error("timeout must be between 0 and 2147483647 milliseconds");
  }

  const controller = new AbortController();
  const deadline = timeout === 0 ? undefined : setTimeout(() => controller.abort(), timeout);
  try {
    const response = await fetch(url, { method, headers, body, credentials, signal: controller.signal });
    return JSON.stringify({
      status: response.status,
      url: response.url,
      headers: [...response.headers],
      body: await response.text(),
    });
  } catch (error) {
    if (controller.signal.aborted) throw new Error("request timed out after " + timeout + " ms");
    throw error;
  } finally {
    clearTimeout(deadline);
  }
}

/** Adds Puddi Web operations to the standard browser loader. */
export async function loadWeb(source, options = {}) {
  const bindings = new Map(Object.entries(options.bindings ?? {}));
  for (const [name, fn] of bindings) {
    if (!name || typeof fn !== "function") {
      throw new TypeError("bindings must map nonempty names to JavaScript functions");
    }
  }
  if (typeof source === "string" || source instanceof URL) {
    const response = await fetch(source);
    if (!response.ok) throw new Error("Could not load the Puddi app (HTTP " + response.status + ")");
    source = await response.arrayBuffer();
  }
  let frame = null;
  let callbackId = null;
  const app = await load(source, {
    ...options,
    host(op, arg) {
      if (op !== SYNC_OP && op !== ASYNC_OP) {
        if (options.host) return options.host(op, arg);
        throw new Error("host operation not available in this environment");
      }

      const [operation, args] = JSON.parse(arg);
      if (operation === "js.call") return callBinding(bindings, args, op === ASYNC_OP);
      if (op === SYNC_OP) {
        if (operation === "js.install") {
          const id = Number(args[0]);
          if (!Number.isSafeInteger(id) || id < 0) throw new Error("invalid Puddi callback ID");
          callbackId = id;
          return "null";
        }
        if (operation === "js.request" || operation === "js.reply") {
          if (frame === null) throw new Error("no active call to a Puddi handler");
          if (operation === "js.request") return frame.request;
          frame.reply = args;
          return "null";
        }
        return JSON.stringify(sync(operation, args));
      }
      if (operation !== "fetch") throw new Error("unsupported Puddi Web operation " + operation);
      if (!hasJSPI) throw new Error("requests need a browser with WebAssembly JSPI");
      return fetchText(args);
    },
  });

  return {
    ...app,
    callPuddi(name, ...args) {
      if (typeof name !== "string" || name.length === 0) {
        throw new TypeError("a Puddi call needs a nonempty export name");
      }
      if (callbackId === null || typeof app.exports.__callback !== "function") {
        throw new PuddiCallError(name, "unavailable", "the app has not exposed any Puddi handlers");
      }

      const request = { request: encodeJson([name, args]), reply: null };
      // A JS binding can call back into the same app before its caller returns.
      const previous = frame;
      frame = request;
      try {
        app.exports.__callback(callbackId, 0);
      } catch (error) {
        throw new PuddiCallError(name, "trap", panicMessage(error) ?? String(error), { cause: error });
      } finally {
        frame = previous;
      }
      if (request.reply === null) {
        throw new PuddiCallError(name, "protocol", "the handler did not return a bridge reply");
      }
      const [status, value] = request.reply;
      if (status !== "ok") throw new PuddiCallError(name, status, value);
      return value;
    },
  };
}
