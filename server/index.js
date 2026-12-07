// chatbot-edi サーバ
// - OpenAI API の中継（APIキーをブラウザに出さないため）
// - VOICEVOX Engine の中継（CORS 回避）
// - ビルド済みフロントエンド（public/）の配信
import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const PORT = Number(process.env.PORT || 3000);
const OPENAI_API_KEY = (process.env.OPENAI_API_KEY || '').trim();
const OPENAI_BASE_URL = (process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/$/, '');
const OPENAI_MODEL = process.env.OPENAI_MODEL || 'gpt-4o-mini';
const MAX_COMPLETION_TOKENS = Number(process.env.MAX_COMPLETION_TOKENS || 1000);
const VOICEVOX_URL = (process.env.VOICEVOX_URL || 'http://localhost:50021').replace(/\/$/, '');

const app = express();
app.use(express.json({ limit: '20mb' }));

// ---------- 状態確認 ----------
app.get('/api/health', async (_req, res) => {
  let voicevox = false;
  try {
    const r = await fetch(`${VOICEVOX_URL}/version`, { signal: AbortSignal.timeout(2000) });
    voicevox = r.ok;
  } catch {
    voicevox = false;
  }
  res.json({ openai: Boolean(OPENAI_API_KEY), voicevox, defaultModel: OPENAI_MODEL });
});

// ---------- OpenAI ----------
function openaiHeaders() {
  return { 'Content-Type': 'application/json', Authorization: `Bearer ${OPENAI_API_KEY}` };
}

app.get('/api/models', async (_req, res) => {
  if (!OPENAI_API_KEY) return res.json({ models: [OPENAI_MODEL] });
  try {
    const r = await fetch(`${OPENAI_BASE_URL}/models`, { headers: openaiHeaders() });
    if (!r.ok) return res.json({ models: [OPENAI_MODEL] });
    const data = await r.json();
    const ids = (data.data || [])
      .map((m) => m.id)
      .filter((id) => /^(gpt-|o\d|chatgpt-)/.test(id))
      .filter((id) => !/(audio|realtime|transcribe|tts|image|search|instruct)/.test(id))
      .sort();
    if (!ids.includes(OPENAI_MODEL)) ids.unshift(OPENAI_MODEL);
    res.json({ models: ids });
  } catch {
    res.json({ models: [OPENAI_MODEL] });
  }
});

app.post('/api/chat', async (req, res) => {
  if (!OPENAI_API_KEY) {
    return res.status(500).json({ error: 'OPENAI_API_KEY が設定されていません（.env を確認してください）' });
  }
  const { messages, model, temperature, maxTokens } = req.body || {};
  if (!Array.isArray(messages) || messages.length === 0) {
    return res.status(400).json({ error: 'messages がありません' });
  }
  const body = {
    model: model || OPENAI_MODEL,
    messages: messages.map((m) => ({ role: m.role, content: String(m.content ?? '') })),
    max_completion_tokens: Math.min(Number(maxTokens) || MAX_COMPLETION_TOKENS, MAX_COMPLETION_TOKENS),
  };
  // temperature を受け付けないモデルもあるので、指定されたときだけ送る
  if (temperature !== undefined && temperature !== null && temperature !== '') {
    body.temperature = Number(temperature);
  }
  try {
    const r = await fetch(`${OPENAI_BASE_URL}/chat/completions`, {
      method: 'POST',
      headers: openaiHeaders(),
      body: JSON.stringify(body),
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) {
      const msg = data?.error?.message || `OpenAI API エラー (${r.status})`;
      return res.status(r.status).json({ error: msg });
    }
    const content = data.choices?.[0]?.message?.content ?? '';
    res.json({ content, model: data.model, usage: data.usage });
  } catch (e) {
    res.status(502).json({ error: `OpenAI API に接続できません: ${e.message}` });
  }
});

// ---------- VOICEVOX ----------
app.get('/api/speakers', async (_req, res) => {
  try {
    const r = await fetch(`${VOICEVOX_URL}/speakers`, { signal: AbortSignal.timeout(5000) });
    if (!r.ok) throw new Error(`status ${r.status}`);
    const data = await r.json();
    const speakers = [];
    for (const sp of data) {
      for (const st of sp.styles || []) {
        speakers.push({ id: st.id, character: sp.name, style: st.name, name: `${sp.name}（${st.name}）` });
      }
    }
    res.json({ speakers });
  } catch (e) {
    res.status(502).json({ error: `VOICEVOX に接続できません: ${e.message}`, speakers: [] });
  }
});

app.post('/api/tts', async (req, res) => {
  const { text, speaker = 3, speedScale = 1.0, pitchScale = 0, intonationScale = 1.0 } = req.body || {};
  if (!text || !String(text).trim()) return res.status(400).json({ error: 'text がありません' });
  try {
    const q = new URLSearchParams({ text: String(text).slice(0, 1000), speaker: String(speaker) });
    const qr = await fetch(`${VOICEVOX_URL}/audio_query?${q}`, { method: 'POST' });
    if (!qr.ok) throw new Error(`audio_query ${qr.status}`);
    const query = await qr.json();
    query.speedScale = Number(speedScale) || 1.0;
    query.pitchScale = Number(pitchScale) || 0;
    query.intonationScale = Number(intonationScale) || 1.0;
    const sr = await fetch(`${VOICEVOX_URL}/synthesis?speaker=${encodeURIComponent(speaker)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(query),
    });
    if (!sr.ok) throw new Error(`synthesis ${sr.status}`);
    const buf = Buffer.from(await sr.arrayBuffer());
    res.set('Content-Type', 'audio/wav');
    res.send(buf);
  } catch (e) {
    res.status(502).json({ error: `音声合成に失敗しました: ${e.message}` });
  }
});

// ---------- 対話ログの保存（logs/ フォルダ） ----------
const LOG_DIR = process.env.LOG_DIR || path.join(__dirname, 'logs');

app.post('/api/logs', (req, res) => {
  const { filename, content } = req.body || {};
  const name = path.basename(String(filename || '')).replace(/[^\w.\-぀-ヿ一-鿿（）()]/g, '_');
  if (!name || !/\.(txt|csv|json)$/.test(name) || typeof content !== 'string') {
    return res.status(400).json({ error: 'ファイル名または内容が不正です' });
  }
  try {
    fs.mkdirSync(LOG_DIR, { recursive: true });
    fs.writeFileSync(path.join(LOG_DIR, name), content, 'utf8');
    res.json({ saved: `logs/${name}` });
  } catch (e) {
    res.status(500).json({ error: `保存に失敗しました: ${e.message}` });
  }
});

// ---------- フロントエンド配信 ----------
const publicDir = path.join(__dirname, 'public');
if (fs.existsSync(publicDir)) {
  app.use(express.static(publicDir));
  app.get(/^\/(?!api\/).*/, (_req, res) => res.sendFile(path.join(publicDir, 'index.html')));
}

app.listen(PORT, () => {
  console.log(`chatbot-edi: http://localhost:${PORT}`);
  console.log(`  OpenAI: ${OPENAI_API_KEY ? 'APIキー設定済み' : '未設定'} / 既定モデル: ${OPENAI_MODEL}`);
  console.log(`  VOICEVOX: ${VOICEVOX_URL}`);
});
