export const MALIBU_DEFAULT_BASE_URL = 'https://api.malibu.tech/v1';
export const MALIBU_KEYS_URL = 'https://malibu.tech/console/keys/?ref=ghmcp';

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface ChatCompletionParams {
  model: string;
  messages: ChatMessage[];
  temperature?: number;
  maxTokens?: number;
}

export interface ChatCompletionResult {
  id: string;
  model: string;
  content: string;
  finishReason: string | null;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
  };
}

export interface MalibuModelInfo {
  id: string;
  name?: string;
  uncensored: boolean;
  tee: boolean;
  modality: string;
  inputPerMillionUsd?: number;
  outputPerMillionUsd?: number;
}

export interface MalibuClientOptions {
  apiKey?: string;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
}

function normalizeBaseUrl(url?: string): string {
  const raw = (url ?? process.env.MALIBU_BASE_URL ?? MALIBU_DEFAULT_BASE_URL).trim();
  return raw.replace(/\/+$/, '');
}

function creditsToUsdPerMtok(credits: unknown, scale = 1): number | undefined {
  const n = Number(credits);
  if (!Number.isFinite(n) || n < 0) return undefined;
  return Number(((n * scale) / 1_000_000).toFixed(4));
}

export class MalibuClient {
  private readonly explicitApiKey?: string;
  readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;

  constructor(options: MalibuClientOptions = {}) {
    this.explicitApiKey = options.apiKey;
    this.baseUrl = normalizeBaseUrl(options.baseUrl);
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  private resolveApiKey(): string | undefined {
    const key = (this.explicitApiKey ?? process.env.MALIBU_API_KEY ?? '').trim();
    return key || undefined;
  }

  private requireApiKey(): string {
    const key = this.resolveApiKey();
    if (!key) {
      throw new Error(
        `MALIBU_API_KEY is not set. Mint a free API key (1M tokens/day) at ${MALIBU_KEYS_URL}`,
      );
    }
    return key;
  }

  async chatCompletion(params: ChatCompletionParams): Promise<ChatCompletionResult> {
    const apiKey = this.requireApiKey();
    const body: Record<string, unknown> = {
      model: params.model,
      messages: params.messages,
      stream: false,
    };
    if (params.temperature !== undefined) body.temperature = params.temperature;
    if (params.maxTokens !== undefined) body.max_tokens = params.maxTokens;

    const res = await this.fetchImpl(`${this.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(body),
    });

    if (!res.ok) {
      const text = await res.text();
      throw new Error(`Malibu API error (${res.status}): ${text.slice(0, 500)}`);
    }

    const data = (await res.json()) as {
      id?: string;
      model?: string;
      choices?: Array<{
        message?: { content?: string | null };
        finish_reason?: string | null;
      }>;
      usage?: ChatCompletionResult['usage'];
    };

    const choice = data.choices?.[0];
    return {
      id: data.id ?? '',
      model: data.model ?? params.model,
      content: choice?.message?.content ?? '',
      finishReason: choice?.finish_reason ?? null,
      usage: data.usage,
    };
  }

  async listModels(options?: {
    filter?: 'all' | 'uncensored' | 'tee';
    search?: string;
  }): Promise<{ source: 'authenticated' | 'public_catalog'; models: MalibuModelInfo[] }> {
    const apiKey = this.resolveApiKey();
    const [rateCard, routerStats] = await Promise.all([
      this.fetchRateCard(),
      this.fetchJsonSafe(`${this.baseUrl}/stats/router.json`),
    ]);

    const rateRows = (rateCard?.rows ?? {}) as Record<
      string,
      { prompt_rate_per_mtok?: number; completion_rate_per_mtok?: number }
    >;
    const rateScale = Number(rateCard?.usd_per_million_credits ?? 1) || 1;

    const routerById = new Map<
      string,
      { name?: string; uncensored?: boolean; tee?: boolean; modality?: string }
    >();
    const routerModels = Array.isArray(routerStats?.models) ? routerStats.models : [];
    for (const item of routerModels) {
      if (item && typeof item.id === 'string') {
        routerById.set(item.id.toLowerCase(), item);
      }
    }

    const byId = new Map<string, MalibuModelInfo>();
    let source: 'authenticated' | 'public_catalog' = 'public_catalog';

    if (apiKey) {
      const res = await this.fetchImpl(`${this.baseUrl}/models`, {
        headers: { Authorization: `Bearer ${apiKey}` },
      });
      if (res.ok) {
        const payload = (await res.json()) as { data?: Array<{ id?: string; name?: string }> };
        if (Array.isArray(payload.data) && payload.data.length > 0) {
          source = 'authenticated';
          for (const row of payload.data) {
            if (!row?.id) continue;
            byId.set(row.id, this.buildModelInfo(row.id, row.name, routerById, rateRows, rateScale));
          }
        }
      }
    }

    if (byId.size === 0) {
      for (const id of Object.keys(rateRows)) {
        if (id === 'default') continue;
        byId.set(id, this.buildModelInfo(id, undefined, routerById, rateRows, rateScale));
      }
      for (const item of routerModels) {
        if (!item?.id || byId.has(item.id)) continue;
        byId.set(item.id, this.buildModelInfo(item.id, item.name, routerById, rateRows, rateScale));
      }
    }

    let models = [...byId.values()];
    const filter = options?.filter ?? 'all';
    if (filter === 'uncensored') {
      models = models.filter((m) => m.uncensored);
    } else if (filter === 'tee') {
      models = models.filter((m) => m.tee);
    }

    const q = options?.search?.trim().toLowerCase();
    if (q) {
      models = models.filter(
        (m) =>
          m.id.toLowerCase().includes(q) ||
          (m.name?.toLowerCase().includes(q) ?? false),
      );
    }

    return { source, models };
  }

  private buildModelInfo(
    id: string,
    name: string | undefined,
    routerById: Map<string, { name?: string; uncensored?: boolean; tee?: boolean; modality?: string }>,
    rateRows: Record<string, { prompt_rate_per_mtok?: number; completion_rate_per_mtok?: number }>,
    rateScale: number,
  ): MalibuModelInfo {
    const lower = id.toLowerCase();
    const router = routerById.get(lower);
    const bare = lower.replace(/^[^/]+\//, '');
    const rate = rateRows[id] ?? rateRows[lower] ?? rateRows[bare];
    return {
      id,
      name: name ?? router?.name,
      uncensored: Boolean(router?.uncensored || /uncensored|abliterated|dolphin/i.test(id)),
      tee: Boolean(router?.tee || /-tee$/i.test(id)),
      modality: router?.modality ?? 'text',
      inputPerMillionUsd: rate ? creditsToUsdPerMtok(rate.prompt_rate_per_mtok, rateScale) : undefined,
      outputPerMillionUsd: rate ? creditsToUsdPerMtok(rate.completion_rate_per_mtok, rateScale) : undefined,
    };
  }

  // Routed models are priced in the merged view (signed rows plus routed
  // rows); fall back to the plain signed card if the merged view fails.
  private async fetchRateCard(): Promise<Record<string, any> | null> {
    const merged = await this.fetchJsonSafe(`${this.baseUrl}/rate-card?include_routed=1`);
    if (merged && merged.rows && typeof merged.rows === 'object') return merged;
    return this.fetchJsonSafe(`${this.baseUrl}/rate-card`);
  }

  private async fetchJsonSafe(url: string): Promise<Record<string, any> | null> {
    try {
      const res = await this.fetchImpl(url);
      if (!res.ok) return null;
      return (await res.json()) as Record<string, any>;
    } catch {
      return null;
    }
  }
}
