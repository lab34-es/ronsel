import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowUp, Bot, Check, ChevronDown, FileText, Loader2, Plus, Shield, Square } from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import api from '@/services/api';
import { useAppState } from '@/context/AppStateContext';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';

const names = { claude: 'Claude Code', codex: 'Codex' };
type Provider = keyof typeof names;
interface Chat {
  id?: string;
  model?: string;
  effort?: string;
  provider: Provider;
  messages: { role: 'user' | 'assistant'; text: string }[];
}
interface Index {
  installed: Provider[];
  sessions: { id: string; provider: Provider; title: string; updated: number }[];
}

interface Model { id: string; label: string; efforts: string[] }

function effortLabel(level: string) {
  if (!level) return 'Default';
  if (level === 'xhigh') return 'Extra high';
  return level[0].toUpperCase() + level.slice(1);
}

function ModelPicker({ provider, value, effort = '', onChange, disabled }: {
  provider: Provider;
  value: string;
  effort?: string;
  onChange: (id: string, effort: string) => void;
  disabled: boolean;
}) {
  const [models, setModels] = useState<Model[]>();
  useEffect(() => {
    const controller = new AbortController();
    api.get<Model[]>('/api/agents/models/' + provider, { signal: controller.signal })
      .then(({ data }) => setModels(data))
      .catch(() => { if (!controller.signal.aborted) setModels([]); });
    return () => controller.abort();
  }, [provider]);

  if (models && !models.length) {
    return <input aria-label="Model ID" placeholder="Model ID (optional)" title="Could not list models. Enter a model ID or leave blank for the CLI default."
      className="min-w-0 flex-1 bg-transparent px-1 text-xs" value={value} disabled={disabled}
      onChange={event => onChange(event.target.value, '')} />;
  }
  const selected = models?.find(model => model.id === value);
  const label = models ? selected?.label || value : 'Loading models…';
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" disabled={disabled || !models} aria-label="Model and thinking effort"
          className="text-muted-foreground hover:text-foreground flex min-w-0 items-center gap-1 rounded-md p-1 text-xs disabled:opacity-60">
          <span className="truncate">{label}</span>
          {effort && <span className="shrink-0">· {effortLabel(effort)}</span>}
          <ChevronDown className="size-3 shrink-0" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="start" className="w-56">
        <DropdownMenuLabel className="text-muted-foreground text-xs">Model</DropdownMenuLabel>
        {models?.map(model => (
          <DropdownMenuItem key={model.id} className="justify-between py-1 text-xs"
            role="menuitemradio" aria-checked={model.id === value}
            onSelect={event => {
              event.preventDefault();
              onChange(model.id, model.efforts.includes(effort) ? effort : '');
            }}>
            {model.label}{model.id === value && <Check />}
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuLabel className="text-muted-foreground text-xs">Thinking effort</DropdownMenuLabel>
        {['', ...(selected?.efforts ?? [])].map(level => (
          <DropdownMenuItem key={level} className="justify-between py-1 text-xs"
            role="menuitemradio" aria-checked={effort === level} onSelect={() => onChange(value, level)}>
            {effortLabel(level)}{level === effort && <Check />}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

const autonomyLevels = {
  claude: [
    { id: 'plan', label: 'Plan only', detail: 'Explore the project and propose changes.' },
    { id: 'default', label: 'CLI default', detail: 'Use Claude Code’s configured permissions.' },
    { id: 'edit', label: 'File edits', detail: 'Approve edits in this folder. Keep shell permissions unchanged.' },
    { id: 'acceptEdits', label: 'Accept edits', detail: 'Also approve common file commands, including moves and deletions.' },
    { id: 'auto', label: 'Auto review', detail: 'Let Claude review tool requests. Requires a supported model and account.' },
  ],
  codex: [
    { id: 'read-only', label: 'Read only', detail: 'Run commands in the read-only sandbox.' },
    { id: 'default', label: 'Workspace write', detail: 'Allow edits and commands in the workspace sandbox.' },
    { id: 'auto', label: 'Auto review', detail: 'Let Codex review requests for additional permissions.' },
  ],
};

function AutonomyPicker({ provider, value, disabled, onChange }: {
  provider: Provider;
  value: string;
  disabled: boolean;
  onChange: (level: string) => void;
}) {
  const options = autonomyLevels[provider];
  const selected = options.find(option => option.id === value);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" disabled={disabled} title={selected?.detail}
          className="text-muted-foreground hover:text-foreground mx-3 flex items-center gap-1.5 self-start rounded-md px-1 py-1 text-xs disabled:opacity-60">
          <Shield className="size-3.5" /> Autonomy · {selected?.label}<ChevronDown className="size-3" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="start" className="w-64">
        <DropdownMenuLabel className="text-muted-foreground text-xs">Autonomy for this chat</DropdownMenuLabel>
        {options.map(option => (
          <DropdownMenuItem key={option.id} role="menuitemradio" aria-checked={value === option.id}
            onSelect={() => onChange(option.id)}>
            <span className="flex-1">
              <span className="block font-medium">{option.label}</span>
              <span className="text-muted-foreground block text-xs">{option.detail}</span>
            </span>
            {value === option.id && <Check />}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function Composer({ send, busy, stop, disabled, chat, onModel }: {
  chat: Chat;
  onModel: (id: string, effort: string) => void;
  send: (text: string) => Promise<boolean>;
  busy: boolean;
  stop: () => void;
  disabled: boolean;
}) {
  const input = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState('');
  const [caret, setCaret] = useState(0);
  const [files, setFiles] = useState<string[]>([]);
  const [index, setIndex] = useState(0);
  const [dismissed, setDismissed] = useState(false);
  const query = dismissed || busy ? undefined : /(?:^|\s)@([^\s@]*)$/.exec(text.slice(0, caret))?.[1];

  useEffect(() => {
    setFiles([]);
    setIndex(0);
    if (query === undefined) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      api.get<string[]>('/api/agents/files', { params: { q: query }, signal: controller.signal })
        .then(({ data }) => setFiles(data)).catch(() => setFiles([]));
    }, 120);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [query]);

  function choose(file: string) {
    if (query === undefined) return;
    const prefix = text.slice(0, caret - query.length) + (/\s/.test(file) ? JSON.stringify(file) : file) + ' ';
    setText(prefix + text.slice(caret));
    setCaret(prefix.length);
    setDismissed(true);
    requestAnimationFrame(() => {
      input.current?.focus();
      input.current?.setSelectionRange(prefix.length, prefix.length);
    });
  }

  async function submit() {
    if (!text.trim() || busy || disabled) return;
    setDismissed(true);
    if (await send(text.trim())) setText('');
    requestAnimationFrame(() => input.current?.focus());
  }

  return (
    <div className="bg-background relative m-2 rounded-xl p-2 shadow-sm">
      {query !== undefined && files.length > 0 && (
        <div className="bg-popover absolute inset-x-0 bottom-full z-10 mb-1 max-h-44 overflow-auto rounded-lg border p-1 shadow-lg">
          {files.map((file, i) => (
            <button key={file} title={file} onClick={() => choose(file)}
              className={'flex w-full items-center gap-2 rounded p-1 text-left text-xs hover:bg-accent ' + (index === i ? 'bg-accent' : '')}>
              <FileText className="size-3 shrink-0" /><span className="break-all">{file}</span>
            </button>
          ))}
        </div>
      )}
      <textarea ref={input} rows={3} maxLength={32000} disabled={disabled || busy} autoFocus
        className="block w-full resize-none border-0 bg-transparent p-1 text-sm focus:outline-none! focus:ring-0!"
        placeholder="Ask anything… @ for files" aria-label="Message" title="Shift + Enter for a new line" value={busy ? '' : text}
        onSelect={event => setCaret(event.currentTarget.selectionStart)}
        onChange={event => { setText(event.target.value); setCaret(event.target.selectionStart); setDismissed(false); }}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing) return;
          if (query !== undefined && files.length) {
            if (event.key === 'Escape') { setDismissed(true); return; }
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault();
              const next = (index + (event.key === 'ArrowDown' ? 1 : -1) + files.length) % files.length;
              setIndex(next);
              input.current?.previousElementSibling?.children[next]?.scrollIntoView({ block: 'nearest' });
              return;
            }
            if (event.key === 'Tab' || (event.key === 'Enter' && !event.shiftKey)) {
              event.preventDefault();
              choose(files[index]);
              return;
            }
          }
          if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); void submit(); }
        }} />
      <div className="flex items-center justify-between gap-2">
        <ModelPicker provider={chat.provider} value={chat.model || ''} effort={chat.effort} onChange={onModel} disabled={busy || disabled} />
        <Button size="icon" className="size-7 rounded-full" aria-label={busy ? 'Stop' : 'Send'}
          disabled={!busy && (disabled || !text.trim())} onClick={busy ? stop : submit}>
          {busy ? <Square className="size-3" /> : <ArrowUp />}
        </Button>
      </div>
    </div>
  );
}

export default function AgentsPanel({ active }: { active: boolean }) {
  const { contextInfo } = useAppState();
  const [data, setData] = useState<Index>();
  const [chat, setChat] = useState<Chat>();
  const [pending, setPending] = useState('');
  const [error, setError] = useState('');
  const [autonomy, setAutonomy] = useState('default');
  const [opening, setOpening] = useState(false);
  const request = useRef<AbortController | null>(null);
  const log = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!active || chat) return;
    const controller = new AbortController();
    api.get<Index>('/api/agents', { signal: controller.signal })
      .then(response => setData(response.data))
      .catch(() => { if (!controller.signal.aborted) setError('Could not load agents.'); });
    return () => controller.abort();
  }, [active, chat]);

  useEffect(() => {
    if (active && log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [active, chat?.messages, pending]);

  async function open(id: string) {
    setOpening(true);
    setError('');
    try { setChat((await api.get<Chat>('/api/agents/' + id)).data); }
    catch { setError('Could not open this session.'); }
    finally { setOpening(false); }
  }

  async function send(message: string) {
    if (!chat || request.current) return false;
    const controller = new AbortController();
    request.current = controller;
    setPending(message);
    setError('');
    try {
      const response = await api.post<Chat>('/api/agents', {
        id: chat.id, provider: chat.provider, model: chat.model || '', effort: chat.effort || '', message, autonomy,
      }, { signal: controller.signal, timeout: 0 });
      setChat(response.data);
      return true;
    } catch (e: any) {
      if (!controller.signal.aborted) setError(e.response?.data?.error || 'Could not reach the agent.');
      return false;
    } finally {
      request.current = null;
      setPending('');
    }
  }

  const missing = chat && !data?.installed.includes(chat.provider);
  return (
    <section className={active ? 'flex min-h-0 flex-1 flex-col' : 'hidden'} aria-label="AI agents">
      <div className="flex items-center gap-2 border-b px-3 py-2">
        {chat && <Button variant="ghost" size="icon" className="size-7" aria-label="All sessions" disabled={!!pending}
          onClick={() => { setAutonomy('default'); setChat(undefined); setError(''); }}><ArrowLeft /></Button>}
        <h2 className="flex-1 text-sm font-medium">{chat ? names[chat.provider] : 'AI agents'}</h2>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="sm" variant="outline" aria-label="New session" disabled={!!pending || opening || !data?.installed.length}>
              <Plus />New<ChevronDown />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {data?.installed.map(provider => (
              <DropdownMenuItem key={provider} onSelect={() => { setAutonomy('default'); setChat({ provider, messages: [] }); setError(''); }}>
                <Bot />{names[provider]}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {chat ? (
        <div ref={log} role="log" className="min-h-0 flex-1 space-y-4 overflow-auto p-3 text-sm [overflow-wrap:anywhere]">
          {!chat.messages.length && !pending && <p className="text-muted-foreground text-xs" title={contextInfo?.path}>
            Working in <strong>{contextInfo?.name}</strong>. Type @ to reference a file.
          </p>}
          {chat.messages.map((message, i) => message.role === 'user'
            ? <div key={i} className="bg-accent ml-4 rounded-xl p-2 whitespace-pre-wrap">{message.text}</div>
            : <div key={i} className="markdown-body text-sm [&_pre]:overflow-auto">
                <ReactMarkdown skipHtml components={{ img: () => null }}>{message.text}</ReactMarkdown>
              </div>)}
          {pending && <>
            <div className="bg-accent ml-4 rounded-xl p-2 whitespace-pre-wrap">{pending}</div>
            <div className="text-muted-foreground flex items-center gap-2 text-xs"><Loader2 className="size-4 animate-spin" />Working…</div>
          </>}
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-auto p-2">
          {!data && !error && <Loader2 className="m-auto size-4 animate-spin" />}
          {data && !data.installed.length && <p className="p-2 text-sm">Install Claude Code or Codex and sign in to start a session.</p>}
          {data && !!data.installed.length && !data.sessions.length && <div className="text-muted-foreground px-3 py-10 text-center text-sm">
            <Bot className="mx-auto mb-3 size-7" />Choose New to start a chat in {contextInfo?.name}.
          </div>}
          {data?.sessions.map(session => (
            <button key={session.id} disabled={opening} className="hover:bg-accent block w-full rounded-lg p-2 text-left"
              onClick={() => open(session.id)}>
              <span className="block truncate text-sm">{session.title}</span>
              <span className="text-muted-foreground text-xs">{names[session.provider]} · {new Date(session.updated).toLocaleDateString()}</span>
            </button>
          ))}
        </div>
      )}
      {(error || missing) && <p role="alert" className="text-destructive max-h-32 overflow-auto px-3 text-xs break-words">{error || 'Agent not installed.'}</p>}
      {chat && !missing && (
        <AutonomyPicker provider={chat.provider} value={autonomy} disabled={!!pending} onChange={setAutonomy} />
      )}
      {chat && <Composer key={chat.provider} chat={chat} onModel={(model, effort) => setChat({ ...chat, model, effort })}
        disabled={!!missing} send={send} busy={!!pending} stop={() => request.current?.abort()} />}
    </section>
  );
}
