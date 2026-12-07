import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ReactFlow,
  ReactFlowProvider,
  Background,
  Controls,
  MiniMap,
  addEdge,
  useNodesState,
  useEdgesState,
  useReactFlow,
  MarkerType,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { nodeTypes, RunStateContext } from './flow/nodes.jsx';
import { NODE_TYPES, defaultData, newId } from './flow/defaults.js';
import { SAMPLES, cloneSample } from './flow/samples.js';
import Inspector from './components/Inspector.jsx';
import RunPanel from './components/RunPanel.jsx';
import { getHealth, getModels, getSpeakers } from './api.js';
import { downloadFile, pickFile } from './util.js';

const FLOW_KEY = 'chatbot-edi:flow';

function initialFlow() {
  try {
    const saved = JSON.parse(localStorage.getItem(FLOW_KEY) || 'null');
    if (saved?.nodes?.length) return saved;
  } catch {
    /* 壊れていたらサンプルから */
  }
  return cloneSample(SAMPLES[0]);
}

const defaultEdgeOptions = { markerEnd: { type: MarkerType.ArrowClosed }, style: { strokeWidth: 2 } };

function Editor() {
  const init = useMemo(initialFlow, []);
  const [flowName, setFlowName] = useState(init.name || '無題のフロー');
  const [nodes, setNodes, onNodesChange] = useNodesState(init.nodes);
  const [edges, setEdges, onEdgesChange] = useEdgesState(init.edges);
  const [selectedId, setSelectedId] = useState(null);
  const [tab, setTab] = useState('edit');
  const [activeNodeId, setActiveNodeId] = useState(null);
  const [visited, setVisited] = useState(() => new Set());
  const [runRequest, setRunRequest] = useState(0);
  const [health, setHealth] = useState(null);
  const [speakers, setSpeakers] = useState([]);
  const [models, setModels] = useState([]);
  const rf = useReactFlow();

  useEffect(() => {
    getHealth().then(setHealth).catch(() => setHealth({ openai: false, voicevox: false }));
    getSpeakers().then(setSpeakers).catch(() => {});
    getModels().then(setModels).catch(() => {});
  }, []);

  // 自動保存
  useEffect(() => {
    const t = setTimeout(() => {
      const clean = nodes.map(({ id, type, position, data }) => ({ id, type, position, data }));
      localStorage.setItem(FLOW_KEY, JSON.stringify({ name: flowName, nodes: clean, edges }));
    }, 300);
    return () => clearTimeout(t);
  }, [nodes, edges, flowName]);

  const loadFlow = useCallback(
    (flow) => {
      setFlowName(flow.name || '無題のフロー');
      setNodes(flow.nodes || []);
      setEdges(flow.edges || []);
      setSelectedId(null);
      setVisited(new Set());
      setTimeout(() => rf.fitView({ padding: 0.2 }), 50);
    },
    [rf, setNodes, setEdges],
  );

  // 1つの出口からは1本だけ線を出す（つなぎ直すと置き換え）
  const onConnect = useCallback(
    (conn) =>
      setEdges((eds) =>
        addEdge(
          { ...conn, id: newId('e') },
          eds.filter((e) => !(e.source === conn.source && (e.sourceHandle || null) === (conn.sourceHandle || null))),
        ),
      ),
    [setEdges],
  );

  const addNode = (type) => {
    if (type === 'start' && nodes.some((n) => n.type === 'start')) {
      alert('「開始」ノードは1つだけです');
      return;
    }
    const el = document.querySelector('.canvas');
    const rect = el.getBoundingClientRect();
    const pos = rf.screenToFlowPosition({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 3 });
    const id = newId(type);
    const offset = (nodes.length % 5) * 20;
    setNodes((nds) => [
      ...nds.map((n) => ({ ...n, selected: false })),
      { id, type, position: { x: pos.x - 120 + offset, y: pos.y + offset }, data: defaultData(type), selected: true },
    ]);
    setSelectedId(id);
    setTab('edit');
  };

  const updateNodeData = (id, patch) =>
    setNodes((nds) => nds.map((n) => (n.id === id ? { ...n, data: { ...n.data, ...patch } } : n)));

  const deleteNode = (id) => {
    setNodes((nds) => nds.filter((n) => n.id !== id));
    setEdges((eds) => eds.filter((e) => e.source !== id && e.target !== id));
    setSelectedId(null);
  };

  const duplicateNode = (id) => {
    const src = nodes.find((n) => n.id === id);
    if (!src) return;
    const nid = newId(src.type);
    const data = JSON.parse(JSON.stringify(src.data));
    data.label = `${data.label}（コピー）`;
    if (data.rules) data.rules = data.rules.map((r) => ({ ...r, id: newId('r') }));
    setNodes((nds) => [
      ...nds.map((n) => ({ ...n, selected: false })),
      { id: nid, type: src.type, position: { x: src.position.x + 300, y: src.position.y }, data, selected: true },
    ]);
    setSelectedId(nid);
  };

  const selectedNode = nodes.find((n) => n.id === selectedId) || null;
  const flow = { name: flowName, nodes, edges };
  const runState = useMemo(() => ({ activeNodeId, visited }), [activeNodeId, visited]);

  const onActive = useCallback((id) => {
    setActiveNodeId(id);
    if (id) setVisited((prev) => (prev.has(id) ? prev : new Set(prev).add(id)));
  }, []);

  return (
    <div className="app">
      <header className="toolbar">
        <div className="brand">🤖 チャットボット・エディタ</div>
        <input className="flow-name" value={flowName} onChange={(e) => setFlowName(e.target.value)} title="フロー名" />
        <div className="tb-group">
          <select
            value=""
            onChange={(e) => {
              const s = SAMPLES[Number(e.target.value)];
              if (s && confirm(`サンプル「${s.name}」を開きます。いまのフローは上書きされます（保存は「保存」から）。`)) loadFlow(cloneSample(s));
            }}
          >
            <option value="">サンプルを開く…</option>
            {SAMPLES.map((s, i) => (
              <option key={s.name} value={i}>
                {s.name}
              </option>
            ))}
          </select>
          <button
            onClick={() => {
              if (!confirm('新しいフローを作ります。いまのフローは消えます。')) return;
              loadFlow({ name: '無題のフロー', nodes: [{ id: 'start', type: 'start', position: { x: 0, y: 0 }, data: defaultData('start') }], edges: [] });
            }}
          >
            新規
          </button>
          <button
            onClick={async () => {
              const text = await pickFile('.json');
              if (!text) return;
              try {
                const f = JSON.parse(text);
                if (!Array.isArray(f.nodes)) throw new Error('nodes がありません');
                loadFlow(f);
              } catch (e) {
                alert(`読み込めませんでした: ${e.message}`);
              }
            }}
          >
            読込
          </button>
          <button
            onClick={() => {
              const clean = nodes.map(({ id, type, position, data }) => ({ id, type, position, data }));
              downloadFile(`${flowName || 'flow'}.json`, JSON.stringify({ name: flowName, nodes: clean, edges }, null, 2), 'application/json');
            }}
          >
            保存
          </button>
        </div>
        <div className="tb-group add">
          <span className="tb-label">追加:</span>
          {Object.entries(NODE_TYPES)
            .filter(([t]) => t !== 'start')
            .map(([t, m]) => (
              <button key={t} onClick={() => addNode(t)} style={{ borderColor: m.color }}>
                {m.icon} {m.label}
              </button>
            ))}
        </div>
        <button
          className="primary run-btn"
          onClick={() => {
            setTab('run');
            setRunRequest((n) => n + 1);
          }}
        >
          ▶ 実行
        </button>
      </header>

      {health && (!health.openai || !health.voicevox) && (
        <div className="banner">
          {!health.openai && <span>⚠ OPENAI_API_KEY が未設定です（.env を確認）。LLM生成ノードは動きません。</span>}
          {!health.voicevox && <span>⚠ VOICEVOX に接続できません。音声モードの読み上げは使えません。</span>}
        </div>
      )}

      <main className="main">
        <RunStateContext.Provider value={runState}>
          <div className="canvas">
            <ReactFlow
              nodes={nodes}
              edges={edges}
              nodeTypes={nodeTypes}
              onNodesChange={onNodesChange}
              onEdgesChange={onEdgesChange}
              onConnect={onConnect}
              onNodeClick={(_, n) => {
                setSelectedId(n.id);
                setTab('edit');
              }}
              onPaneClick={() => setSelectedId(null)}
              onNodesDelete={(del) => del.some((n) => n.id === selectedId) && setSelectedId(null)}
              defaultEdgeOptions={defaultEdgeOptions}
              deleteKeyCode={['Delete', 'Backspace']}
              fitView
              fitViewOptions={{ padding: 0.2 }}
            >
              <Background gap={20} />
              <Controls />
              <MiniMap pannable zoomable nodeColor={(n) => NODE_TYPES[n.type]?.color || '#999'} />
            </ReactFlow>
          </div>
        </RunStateContext.Provider>

        <aside className="side">
          <div className="tabs">
            <button className={tab === 'edit' ? 'on' : ''} onClick={() => setTab('edit')}>
              ノード設定
            </button>
            <button className={tab === 'run' ? 'on' : ''} onClick={() => setTab('run')}>
              実行・対話
            </button>
          </div>
          <div className="tab-body" hidden={tab !== 'edit'}>
            <Inspector
              node={selectedNode}
              onChange={updateNodeData}
              onDelete={deleteNode}
              onDuplicate={duplicateNode}
              speakers={speakers}
              models={models}
              defaultModel={health?.defaultModel}
            />
          </div>
          <div className="tab-body" hidden={tab !== 'run'}>
            <RunPanel
              flow={flow}
              runRequest={runRequest}
              onActive={onActive}
              onRunStart={() => setVisited(new Set())}
              onLoadFlow={(f) => {
                if (confirm('この実行時のフローをエディタに読み込みます。いまのフローは上書きされます。')) loadFlow(f);
              }}
              speakers={speakers}
              health={health}
              models={models}
            />
          </div>
        </aside>
      </main>
    </div>
  );
}

export default function App() {
  return (
    <ReactFlowProvider>
      <Editor />
    </ReactFlowProvider>
  );
}
