import { AiProvider, MoneyEntry, Task } from '../types';
import { inr } from '../lib/format';

export type AiAction =
  | { type: 'add_task'; title: string; dueAt: string; category: 'general' | 'call' | 'pay' | 'meeting'; phone?: string; contactName?: string; note?: string }
  | { type: 'add_money'; person: string; amount: number; kind: 'lent' | 'borrowed'; note?: string };

export interface ChatTurn { role: 'user' | 'assistant'; text: string }
export interface LadduResult { reply: string; actions: AiAction[]; clarificationNeeded?: boolean }

export const PROVIDERS: { id: AiProvider; name: string; defaultModel: string; models: string[]; keyHint: string; keyUrl: string }[] = [
  { id: 'gemini', name: 'Gemini', defaultModel: 'gemini-2.5-flash', models: ['gemini-2.5-flash', 'gemini-2.5-pro', 'gemini-2.0-flash'], keyHint: 'AIza…', keyUrl: 'aistudio.google.com/apikey' },
  { id: 'openai', name: 'OpenAI', defaultModel: 'gpt-4.1-mini', models: ['gpt-4.1-mini', 'gpt-4o-mini'], keyHint: 'sk-…', keyUrl: 'platform.openai.com/api-keys' },
  { id: 'anthropic', name: 'Claude', defaultModel: 'claude-sonnet-4-5-20250929', models: ['claude-sonnet-4-5-20250929', 'claude-3-5-haiku-latest'], keyHint: 'sk-ant-…', keyUrl: 'console.anthropic.com/settings/keys' },
];

const GEMINI_FALLBACKS = ['gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-2.0-flash'];

const pad = (n: number) => String(n).padStart(2, '0');
export function localIso(d: Date) {
  const off = -d.getTimezoneOffset();
  const sign = off >= 0 ? '+' : '-';
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:00${sign}${pad(Math.floor(Math.abs(off) / 60))}:${pad(Math.abs(off) % 60)}`;
}

export const outstanding = (m: MoneyEntry) => Math.max(0, m.amount - m.payments.reduce((s, p) => s + p.amount, 0));

function systemPrompt(name: string, tasks: Task[], money: MoneyEntry[], share: boolean) {
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Kolkata';
  let ctx = '';
  if (share) {
    const pending = tasks.filter((t) => !t.done).sort((a, b) => a.dueAt.localeCompare(b.dueAt)).slice(0, 25)
      .map((t) => `- ${t.title} (${t.category}) at ${localIso(new Date(t.dueAt))}`).join('\n') || '(none)';
    const open = money.filter((m) => outstanding(m) > 0).slice(0, 20)
      .map((m) => `- ${m.kind === 'lent' ? 'Lent to' : 'Borrowed from'} ${m.person}: ${inr(outstanding(m))} pending`).join('\n') || '(none)';
    ctx = `\n\nUser's pending reminders:\n${pending}\n\nUser's open money entries:\n${open}`;
  } else ctx = '\n\n(The user chose not to share reminders or money data with you.)';
  return `You are Laddu, the personal assistant inside the PattuVault app, talking to ${name}. Current local time: ${localIso(new Date())} (${tz}).
Match the user's language style: Tamil (தமிழ்), English, or Tanglish (Tamil written in English letters). Be warm, short and practical.
If the user wants to create a reminder or record money, check whether required details (like date/time for reminders, or person/amount/lent-or-borrowed for money) are clear. If anything essential is missing or ambiguous, set "clarification": true, keep "actions": [], and ask ONE concise follow-up question in the user's language.
You can propose validated actions, but never claim they are saved until executed/confirmed.
Never ask for or reveal passwords, OTPs, card numbers, bank PINs or API keys.
Respond with ONLY a JSON object, no markdown: {"reply": string, "clarification": boolean, "actions": []}
Allowed actions:
{"type":"add_task","title":string,"dueAt":"ISO-8601 with timezone offset","category":"general|call|pay|meeting","phone":string?,"contactName":string?,"note":string?}
{"type":"add_money","person":string,"amount":number,"kind":"lent|borrowed","note":string?}
Only add an action when details are complete. Resolve relative times like "tomorrow 6pm" / "naalaiku 8 mani" / "நாளை காலை 9 மணி" using current local time.${ctx}`;
}

function parse(raw: string): LadduResult {
  const cleaned = raw.trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
  try {
    const j = JSON.parse(cleaned.slice(cleaned.indexOf('{'), cleaned.lastIndexOf('}') + 1));
    const actions: AiAction[] = [];
    for (const a of Array.isArray(j.actions) ? j.actions : []) {
      if (a?.type === 'add_task' && typeof a.title === 'string' && !isNaN(Date.parse(a.dueAt))) {
        actions.push({ type: 'add_task', title: a.title.slice(0, 180), dueAt: new Date(a.dueAt).toISOString(), category: ['call', 'pay', 'meeting'].includes(a.category) ? a.category : 'general', phone: typeof a.phone === 'string' ? a.phone : undefined, contactName: typeof a.contactName === 'string' ? a.contactName : undefined, note: typeof a.note === 'string' ? a.note : undefined });
      } else if (a?.type === 'add_money' && typeof a.person === 'string' && Number(a.amount) > 0 && (a.kind === 'lent' || a.kind === 'borrowed')) {
        actions.push({ type: 'add_money', person: a.person.slice(0, 120), amount: Number(a.amount), kind: a.kind, note: typeof a.note === 'string' ? a.note : undefined });
      }
    }
    return { reply: String(j.reply ?? '').trim() || '…', actions, clarificationNeeded: !!j.clarification };
  } catch { return { reply: raw.trim(), actions: [] }; }
}

async function post(url: string, headers: Record<string, string>, body: unknown): Promise<any> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 45_000);
  try {
    const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body), signal: ctl.signal });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const apiMsg = String(data?.error?.message || '');
      if (res.status === 401 || res.status === 403 || (res.status === 400 && /api[_ ]?key/i.test(apiMsg))) {
        throw Object.assign(new Error('The AI provider rejected your API key. Check it in Profile → Laddu AI.'), { status: res.status, fatal: true });
      }
      if (res.status === 429) {
        throw Object.assign(new Error('AI quota or rate limit reached. Try again in a minute.'), { status: res.status, retryable: true });
      }
      if (res.status === 503 || res.status === 502 || /high demand|overloaded|unavailable/i.test(apiMsg)) {
        throw Object.assign(new Error(apiMsg || 'AI model is temporarily busy.'), { status: res.status, retryable: true });
      }
      if (res.status === 404 || /not found|not supported/i.test(apiMsg)) {
        throw Object.assign(new Error(apiMsg || `Model unavailable (${res.status}).`), { status: res.status, retryable: true });
      }
      throw new Error(apiMsg || `AI provider error (${res.status}).`);
    }
    return data;
  } catch (e: any) {
    if (e?.name === 'AbortError') throw new Error('Laddu took too long to answer. Try again.');
    if (e instanceof TypeError) throw new Error('No internet connection.');
    throw e;
  } finally { clearTimeout(timer); }
}

export async function askLaddu(a: { provider: AiProvider; model: string; apiKey: string; history: ChatTurn[]; name: string; tasks: Task[]; money: MoneyEntry[]; shareContext: boolean }): Promise<LadduResult> {
  const cleanKey = a.apiKey.trim();
  const cleanModel = a.model.trim() || PROVIDERS.find((p) => p.id === a.provider)?.defaultModel || 'gemini-2.5-flash';
  if (cleanKey.length < 15) {
    throw new Error('Your AI API key is missing or invalid. Update it in Profile → Laddu AI.');
  }
  const system = systemPrompt(a.name, a.tasks, a.money, a.shareContext);
  const turns = a.history.slice(-12);
  if (a.provider === 'gemini') {
    const candidates = Array.from(new Set([cleanModel, ...GEMINI_FALLBACKS]));
    let lastErr: unknown;
    for (let i = 0; i < candidates.length; i += 1) {
      const m = candidates[i];
      try {
        const d = await post(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(m)}:generateContent`, { 'x-goog-api-key': cleanKey }, {
          systemInstruction: { parts: [{ text: system }] },
          contents: turns.map((t) => ({ role: t.role === 'user' ? 'user' : 'model', parts: [{ text: t.text }] })),
          generationConfig: { responseMimeType: 'application/json', temperature: 0.4 },
        });
        return parse((d.candidates?.[0]?.content?.parts ?? []).map((p: any) => p.text ?? '').join(''));
      } catch (err: any) {
        lastErr = err;
        if (err?.fatal || !err?.retryable) throw err;
        await new Promise((r) => setTimeout(r, 350));
      }
    }
    throw lastErr instanceof Error ? lastErr : new Error('Could not reach Gemini right now.');
  }
  if (a.provider === 'openai') {
    const d = await post('https://api.openai.com/v1/chat/completions', { Authorization: `Bearer ${cleanKey}` }, {
      model: cleanModel, temperature: 0.4, response_format: { type: 'json_object' },
      messages: [{ role: 'system', content: system }, ...turns.map((t) => ({ role: t.role, content: t.text }))],
    });
    return parse(d.choices?.[0]?.message?.content ?? '');
  }
  const d = await post('https://api.anthropic.com/v1/messages', { 'x-api-key': cleanKey, 'anthropic-version': '2023-06-01' }, {
    model: cleanModel, max_tokens: 1200, system, messages: turns.map((t) => ({ role: t.role, content: t.text })),
  });
  return parse((d.content ?? []).filter((c: any) => c.type === 'text').map((c: any) => c.text).join(''));
}
