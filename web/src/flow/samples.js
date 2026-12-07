import { defaultData } from './defaults.js';

// サンプル用のノード作成ヘルパ
function node(id, type, x, y, data = {}) {
  return { id, type, position: { x, y }, data: { ...defaultData(type), ...data } };
}
function edge(source, target, sourceHandle = null) {
  return { id: `e_${source}_${sourceHandle || 'out'}_${target}`, source, target, sourceHandle };
}

const cafeMenu = `あなたはカフェ「こもれび」の店員です。

# メニュー
- ブレンドコーヒー 450円
- カフェラテ 500円
- 抹茶ラテ 550円
- チーズケーキ 480円

# ルール
- 1回の返答は2文以内にする
- メニューにない商品を聞かれたら「申し訳ありません、ございません」と答え、近い商品を提案する
- 注文が決まったら合計金額を伝える
- 丁寧語で話す`;

export const SAMPLES = [
  {
    name: '① 雑談ボット（基本のループ）',
    description: '固定セリフ → 入力待ち → LLM生成 をくり返します。5ターンか「バイバイ」で終了。',
    nodes: [
      node('start', 'start', 0, 0),
      node('greet', 'say', 0, 130, { label: 'あいさつ', text: 'こんにちは！ずんだもんなのだ。今日はどんな一日だった？' }),
      node('listen', 'listen', 0, 270),
      node('reply', 'llm', 0, 400, {
        label: '返答を生成',
        systemPrompt: 'あなたは「ずんだもん」です。語尾に「なのだ」をつけて、友達のように話します。返答は2文以内にします。',
      }),
    ],
    edges: [edge('start', 'greet'), edge('greet', 'listen'), edge('listen', 'reply'), edge('reply', 'listen')],
  },
  {
    name: '② 分岐（好きな食べ物）',
    description: 'キーワードとLLM判定で行き先を変えます。',
    nodes: [
      node('start', 'start', 0, 0, { maxTurns: 0 }),
      node('ask', 'say', 0, 130, { label: '質問', text: '好きな食べ物はなに？' }),
      node('listen', 'listen', 0, 260),
      node('branch', 'branch', 0, 380, {
        label: '食べ物で分岐',
        rules: [
          { id: 'r_ramen', type: 'contains', value: 'ラーメン, らーめん, 拉麺' },
          { id: 'r_sweets', type: 'llm', value: 'ユーザは甘いもの（お菓子・デザート・果物など）について話していますか？' },
        ],
      }),
      node('ramen', 'llm', -380, 580, {
        label: 'ラーメン好き向け',
        systemPrompt: 'あなたはラーメンが大好きな店員です。ユーザのラーメン愛に熱く共感し、1文でおすすめを紹介します。',
        useHistory: false,
      }),
      node('sweets', 'llm', 0, 580, {
        label: 'スイーツ好き向け',
        systemPrompt: 'あなたはパティシエです。ユーザの好きな甘いものに共感し、1文でおすすめを紹介します。',
        useHistory: false,
      }),
      node('other', 'llm', 380, 580, {
        label: 'その他',
        systemPrompt: 'ユーザの好きな食べ物に1文で共感してください。',
        useHistory: false,
      }),
      node('end', 'end', 0, 780, { text: '教えてくれてありがとう！' }),
    ],
    edges: [
      edge('start', 'ask'),
      edge('ask', 'listen'),
      edge('listen', 'branch'),
      edge('branch', 'ramen', 'r_ramen'),
      edge('branch', 'sweets', 'r_sweets'),
      edge('branch', 'other', 'else'),
      edge('ramen', 'end'),
      edge('sweets', 'end'),
      edge('other', 'end'),
    ],
  },
  {
    name: '③-A カフェ店員（プロンプト簡素版）',
    description: '③-B と同じ入力で実行して、出力を比べてみましょう。',
    nodes: [
      node('start', 'start', 0, 0, { maxTurns: 4, endMessage: 'ご来店ありがとうございました。' }),
      node('greet', 'say', 0, 130, { label: 'いらっしゃいませ', text: 'いらっしゃいませ！ご注文はお決まりですか？' }),
      node('listen', 'listen', 0, 270),
      node('reply', 'llm', 0, 400, { label: '店員の返答', systemPrompt: '店員として答えて。' }),
    ],
    edges: [edge('start', 'greet'), edge('greet', 'listen'), edge('listen', 'reply'), edge('reply', 'listen')],
  },
  {
    name: '③-B カフェ店員（プロンプト改善版）',
    description: 'メニュー・ルール・話し方を指定したプロンプト。',
    nodes: [
      node('start', 'start', 0, 0, { maxTurns: 4, endMessage: 'ご来店ありがとうございました。' }),
      node('greet', 'say', 0, 130, { label: 'いらっしゃいませ', text: 'いらっしゃいませ！ご注文はお決まりですか？' }),
      node('listen', 'listen', 0, 270),
      node('reply', 'llm', 0, 400, { label: '店員の返答', systemPrompt: cafeMenu }),
    ],
    edges: [edge('start', 'greet'), edge('greet', 'listen'), edge('listen', 'reply'), edge('reply', 'listen')],
  },
];

export function cloneSample(sample) {
  return {
    name: sample.name.replace(/^[①-⑳]\S*\s*/, ''),
    nodes: JSON.parse(JSON.stringify(sample.nodes)),
    edges: JSON.parse(JSON.stringify(sample.edges)),
  };
}
