// 音声合成（VOICEVOX）と音声認識（Web Speech API）
import { tts } from '../api.js';

let currentAudio = null;

export async function speakText(text, { speaker, speedScale }) {
  // 長い文章は句点で区切って順に読み上げる（待ち時間を短くするため、次の文を先に合成）
  const sentences = String(text)
    .split(/(?<=[。！？!?\n])/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (sentences.length === 0) return;
  let pending = tts({ text: sentences[0], speaker, speedScale });
  for (let i = 0; i < sentences.length; i += 1) {
    const blob = await pending;
    if (i + 1 < sentences.length) pending = tts({ text: sentences[i + 1], speaker, speedScale });
    await playBlob(blob);
  }
}

function playBlob(blob) {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(blob);
    const audio = new Audio(url);
    currentAudio = audio;
    const done = () => {
      URL.revokeObjectURL(url);
      if (currentAudio === audio) currentAudio = null;
      resolve();
    };
    audio.onended = done;
    audio.onerror = done;
    audio.onpause = done;
    audio.play().catch(done);
  });
}

export function stopSpeaking() {
  if (currentAudio) currentAudio.pause();
}

export function speechRecognitionSupported() {
  return Boolean(window.SpeechRecognition || window.webkitSpeechRecognition);
}

/**
 * 1回分の音声認識。onInterim で途中結果、resolve で確定結果を返す。
 * 何も聞き取れなかったときは空文字で resolve。
 */
export function recognizeOnce({ onInterim, onState } = {}) {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) return { promise: Promise.reject(new Error('このブラウザは音声認識に対応していません（Chrome を使ってください）')), stop() {} };
  const rec = new SR();
  rec.lang = 'ja-JP';
  rec.interimResults = true;
  rec.continuous = false;
  let finalText = '';
  const promise = new Promise((resolve, reject) => {
    rec.onresult = (e) => {
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i += 1) {
        const r = e.results[i];
        if (r.isFinal) finalText += r[0].transcript;
        else interim += r[0].transcript;
      }
      onInterim?.(finalText + interim);
    };
    rec.onerror = (e) => {
      if (e.error === 'no-speech' || e.error === 'aborted') return;
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') {
        const err = new Error('マイクが使えません。ブラウザでマイクを許可するか、文字で入力してください（自動聞き取りをオフにしました）');
        err.micDenied = true;
        reject(err);
        return;
      }
      reject(new Error(`音声認識エラー: ${e.error}`));
    };
    rec.onend = () => {
      onState?.(false);
      resolve(finalText.trim());
    };
  });
  rec.start();
  onState?.(true);
  return { promise, stop: () => rec.stop(), abort: () => rec.abort() };
}
