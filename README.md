<p align="center">
  <a href="https://malibu.tech">
    <img src="https://raw.githubusercontent.com/MalibuAI/.github/main/assets/malibu-sunset-official.png" alt="Malibu" width="100%" />
  </a>
</p>

# @malibu-ai/mcp-server

Model Context Protocol (MCP) server over stdio for calling [Malibu](https://malibu.tech)'s 52+ uncensored, hardware-attested Intel TDX / NVIDIA Confidential Compute TEE, and frontier models from Claude Desktop, Cursor, Cline, and Claude Code.

Mint a free API key (1M free tokens/day, no card required) at [malibu.tech/console/keys](https://malibu.tech/console/keys/?ref=ghmcp).

## Exposed Tools

- **`malibu_chat`**: Send a prompt or message array to any Malibu model (`deepseek/deepseek-v4.1-flash`, `claude-sonnet-5-5`, `gpt-6.2-astra`, and 50+ others).
- **`malibu_uncensored_chat`**: Call uncensored (abliterated) models directly (`deepseek/deepseek-v4.1-flash-uncensored`, `zai-org/glm-5.3-flash-uncensored`, `moonshotai/kimi-k3.1-pro-uncensored`, `qwen-4-35b-a3b-uncensored`). Pass `tee: true` to route through hardware-attested confidential compute (`deepseek/deepseek-v4.1-flash-uncensored-tee`).
- **`malibu_list_models`**: List available Malibu models with uncensored flags, TEE indicators, and per-1M-token pricing.

## Client Setup

Add the server to Claude Desktop (`claude_desktop_config.json`), Cursor (`.cursor/mcp.json`), or Cline (`cline_mcp_settings.json`):

```json
{
  "mcpServers": {
    "malibu": {
      "command": "npx",
      "args": ["-y", "@malibu-ai/mcp-server"],
      "env": {
        "MALIBU_API_KEY": "mp_..."
      }
    }
  }
}
```

For Claude Code:

```bash
claude mcp add malibu -e MALIBU_API_KEY="mp_..." -- npx -y @malibu-ai/mcp-server
```

## Environment Variables

- `MALIBU_API_KEY`: Required for chat completions and authenticated `/v1/models` queries. Get a key at [malibu.tech/console/keys](https://malibu.tech/console/keys/?ref=ghmcp).
- `MALIBU_BASE_URL`: Optional API base URL override. Defaults to `https://api.malibu.tech/v1`.

On **Malibu Plans** (`Starter Plan`, `Builder Plan`, `Pro Plan`, `Max Plan`), 100% of your Base USDC deposit remains spendable as non-expiring universal credits across all 52+ models while unlocking 30-day discounted rates. See [malibu.tech/plans](https://malibu.tech/plans/).

## Links

- [Mint API Key (1M free tokens/day)](https://malibu.tech/console/keys/?ref=ghmcp)
- [Model Catalog & Pricing](https://malibu.tech/models/)
- [TEE Verification Center](https://malibu.tech/verify/)
- [Agent Onboarding Skill](https://get.malibu.tech/skill.md)
