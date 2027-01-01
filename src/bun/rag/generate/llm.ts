/**
 * LLM 提供者工厂 + 云端实现 + Ollama 实现。
 * 统一接口：chat（非流式）与 chatStream（流式，兼容 SSE / NDJSON）。
 */
import { resolveCloudBaseUrl, resolveOllamaBaseUrl } from "../../../shared/provider-url";
import type { AppConfig, ChatMessage, LLMProvider } from "../types";

type LLMConfig = AppConfig["llm"];

/** 云端 LLM：OpenAI 兼容 /chat/completions */
function createCloudProvider(config: LLMConfig): LLMProvider {
  const baseUrl = resolveCloudBaseUrl(config.baseUrl);
  const apiKey = config.apiKey ?? process.env.LLM_API_KEY ?? process.env.OPENAI_API_KEY ?? "";

  function body(messages: ChatMessage[], stream: boolean, maxTokens?: number) {
    return JSON.stringify({
      model: config.model,
      messages,
      stream,
      ...(maxTokens ? { max_tokens: maxTokens } : {}),
    });
  }
  function headers() {
    return {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    };
  }

  return {
    name: `cloud:${config.model}`,
    async chat(messages, options) {
      if (!apiKey) throw new Error("[llm:cloud] 缺少 apiKey，请配置 LLM_API_KEY");
      const res = await fetch(`${baseUrl}/chat/completions`, {
        method: "POST",
        headers: headers(),
        body: body(messages, false, options?.maxTokens),
      });
      if (!res.ok) throw new Error(`[llm:cloud] HTTP ${res.status}: ${await res.text()}`);
      const data = (await res.json()) as { choices: Array<{ message: { content: string } }> };
      return data.choices[0]?.message?.content ?? "";
    },
    async chatStream(messages, onToken) {
      if (!apiKey) throw new Error("[llm:cloud] 缺少 apiKey，请配置 LLM_API_KEY");
      const res = await fetch(`${baseUrl}/chat/completions`, {
        method: "POST",
        headers: headers(),
        body: body(messages, true),
      });
      if (!res.ok) throw new Error(`[llm:cloud] HTTP ${res.status}: ${await res.text()}`);
      const reader = res.body?.getReader();
      if (!reader) return this.chat(messages);

      const decoder = new TextDecoder();
      let full = "";
      let buffer = "";
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        // SSE：按空行分隔事件，逐行解析 data:
        const events = buffer.split("\n\n");
        buffer = events.pop() ?? "";
        for (const event of events) {
          for (const line of event.split("\n")) {
            if (!line.startsWith("data:")) continue;
            const payload = line.slice(5).trim();
            if (payload === "[DONE]") continue;
            try {
              const json = JSON.parse(payload) as { choices: Array<{ delta: { content?: string } }> };
              const token = json.choices[0]?.delta?.content ?? "";
              if (token) { full += token; onToken(token); }
            } catch { /* 忽略非 JSON 行 */ }
          }
        }
      }
      return full;
    },
  };
}

/** Ollama LLM：/api/chat，流式返回 NDJSON */
function createOllamaProvider(config: LLMConfig): LLMProvider {
  const baseUrl = resolveOllamaBaseUrl(config.baseUrl);
  const model = config.model || "llama3.2";

  function ollamaMessages(messages: ChatMessage[]) {
    return messages.map((m) => ({ role: m.role, content: m.content }));
  }

  return {
    name: `ollama:${model}`,
    async chat(messages, options) {
      const res = await fetch(`${baseUrl}/api/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model,
          messages: ollamaMessages(messages),
          stream: false,
          ...(options?.maxTokens ? { options: { num_predict: options.maxTokens } } : {}),
        }),
      });
      if (!res.ok) throw new Error(`[llm:ollama] HTTP ${res.status}: ${await res.text()}`);
      const data = (await res.json()) as { message: { content: string } };
      return data.message?.content ?? "";
    },
    async chatStream(messages, onToken) {
      const res = await fetch(`${baseUrl}/api/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model, messages: ollamaMessages(messages), stream: true }),
      });
      if (!res.ok) throw new Error(`[llm:ollama] HTTP ${res.status}: ${await res.text()}`);
      const reader = res.body?.getReader();
      if (!reader) return this.chat(messages);
      const decoder = new TextDecoder();
      let full = "", buffer = "";
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        for (const line of lines) {
          if (!line.trim()) continue;
          try {
            const json = JSON.parse(line) as { message?: { content?: string }; done?: boolean };
            const token = json.message?.content ?? "";
            if (token) { full += token; onToken(token); }
          } catch { /* 忽略 */ }
        }
      }
      return full;
    },
  };
}

/**
 * 抽取式兜底：不调用大模型，直接把检索到的片段拼成带 [编号] 的答案。
 * 这是一个"真实但朴素"的 RAG 生成方式（extractive QA），无需任何 API key，
 * 适合先跑通链路、观察检索质量，再切换到 cloud/ollama 看生成式效果差异。
 */
function createExtractiveProvider(): LLMProvider {
  return {
    name: "extractive",
    async chat(messages) {
      const user = messages.find((m) => m.role === "user")?.content ?? "";
      // 取【参考资料】与【问题】之间的整段（含来源与正文）
      const match = user.match(/【参考资料】\n([\s\S]*?)\n\n【问题】/);
      const context = match?.[1]?.trim();
      if (!context) return "资料库为空或未检索到相关内容，无法回答。";
      return (
        "根据检索到的资料，相关内容如下：\n\n" +
        context +
        "\n\n（当前为抽取式回答，配置云端模型或 Ollama 可获得生成式总结。）"
      );
    },
    async chatStream(messages, onToken) {
      const answer = await this.chat(messages);
      // 逐字符吐出，模拟流式效果
      for (const ch of answer) {
        onToken(ch);
        await new Promise((r) => setTimeout(r, 5));
      }
      return answer;
    },
  };
}

export function createLLMProvider(config: AppConfig): LLMProvider {
  switch (config.llm.provider) {
    case "ollama":
      return createOllamaProvider(config.llm);
    case "cloud":
      return createCloudProvider(config.llm);
    case "extractive":
    default:
      return createExtractiveProvider();
  }
}
