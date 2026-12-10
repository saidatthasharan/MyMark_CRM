import React, { useEffect, useState } from 'react';
import { ArrowUpRight, CheckCircle2, Send, Sparkles, X } from 'lucide-react';
import { apiRequest } from '../lib/api.ts';
import type { CopilotResponse } from '../types/crm.ts';

interface CopilotDrawerProps {
  open: boolean;
  initialPrompt?: string;
  onClose: () => void;
  onOpenAccount: (accountId: number) => void;
  onActionApproved: () => void;
}

interface ChatTurn {
  role: 'user' | 'assistant';
  text: string;
  citations?: CopilotResponse['citations'];
  proposedAction?: CopilotResponse['proposedAction'];
  actionExecuted?: boolean;
}

const SUGGESTED_PROMPTS = [
  'Show outstanding customer commitments.',
  'Which opportunities are at risk right now?',
  'Which leads have high buying intent?',
  'Create a follow-up task for tomorrow for our highest risk account.',
];

export function CopilotDrawer({
  open,
  initialPrompt,
  onClose,
  onOpenAccount,
  onActionApproved,
}: CopilotDrawerProps) {
  const [input, setInput] = useState('');
  const [turns, setTurns] = useState<ChatTurn[]>([]);
  const [loading, setLoading] = useState(false);

  const sendQuery = async (promptText: string) => {
    const clean = promptText.trim();
    if (!clean || loading) return;
    setInput('');
    setTurns((prev) => [...prev, { role: 'user', text: clean }]);
    setLoading(true);
    try {
      const data = await apiRequest<CopilotResponse>('/api/v1/ai/copilot', {
        method: 'POST',
        body: JSON.stringify({ query: clean }),
      });
      setTurns((prev) => [
        ...prev,
        {
          role: 'assistant',
          text: data.answer,
          citations: data.citations,
          proposedAction: data.proposedAction ?? null,
        },
      ]);
    } catch (err: unknown) {
      setTurns((prev) => [
        ...prev,
        {
          role: 'assistant',
          text: err instanceof Error ? err.message : 'Unable to reach Copilot right now.',
        },
      ]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (open && initialPrompt) {
      sendQuery(initialPrompt);
    }
  }, [open, initialPrompt]);

  const handleApproveAction = async (turnIndex: number, action: NonNullable<CopilotResponse['proposedAction']>) => {
    try {
      if (action.type === 'create_commitment' && action.accountId) {
        await apiRequest('/api/v1/commitments', {
          method: 'POST',
          body: JSON.stringify({
            accountId: action.accountId,
            title: action.title,
            dueDate: action.dueDate,
            sourceQuote: action.rationale,
            source: 'copilot', // recorded in the ledger + audit log as an approved AI proposal
          }),
        });
      } else {
        await apiRequest('/api/v1/tasks', {
          method: 'POST',
          body: JSON.stringify({
            title: action.title,
            dueDate: action.dueDate,
            priority: action.priority || 'high',
            accountId: action.accountId ?? null,
            description: action.rationale,
          }),
        });
      }
      setTurns((prev) =>
        prev.map((t, idx) => (idx === turnIndex ? { ...t, actionExecuted: true } : t))
      );
      onActionApproved();
    } catch (err) {
      console.error('Approve action failed:', err);
    }
  };

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/30">
      <div className="w-full max-w-lg bg-white h-full border-l border-slate-200 flex flex-col">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-indigo-600" />
            <div>
              <h2 className="font-display text-sm font-semibold text-slate-900">
                MyMark AI Copilot
              </h2>
              <p className="text-[11px] text-slate-500">
                Tenant-scoped retrieval · Evidence citations · Approval-gated actions
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-400 hover:text-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {turns.length === 0 && (
            <div className="space-y-4">
              <p className="text-xs text-slate-600 leading-relaxed">
                Ask questions in English or Indian languages about your accounts, commitments,
                pipeline risks, or request a follow-up task. Every answer cites real records in
                your workspace.
              </p>
              <div className="space-y-2">
                {SUGGESTED_PROMPTS.map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => sendQuery(p)}
                    className="w-full text-left px-3.5 py-2.5 text-xs text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-lg transition-colors cursor-pointer"
                  >
                    {p}
                  </button>
                ))}
              </div>
            </div>
          )}

          {turns.map((turn, idx) => (
            <div key={idx} className={turn.role === 'user' ? 'flex justify-end' : 'space-y-2.5'}>
              {turn.role === 'user' ? (
                <div className="bg-slate-900 text-white text-xs px-3.5 py-2.5 rounded-lg max-w-[85%]">
                  {turn.text}
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="text-sm text-slate-800 leading-relaxed whitespace-pre-wrap">
                    {turn.text}
                  </div>

                  {turn.citations && turn.citations.length > 0 && (
                    <div className="border-t border-slate-100 pt-2.5 space-y-1.5">
                      <p className="text-[11px] font-medium text-slate-500">Evidence citations</p>
                      {turn.citations.map((c, cIdx) => (
                        <div
                          key={cIdx}
                          className="flex items-center justify-between gap-2 text-xs py-1"
                        >
                          <div className="min-w-0">
                            <span className="font-medium text-slate-800">{c.label}</span>
                            <span className="text-slate-500"> — {c.snippet}</span>
                          </div>
                          {c.entityType === 'account' && (
                            <button
                              type="button"
                              onClick={() => {
                                onOpenAccount(c.entityId);
                                onClose();
                              }}
                              className="text-indigo-600 hover:underline inline-flex items-center gap-0.5 shrink-0 cursor-pointer"
                            >
                              <span>Open</span>
                              <ArrowUpRight className="w-3 h-3" />
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  )}

                  {turn.proposedAction && (
                    <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg space-y-2">
                      <p className="text-xs font-semibold text-slate-900">
                        Proposed Action (Requires Your Approval)
                      </p>
                      <p className="text-xs text-slate-700">{turn.proposedAction.title}</p>
                      <p className="text-[11px] text-slate-500 font-mono">
                        Due {turn.proposedAction.dueDate} · Priority {turn.proposedAction.priority}
                      </p>
                      {turn.actionExecuted ? (
                        <div className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Saved to workspace database</span>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => handleApproveAction(idx, turn.proposedAction!)}
                          className="px-3 py-1.5 text-xs font-medium text-white bg-slate-900 rounded-md hover:bg-slate-800 cursor-pointer"
                        >
                          Approve & Execute
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          ))}

          {loading && (
            <p className="text-xs text-slate-500">Querying authorised tenant records...</p>
          )}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            sendQuery(input);
          }}
          className="p-4 border-t border-slate-200 flex items-center gap-2"
        >
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Ask about customers, deals, promises, or tasks..."
            className="flex-1 px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-slate-900"
          />
          <button
            type="submit"
            disabled={loading || !input.trim()}
            className="p-2.5 bg-slate-900 text-white rounded-lg hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
            aria-label="Send message"
          >
            <Send className="w-4 h-4" />
          </button>
        </form>
      </div>
    </div>
  );
}
