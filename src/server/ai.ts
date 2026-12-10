import { GoogleGenAI, Type, ThinkingLevel } from '@google/genai';

const MODEL_NAME = 'gemini-4-hydrogen';

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env['GEMINI_API_KEY'];
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

export interface TenantAiContext {
  tenantName: string;
  currency: string;
  todayIso: string;
  accounts: Array<{
    id: number;
    name: string;
    status: string;
    healthScore: number;
    industry: string | null;
    city: string | null;
    lastInteractionAt: string | null;
  }>;
  opportunities: Array<{
    id: number;
    accountId: number;
    accountName: string;
    name: string;
    stage: string;
    amount: string;
    probability: number;
    riskLevel: string;
    riskReason: string | null;
    expectedCloseDate: string | null;
  }>;
  commitments: Array<{
    id: number;
    accountId: number;
    accountName: string;
    title: string;
    promisedBy: string;
    dueDate: string;
    status: string;
    sourceQuote: string | null;
  }>;
  leads: Array<{
    id: number;
    fullName: string;
    companyName: string;
    status: string;
    fitScore: number;
    buyingIntent: string;
    requirements: string | null;
  }>;
  tasks: Array<{
    id: number;
    title: string;
    priority: string;
    status: string;
    dueDate: string;
    accountId: number | null;
  }>;
  interactions: Array<{
    id: number;
    accountId: number;
    accountName: string;
    channel: string;
    subject: string;
    sentiment: string;
    originalLanguage: string;
    extractedSummary: string | null;
    occurredAt: string;
  }>;
}

export async function generateExecutiveBriefing(context: TenantAiContext) {
  const start = Date.now();
  const ai = getGeminiClient();

  if (!ai) {
    return {
      result: buildDeterministicBriefing(context),
      model: 'deterministic-engine',
      status: 'fallback' as const,
      latencyMs: Date.now() - start,
    };
  }

  try {
    const response = await ai.models.generateContent({
      model: MODEL_NAME,
      contents: `Analyze this authorised CRM snapshot for ${context.tenantName} (today: ${context.todayIso}, currency: ${context.currency}) and produce an evidence-backed daily relationship priority briefing.

DATA SNAPSHOT:
${JSON.stringify(context)}

Rules:
- Cite ONLY real accounts, deals, commitments, and interactions present in the snapshot.
- Prioritize overdue or at-risk commitments, high-risk open deals, at-risk accounts, and neglected high-value customers.
- Every priority MUST include concrete evidence from the records and a specific actionable next step.
- Keep the headline under 16 words and return 3 to 5 high-impact priorities.`,
      config: {
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        systemInstruction:
          'You are the MyMark CRM Executive Intelligence engine. Be crisp, factual, and strictly grounded in the provided tenant records. Never invent customer names, figures, or promises.',
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            headline: { type: Type.STRING },
            priorities: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  title: { type: Type.STRING },
                  category: {
                    type: Type.STRING,
                    description: 'One of: commitment, risk, opportunity, follow_up',
                  },
                  urgency: {
                    type: Type.STRING,
                    description: 'One of: high, medium, low',
                  },
                  evidence: { type: Type.STRING },
                  recommendedAction: { type: Type.STRING },
                  accountId: { type: Type.INTEGER },
                },
                required: ['title', 'category', 'urgency', 'evidence', 'recommendedAction'],
              },
            },
          },
          required: ['headline', 'priorities'],
        },
      },
    });

    const parsed = JSON.parse((response.text ?? '{}').trim());
    return {
      result: {
        headline: parsed.headline || 'Your business relationship priorities today',
        generatedAt: new Date().toISOString(),
        source: 'gemini' as const,
        priorities: Array.isArray(parsed.priorities) ? parsed.priorities.slice(0, 5) : [],
      },
      model: MODEL_NAME,
      status: 'success' as const,
      latencyMs: Date.now() - start,
    };
  } catch (error) {
    console.error('Gemini briefing failed, using deterministic fallback:', error);
    return {
      result: buildDeterministicBriefing(context),
      model: MODEL_NAME,
      status: 'fallback' as const,
      latencyMs: Date.now() - start,
    };
  }
}

export async function runCopilotQuery(query: string, context: TenantAiContext) {
  const start = Date.now();
  const ai = getGeminiClient();

  if (!ai) {
    return {
      result: buildDeterministicCopilotAnswer(query, context),
      model: 'deterministic-engine',
      status: 'fallback' as const,
      latencyMs: Date.now() - start,
    };
  }

  try {
    const response = await ai.models.generateContent({
      model: MODEL_NAME,
      contents: `User question: "${query}"
Today's date: ${context.todayIso}
Workspace: ${context.tenantName} (Currency: ${context.currency})

AUTHORISED TENANT CRM DATA:
${JSON.stringify(context)}

Answer the user's question accurately using ONLY the authorised data above.
- Support queries in English, Hindi, Telugu, Tamil, Kannada, Malayalam, or Hinglish; respond clearly in English (or mirror the user's language if requested).
- Provide concrete evidence citations referencing actual entity IDs from the data.
- If the user asks to create a follow-up task or commitment (or if a clear follow-up action is warranted), include a structured proposedAction for human approval (never execute automatically).`,
      config: {
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        systemInstruction:
          'You are MyMark CRM Copilot. You operate strictly within the authenticated user tenant boundary. Ground every statement in real records with citations, and propose approval-gated actions when requested.',
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            answer: { type: Type.STRING },
            citations: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  entityType: {
                    type: Type.STRING,
                    description: 'One of: account, opportunity, commitment, lead, interaction',
                  },
                  entityId: { type: Type.INTEGER },
                  label: { type: Type.STRING },
                  snippet: { type: Type.STRING },
                },
                required: ['entityType', 'entityId', 'label', 'snippet'],
              },
            },
            hasProposedAction: { type: Type.BOOLEAN },
            proposedAction: {
              type: Type.OBJECT,
              properties: {
                type: {
                  type: Type.STRING,
                  description: 'create_task or create_commitment',
                },
                title: { type: Type.STRING },
                dueDate: { type: Type.STRING, description: 'YYYY-MM-DD' },
                priority: { type: Type.STRING, description: 'medium or high' },
                accountId: { type: Type.INTEGER },
                accountName: { type: Type.STRING },
                rationale: { type: Type.STRING },
              },
            },
          },
          required: ['answer', 'citations', 'hasProposedAction'],
        },
      },
    });

    const parsed = JSON.parse((response.text ?? '{}').trim());
    return {
      result: {
        answer: parsed.answer || 'No matching records found in your workspace.',
        source: 'gemini' as const,
        citations: Array.isArray(parsed.citations) ? parsed.citations : [],
        proposedAction:
          parsed.hasProposedAction && parsed.proposedAction?.title
            ? parsed.proposedAction
            : null,
      },
      model: MODEL_NAME,
      status: 'success' as const,
      latencyMs: Date.now() - start,
    };
  } catch (error) {
    console.error('Gemini copilot failed, falling back to deterministic query:', error);
    return {
      result: buildDeterministicCopilotAnswer(query, context),
      model: MODEL_NAME,
      status: 'fallback' as const,
      latencyMs: Date.now() - start,
    };
  }
}

export async function extractInteractionIntelligence(params: {
  accountName: string;
  channel: string;
  subject: string;
  rawContent: string;
  todayIso: string;
}) {
  const start = Date.now();
  const ai = getGeminiClient();

  if (!ai) {
    return {
      extracted: deterministicInteractionExtract(params.rawContent, params.todayIso),
      model: 'deterministic-engine',
      status: 'fallback' as const,
      latencyMs: Date.now() - start,
    };
  }

  try {
    const response = await ai.models.generateContent({
      model: MODEL_NAME,
      contents: `Extract structured CRM relationship intelligence from this customer interaction for "${params.accountName}".
Channel: ${params.channel}
Subject: ${params.subject}
Today: ${params.todayIso}
Original interaction text (may be English, Hindi, Telugu, Tamil, Kannada, Malayalam, or Hinglish/code-mixed):
"""
${params.rawContent}
"""

Detect the original language code (en, hi, te, ta, kn, ml, or hinglish), summarize in crisp English, assess sentiment, extract requirements, objections, competitors, explicit promises/commitments with suggested due dates (YYYY-MM-DD), and verified memory facts.`,
      config: {
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        systemInstruction:
          'You are the MyMark Interaction Intelligence parser. Preserve factual precision. Only extract promises that are explicitly stated in the text.',
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            detectedLanguage: { type: Type.STRING },
            sentiment: {
              type: Type.STRING,
              description: 'positive, neutral, cautious, or negative',
            },
            summary: { type: Type.STRING },
            requirements: { type: Type.ARRAY, items: { type: Type.STRING } },
            objections: { type: Type.ARRAY, items: { type: Type.STRING } },
            competitors: { type: Type.ARRAY, items: { type: Type.STRING } },
            nextSteps: { type: Type.ARRAY, items: { type: Type.STRING } },
            promises: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  title: { type: Type.STRING },
                  dueDate: { type: Type.STRING },
                  sourceQuote: { type: Type.STRING },
                },
                required: ['title', 'dueDate', 'sourceQuote'],
              },
            },
            memories: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  memoryType: {
                    type: Type.STRING,
                    description: 'verified_fact or ai_inference',
                  },
                  category: {
                    type: Type.STRING,
                    description: 'requirement, preference, objection, agreement, buying_signal, or risk',
                  },
                  content: { type: Type.STRING },
                  confidence: { type: Type.INTEGER },
                },
                required: ['memoryType', 'category', 'content', 'confidence'],
              },
            },
          },
          required: ['detectedLanguage', 'sentiment', 'summary', 'requirements', 'objections', 'competitors', 'nextSteps', 'promises', 'memories'],
        },
      },
    });

    const parsed = JSON.parse((response.text ?? '{}').trim());
    return {
      extracted: parsed,
      model: MODEL_NAME,
      status: 'success' as const,
      latencyMs: Date.now() - start,
    };
  } catch (error) {
    console.error('Gemini interaction extraction failed, using fallback:', error);
    return {
      extracted: deterministicInteractionExtract(params.rawContent, params.todayIso),
      model: MODEL_NAME,
      status: 'fallback' as const,
      latencyMs: Date.now() - start,
    };
  }
}

function deterministicInteractionExtract(rawContent: string, todayIso: string) {
  const lower = rawContent.toLowerCase();
  const hasNegative = /delay|concern|issue|expensive|problem|cancel|unhappy|late/.test(lower);
  const hasPositive = /approved|great|excited|confirm|ready|love|proceed|ahead/.test(lower);
  const sentiment = hasNegative ? 'cautious' : hasPositive ? 'positive' : 'neutral';

  const promises: Array<{ title: string; dueDate: string; sourceQuote: string }> = [];
  const sentences = rawContent.split(/(?<=[.!?])\s+/).filter(Boolean);
  for (const s of sentences) {
    if (/(promise|will send|share by|deliver by|follow up|commit|send over)/i.test(s)) {
      promises.push({
        title: s.slice(0, 110),
        dueDate: todayIso,
        sourceQuote: s.slice(0, 200),
      });
    }
  }

  return {
    detectedLanguage: /[\u0900-\u097F]/.test(rawContent)
      ? 'hi'
      : /[\u0C00-\u0C7F]/.test(rawContent)
        ? 'te'
        : /[\u0B80-\u0BFF]/.test(rawContent)
          ? 'ta'
          : 'en',
    sentiment,
    summary: sentences.slice(0, 2).join(' ').slice(0, 240) || rawContent.slice(0, 240),
    requirements: [],
    objections: hasNegative ? ['Pricing, timeline, or service delivery concern raised during interaction'] : [],
    competitors: [],
    nextSteps: promises.map((p) => p.title),
    promises,
    // Keyword fallback cannot verify anything: store as a low-confidence AI inference
    // for human review (audit finding S4; previously labelled a verified fact).
    memories: [
      {
        memoryType: 'ai_inference',
        category: hasNegative ? 'risk' : 'requirement',
        content: rawContent.slice(0, 180),
        confidence: 40,
      },
    ],
  };
}

function buildDeterministicBriefing(context: TenantAiContext) {
  const priorities: Array<{
    title: string;
    category: 'commitment' | 'risk' | 'opportunity' | 'follow_up';
    urgency: 'high' | 'medium' | 'low';
    evidence: string;
    recommendedAction: string;
    accountId?: number;
  }> = [];

  for (const c of context.commitments.filter((x) => x.status === 'overdue' || x.status === 'at_risk').slice(0, 2)) {
    priorities.push({
      title: `Resolve commitment for ${c.accountName}`,
      category: 'commitment',
      urgency: 'high',
      evidence: `"${c.title}" promised by ${c.promisedBy}, due ${c.dueDate} (${c.status}).`,
      recommendedAction: 'Deliver the promised item and attach completion evidence in Commitments.',
      accountId: c.accountId,
    });
  }

  for (const opp of context.opportunities.filter((o) => o.riskLevel === 'high').slice(0, 2)) {
    priorities.push({
      title: `Mitigate deal risk on ${opp.name}`,
      category: 'opportunity',
      urgency: 'high',
      evidence: `${opp.accountName} (${opp.stage}) flagged high risk: ${opp.riskReason || 'stalled progression'}.`,
      recommendedAction: 'Schedule an executive stakeholder check-in and review blockers.',
      accountId: opp.accountId,
    });
  }

  for (const acc of context.accounts.filter((a) => a.status === 'at_risk' || a.healthScore < 60).slice(0, 2)) {
    priorities.push({
      title: `Stabilize relationship health at ${acc.name}`,
      category: 'risk',
      urgency: 'medium',
      evidence: `Account health score is ${acc.healthScore}/100 with status "${acc.status}".`,
      recommendedAction: 'Review recent interactions and confirm open commitments with the champion.',
      accountId: acc.id,
    });
  }

  if (priorities.length === 0) {
    priorities.push({
      title: 'Advance active pipeline and verify follow-ups',
      category: 'follow_up',
      urgency: 'low',
      evidence: `${context.accounts.length} accounts and ${context.opportunities.length} open opportunities tracked.`,
      recommendedAction: 'Log latest customer interactions to keep Customer Memory current.',
    });
  }

  return {
    headline: 'Your business relationship priorities today',
    generatedAt: new Date().toISOString(),
    source: 'deterministic' as const,
    priorities: priorities.slice(0, 5),
  };
}

function buildDeterministicCopilotAnswer(query: string, context: TenantAiContext) {
  const q = query.toLowerCase();
  const citations: Array<{
    entityType: 'account' | 'opportunity' | 'commitment' | 'lead' | 'interaction';
    entityId: number;
    label: string;
    snippet: string;
  }> = [];

  if (q.includes('promise') || q.includes('commitment')) {
    const open = context.commitments.filter((c) => c.status !== 'completed' && c.status !== 'cancelled');
    open.slice(0, 5).forEach((c) =>
      citations.push({
        entityType: 'commitment',
        entityId: c.id,
        label: `${c.accountName}: ${c.title}`,
        snippet: `Due ${c.dueDate} · Status: ${c.status}`,
      })
    );
    return {
      answer:
        open.length > 0
          ? `There are ${open.length} open customer commitments across your workspace. Top items: ${open
              .slice(0, 3)
              .map((c) => `${c.accountName} ("${c.title}", due ${c.dueDate})`)
              .join('; ')}.`
          : 'There are currently no open customer commitments.',
      source: 'deterministic' as const,
      citations,
      proposedAction: null,
    };
  }

  if (q.includes('risk') || q.includes('stalled')) {
    const risky = context.opportunities.filter((o) => o.riskLevel === 'high' || o.riskLevel === 'medium');
    risky.slice(0, 5).forEach((o) =>
      citations.push({
        entityType: 'opportunity',
        entityId: o.id,
        label: `${o.name} (${o.accountName})`,
        snippet: `${o.riskLevel} risk · ${o.riskReason || o.stage}`,
      })
    );
    return {
      answer:
        risky.length > 0
          ? `${risky.length} active opportunities show elevated risk: ${risky
              .slice(0, 3)
              .map((o) => `${o.name} (${o.accountName}, ${o.riskLevel} risk)`)
              .join('; ')}.`
          : 'No opportunities are currently flagged at risk.',
      source: 'deterministic' as const,
      citations,
      proposedAction: null,
    };
  }

  if (q.includes('lead') || q.includes('intent')) {
    const hot = context.leads.filter((l) => l.buyingIntent === 'high' && l.status !== 'converted');
    hot.slice(0, 5).forEach((l) =>
      citations.push({
        entityType: 'lead',
        entityId: l.id,
        label: `${l.fullName} — ${l.companyName}`,
        snippet: `Fit ${l.fitScore}/100 · High intent`,
      })
    );
    return {
      answer:
        hot.length > 0
          ? `${hot.length} leads demonstrate high buying intent: ${hot
              .slice(0, 3)
              .map((l) => `${l.companyName} (${l.fullName}, fit ${l.fitScore})`)
              .join('; ')}.`
          : 'No unconverted leads are currently marked as high buying intent.',
      source: 'deterministic' as const,
      citations,
      proposedAction: null,
    };
  }

  const nextDay = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
  if (q.includes('task') || q.includes('follow-up') || q.includes('follow up')) {
    const topAccount = context.accounts[0];
    return {
      answer: `I prepared a follow-up task draft for ${nextDay}${topAccount ? ` linked to ${topAccount.name}` : ''}. Approve below to save it to your PostgreSQL task queue.`,
      source: 'deterministic' as const,
      citations: topAccount
        ? [
            {
              entityType: 'account',
              entityId: topAccount.id,
              label: topAccount.name,
              snippet: `Status: ${topAccount.status} · Health ${topAccount.healthScore}`,
            },
          ]
        : [],
      proposedAction: {
        type: 'create_task' as const,
        title: topAccount ? `Follow up with ${topAccount.name}` : 'Customer follow-up check-in',
        dueDate: nextDay,
        priority: 'high' as const,
        accountId: topAccount?.id,
        accountName: topAccount?.name,
        rationale: 'Requested via AI Copilot natural-language command.',
      },
    };
  }

  context.accounts.slice(0, 4).forEach((a) =>
    citations.push({
      entityType: 'account',
      entityId: a.id,
      label: a.name,
      snippet: `${a.status} · Health ${a.healthScore}/100`,
    })
  );

  return {
    answer: `Workspace summary for ${context.tenantName}: ${context.accounts.length} accounts, ${context.opportunities.length} opportunities, ${context.leads.length} leads, and ${context.commitments.filter((c) => c.status !== 'completed').length} open commitments. Try asking about overdue commitments, high-risk deals, high-intent leads, or creating a follow-up task.`,
    source: 'deterministic' as const,
    citations,
    proposedAction: null,
  };
}
