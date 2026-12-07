// フロー実行エンジン（ブラウザ内で動作）
import { chat } from '../api.js';

const MAX_STEPS_WITHOUT_INPUT = 50;

export class StopError extends Error {
  constructor() {
    super('stopped');
    this.name = 'StopError';
  }
}

// {{変数}} を置き換える
export function render(template, vars) {
  return String(template ?? '').replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_, key) => {
    const v = vars[key];
    return v === undefined || v === null ? '' : String(v);
  });
}

function splitWords(s) {
  return String(s ?? '')
    .split(/[,、，\n]/)
    .map((w) => w.trim())
    .filter(Boolean);
}

function historyText(history) {
  return history.map((h) => `${h.role === 'user' ? 'ユーザ' : 'ボット'}: ${h.content}`).join('\n');
}

/**
 * io = {
 *   onEvent(event)            // 発話・プロンプト・システムメッセージなどを UI に通知
 *   onNodeEnter(nodeId)       // 実行中ノードの通知
 *   waitInput(node) => Promise<string>  // ユーザ入力を待つ
 *   speak(text) => Promise<void>        // 読み上げ（テキストモードでは即 resolve）
 * }
 */
export class FlowRunner {
  constructor(flow, io, { defaultModel } = {}) {
    this.nodes = new Map(flow.nodes.map((n) => [n.id, n]));
    this.edges = flow.edges;
    this.io = io;
    this.defaultModel = defaultModel;
    this.stopped = false;
    this.vars = { user_input: '', llm_output: '', turn: 0, history: '' };
    this.history = [];
    this.turns = 0;
    this.start = flow.nodes.find((n) => n.type === 'start');
    this.settings = this.start?.data || {};
  }

  stop() {
    this.stopped = true;
  }

  check() {
    if (this.stopped) throw new StopError();
  }

  next(node, handle = null) {
    const edge = this.edges.find(
      (e) => e.source === node.id && (handle === null ? !e.sourceHandle || e.sourceHandle === 'out' : e.sourceHandle === handle),
    ) || (handle === null ? this.edges.find((e) => e.source === node.id) : null);
    return edge ? this.nodes.get(edge.target) : null;
  }

  emit(event) {
    this.io.onEvent({ time: Date.now(), ...event });
  }

  async botSay(node, text) {
    if (!text) return;
    this.history.push({ role: 'assistant', content: text });
    this.vars.history = historyText(this.history);
    this.emit({ kind: 'bot', nodeId: node.id, nodeLabel: node.data.label, nodeType: node.type, text });
    await this.io.speak(text);
    this.check();
  }

  async run() {
    if (!this.start) throw new Error('「開始」ノードがありません');
    let node = this.start;
    let steps = 0;
    try {
      while (node) {
        this.check();
        this.io.onNodeEnter(node.id);
        steps += 1;
        if (steps > MAX_STEPS_WITHOUT_INPUT) {
          throw new Error(`ユーザ入力なしで ${MAX_STEPS_WITHOUT_INPUT} ステップ進みました。ループしていませんか？`);
        }
        const result = await this.exec(node);
        if (result.end) return this.finish(result.reason);
        if (node.type === 'listen') steps = 0;
        const nextNode = this.next(node, result.handle ?? null);
        if (!nextNode) return this.finish(`「${node.data.label}」の先にノードがないため終了`);
        node = nextNode;
      }
    } catch (e) {
      if (e instanceof StopError) return this.finish('停止ボタンで終了');
      this.emit({ kind: 'error', text: e.message });
      return this.finish(`エラー: ${e.message}`);
    }
  }

  finish(reason) {
    this.io.onNodeEnter(null);
    this.emit({ kind: 'system', text: `終了：${reason}` });
    return { reason, turns: this.turns };
  }

  async globalEnd(reason) {
    if (this.settings.endMessage) {
      const pseudo = { id: this.start.id, type: 'start', data: { label: '終了時のセリフ' } };
      await this.botSay(pseudo, render(this.settings.endMessage, this.vars));
    }
    return { end: true, reason };
  }

  async exec(node) {
    const d = node.data || {};
    switch (node.type) {
      case 'start':
        return {};

      case 'say':
        await this.botSay(node, render(d.text, this.vars));
        return {};

      case 'listen': {
        const max = Number(this.settings.maxTurns) || 0;
        if (max > 0 && this.turns >= max) return this.globalEnd(`最大ターン数（${max}）に到達`);
        const input = String(await this.io.waitInput(node)).trim();
        this.check();
        this.turns += 1;
        this.history.push({ role: 'user', content: input });
        this.vars.user_input = input;
        this.vars[d.varName || 'user_input'] = input;
        this.vars.turn = this.turns;
        this.vars.history = historyText(this.history);
        this.emit({ kind: 'user', nodeId: node.id, text: input, turn: this.turns });
        const hit = splitWords(this.settings.endWords).find((w) => input.includes(w));
        if (hit) return this.globalEnd(`終了ワード「${hit}」を検出`);
        return {};
      }

      case 'llm': {
        const messages = this.buildMessages(d);
        const model = d.model || this.defaultModel;
        this.emit({ kind: 'prompt', nodeId: node.id, nodeLabel: d.label, model, messages });
        const res = await chat({ messages, model, temperature: d.temperature, maxTokens: d.maxTokens });
        this.check();
        const text = (res.content || '').trim();
        this.vars.llm_output = text;
        if (d.outputVar) this.vars[d.outputVar] = text;
        if (d.speak !== false) {
          await this.botSay(node, text);
        } else {
          this.emit({ kind: 'system', text: `「${d.label}」の出力を {{${d.outputVar || 'llm_output'}}} に保存: ${text}` });
        }
        return {};
      }

      case 'branch': {
        const target = render(d.source || '{{user_input}}', this.vars);
        for (const rule of d.rules || []) {
          if (await this.matchRule(rule, target, node)) {
            this.emit({ kind: 'system', text: `分岐「${d.label}」→ 条件に一致` });
            return { handle: rule.id };
          }
        }
        this.emit({ kind: 'system', text: `分岐「${d.label}」→ それ以外` });
        return { handle: 'else' };
      }

      case 'end':
        await this.botSay(node, render(d.text, this.vars));
        return { end: true, reason: `「${d.label}」ノードに到達` };

      default:
        return {};
    }
  }

  // LLM に送る messages を組み立てる
  buildMessages(d) {
    const messages = [];
    const system = render(d.systemPrompt, this.vars).trim();
    if (system) messages.push({ role: 'system', content: system });
    const userContent = render(d.userTemplate, this.vars).trim();
    if (d.useHistory) {
      const hist = this.history.map((h) => ({ ...h }));
      if (userContent) {
        // 直近のユーザ発話は「入力テンプレート」を展開したものに置き換える
        if (hist.length && hist[hist.length - 1].role === 'user') hist.pop();
        hist.push({ role: 'user', content: userContent });
      }
      messages.push(...hist);
    } else if (userContent) {
      messages.push({ role: 'user', content: userContent });
    }
    if (messages.length === 0) messages.push({ role: 'user', content: '' });
    return messages;
  }

  async matchRule(rule, target, node) {
    const v = String(rule.value ?? '');
    switch (rule.type) {
      case 'contains':
        return splitWords(v).some((w) => target.includes(w));
      case 'equals':
        return target.trim() === v.trim();
      case 'regex':
        try {
          return new RegExp(v).test(target);
        } catch {
          this.emit({ kind: 'error', text: `正規表現が不正です: ${v}` });
          return false;
        }
      case 'turns_gte':
        return this.turns >= Number(v);
      case 'llm': {
        const messages = [
          {
            role: 'system',
            content: '与えられた会話について、質問に「はい」か「いいえ」の一語だけで答えてください。',
          },
          {
            role: 'user',
            content: `# 会話\n${historyText(this.history) || '（なし）'}\n\n# 判定対象\n${target}\n\n# 質問\n${v}`,
          },
        ];
        const model = node.data.model || this.defaultModel;
        this.emit({ kind: 'prompt', nodeId: node.id, nodeLabel: `${node.data.label}（判定）`, model, messages });
        const res = await chat({ messages, model, maxTokens: 200 });
        this.check();
        const ans = (res.content || '').trim();
        this.emit({ kind: 'system', text: `LLM判定「${v}」→ ${ans}` });
        return /^(はい|yes)/i.test(ans);
      }
      default:
        return false;
    }
  }
}
