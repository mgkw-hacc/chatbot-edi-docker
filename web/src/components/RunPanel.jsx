import { useEffect, useRef, useState } from 'react';
import { FlowRunner, StopError } from '../engine/runner.js';
import { recognizeOnce, speakText, speechRecognitionSupported, stopSpeaking } from '../engine/voice.js';
import { downloadFile, exportRuns, fileStamp, safeName } from '../util.js';
import { saveLog } from '../api.js';

const RUNS_KEY = 'chatbot-edi:runs';
const EXPORT_KEY = 'chatbot-edi:export';
const MAX_RUNS = 30;
const DEFAULT_EXPORT = { format: 'txt', includePrompts: false, autoSave: false, dest: 'download' };

function loadExportSettings() {
  try {
    return { ...DEFAULT_EXPORT, ...JSON.parse(localStorage.getItem(EXPORT_KEY) || '{}') };
  } catch {
    return DEFAULT_EXPORT;
  }
}

function loadRuns() {
  try {
    return JSON.parse(localStorage.getItem(RUNS_KEY) || '[]');
  } catch {
    return [];
  }
}

function fmtTime(t) {
  const d = new Date(t);
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;
}

export function EventView({ ev, showPrompts }) {
  if (ev.kind === 'bot') {
    return (
      <div className="msg bot">
        <div className="msg-node">{ev.nodeLabel}</div>
        <div className="bubble">{ev.text}</div>
      </div>
    );
  }
  if (ev.kind === 'user') {
    return (
      <div className="msg user">
        <div className="bubble">{ev.text}</div>
        <div className="msg-node">ターン {ev.turn}</div>
      </div>
    );
  }
  if (ev.kind === 'prompt') {
    if (!showPrompts) return null;
    return (
      <details className="prompt-view">
        <summary>
          📝 LLMへの送信内容：{ev.nodeLabel}（{ev.model}・{ev.messages.length}件）
        </summary>
        {ev.messages.map((m, i) => (
          <div key={i} className={`pm pm-${m.role}`}>
            <span className="pm-role">{m.role}</span>
            <pre>{m.content}</pre>
          </div>
        ))}
      </details>
    );
  }
  if (ev.kind === 'error') return <div className="sysmsg error">⚠ {ev.text}</div>;
  return <div className="sysmsg">{ev.text}</div>;
}

export default function RunPanel({ flow, runRequest, onActive, onRunStart, onLoadFlow, speakers, health, models }) {
  const [mode, setMode] = useState('text');
  const [autoListen, setAutoListen] = useState(true);
  const [showPrompts, setShowPrompts] = useState(true);
  const [running, setRunning] = useState(false);
  const [events, setEvents] = useState([]);
  const [waiting, setWaiting] = useState(false);
  const [inputText, setInputText] = useState('');
  const [listening, setListening] = useState(false);
  const [runs, setRuns] = useState(loadRuns);
  const [checked, setChecked] = useState([]);
  const [compare, setCompare] = useState(null);
  const [exportSettings, setExportSettings] = useState(loadExportSettings);
  const [exportMsg, setExportMsg] = useState('');

  const runnerRef = useRef(null);
  const exportRef = useRef(exportSettings);
  exportRef.current = exportSettings;

  useEffect(() => {
    localStorage.setItem(EXPORT_KEY, JSON.stringify(exportSettings));
  }, [exportSettings]);

  const setExp = (patch) => setExportSettings((prev) => ({ ...prev, ...patch }));

  // 設定に従って実行ログを書き出す（ダウンロード or logs/ フォルダ）
  async function doExport(list) {
    if (!list.length) return;
    const s = exportRef.current;
    const { content, type, ext } = exportRuns(list, s.format, s.includePrompts);
    const filename =
      list.length === 1
        ? `${fileStamp(list[0].startedAt)}_${safeName(list[0].flowName)}.${ext}`
        : `${fileStamp(Date.now())}_まとめ${list.length}件.${ext}`;
    if (s.dest === 'server') {
      try {
        const r = await saveLog(filename, content);
        setExportMsg(`保存しました: ${r.saved}`);
      } catch (e) {
        setExportMsg(`保存に失敗: ${e.message}`);
      }
    } else {
      downloadFile(filename, content, type);
      setExportMsg(`ダウンロード: ${filename}`);
    }
  }
  const resolverRef = useRef(null);
  const recRef = useRef(null);
  const modeRef = useRef(mode);
  const autoListenRef = useRef(autoListen);
  const listRef = useRef(null);
  modeRef.current = mode;
  autoListenRef.current = autoListen;

  useEffect(() => {
    localStorage.setItem(RUNS_KEY, JSON.stringify(runs.slice(0, MAX_RUNS)));
  }, [runs]);

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' });
  }, [events, waiting]);

  // ツールバーの「▶ 実行」から起動
  useEffect(() => {
    if (runRequest > 0 && !running) start();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runRequest]);

  useEffect(() => () => runnerRef.current?.stop(), []);

  const startNode = flow.nodes.find((n) => n.type === 'start');
  const speaker = speakers.find((s) => s.id === Number(startNode?.data?.speakerId ?? 3));

  function startListening() {
    if (!speechRecognitionSupported()) return;
    recRef.current?.abort?.();
    const r = recognizeOnce({ onInterim: setInputText, onState: setListening });
    recRef.current = r;
    r.promise
      .then((text) => {
        if (text && resolverRef.current) submit(text);
      })
      .catch((e) => {
        if (e.micDenied) setAutoListen(false);
        setEvents((prev) => [...prev, { kind: 'error', text: e.message, time: Date.now() }]);
      });
  }

  async function start(replayInputs = null) {
    if (running) return;
    const starts = flow.nodes.filter((n) => n.type === 'start');
    if (starts.length !== 1) {
      setEvents([{ kind: 'error', text: '「開始」ノードがちょうど1つ必要です', time: Date.now() }]);
      return;
    }
    const snapshot = JSON.parse(JSON.stringify({ name: flow.name, nodes: flow.nodes, edges: flow.edges }));
    const collected = [];
    const queue = replayInputs ? [...replayInputs] : null;
    let replayDone = false;
    const addEvent = (ev) => {
      collected.push(ev);
      setEvents((prev) => [...prev, ev]);
    };
    const settings = starts[0].data;

    setEvents([]);
    setRunning(true);
    onRunStart();
    if (queue) addEvent({ kind: 'system', time: Date.now(), text: `記録された入力 ${queue.length} 件を再生して実行します` });

    const io = {
      onEvent: addEvent,
      onNodeEnter: onActive,
      waitInput: () =>
        new Promise((resolve, reject) => {
          if (queue && queue.length > 0) {
            const text = queue.shift();
            setTimeout(() => resolve(text), 500);
            return;
          }
          if (queue && !replayDone) {
            replayDone = true;
            addEvent({ kind: 'system', time: Date.now(), text: '再生する入力がなくなりました。続きは手入力できます' });
          }
          resolverRef.current = { resolve, reject };
          setWaiting(true);
          if (modeRef.current === 'voice' && autoListenRef.current) startListening();
        }),
      speak: async (text) => {
        if (modeRef.current !== 'voice') return;
        try {
          await speakText(text, { speaker: settings.speakerId ?? 3, speedScale: settings.speedScale ?? 1 });
        } catch (e) {
          addEvent({ kind: 'error', time: Date.now(), text: e.message });
        }
      },
    };

    const runner = new FlowRunner(snapshot, io, { defaultModel: health?.defaultModel });
    runnerRef.current = runner;
    const startedAt = Date.now();
    const result = await runner.run();
    runnerRef.current = null;
    resolverRef.current = null;
    setWaiting(false);
    setRunning(false);
    recRef.current?.abort?.();

    const record = {
      id: `run_${startedAt}`,
      startedAt,
      flowName: snapshot.name,
      flow: snapshot,
      events: collected,
      userInputs: collected.filter((e) => e.kind === 'user').map((e) => e.text),
      turns: result?.turns ?? 0,
      reason: result?.reason ?? '',
    };
    setRuns((prev) => [record, ...prev].slice(0, MAX_RUNS));
    if (exportRef.current.autoSave) doExport([record]);
  }

  function stop() {
    runnerRef.current?.stop();
    stopSpeaking();
    recRef.current?.abort?.();
    if (resolverRef.current) {
      resolverRef.current.reject(new StopError());
      resolverRef.current = null;
    }
    setWaiting(false);
  }

  function submit(text) {
    const t = String(text ?? inputText).trim();
    if (!t || !resolverRef.current) return;
    recRef.current?.abort?.();
    resolverRef.current.resolve(t);
    resolverRef.current = null;
    setWaiting(false);
    setInputText('');
  }

  const toggleCheck = (id) =>
    setChecked((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id].slice(-2)));

  const voiceUnavailable = !health?.voicevox;

  return (
    <div className="runpanel">
      <div className="run-controls">
        <div className="seg">
          <button className={mode === 'text' ? 'on' : ''} onClick={() => setMode('text')}>
            ⌨ テキスト
          </button>
          <button
            className={mode === 'voice' ? 'on' : ''}
            onClick={() => setMode('voice')}
            title={voiceUnavailable ? 'VOICEVOX に接続できていません' : ''}
          >
            🔊 音声
          </button>
        </div>
        {!running ? (
          <button className="primary" onClick={() => start()}>
            ▶ 実行
          </button>
        ) : (
          <button className="danger" onClick={stop}>
            ■ 停止
          </button>
        )}
        <label className="check inline">
          <input type="checkbox" checked={showPrompts} onChange={(e) => setShowPrompts(e.target.checked)} />
          送信プロンプトを表示
        </label>
        {mode === 'voice' && (
          <label className="check inline">
            <input type="checkbox" checked={autoListen} onChange={(e) => setAutoListen(e.target.checked)} />
            自動で聞き取り
          </label>
        )}
      </div>
      {mode === 'voice' && voiceUnavailable && <div className="warn">VOICEVOX に接続できません。読み上げはスキップされます。</div>}
      {mode === 'voice' && !speechRecognitionSupported() && (
        <div className="warn">このブラウザは音声認識に対応していません（Chrome 推奨）。入力は文字で行ってください。</div>
      )}

      <div className="chat" ref={listRef}>
        {events.length === 0 && !running && <div className="chat-empty">「▶ 実行」を押すとフローに沿って対話が始まります</div>}
        {events.map((ev, i) => (
          <EventView key={i} ev={ev} showPrompts={showPrompts} />
        ))}
        {running && !waiting && <div className="sysmsg thinking">…</div>}
      </div>

      <form
        className="chat-input"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <input
          value={inputText}
          onChange={(e) => setInputText(e.target.value)}
          placeholder={waiting ? (listening ? '聞き取り中…' : 'メッセージを入力') : '入力待ちではありません'}
          disabled={!waiting}
        />
        {mode === 'voice' && speechRecognitionSupported() && (
          <button
            type="button"
            className={listening ? 'mic on' : 'mic'}
            disabled={!waiting}
            onClick={() => (listening ? recRef.current?.stop() : startListening())}
          >
            🎤
          </button>
        )}
        <button type="submit" className="primary" disabled={!waiting || !inputText.trim()}>
          送信
        </button>
      </form>

      <div className="runs">
        <div className="runs-head">
          <h4>実行履歴</h4>
          <span className="runs-head-actions">
          <button disabled={runs.length === 0} onClick={() => doExport(runs)} title="履歴にあるすべての実行を1つのファイルに出力">
            ⤓ 全件出力
          </button>
          <button disabled={checked.length !== 2} onClick={() => setCompare(checked.map((id) => runs.find((r) => r.id === id)).filter(Boolean).sort((a, b) => a.startedAt - b.startedAt))}>
            ☑ 2件を比較
          </button>
          </span>
        </div>
        <details className="export-settings">
          <summary>⚙ 対話ログの出力設定</summary>
          <div className="export-grid">
            <span>形式</span>
            <select value={exportSettings.format} onChange={(e) => setExp({ format: e.target.value })}>
              <option value="txt">会話テキスト（.txt）</option>
              <option value="csv">CSV（Excel用・.csv）</option>
              <option value="json">JSON（全情報・.json）</option>
            </select>
            <span>保存先</span>
            <select value={exportSettings.dest} onChange={(e) => setExp({ dest: e.target.value })}>
              <option value="download">ブラウザでダウンロード</option>
              <option value="server">プロジェクトの logs フォルダ</option>
            </select>
          </div>
          <label className="check">
            <input type="checkbox" checked={exportSettings.includePrompts} onChange={(e) => setExp({ includePrompts: e.target.checked })} />
            LLMへの送信内容（プロンプト）も含める
          </label>
          <label className="check">
            <input type="checkbox" checked={exportSettings.autoSave} onChange={(e) => setExp({ autoSave: e.target.checked })} />
            実行が終わったら自動で出力する
          </label>
        </details>
        {exportMsg && <p className="field-hint">{exportMsg}</p>}
        {runs.length === 0 && <p className="field-hint">実行すると、ここに記録されます。</p>}
        <ul>
          {runs.map((r) => (
            <li key={r.id} className={checked.includes(r.id) ? 'checked' : ''}>
              <label className="run-title">
                <input type="checkbox" checked={checked.includes(r.id)} onChange={() => toggleCheck(r.id)} />
                <span>
                  <b>{r.flowName}</b> <small>{fmtTime(r.startedAt)}・{r.turns}ターン</small>
                </span>
              </label>
              <div className="run-actions">
                <button
                  disabled={running || r.userInputs.length === 0}
                  title="この実行と同じユーザ入力を、いま編集中のフローに流します"
                  onClick={() => start(r.userInputs)}
                >
                  ⟲ この入力で再実行
                </button>
                <button onClick={() => onLoadFlow(r.flow)} title="この実行時のフローをエディタに読み込む">
                  フローを開く
                </button>
                <button onClick={() => doExport([r])} title="出力設定の形式・保存先で書き出します">
                  ⤓ 出力
                </button>
                <button className="danger small" onClick={() => setRuns((prev) => prev.filter((x) => x.id !== r.id))}>
                  ×
                </button>
              </div>
            </li>
          ))}
        </ul>
      </div>

      {speaker && <div className="credit">音声合成: VOICEVOX:{speaker.character}</div>}

      {compare && (
        <div className="modal" onClick={() => setCompare(null)}>
          <div className="modal-body" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <h3>実行の比較</h3>
              <button onClick={() => setCompare(null)}>閉じる</button>
            </div>
            <div className="compare">
              {compare.map((r) => (
                <div className="compare-col" key={r.id}>
                  <div className="compare-title">
                    <b>{r.flowName}</b>
                    <small>
                      {fmtTime(r.startedAt)}・{r.turns}ターン・{r.reason}
                    </small>
                  </div>
                  <div className="chat">
                    {r.events.map((ev, i) => (
                      <EventView key={i} ev={ev} showPrompts />
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
