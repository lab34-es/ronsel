// Bundle monaco-editor with the app instead of letting @monaco-editor/react
// fetch it from a CDN: the tool must work fully offline.
import * as monaco from 'monaco-editor';
import { loader } from '@monaco-editor/react';

import editorWorker from 'monaco-editor/editor/editor.worker?worker';
import jsonWorker from 'monaco-editor/language/json/json.worker?worker';
import cssWorker from 'monaco-editor/language/css/css.worker?worker';
import htmlWorker from 'monaco-editor/language/html/html.worker?worker';
import tsWorker from 'monaco-editor/language/typescript/ts.worker?worker';

self.MonacoEnvironment = {
  getWorker(_workerId, label) {
    if (label === 'json') { return new jsonWorker(); }
    if (label === 'css' || label === 'scss' || label === 'less') { return new cssWorker(); }
    if (label === 'html' || label === 'handlebars' || label === 'razor') { return new htmlWorker(); }
    if (label === 'typescript' || label === 'javascript') { return new tsWorker(); }
    return new editorWorker();
  },
};

monaco.editor.defineTheme('lab34-light', {
  base: 'vs',
  inherit: true,
  rules: [
    { token: '', foreground: '101f39' },
    { token: 'comment', foreground: '65728b', fontStyle: 'italic' },
    { token: 'keyword', foreground: '5932b6' },
    { token: 'string', foreground: '00705c' },
    { token: 'number', foreground: 'a64c14' },
    { token: 'type', foreground: '2655ad' },
  ],
  colors: {
    'editor.background': '#ffffff',
    'editor.foreground': '#101f39',
    'editorLineNumber.foreground': '#65728b',
    'editorCursor.foreground': '#101f39',
    'editor.selectionBackground': '#704aff33',
    'focusBorder': '#704aff',
  },
});

monaco.editor.defineTheme('lab34-dark', {
  base: 'vs-dark',
  inherit: true,
  rules: [
    { token: '', foreground: 'd4dced' },
    { token: 'comment', foreground: '929fbb', fontStyle: 'italic' },
    { token: 'keyword', foreground: 'c4a0ff' },
    { token: 'string', foreground: '72dfc4' },
    { token: 'number', foreground: 'ffb78d' },
    { token: 'type', foreground: '8fbfff' },
  ],
  colors: {
    'editor.background': '#101522',
    'editor.foreground': '#d4dced',
    'editorLineNumber.foreground': '#929fbb',
    'editorCursor.foreground': '#d4dced',
    'editor.selectionBackground': '#a48aff45',
    'focusBorder': '#c4a0ff',
  },
});

export const MONACO_FONT_FAMILY = "'IBM Plex Mono', ui-monospace, SFMono-Regular, Menlo, monospace";

const LANGUAGES = {
  md: 'markdown',
  markdown: 'markdown',
  ts: 'typescript',
  tsx: 'typescript',
  js: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  json: 'json',
  yml: 'yaml',
  yaml: 'yaml',
  env: 'ini',
  css: 'css',
  html: 'html',
  xml: 'xml',
  sql: 'sql',
  sh: 'shell',
};

/**
 * The Monaco language to colour a file in, from its name. Anything unknown
 * is plain text. ".env", ".env.local" and their kind are env files whatever
 * follows the first dot.
 * @param {string} filePath
 * @returns {string}
 */
export const languageForPath = (filePath: string | null | undefined) => {
  const name = String(filePath || '').split('/').pop() || '';
  if (/^\.env(\.|$)/i.test(name)) { return 'ini'; }
  const extension = name.includes('.') ? (name.split('.').pop() || '').toLowerCase() : '';
  return LANGUAGES[extension] || 'plaintext';
};

loader.config({ monaco });
