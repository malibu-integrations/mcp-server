import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { MalibuClient, type ChatMessage } from './client.js';

const messageSchema = z.object({
  role: z.enum(['system', 'user', 'assistant']),
  content: z.string(),
});

function buildMessages(input: {
  prompt?: string;
  messages?: ChatMessage[];
  system?: string;
}): ChatMessage[] {
  const out: ChatMessage[] = [];
  if (input.system?.trim()) {
    out.push({ role: 'system', content: input.system.trim() });
  }
  if (input.messages && input.messages.length > 0) {
    out.push(...input.messages);
  } else if (input.prompt !== undefined) {
    out.push({ role: 'user', content: input.prompt });
  }
  if (out.length === 0) {
    throw new Error('Provide either "prompt" or a non-empty "messages" array.');
  }
  return out;
}

export function createMalibuMcpServer(client: MalibuClient = new MalibuClient()): McpServer {
  const server = new McpServer({
    name: 'malibu-mcp-server',
    version: '0.1.0',
  });

  server.registerTool(
    'malibu_chat',
    {
      title: 'Malibu Chat Completion',
      description:
        'Run a chat completion against any Malibu model (52+ uncensored, TEE, and frontier models at https://api.malibu.tech/v1).',
      inputSchema: {
        model: z
          .string()
          .default('deepseek/deepseek-v4.1-flash')
          .describe('Malibu model ID (e.g. deepseek/deepseek-v4.1-flash, claude-sonnet-5-5, gpt-6.2-astra).'),
        prompt: z.string().optional().describe('Single user prompt string (used when messages is omitted).'),
        messages: z.array(messageSchema).optional().describe('Full chat history as [{role, content}].'),
        system: z.string().optional().describe('Optional system prompt prepended to messages.'),
        temperature: z.number().min(0).max(2).optional().describe('Sampling temperature between 0 and 2.'),
        max_tokens: z.number().int().positive().optional().describe('Maximum completion tokens.'),
      },
    },
    async (args) => {
      try {
        const messages = buildMessages(args);
        const result = await client.chatCompletion({
          model: args.model,
          messages,
          temperature: args.temperature,
          maxTokens: args.max_tokens,
        });
        const usageLine = result.usage
          ? `\n\n[model=${result.model} prompt_tokens=${result.usage.prompt_tokens ?? '?'} completion_tokens=${result.usage.completion_tokens ?? '?'}]`
          : `\n\n[model=${result.model}]`;
        return {
          content: [{ type: 'text', text: `${result.content}${usageLine}` }],
        };
      } catch (err) {
        return {
          isError: true,
          content: [{ type: 'text', text: err instanceof Error ? err.message : String(err) }],
        };
      }
    },
  );

  server.registerTool(
    'malibu_uncensored_chat',
    {
      title: 'Malibu Uncensored & TEE Chat',
      description:
        'Call Malibu uncensored (abliterated) or hardware-attested Intel TDX / NVIDIA Confidential Compute TEE models.',
      inputSchema: {
        prompt: z.string().optional().describe('Single user prompt string (used when messages is omitted).'),
        messages: z.array(messageSchema).optional().describe('Full chat history as [{role, content}].'),
        system: z.string().optional().describe('Optional system prompt prepended to messages.'),
        model: z
          .string()
          .optional()
          .describe(
            'Optional uncensored model override (e.g. zai-org/glm-5.3-flash-uncensored, moonshotai/kimi-k3.1-pro-uncensored, qwen-4-35b-a3b-uncensored).',
          ),
        tee: z
          .boolean()
          .default(false)
          .describe('Route to hardware-attested TEE model deepseek/deepseek-v4.1-flash-uncensored-tee when model is not explicitly set.'),
        temperature: z.number().min(0).max(2).optional().describe('Sampling temperature between 0 and 2.'),
        max_tokens: z.number().int().positive().optional().describe('Maximum completion tokens.'),
      },
    },
    async (args) => {
      try {
        const messages = buildMessages(args);
        const model =
          args.model?.trim() ||
          (args.tee
            ? 'deepseek/deepseek-v4.1-flash-uncensored-tee'
            : 'deepseek/deepseek-v4.1-flash-uncensored');
        const result = await client.chatCompletion({
          model,
          messages,
          temperature: args.temperature,
          maxTokens: args.max_tokens,
        });
        const usageLine = result.usage
          ? `\n\n[model=${result.model} tee=${args.tee || model.endsWith('-tee')} prompt_tokens=${result.usage.prompt_tokens ?? '?'} completion_tokens=${result.usage.completion_tokens ?? '?'}]`
          : `\n\n[model=${result.model} tee=${args.tee || model.endsWith('-tee')}]`;
        return {
          content: [{ type: 'text', text: `${result.content}${usageLine}` }],
        };
      } catch (err) {
        return {
          isError: true,
          content: [{ type: 'text', text: err instanceof Error ? err.message : String(err) }],
        };
      }
    },
  );

  server.registerTool(
    'malibu_list_models',
    {
      title: 'List Malibu Models',
      description:
        'List Malibu models with uncensored flags, hardware-attested TEE availability, and per-1M-token USD pricing.',
      inputSchema: {
        filter: z
          .enum(['all', 'uncensored', 'tee'])
          .default('all')
          .describe('Filter catalog to all, uncensored, or TEE-attested models.'),
        search: z.string().optional().describe('Optional case-insensitive substring filter.'),
      },
    },
    async (args) => {
      try {
        const res = await client.listModels({
          filter: args.filter,
          search: args.search,
        });
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(
                {
                  source: res.source,
                  count: res.models.length,
                  models: res.models,
                },
                null,
                2,
              ),
            },
          ],
        };
      } catch (err) {
        return {
          isError: true,
          content: [{ type: 'text', text: err instanceof Error ? err.message : String(err) }],
        };
      }
    },
  );

  return server;
}
