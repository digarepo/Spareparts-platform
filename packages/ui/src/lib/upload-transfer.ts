/**
 * Signed-intent byte transfer with honest progress events.
 *
 * @remarks `fetch` cannot report upload progress in browsers; XHR is used
 * strictly for the byte transfer so users see real progress on slow links.
 * The upload URL is itself the authorization (signed intent), so no cookies
 * or headers beyond the contract are attached. Callers must complete the
 * upload server-side afterwards; bytes are verified at completion, so an
 * interrupted transfer can never become evidence.
 */
export function uploadFileWithProgress(input: {
  uploadUrl: string;
  uploadMethod: string;
  uploadHeaders: Record<string, string>;
  file: File;
  onProgress?: (fraction: number) => void;
  signal?: AbortSignal;
}): Promise<void> {
  return new Promise((resolve, reject) => {
    if (input.signal?.aborted) {
      reject(new Error('transfer-failed:aborted'));
      return;
    }
    const xhr = new XMLHttpRequest();
    const onAbort = () => {
      xhr.abort();
    };
    input.signal?.addEventListener('abort', onAbort, { once: true });
    const cleanup = () => input.signal?.removeEventListener('abort', onAbort);
    xhr.upload.addEventListener('progress', (event) => {
      if (event.lengthComputable && input.onProgress) {
        input.onProgress(event.loaded / event.total);
      }
    });
    xhr.addEventListener('load', () => {
      cleanup();
      if (xhr.status >= 200 && xhr.status < 300) resolve();
      else reject(new Error(`transfer-failed:${xhr.status}`));
    });
    xhr.addEventListener('error', () => {
      cleanup();
      reject(new Error('transfer-failed:network'));
    });
    xhr.addEventListener('abort', () => {
      cleanup();
      reject(new Error('transfer-failed:aborted'));
    });
    xhr.open(input.uploadMethod, input.uploadUrl);
    for (const [name, value] of Object.entries(input.uploadHeaders)) {
      xhr.setRequestHeader(name, value);
    }
    xhr.send(input.file);
  });
}
