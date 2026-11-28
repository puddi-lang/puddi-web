import { hasJSPI, load } from "./puddi.mjs";

const SYNC_OP = 26010;
const ASYNC_OP = 26011;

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
  if (typeof source === "string" || source instanceof URL) {
    const response = await fetch(source);
    if (!response.ok) throw new Error("Could not load the Puddi app (HTTP " + response.status + ")");
    source = await response.arrayBuffer();
  }
  return load(source, {
    ...options,
    host(op, arg) {
      if (op !== SYNC_OP && op !== ASYNC_OP) {
        if (options.host) return options.host(op, arg);
        throw new Error("host operation not available in this environment");
      }

      const [operation, args] = JSON.parse(arg);
      if (op === SYNC_OP) return JSON.stringify(sync(operation, args));
      if (operation !== "fetch") throw new Error("unsupported Puddi Web operation " + operation);
      if (!hasJSPI) throw new Error("requests need a browser with WebAssembly JSPI");
      return fetchText(args);
    },
  });
}
