import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  Mic,
  MicOff,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  Volume2,
  VolumeX,
  Wrench,
} from 'lucide-react';
import type { ChatMessage, ContextualSuggestion, ToolTraceEntry, UserProfile } from '../types';

function renderMarkdownLite(text: string) {
  const lines = text.split('\n');
  return lines.map((line, idx) => {
    const trimmed = line.trim();
    const isQuote = trimmed.startsWith('>');
    const content = isQuote ? trimmed.slice(1).trim() : line;

    // Inline bold + code formatting
    const parts = content.split(/(\*\*[^*]+\*\*|`[^`]+`|\*[^*]+\*)/g).map((p, i) => {
      if (p.startsWith('**') && p.endsWith('**')) {
        return <strong key={i} className="font-semibold text-slate-900">{p.slice(2, -2)}</strong>;
      }
      if (p.startsWith('`') && p.endsWith('`')) {
        return <code key={i} className="rounded bg-stone-100 px-1.5 py-0.5 text-[11px] font-mono text-orange-700 border border-stone-200">{p.slice(1, -1)}</code>;
      }
      if (p.startsWith('*') && p.endsWith('*') && p.length > 2) {
        return <em key={i} className="italic text-slate-600">{p.slice(1, -1)}</em>;
      }
      return <span key={i}>{p}</span>;
    });

    if (isQuote) {
      return (
        <div key={idx} className="my-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          {parts}
        </div>
      );
    }
    if (trimmed === '') return <div key={idx} className="h-1.5" />;
    return <div key={idx} className="leading-relaxed">{parts}</div>;
  });
}

function ToolTraceAccordion({ trace }: { trace: ToolTraceEntry[] }) {
  const [open, setOpen] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  if (!trace || trace.length === 0) return null;

  const blockedCount = trace.filter((t) => t.blocked).length;

  return (
    <div className="mb-2.5 rounded-xl border border-stone-200 bg-stone-50/90 overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="w-full flex items-center justify-between px-3 py-2 text-[11px] font-semibold text-slate-600 hover:bg-stone-100 transition"
      >
        <div className="flex items-center gap-2 flex-wrap">
          <Wrench className="h-3.5 w-3.5 text-twiggy-500" />
          <span>{trace.length} MCP tool call{trace.length > 1 ? 's' : ''}</span>
          <div className="flex items-center gap-1 flex-wrap">
            {trace.map((t) => (
              <span
                key={t.id}
                className={`rounded px-1.5 py-0.5 font-mono text-[10px] ${
                  t.blocked
                    ? 'bg-red-100 text-red-700 border border-red-200'
                    : t.error
                    ? 'bg-amber-100 text-amber-800 border border-amber-200'
                    : 'bg-white text-slate-700 border border-stone-200'
                }`}
              >
                {t.tool}
              </span>
            ))}
          </div>
          {blockedCount > 0 && (
            <span className="inline-flex items-center gap-1 rounded-full bg-red-600 px-2 py-0.5 text-[10px] font-bold text-white">
              <ShieldAlert className="h-2.5 w-2.5" /> {blockedCount} blocked
            </span>
          )}
        </div>
        {open ? <ChevronDown className="h-3.5 w-3.5 shrink-0" /> : <ChevronRight className="h-3.5 w-3.5 shrink-0" />}
      </button>

      {open && (
        <div className="divide-y divide-stone-200 border-t border-stone-200 bg-white">
          {trace.map((t) => {
            const isExp = expandedId === t.id;
            return (
              <div key={t.id} className="text-[11px]">
                <button
                  type="button"
                  onClick={() => setExpandedId(isExp ? null : t.id)}
                  className="w-full flex items-center justify-between px-3 py-2 hover:bg-stone-50 text-left"
                >
                  <div className="flex items-center gap-2">
                    <span
                      className={`h-2 w-2 rounded-full ${
                        t.blocked ? 'bg-red-500' : t.error ? 'bg-amber-500' : 'bg-emerald-500'
                      }`}
                    />
                    <span className="font-mono font-semibold text-slate-800">{t.tool}</span>
                    <span className="text-slate-400">({t.latencyMs}ms)</span>
                    {t.blocked && <span className="text-[10px] font-bold text-red-600">GUARDRAIL BLOCKED</span>}
                  </div>
                  <span className="text-slate-400">{isExp ? 'Hide' : 'Inspect'}</span>
                </button>
                {isExp && (
                  <div className="px-3 pb-3 space-y-2">
                    <div>
                      <div className="text-[10px] font-bold uppercase text-slate-400 mb-0.5">Arguments</div>
                      <pre className="max-h-32 overflow-auto rounded-lg bg-slate-900 p-2 text-[10px] text-emerald-300 font-mono">
                        {JSON.stringify(t.args, null, 2)}
                      </pre>
                    </div>
                    <div>
                      <div className="text-[10px] font-bold uppercase text-slate-400 mb-0.5">MCP Output</div>
                      <pre className="max-h-48 overflow-auto rounded-lg bg-slate-900 p-2 text-[10px] text-sky-200 font-mono">
                        {JSON.stringify(t.result ?? { error: t.error }, null, 2)}
                      </pre>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

interface SpeechRecLike {
  lang: string;
  interimResults: boolean;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onend: (() => void) | null;
  onerror: ((e: { error?: string }) => void) | null;
  start: () => void;
  stop: () => void;
}

export function ChatPanel({
  user,
  messages,
  sending,
  suggestions,
  activeTool,
  llmInfo,
  onSend,
  onClear,
}: {
  user: UserProfile;
  messages: ChatMessage[];
  sending: boolean;
  suggestions: ContextualSuggestion[];
  activeTool: string | null;
  llmInfo: { provider: string; model: string };
  onSend: (text: string) => void;
  onClear: () => void;
}) {
  const [input, setInput] = useState('');
  const [listening, setListening] = useState(false);
  const [ttsEnabled, setTtsEnabled] = useState(false);
  const [voiceNotice, setVoiceNotice] = useState<string | null>(null);
  const recRef = useRef<SpeechRecLike | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const lastSpokenId = useRef<string | null>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, sending, activeTool]);

  // Bonus: Text-to-speech reply when toggle is enabled
  useEffect(() => {
    if (!ttsEnabled || typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    const last = [...messages].reverse().find((m) => m.role === 'assistant' && !m.streaming);
    if (last && last.id !== lastSpokenId.current) {
      lastSpokenId.current = last.id;
      const plain = last.content.replace(/[*_`>#]/g, '').slice(0, 280);
      const utter = new SpeechSynthesisUtterance(plain);
      utter.lang = 'en-IN';
      window.speechSynthesis.cancel();
      window.speechSynthesis.speak(utter);
    }
  }, [messages, ttsEnabled]);

  const toggleVoice = () => {
    const win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecLike;
      webkitSpeechRecognition?: new () => SpeechRecLike;
    };
    const SR = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!SR) {
      setVoiceNotice('Voice input is not supported in this browser. Try Chrome or Edge, or type your order below.');
      return;
    }
    setVoiceNotice(null);
    if (listening) {
      recRef.current?.stop();
      setListening(false);
      return;
    }
    const rec = new SR();
    rec.lang = 'en-IN';
    rec.interimResults = false;
    rec.onresult = (e) => {
      const transcript = e.results?.[0]?.[0]?.transcript || '';
      if (transcript) {
        setInput(transcript);
        onSend(transcript);
      }
    };
    rec.onend = () => setListening(false);
    rec.onerror = (e) => {
      setListening(false);
      setVoiceNotice(
        e?.error === 'not-allowed'
          ? 'Microphone permission denied. Allow mic access in browser settings to use voice ordering.'
          : 'Could not capture voice input. Please try again or type your message.'
      );
    };
    recRef.current = rec;
    setListening(true);
    rec.start();
  };

  const toggleTts = () => {
    if (!ttsEnabled && (typeof window === 'undefined' || !('speechSynthesis' in window))) {
      setVoiceNotice('Spoken replies (text-to-speech) are not supported in this browser.');
      return;
    }
    setVoiceNotice(null);
    setTtsEnabled((v) => !v);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = input.trim();
    if (!trimmed || sending) return;
    setInput('');
    onSend(trimmed);
  };

  return (
    <div className="flex flex-col h-[calc(100vh-8.5rem)] rounded-2xl border border-stone-200 bg-white shadow-sm overflow-hidden">
      {/* Chat header */}
      <div className="flex items-center justify-between border-b border-stone-200 px-5 py-3 bg-gradient-to-r from-orange-50/80 to-white">
        <div className="flex items-center gap-3">
          <div className="h-9 w-9 rounded-xl bg-twiggy-500 text-white flex items-center justify-center shadow-sm">
            <Sparkles className="h-4.5 w-4.5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-bold text-slate-900">Genie AI Concierge</h2>
              <span className="rounded-full bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 inline-flex items-center gap-1">
                <ShieldCheck className="h-2.5 w-2.5" /> Guardrails Active
              </span>
            </div>
            <p className="text-[11px] text-slate-500">
              MCP Client → <code className="text-orange-700">/mcp</code> · {llmInfo.provider === 'deterministic' ? 'Built-in NLU Agent (add API key in .env for LLM)' : `${llmInfo.provider} (${llmInfo.model})`}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={toggleTts}
            title={ttsEnabled ? 'Disable voice replies' : 'Enable voice replies (TTS)'}
            className={`rounded-lg p-2 text-xs transition ${ttsEnabled ? 'bg-twiggy-100 text-twiggy-700' : 'text-slate-400 hover:bg-stone-100 hover:text-slate-600'}`}
          >
            {ttsEnabled ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
          </button>
          <button
            type="button"
            onClick={onClear}
            title="Clear chat history"
            className="rounded-lg p-2 text-slate-400 hover:bg-red-50 hover:text-red-600 transition"
          >
            <Trash2 className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Messages */}
      <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4 scrollbar-thin">
        {messages.length === 0 && (
          <div className="py-6 text-center max-w-lg mx-auto">
            <div className="mx-auto h-14 w-14 rounded-2xl bg-orange-100 text-twiggy-600 flex items-center justify-center text-2xl mb-3">
              🍛
            </div>
            <h3 className="text-lg font-bold text-slate-900">Hi {user.name}, what are you craving?</h3>
            <p className="mt-1 text-xs text-slate-500">
              I automatically respect your <strong className="uppercase text-emerald-700">{user.diet}</strong> diet
              {user.allergens.length > 0 && (
                <> and block <strong className="text-red-600">{user.allergens.join(', ')}</strong></>
              )}{' '}
              in code on every MCP call. Try English, Hinglish, or voice!
            </p>
          </div>
        )}

        {messages.map((m) => {
          if (m.role === 'user') {
            return (
              <div key={m.id} className="flex justify-end">
                <div className="max-w-[78%] rounded-2xl rounded-br-sm bg-twiggy-500 px-4 py-2.5 text-sm text-white shadow-sm">
                  {m.content}
                </div>
              </div>
            );
          }
          if (m.role === 'system') {
            return (
              <div key={m.id} className="flex justify-center">
                <div className="rounded-full border border-emerald-200 bg-emerald-50 px-3.5 py-1.5 text-xs font-medium text-emerald-800 shadow-sm">
                  {m.content}
                </div>
              </div>
            );
          }
          return (
            <div key={m.id} className="flex justify-start">
              <div className="max-w-[88%]">
                {m.toolTrace && m.toolTrace.length > 0 && <ToolTraceAccordion trace={m.toolTrace} />}
                <div className="rounded-2xl rounded-bl-sm border border-stone-200 bg-white px-4 py-3 text-sm text-slate-800 shadow-sm">
                  {m.metadata?.injectionDetected && (
                    <div className="mb-2 inline-flex items-center gap-1 rounded-full bg-amber-100 border border-amber-300 px-2.5 py-0.5 text-[10px] font-bold text-amber-800">
                      <AlertTriangle className="h-3 w-3" /> Untrusted prompt injection stripped
                    </div>
                  )}
                  {renderMarkdownLite(m.content)}
                  {m.streaming && <span className="inline-block w-2 h-4 bg-twiggy-500 ml-1 animate-pulse-dot rounded-sm align-middle" />}
                </div>
                {m.metadata?.awaitingConfirm && (
                  <div className="mt-2 flex gap-2">
                    <button
                      type="button"
                      disabled={sending}
                      onClick={() => onSend('yes')}
                      className="rounded-xl bg-emerald-600 px-3.5 py-1.5 text-xs font-bold text-white shadow-sm hover:bg-emerald-700 disabled:opacity-50"
                    >
                      {m.metadata.awaitingHighValue ? 'Confirm High-Value Order (Yes)' : 'Yes, Place Order'}
                    </button>
                    <button
                      type="button"
                      disabled={sending}
                      onClick={() => onSend('make it two')}
                      className="rounded-xl border border-stone-200 bg-stone-50 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-stone-100"
                    >
                      Make it two
                    </button>
                    <button
                      type="button"
                      disabled={sending}
                      onClick={() => onSend('swap it for something less spicy')}
                      className="rounded-xl border border-stone-200 bg-stone-50 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-stone-100"
                    >
                      Swap milder
                    </button>
                  </div>
                )}
              </div>
            </div>
          );
        })}

        {sending && activeTool && (
          <div className="flex items-center gap-2 text-xs font-medium text-twiggy-600 pl-1">
            <span className="h-2 w-2 rounded-full bg-twiggy-500 animate-pulse-dot" />
            Calling MCP tool <code className="rounded bg-orange-50 px-1.5 py-0.5 border border-orange-200 font-mono">{activeTool}</code>...
          </div>
        )}
        <div ref={endRef} />
      </div>

      {/* Suggestion Chips (Memory / Time of Day / Weather / Hinglish / Safety) */}
      {suggestions.length > 0 && (
        <div className="flex gap-2 overflow-x-auto border-t border-stone-100 bg-stone-50/60 px-4 py-2 scrollbar-thin">
          {suggestions.map((s) => (
            <button
              key={s.id}
              type="button"
              disabled={sending}
              onClick={() => onSend(s.prompt)}
              className="shrink-0 rounded-full border border-stone-200 bg-white px-3 py-1.5 text-[11px] font-medium text-slate-700 hover:border-twiggy-300 hover:bg-orange-50 hover:text-twiggy-700 transition"
              title={s.reason}
            >
              <span className="mr-1.5 rounded bg-orange-100 px-1.5 py-0.5 text-[9px] font-bold uppercase text-twiggy-700">{s.tag}</span>
              {s.label}
            </button>
          ))}
        </div>
      )}

      {/* Voice status / unsupported notice */}
      {voiceNotice && (
        <div className="border-t border-amber-200 bg-amber-50 px-4 py-2 text-xs text-amber-900 flex items-center justify-between gap-2">
          <span>{voiceNotice}</span>
          <button type="button" onClick={() => setVoiceNotice(null)} className="text-[11px] font-bold text-amber-800 hover:underline">Dismiss</button>
        </div>
      )}

      {/* Input */}
      <form onSubmit={handleSubmit} className="border-t border-stone-200 p-3 bg-white flex items-center gap-2">
        <button
          type="button"
          onClick={toggleVoice}
          title={listening ? 'Stop listening' : 'Voice order (Web Speech API)'}
          className={`rounded-xl p-2.5 border transition ${
            listening
              ? 'bg-red-500 text-white border-red-500 animate-pulse'
              : 'border-stone-200 text-slate-500 hover:bg-stone-100 hover:text-twiggy-600'
          }`}
        >
          {listening ? <MicOff className="h-4.5 w-4.5" /> : <Mic className="h-4.5 w-4.5" />}
        </button>
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          disabled={sending}
          placeholder="Try: 'order something spicy under ₹300 in 30 min, no peanuts' or Hinglish..."
          className="flex-1 rounded-xl border border-stone-200 bg-stone-50 px-4 py-2.5 text-sm focus:bg-white focus:border-twiggy-500 focus:outline-none focus:ring-2 focus:ring-twiggy-100"
        />
        <button
          type="submit"
          disabled={sending || !input.trim()}
          className="inline-flex items-center gap-1.5 rounded-xl bg-twiggy-500 px-4 py-2.5 text-sm font-bold text-white shadow-sm hover:bg-twiggy-600 disabled:opacity-40 transition"
        >
          <Send className="h-4 w-4" /> Send
        </button>
      </form>
    </div>
  );
}
