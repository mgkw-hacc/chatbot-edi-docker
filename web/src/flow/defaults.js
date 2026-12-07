// ノードの種類と初期値
export const NODE_TYPES = {
  start: { label: '開始', color: '#16a34a', icon: '▶' },
  say: { label: '固定セリフ', color: '#2563eb', icon: '💬' },
  listen: { label: 'ユーザ入力待ち', color: '#d97706', icon: '👂' },
  llm: { label: 'LLM生成', color: '#9333ea', icon: '✨' },
  branch: { label: '分岐', color: '#0891b2', icon: '🔀' },
  end: { label: '終了', color: '#dc2626', icon: '■' },
};

let counter = 0;
export function newId(prefix = 'n') {
  counter += 1;
  return `${prefix}_${Date.now().toString(36)}${counter}`;
}

export function defaultData(type) {
  switch (type) {
    case 'start':
      return {
        label: '開始',
        maxTurns: 5,
        endWords: 'バイバイ, さようなら, 終わり',
        endMessage: 'お話ししてくれてありがとう！またね。',
        speakerId: 3,
        speedScale: 1.0,
      };
    case 'say':
      return { label: '固定セリフ', text: 'こんにちは！' };
    case 'listen':
      return { label: 'ユーザ入力待ち', varName: 'user_input' };
    case 'llm':
      return {
        label: 'LLM生成',
        systemPrompt: 'あなたは親しみやすい会話相手です。',
        userTemplate: '{{user_input}}',
        useHistory: true,
        model: '',
        temperature: '',
        maxTokens: 300,
        outputVar: 'llm_output',
        speak: true,
      };
    case 'branch':
      return {
        label: '分岐',
        source: '{{user_input}}',
        rules: [{ id: newId('r'), type: 'contains', value: 'はい, うん' }],
      };
    case 'end':
      return { label: '終了', text: 'ありがとうございました。' };
    default:
      return { label: type };
  }
}

export const RULE_TYPES = {
  contains: '含む（カンマ区切りでいずれか）',
  equals: '完全一致',
  regex: '正規表現',
  turns_gte: 'ターン数が○以上',
  llm: 'LLMに判定させる（はい/いいえ）',
};

export function ruleSummary(rule) {
  switch (rule.type) {
    case 'contains':
      return `「${rule.value}」を含む`;
    case 'equals':
      return `＝「${rule.value}」`;
    case 'regex':
      return `/${rule.value}/`;
    case 'turns_gte':
      return `ターン ≥ ${rule.value}`;
    case 'llm':
      return `LLM判定: ${rule.value}`;
    default:
      return rule.value;
  }
}
