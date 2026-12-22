import { sanitize, type Tool } from './tools.js';

const functions: Record<Tool, string> = {
  get_order_tracking:
    'Check the current order status, rider progress and arrival estimate.',
  get_delay_analysis:
    'Explain lateness, delays, long waits or why the order has not arrived.',
};
const declarations = Object.entries(functions).map(([name, description]) => ({
  type: 'function',
  name,
  description,
  parameters: {
    type: 'object',
    properties: {},
  },
}));

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

const defaultModel = 'gemini-3.5-flash-lite';
const models = [defaultModel, 'gemini-3.8-flash'];
const endpoint =
  'https://generativelanguage.googleapis.com/v1beta/interactions';

export class Gemini {
  readonly model: string;
  readonly timeout: number;
  readonly #key: string;
  readonly #send: typeof fetch;

  constructor(
    env: NodeJS.ProcessEnv = process.env,
    send: typeof fetch = fetch,
  ) {
    this.model = env.GEMINI_MODEL ?? defaultModel;
    if (!models.includes(this.model))
      throw new Error('Unsupported GEMINI_MODEL');
    const timeout = env.AI_TIMEOUT_MS ?? '5000';
    this.timeout = Number(timeout);
    if (!/^\d+$/.test(timeout) || this.timeout < 100 || this.timeout > 15000)
      throw new Error('AI_TIMEOUT_MS must be 100 to 15000');
    this.#key = env.GEMINI_API_KEY?.trim() ?? '';
    this.#send = send;
  }

  async choose(question: string): Promise<Tool | null> {
    const input = sanitize(question);
    if (!input) return null;
    const result = await this.request(
      'Select exactly one support function for this question: ' + input,
      declarations,
    );
    if (!object(result) || !Array.isArray(result.steps) || result.error != null)
      return null;
    const calls = result.steps.filter(
      (step) => object(step) && step.type === 'function_call',
    );
    const call: unknown = calls[0];
    if (
      calls.length !== 1 ||
      !object(call) ||
      !object(call.arguments) ||
      Object.keys(call.arguments).length !== 0
    )
      return null;
    return call.name === 'get_order_tracking' ||
      call.name === 'get_delay_analysis'
      ? call.name
      : null;
  }

  private async request(input: string, tools: object[]): Promise<unknown> {
    if (!this.#key || !input) return null;
    const res = await this.#send(endpoint, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(this.timeout),
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': this.#key,
      },
      body: JSON.stringify({
        model: this.model,
        store: false,
        input,
        tools,
        generation_config: { tool_choice: 'any' },
      }),
    });
    if (!res.ok) {
      await res.body?.cancel();
      return null;
    }
    return res.json();
  }
}
