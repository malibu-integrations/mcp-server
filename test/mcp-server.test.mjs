import assert from 'node:assert/strict';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { MalibuClient } from '../dist/client.js';
import { createMalibuMcpServer } from '../dist/server.js';

async function connectTestServer(client) {
  const server = createMalibuMcpServer(client);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const mcpClient = new Client({ name: 'test-client', version: '0.1.0' });
  await Promise.all([
    server.connect(serverTransport),
    mcpClient.connect(clientTransport),
  ]);
  return { mcpClient, server };
}

test('registers malibu_chat, malibu_uncensored_chat, and malibu_list_models', async () => {
  const malibuClient = new MalibuClient({ apiKey: 'mp_test', fetchImpl: async () => new Response('{}') });
  const { mcpClient, server } = await connectTestServer(malibuClient);
  try {
    const listed = await mcpClient.listTools();
    const names = listed.tools.map((t) => t.name).sort();
    assert.deepEqual(names, ['malibu_chat', 'malibu_list_models', 'malibu_uncensored_chat']);
  } finally {
    await mcpClient.close();
    await server.close();
  }
});

test('malibu_chat and malibu_uncensored_chat call Malibu API with TEE option', async () => {
  const calls = [];
  const malibuClient = new MalibuClient({
    apiKey: 'mp_test_key',
    fetchImpl: async (url, init) => {
      const body = init?.body ? JSON.parse(String(init.body)) : null;
      calls.push({ url: String(url), auth: new Headers(init?.headers).get('authorization'), body });
      return new Response(
        JSON.stringify({
          id: 'chatcmpl-1',
          model: body.model,
          choices: [{ message: { content: `reply:${body.model}` }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 8, completion_tokens: 3 },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    },
  });

  const { mcpClient, server } = await connectTestServer(malibuClient);
  try {
    const chatRes = await mcpClient.callTool({
      name: 'malibu_chat',
      arguments: { model: 'claude-sonnet-5-5', prompt: 'Hello' },
    });
    assert.equal(chatRes.isError, undefined);
    assert.match(chatRes.content[0].text, /reply:claude-sonnet-5-5/);

    const teeRes = await mcpClient.callTool({
      name: 'malibu_uncensored_chat',
      arguments: { prompt: 'Private check', tee: true },
    });
    assert.equal(teeRes.isError, undefined);
    assert.match(teeRes.content[0].text, /reply:deepseek\/deepseek-v4\.1-flash-uncensored-tee/);
    assert.equal(calls[1].auth, 'Bearer mp_test_key');
    assert.equal(calls[1].url, 'https://api.malibu.tech/v1/chat/completions');
  } finally {
    await mcpClient.close();
    await server.close();
  }
});

test('malibu_list_models combines catalog, TEE flags, and pricing', async () => {
  const malibuClient = new MalibuClient({
    apiKey: 'mp_test_key',
    fetchImpl: async (url) => {
      const u = String(url);
      if (u.endsWith('/rate-card?include_routed=1')) {
        return new Response(
          JSON.stringify({
            rows: {
              'deepseek/deepseek-v4.1-flash-uncensored-tee': {
                prompt_rate_per_mtok: 290000,
                completion_rate_per_mtok: 1190000,
              },
            },
          }),
          { status: 200 },
        );
      }
      if (u.endsWith('/stats/router.json')) {
        return new Response(
          JSON.stringify({
            models: [
              { id: 'deepseek/deepseek-v4.1-flash-uncensored-tee', uncensored: true, tee: true },
              { id: 'deepseek/deepseek-v4.1-flash', uncensored: false, tee: false },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({
          data: [
            { id: 'deepseek/deepseek-v4.1-flash-uncensored-tee' },
            { id: 'deepseek/deepseek-v4.1-flash' },
          ],
        }),
        { status: 200 },
      );
    },
  });

  const { mcpClient, server } = await connectTestServer(malibuClient);
  try {
    const res = await mcpClient.callTool({
      name: 'malibu_list_models',
      arguments: { filter: 'tee' },
    });
    const parsed = JSON.parse(res.content[0].text);
    assert.equal(parsed.source, 'authenticated');
    assert.equal(parsed.count, 1);
    assert.equal(parsed.models[0].id, 'deepseek/deepseek-v4.1-flash-uncensored-tee');
    assert.equal(parsed.models[0].tee, true);
    assert.equal(parsed.models[0].inputPerMillionUsd, 0.29);
  } finally {
    await mcpClient.close();
    await server.close();
  }
});

test('malibu_list_models prices from the plain card when the merged view fails', async () => {
  const seen = [];
  const malibuClient = new MalibuClient({
    apiKey: 'mp_test_key',
    fetchImpl: async (url) => {
      const u = String(url);
      seen.push(u);
      if (u.endsWith('/rate-card?include_routed=1')) return new Response('{}', { status: 429 });
      if (u.endsWith('/rate-card')) {
        return new Response(
          JSON.stringify({ rows: { 'deepseek/deepseek-v4.1-flash': { prompt_rate_per_mtok: 140000 } } }),
          { status: 200 },
        );
      }
      if (u.endsWith('/stats/router.json')) return new Response(JSON.stringify({ models: [] }), { status: 200 });
      return new Response(JSON.stringify({ data: [{ id: 'deepseek/deepseek-v4.1-flash' }] }), { status: 200 });
    },
  });

  const { mcpClient, server } = await connectTestServer(malibuClient);
  try {
    const res = await mcpClient.callTool({ name: 'malibu_list_models', arguments: {} });
    const parsed = JSON.parse(res.content[0].text);
    assert.equal(parsed.models[0].id, 'deepseek/deepseek-v4.1-flash');
    assert.equal(parsed.models[0].inputPerMillionUsd, 0.14);
    assert.ok(seen.some((u) => u.endsWith('/rate-card?include_routed=1')));
    assert.ok(seen.some((u) => u.endsWith('/rate-card')));
  } finally {
    await mcpClient.close();
    await server.close();
  }
});

test('missing API key returns clear tool error with ?ref=ghmcp signup link', async () => {
  const prev = process.env.MALIBU_API_KEY;
  delete process.env.MALIBU_API_KEY;
  try {
    const malibuClient = new MalibuClient({ fetchImpl: async () => new Response('{}') });
    const { mcpClient, server } = await connectTestServer(malibuClient);
    try {
      const res = await mcpClient.callTool({
        name: 'malibu_chat',
        arguments: { prompt: 'Hello' },
      });
      assert.equal(res.isError, true);
      assert.match(res.content[0].text, /ref=ghmcp/);
    } finally {
      await mcpClient.close();
      await server.close();
    }
  } finally {
    if (prev !== undefined) process.env.MALIBU_API_KEY = prev;
  }
});
