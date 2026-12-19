// Use the existing Medusa Admin authentication context rather than embedding a service or administrator key.
/** Call a same-origin custom Admin route using the current Medusa session or SDK bearer token. */
export async function adminApi(path: string, options: RequestInit = {}) {
  const token = localStorage.getItem('medusa_auth_token');
  const response = await fetch(path, { ...options, credentials: 'include', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...options.headers } });
  const data = await response.json();
  if (!response.ok) throw new Error(data.message || 'Не удалось выполнить запрос');
  return data;
}
