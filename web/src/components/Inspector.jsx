import { NODE_TYPES, RULE_TYPES, newId } from '../flow/defaults.js';

function Field({ label, hint, children }) {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      {children}
      {hint && <span className="field-hint">{hint}</span>}
    </label>
  );
}

const VAR_HINT = '{{user_input}} 直前のユーザ発話 / {{llm_output}} 直前のLLM出力 / {{turn}} ターン数 / {{history}} 会話全文';

export default function Inspector({ node, onChange, onDelete, onDuplicate, speakers, models, defaultModel }) {
  if (!node) {
    return (
      <div className="inspector empty">
        <p>ノードをクリックすると、ここで設定を編集できます。</p>
        <ul className="tips">
          <li>上のボタンでノードを追加</li>
          <li>ノード下の●から次のノードへドラッグしてつなぐ</li>
          <li>ノードや線を選んで Delete キーで削除</li>
          <li>「▶ 実行」で対話をスタート</li>
        </ul>
      </div>
    );
  }
  const d = node.data;
  const set = (patch) => onChange(node.id, patch);
  const meta = NODE_TYPES[node.type];

  return (
    <div className="inspector">
      <div className="inspector-head" style={{ borderColor: meta.color }}>
        <span>
          {meta.icon} {meta.label}
        </span>
        <span className="inspector-actions">
          {node.type !== 'start' && (
            <>
              <button onClick={() => onDuplicate(node.id)} title="同じ設定のノードを作る（プロンプト比較に便利）">
                複製
              </button>
              <button className="danger" onClick={() => onDelete(node.id)}>
                削除
              </button>
            </>
          )}
        </span>
      </div>

      <Field label="表示名">
        <input value={d.label ?? ''} onChange={(e) => set({ label: e.target.value })} />
      </Field>

      {node.type === 'start' && (
        <>
          <h4>終了条件（フロー全体）</h4>
          <Field label="最大ターン数" hint="ユーザが○回話したら終了。0 なら無制限">
            <input type="number" min="0" value={d.maxTurns ?? 0} onChange={(e) => set({ maxTurns: Number(e.target.value) })} />
          </Field>
          <Field label="終了ワード" hint="カンマ区切り。ユーザ発話にどれかが含まれたら終了">
            <input value={d.endWords ?? ''} onChange={(e) => set({ endWords: e.target.value })} />
          </Field>
          <Field label="終了時のセリフ" hint="上の条件で終了したときに言うセリフ（空なら何も言わない）">
            <textarea rows={2} value={d.endMessage ?? ''} onChange={(e) => set({ endMessage: e.target.value })} />
          </Field>
          <h4>音声（VOICEVOX）</h4>
          <Field label="話者">
            {speakers.length > 0 ? (
              <select value={d.speakerId ?? 3} onChange={(e) => set({ speakerId: Number(e.target.value) })}>
                {speakers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            ) : (
              <input type="number" value={d.speakerId ?? 3} onChange={(e) => set({ speakerId: Number(e.target.value) })} />
            )}
          </Field>
          <Field label={`話す速さ: ${Number(d.speedScale ?? 1).toFixed(1)}`}>
            <input
              type="range"
              min="0.5"
              max="2"
              step="0.1"
              value={d.speedScale ?? 1}
              onChange={(e) => set({ speedScale: Number(e.target.value) })}
            />
          </Field>
        </>
      )}

      {node.type === 'say' && (
        <Field label="セリフ" hint={VAR_HINT}>
          <textarea rows={4} value={d.text ?? ''} onChange={(e) => set({ text: e.target.value })} />
        </Field>
      )}

      {node.type === 'listen' && (
        <Field label="保存する変数名" hint="入力は {{user_input}} と、この変数の両方に入ります">
          <input value={d.varName ?? ''} onChange={(e) => set({ varName: e.target.value.replace(/[^\w]/g, '') })} />
        </Field>
      )}

      {node.type === 'llm' && (
        <>
          <Field label="システムプロンプト（役割・ルール）" hint={VAR_HINT}>
            <textarea className="prompt" rows={10} value={d.systemPrompt ?? ''} onChange={(e) => set({ systemPrompt: e.target.value })} />
          </Field>
          <Field label="入力テンプレート（ユーザ発話として送る内容）" hint="空にすると会話履歴だけを送ります">
            <textarea rows={3} value={d.userTemplate ?? ''} onChange={(e) => set({ userTemplate: e.target.value })} />
          </Field>
          <label className="check">
            <input type="checkbox" checked={Boolean(d.useHistory)} onChange={(e) => set({ useHistory: e.target.checked })} />
            これまでの会話履歴も送る
          </label>
          <label className="check">
            <input type="checkbox" checked={d.speak !== false} onChange={(e) => set({ speak: e.target.checked })} />
            生成した文を発話する（OFF なら変数に保存するだけ）
          </label>
          <Field label="出力を保存する変数名">
            <input value={d.outputVar ?? ''} onChange={(e) => set({ outputVar: e.target.value.replace(/[^\w]/g, '') })} />
          </Field>
          <details>
            <summary>詳細設定</summary>
            <Field label="モデル" hint={`空なら既定（${defaultModel || '-'}）`}>
              <input list="model-list" value={d.model ?? ''} onChange={(e) => set({ model: e.target.value.trim() })} />
              <datalist id="model-list">
                {models.map((m) => (
                  <option key={m} value={m} />
                ))}
              </datalist>
            </Field>
            <Field label="temperature" hint="0〜2。空ならモデルの既定値（対応していないモデルもあります）">
              <input value={d.temperature ?? ''} onChange={(e) => set({ temperature: e.target.value })} />
            </Field>
            <Field label="最大トークン数">
              <input type="number" min="1" value={d.maxTokens ?? 300} onChange={(e) => set({ maxTokens: Number(e.target.value) })} />
            </Field>
          </details>
        </>
      )}

      {node.type === 'branch' && (
        <>
          <Field label="判定する文字列" hint="例: {{user_input}} / {{llm_output}}">
            <input value={d.source ?? ''} onChange={(e) => set({ source: e.target.value })} />
          </Field>
          <h4>条件（上から順に判定）</h4>
          {(d.rules || []).map((r, i) => (
            <div className="rule-edit" key={r.id}>
              <select
                value={r.type}
                onChange={(e) => {
                  const rules = d.rules.map((x) => (x.id === r.id ? { ...x, type: e.target.value } : x));
                  set({ rules });
                }}
              >
                {Object.entries(RULE_TYPES).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
              <textarea
                rows={r.type === 'llm' ? 2 : 1}
                value={r.value}
                placeholder={r.type === 'llm' ? '例: ユーザは同意していますか？' : ''}
                onChange={(e) => {
                  const rules = d.rules.map((x) => (x.id === r.id ? { ...x, value: e.target.value } : x));
                  set({ rules });
                }}
              />
              <button className="danger small" onClick={() => set({ rules: d.rules.filter((x) => x.id !== r.id) })}>
                条件{i + 1}を削除
              </button>
            </div>
          ))}
          <button onClick={() => set({ rules: [...(d.rules || []), { id: newId('r'), type: 'contains', value: '' }] })}>
            ＋ 条件を追加
          </button>
          <p className="field-hint">どれにも当てはまらないときは「それ以外」の線に進みます。</p>
        </>
      )}

      {node.type === 'end' && (
        <Field label="最後のセリフ" hint={VAR_HINT}>
          <textarea rows={3} value={d.text ?? ''} onChange={(e) => set({ text: e.target.value })} />
        </Field>
      )}
    </div>
  );
}
