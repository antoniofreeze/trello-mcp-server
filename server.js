import express from "express";
import axios from "axios";
import dotenv from "dotenv";
import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";

dotenv.config();

const app = express();
app.use(express.json());

const TRELLO_KEY = process.env.TRELLO_KEY;
const TRELLO_TOKEN = process.env.TRELLO_TOKEN;

function trelloParams(extra = {}) {
  return { ...extra, key: TRELLO_KEY, token: TRELLO_TOKEN };
}

function createMcpServer() {
  const server = new McpServer({
    name: "trello-mcp-agent",
    version: "1.0.0"
  });

  server.tool("getBoards", {}, async () => {
    const r = await axios.get("https://api.trello.com/1/members/me/boards", {
      params: trelloParams()
    });

    return {
      content: [
        {
          type: "text",
          text: JSON.stringify(
            r.data.map(b => ({ id: b.id, name: b.name, url: b.url })),
            null,
            2
          )
        }
      ]
    };
  });

  server.tool("getLists", { boardId: z.string() }, async ({ boardId }) => {
    const r = await axios.get(`https://api.trello.com/1/boards/${boardId}/lists`, {
      params: trelloParams()
    });

    return {
      content: [
        {
          type: "text",
          text: JSON.stringify(
            r.data.map(l => ({ id: l.id, name: l.name })),
            null,
            2
          )
        }
      ]
    };
  });

  server.tool("getCards", { listId: z.string() }, async ({ listId }) => {
    const r = await axios.get(`https://api.trello.com/1/lists/${listId}/cards`, {
      params: trelloParams()
    });

    return {
      content: [
        {
          type: "text",
          text: JSON.stringify(
            r.data.map(c => ({
              id: c.id,
              name: c.name,
              desc: c.desc,
              due: c.due,
              url: c.shortUrl
            })),
            null,
            2
          )
        }
      ]
    };
  });

  server.tool(
    "createCard",
    {
      listId: z.string(),
      name: z.string(),
      desc: z.string().optional()
    },
    async ({ listId, name, desc }) => {
      const r = await axios.post("https://api.trello.com/1/cards", null, {
        params: trelloParams({
          idList: listId,
          name,
          desc: desc || ""
        })
      });

      return {
        content: [
          {
            type: "text",
            text: `Card creata: ${r.data.name}\n${r.data.shortUrl}`
          }
        ]
      };
    }
  );

  server.tool(
    "addComment",
    {
      cardId: z.string(),
      text: z.string()
    },
    async ({ cardId, text }) => {
      await axios.post(
        `https://api.trello.com/1/cards/${cardId}/actions/comments`,
        null,
        { params: trelloParams({ text }) }
      );

      return {
        content: [{ type: "text", text: "Commento aggiunto." }]
      };
    }
  );

  server.tool("archiveCard", { cardId: z.string() }, async ({ cardId }) => {
    const r = await axios.put(`https://api.trello.com/1/cards/${cardId}`, null, {
      params: trelloParams({ closed: true })
    });

    return {
      content: [
        {
          type: "text",
          text: `Card archiviata: ${r.data.name}`
        }
      ]
    };
  });

  return server;
}

app.post("/mcp", async (req, res) => {
  const server = createMcpServer();

  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined
  });

  await server.connect(transport);
  await transport.handleRequest(req, res, req.body);
});

app.get("/", (req, res) => {
  res.send("Trello MCP server attivo");
});

const port = process.env.PORT || 3000;

app.listen(port, () => {
  console.log(`Trello MCP server attivo su porta ${port}`);
});
