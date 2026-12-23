// Use the existing Medusa Admin authentication context rather than embedding a service or administrator key.
/** Build the same session-or-bearer credentials for every custom Admin call. */
function authHeaders(): Record<string, string> {
  const token = localStorage.getItem('medusa_auth_token');
  return token ? { Authorization: `Bearer ${token}` } : {};
}

/** Call a same-origin custom Admin route using the current Medusa session or SDK bearer token. */
export async function adminApi(path: string, options: RequestInit = {}) {
  const response = await fetch(path, { ...options, credentials: 'include', headers: { 'Content-Type': 'application/json', ...authHeaders(), ...options.headers } });
  const data = await response.json();
  if (!response.ok) throw new Error(data.message || 'Не удалось выполнить запрос');
  return data;
}

/** Download a protected binary (such as a voice note); an <audio src> could not carry the bearer token. */
export async function adminBlob(path: string) {
  const response = await fetch(path, { credentials: 'include', headers: authHeaders() });
  if (!response.ok) throw new Error(response.status === 404 ? 'Запись не найдена' : 'Не удалось загрузить запись');
  return response.blob();
}
