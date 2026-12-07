export function downloadFile(filename, content, type = 'application/octet-stream') {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const pad = (n) => String(n).padStart(2, '0');

// 2026/12/07 11:02:08
export function localTime(t) {
  const d = new Date(t);
  return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

// 20261207-110208（ファイル名用）
export function fileStamp(t) {
  const d = new Date(t);
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

export function safeName(s) {
  return String(s || 'flow').replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 60);
}

function csvCell(v) {
  const s = String(v ?? '');
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function filterEvents(run, includePrompts) {
  return run.events.filter((ev) => includePrompts || ev.kind !== 'prompt');
}

// ---------- 会話テキスト ----------
function runToText(run, includePrompts) {
  const lines = [
    `# フロー: ${run.flowName}`,
    `# 開始: ${localTime(run.startedAt)} / ${run.turns}ターン / ${run.reason}`,
    '',
  ];
  for (const ev of filterEvents(run, includePrompts)) {
    if (ev.kind === 'bot') lines.push(`ボット（${ev.nodeLabel}）: ${ev.text}`);
    else if (ev.kind === 'user') lines.push(`ユーザ: ${ev.text}`);
    else if (ev.kind === 'prompt') {
      lines.push(`  ┌ LLMへの送信（${ev.nodeLabel} / ${ev.model}）`);
      for (const m of ev.messages) lines.push(`  │ [${m.role}] ${String(m.content).replace(/\n/g, '\n  │   ')}`);
      lines.push('  └');
    } else if (ev.kind === 'error') lines.push(`[エラー] ${ev.text}`);
    else lines.push(`[システム] ${ev.text}`);
  }
  return lines.join('\n');
}

// ---------- CSV（Excel で文字化けしないよう BOM 付き） ----------
function runToCsvRows(run, includePrompts) {
  return filterEvents(run, includePrompts).map((ev) => [
    run.id,
    run.flowName,
    localTime(ev.time),
    ev.kind,
    ev.kind === 'bot' ? 'bot' : ev.kind === 'user' ? 'user' : '',
    ev.nodeLabel || '',
    ev.turn ?? '',
    ev.kind === 'prompt' ? JSON.stringify(ev.messages) : ev.text,
  ]);
}

/**
 * 実行ログを指定の形式で書き出す
 * @param runs 実行記録の配列（1件でも配列で渡す）
 * @param format 'txt' | 'csv' | 'json'
 */
export function exportRuns(runs, format, includePrompts) {
  if (format === 'csv') {
    const rows = [['run_id', 'flow', 'time', 'kind', 'speaker', 'node', 'turn', 'text']];
    for (const r of runs) rows.push(...runToCsvRows(r, includePrompts));
    return { content: `﻿${rows.map((r) => r.map(csvCell).join(',')).join('\r\n')}`, type: 'text/csv', ext: 'csv' };
  }
  if (format === 'json') {
    const data = runs.map((r) => ({ ...r, events: filterEvents(r, includePrompts) }));
    return { content: JSON.stringify(data.length === 1 ? data[0] : data, null, 2), type: 'application/json', ext: 'json' };
  }
  return { content: runs.map((r) => runToText(r, includePrompts)).join('\n\n' + '-'.repeat(40) + '\n\n'), type: 'text/plain', ext: 'txt' };
}

export function pickFile(accept = '.json') {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.onchange = () => {
      const file = input.files?.[0];
      if (!file) return resolve(null);
      file.text().then(resolve);
    };
    input.click();
  });
}
