async function jsonOrError(res) {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

export async function getHealth() {
  return jsonOrError(await fetch('/api/health'));
}

export async function getModels() {
  return (await jsonOrError(await fetch('/api/models'))).models || [];
}

export async function getSpeakers() {
  return (await jsonOrError(await fetch('/api/speakers'))).speakers || [];
}

export async function chat({ messages, model, temperature, maxTokens }) {
  const res = await fetch('/api/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ messages, model, temperature, maxTokens }),
  });
  return jsonOrError(res);
}

export async function saveLog(filename, content) {
  const res = await fetch('/api/logs', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ filename, content }),
  });
  return jsonOrError(res);
}

export async function tts({ text, speaker, speedScale }) {
  const res = await fetch('/api/tts', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text, speaker, speedScale }),
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error || `HTTP ${res.status}`);
  }
  return res.blob();
}
