// Wait for live development services after Medusa watcher restarts instead of reporting startup races as product failures.
/** Require healthy backend and BFF responses within a bounded interval before integration assertions begin. */
export async function waitForServices() {
  const deadline = Date.now() + 60000;
  while (Date.now() < deadline) {
    try { const responses = await Promise.all(['http://127.0.0.1:9000/health', 'http://127.0.0.1:3000/api/cart'].map(url => fetch(url, { signal: AbortSignal.timeout(2000) }))); if (responses.every(response => response.ok)) return; } catch { /* A watcher restart is transient until the readiness deadline expires. */ }
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  throw new Error('Local services did not become healthy within 60 seconds; start npm run dev first.');
}
