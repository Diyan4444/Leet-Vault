/**
 * Leet-Vault page bridge — runs in LeetCode's MAIN world at document_start.
 *
 * It observes (never modifies) LeetCode's own network traffic:
 *   - the submit request, to capture the exact code and language LeetCode received;
 *   - the judge "check" responses, to learn the authoritative verdict and metrics.
 * Results are forwarded to the isolated content script via window.postMessage.
 * It reads nothing from the editor or the DOM, and holds no extension privileges.
 */

import { BRIDGE } from '../shared/bridge';
import { isCheckUrl, isSubmitUrl, parseCheckResponse, parseSubmitExchange } from '../leetcode/leetcode-api';

declare global {
  interface Window {
    __LEET_VAULT_BRIDGE__?: boolean;
  }
}

function post(type: string, payload: unknown): void {
  try {
    window.postMessage({ channel: BRIDGE.CHANNEL, type, payload }, window.location.origin);
  } catch {
    // Never let the observer break the page.
  }
}

function inspect(url: string, method: string, requestBody: string | null, responseBody: string | null): void {
  try {
    if (isSubmitUrl(url)) {
      const submitted = parseSubmitExchange(url, method, requestBody, responseBody);
      if (submitted) post(BRIDGE.SUBMITTED, submitted);
    } else if (isCheckUrl(url)) {
      const result = parseCheckResponse(url, responseBody);
      if (result && result.finished) post(BRIDGE.RESULT, result);
    }
  } catch {
    // Ignore malformed traffic.
  }
}

function isInteresting(url: string): boolean {
  return isSubmitUrl(url) || isCheckUrl(url);
}

function installFetchObserver(): void {
  const originalFetch = window.fetch;
  if (typeof originalFetch !== 'function') return;

  window.fetch = async function (this: unknown, input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    let url = '';
    let method = 'GET';
    let requestBody: string | null = null;

    try {
      url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      method = (init?.method || (input instanceof Request ? input.method : 'GET')).toUpperCase();
      if (isInteresting(url)) {
        if (typeof init?.body === 'string') {
          requestBody = init.body;
        } else if (input instanceof Request && !init?.body) {
          requestBody = await input.clone().text().catch(() => null);
        }
      }
    } catch {
      // Fall through to the original fetch untouched.
    }

    const response = await originalFetch.call(this, input as RequestInfo, init);

    if (url && isInteresting(url)) {
      response
        .clone()
        .text()
        .then((text) => inspect(url, method, requestBody, text))
        .catch(() => undefined);
    }
    return response;
  } as typeof window.fetch;
}

function installXhrObserver(): void {
  const proto = XMLHttpRequest.prototype;
  const originalOpen = proto.open;
  const originalSend = proto.send;
  const meta = new WeakMap<XMLHttpRequest, { method: string; url: string }>();

  proto.open = function (this: XMLHttpRequest, method: string, url: string | URL, ...rest: unknown[]) {
    try {
      meta.set(this, { method: String(method).toUpperCase(), url: String(url) });
    } catch {
      // ignore
    }
    return (originalOpen as (...args: unknown[]) => void).call(this, method, url, ...rest);
  } as typeof proto.open;

  proto.send = function (this: XMLHttpRequest, body?: Document | XMLHttpRequestBodyInit | null) {
    const info = meta.get(this);
    if (info && isInteresting(info.url)) {
      const requestBody = typeof body === 'string' ? body : null;
      this.addEventListener('load', () => {
        try {
          let text: string | null = null;
          if (this.responseType === '' || this.responseType === 'text') {
            text = this.responseText;
          } else if (this.responseType === 'json') {
            text = JSON.stringify(this.response);
          }
          inspect(info.url, info.method, requestBody, text);
        } catch {
          // ignore
        }
      });
    }
    return originalSend.call(this, body as XMLHttpRequestBodyInit | null);
  };
}

if (!window.__LEET_VAULT_BRIDGE__) {
  window.__LEET_VAULT_BRIDGE__ = true;
  installFetchObserver();
  installXhrObserver();
}

export {};
