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

function textResponse(text, isError = false) {
  return {
    ...(isError ? { isError: true } : {}),
    content: [{ type: "text", text }]
  };
}

function jsonResponse(value) {
  return textResponse(JSON.stringify(value, null, 2));
}

function redactSecrets(value) {
  let text =
    typeof value === "string" ? value : JSON.stringify(value ?? "Errore sconosciuto");

  if (TRELLO_KEY) {
    text = text.replaceAll(TRELLO_KEY, "[redacted]");
  }

  if (TRELLO_TOKEN) {
    text = text.replaceAll(TRELLO_TOKEN, "[redacted]");
  }

  return text.replace(/([?&](?:key|token)=)[^&\s]+/gi, "$1[redacted]");
}

function formatTrelloError(error) {
  if (axios.isAxiosError(error)) {
    const status = error.response?.status;
    const details = error.response?.data ?? error.message;
    const suffix = status ? ` (${status})` : "";

    return `Errore Trello${suffix}: ${redactSecrets(details)}`;
  }

  return `Errore inatteso: ${redactSecrets(error?.message ?? error)}`;
}

async function runTrelloTool(action) {
  if (!TRELLO_KEY || !TRELLO_TOKEN) {
    return textResponse(
      "Credenziali Trello mancanti: imposta TRELLO_KEY e TRELLO_TOKEN.",
      true
    );
  }

  try {
    return await action();
  } catch (error) {
    return textResponse(formatTrelloError(error), true);
  }
}

const isoDateTime = z.string().refine(value => {
  return (
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value) &&
    !Number.isNaN(Date.parse(value))
  );
}, "dueDate deve essere in formato ISO 8601, es. 2026-05-15T18:00:00.000Z");

function createMcpServer() {
  const server = new McpServer({
    name: "trello-mcp-agent",
    version: "1.0.0"
  });

  server.tool("getBoards", {}, async () => runTrelloTool(async () => {
    const r = await axios.get("https://api.trello.com/1/members/me/boards", {
      params: trelloParams()
    });

    return jsonResponse(r.data.map(b => ({ id: b.id, name: b.name, url: b.url })));
  }));

  server.tool("getLists", { boardId: z.string() }, async ({ boardId }) => runTrelloTool(async () => {
    const r = await axios.get(`https://api.trello.com/1/boards/${boardId}/lists`, {
      params: trelloParams()
    });

    return jsonResponse(r.data.map(l => ({ id: l.id, name: l.name })));
  }));

  server.tool("getBoardMembers", { boardId: z.string() }, async ({ boardId }) => runTrelloTool(async () => {
    const r = await axios.get(`https://api.trello.com/1/boards/${boardId}/members`, {
      params: trelloParams({ fields: "fullName,username,initials" })
    });

    return jsonResponse(
      r.data.map(m => ({
        id: m.id,
        fullName: m.fullName,
        username: m.username,
        initials: m.initials ?? ""
      }))
    );
  }));

  server.tool("getCards", { listId: z.string() }, async ({ listId }) => runTrelloTool(async () => {
    const r = await axios.get(`https://api.trello.com/1/lists/${listId}/cards`, {
      params: trelloParams()
    });

    return jsonResponse(
      r.data.map(c => ({
        id: c.id,
        name: c.name,
        desc: c.desc,
        due: c.due,
        url: c.shortUrl
      }))
    );
  }));

  server.tool(
    "createCard",
    {
      listId: z.string(),
      name: z.string(),
      desc: z.string().optional()
    },
    async ({ listId, name, desc }) => runTrelloTool(async () => {
      const r = await axios.post("https://api.trello.com/1/cards", null, {
        params: trelloParams({
          idList: listId,
          name,
          desc: desc || ""
        })
      });

      return textResponse(`Card creata: ${r.data.name}\n${r.data.shortUrl}`);
    })
  );

  server.tool(
    "addComment",
    {
      cardId: z.string(),
      text: z.string()
    },
    async ({ cardId, text }) => runTrelloTool(async () => {
      await axios.post(
        `https://api.trello.com/1/cards/${cardId}/actions/comments`,
        null,
        { params: trelloParams({ text }) }
      );

      return textResponse("Commento aggiunto.");
    })
  );

  server.tool(
    "assignMemberToCard",
    {
      cardId: z.string(),
      memberId: z.string()
    },
    async ({ cardId, memberId }) => runTrelloTool(async () => {
      await axios.post(`https://api.trello.com/1/cards/${cardId}/idMembers`, null, {
        params: trelloParams({ value: memberId })
      });

      return textResponse("Membro assegnato alla card.");
    })
  );

  server.tool(
    "setCardDueDate",
    {
      cardId: z.string(),
      dueDate: isoDateTime
    },
    async ({ cardId, dueDate }) => runTrelloTool(async () => {
      const r = await axios.put(`https://api.trello.com/1/cards/${cardId}`, null, {
        params: trelloParams({ due: dueDate })
      });

      return textResponse(`Scadenza impostata: ${r.data.name} -> ${r.data.due}`);
    })
  );

  server.tool("archiveCard", { cardId: z.string() }, async ({ cardId }) => runTrelloTool(async () => {
    const r = await axios.put(`https://api.trello.com/1/cards/${cardId}`, null, {
      params: trelloParams({ closed: true })
    });

    return textResponse(`Card archiviata: ${r.data.name}`);
  }));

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
