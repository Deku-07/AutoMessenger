import type { CopilotTone, PlatformType } from '../../types';
import { VaultStorage } from '../security/VaultStorage.ts';

export interface CopilotResult {
  template: string;
  source: 'gemini' | 'openai' | 'heuristic';
}

const SYSTEM_PROMPT = [
  'You generate concise outreach message templates using Spintax syntax `{option1|option2|option3}` and `{recipient}`.',
  'Rules: Output ONLY the raw message template string (1-3 sentences, no markdown code blocks, no quotes around output).',
  'Include at least 3 distinct `{a|b|c}` spintax groups and `{recipient}` so bulk dispatches vary naturally.',
].join(' ');

function normalizeSubject(rawTopic: string): string {
  const cleaned = rawTopic
    .trim()
    .replace(/^(friendly|quick|polite|urgent|short)\s+/i, '')
    .replace(/^(follow[- ]?up|checking in|reminder|reach out)\s+(on|about|regarding|for)\s+/i, '')
    .replace(/[.!?]+$/, '')
    .trim();
  return cleaned || 'our recent conversation';
}

/** Deterministic, zero-latency local Spintax composer tailored by tone and topic. */
export function composeHeuristicSpintax(topic: string, tone: CopilotTone): string {
  const subject = normalizeSubject(topic);

  switch (tone) {
    case 'casual':
      return `{Hey|Hi|Hello} {recipient}, {just checking in on|wanted to circle back on|quick follow-up about} ${subject} — {let me know what you think|any thoughts when you have a sec|open to a quick chat}?`;
    case 'professional':
      return `{Hello|Good day|Hi} {recipient}, {following up regarding|touching base on|writing to check the status of} ${subject}. {Please let me know if you need any details|Happy to share additional context|Let me know a convenient time to review}.`;
    case 'direct':
      return `{Hi|Hello} {recipient} — {checking on|quick status check for|following up on} ${subject}. {Are we good to move forward|Let me know your decision today|Reply with any blockers}?`;
    case 'persuasive':
      return `{Hi|Hello|Hey} {recipient}, {wanted to make sure you saw|circling back on|sharing a quick note on} ${subject} {so you can lock this in early|while slots are still open|to keep momentum going}. {Shall we get started|Ready to take the next step|Open to wrapping this up this week}?`;
  }
}

async function callGemini(apiKey: string, userPrompt: string): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
          contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
          generationConfig: { temperature: 0.7, maxOutputTokens: 220 },
        }),
      },
    );
    if (!res.ok) return null;
    const data = (await res.json()) as {
      candidates?: { content?: { parts?: { text?: string }[] } }[];
    };
    const text = data.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
    return text ? text.replace(/^```[\w]*\n?|\n?```$/g, '').trim() : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function callOpenAI(apiKey: string, userPrompt: string): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      signal: controller.signal,
      body: JSON.stringify({
        model: 'gpt-4o-mini',
        temperature: 0.7,
        max_tokens: 220,
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          { role: 'user', content: userPrompt },
        ],
      }),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { choices?: { message?: { content?: string } }[] };
    const text = data.choices?.[0]?.message?.content?.trim();
    return text ? text.replace(/^```[\w]*\n?|\n?```$/g, '').trim() : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function generateSpintaxTemplate(
  topic: string,
  tone: CopilotTone,
  platform?: PlatformType,
): Promise<CopilotResult> {
  const settings = VaultStorage.getAssistantSettings();
  const prompt = `Tone: ${tone}. Platform: ${platform ?? 'cross-platform'}. Topic: ${topic.trim() || 'Follow-up check-in'}.`;

  if (settings.provider === 'GEMINI' && settings.geminiApiKey.trim()) {
    const out = await callGemini(settings.geminiApiKey.trim(), prompt);
    if (out) return { template: out, source: 'gemini' };
  }

  if (settings.provider === 'OPENAI' && settings.openaiApiKey.trim()) {
    const out = await callOpenAI(settings.openaiApiKey.trim(), prompt);
    if (out) return { template: out, source: 'openai' };
  }

  return {
    template: composeHeuristicSpintax(topic, tone),
    source: 'heuristic',
  };
}
