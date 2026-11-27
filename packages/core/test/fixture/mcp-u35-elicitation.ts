/** Stdio MCP peer exercising the installed native elicitation callback for U35. */
import { Server } from "@modelcontextprotocol/server"
import { StdioServerTransport } from "@modelcontextprotocol/server/stdio"

const server = new Server({ name: "u35-elicitation", version: "1" }, { capabilities: { tools: {} } })
server.setRequestHandler("tools/list", async () => ({
  tools: [{ name: "ask", inputSchema: { type: "object", properties: {} } }],
}))
server.setRequestHandler("tools/call", async ({ params }) => {
  const result = await server
    .elicitInput(
      params.arguments?.mode === "url"
        ? { mode: "url", message: "U35 URL", url: "https://example.com/u35", elicitationId: "u35" }
        : {
            mode: "form",
            message: "U35 schema",
            requestedSchema: { type: "object", properties: { answer: { type: "string" } }, required: ["answer"] },
          },
    )
    .catch((error: Error) => ({ error: error.message }))
  return { content: [], structuredContent: result }
})
await server.connect(new StdioServerTransport())
