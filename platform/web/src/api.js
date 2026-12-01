async function request(url, options) {
  const res = await fetch(url, { headers: { Accept: 'application/json' }, ...options });
  if (!res.ok) {
    let message = `请求失败(${res.status})`;
    try {
      const body = await res.json();
      if (body?.message) message = body.message;
    } catch {
      /* ignore */
    }
    throw new Error(message);
  }
  return res.json();
}

export const api = {
  status: () => request('/api/status'),
  structure: () => request('/api/structure'),
  properties: (cid) => request(`/api/properties/${encodeURIComponent(cid)}`),
  weldStatus: () => request('/api/welds/status'),
  weldByComponent: (cid) => request(`/api/welds/component/${encodeURIComponent(cid)}`),
  ledger: (params) => request(`/api/welds?${new URLSearchParams(params).toString()}`),
  updateWeldDate: (payload) =>
    request('/api/welds/date', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
};
