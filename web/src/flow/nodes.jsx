import { createContext, useContext } from 'react';
import { Handle, Position } from '@xyflow/react';
import { NODE_TYPES, ruleSummary } from './defaults.js';

// 実行中ノードをハイライトするためのコンテキスト
export const RunStateContext = createContext({ activeNodeId: null, visited: new Set() });

function truncate(s, n = 60) {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n)}…` : t;
}

function Shell({ id, type, data, selected, children, hasInput = true, hasOutput = true }) {
  const { activeNodeId, visited } = useContext(RunStateContext);
  const meta = NODE_TYPES[type];
  const cls = [
    'fnode',
    selected ? 'selected' : '',
    activeNodeId === id ? 'active' : '',
    visited.has(id) && activeNodeId !== id ? 'visited' : '',
  ].join(' ');
  return (
    <div className={cls} style={{ '--node-color': meta.color }}>
      {hasInput && <Handle type="target" position={Position.Top} />}
      <div className="fnode-header">
        <span className="fnode-icon">{meta.icon}</span>
        <span className="fnode-title">{data.label || meta.label}</span>
        <span className="fnode-type">{meta.label}</span>
      </div>
      <div className="fnode-body">{children}</div>
      {hasOutput && <Handle type="source" position={Position.Bottom} />}
    </div>
  );
}

function StartNode(props) {
  const d = props.data;
  return (
    <Shell {...props} type="start" hasInput={false}>
      <div>最大ターン: {Number(d.maxTurns) > 0 ? d.maxTurns : '無制限'}</div>
      {d.endWords && <div>終了ワード: {truncate(d.endWords, 40)}</div>}
    </Shell>
  );
}

function SayNode(props) {
  return (
    <Shell {...props} type="say">
      <div className="fnode-text">「{truncate(props.data.text)}」</div>
    </Shell>
  );
}

function ListenNode(props) {
  return (
    <Shell {...props} type="listen">
      <div>
        入力 → <code>{`{{${props.data.varName || 'user_input'}}}`}</code>
      </div>
    </Shell>
  );
}

function LlmNode(props) {
  const d = props.data;
  return (
    <Shell {...props} type="llm">
      <div className="fnode-text">{truncate(d.systemPrompt, 70)}</div>
      <div className="fnode-meta">
        {d.useHistory ? '履歴あり' : '履歴なし'}
        {d.speak === false ? ' ・発話しない' : ''}
        {d.model ? ` ・${d.model}` : ''}
      </div>
    </Shell>
  );
}

function BranchNode(props) {
  const rules = props.data.rules || [];
  return (
    <Shell {...props} type="branch" hasOutput={false}>
      <div className="fnode-meta">対象: {truncate(props.data.source || '{{user_input}}', 30)}</div>
      <div className="branch-rules">
        {rules.map((r) => (
          <div className="branch-rule" key={r.id}>
            <span>{truncate(ruleSummary(r), 34)}</span>
            <Handle type="source" position={Position.Right} id={r.id} className="branch-handle" />
          </div>
        ))}
        <div className="branch-rule else">
          <span>それ以外</span>
          <Handle type="source" position={Position.Right} id="else" className="branch-handle" />
        </div>
      </div>
    </Shell>
  );
}

function EndNode(props) {
  return (
    <Shell {...props} type="end" hasOutput={false}>
      <div className="fnode-text">{props.data.text ? `「${truncate(props.data.text)}」` : '（セリフなし）'}</div>
    </Shell>
  );
}

export const nodeTypes = {
  start: StartNode,
  say: SayNode,
  listen: ListenNode,
  llm: LlmNode,
  branch: BranchNode,
  end: EndNode,
};
