import express from "express";
import http from "http";
import path from "path";
import { WebSocketServer, WebSocket } from "ws";
import { createServer as createViteServer } from "vite";
import { PlayerData, OrbData, WSMessage } from "./src/types";
import { ORBS_PRESETS } from "./src/world";
import { getSpawnParams } from "./src/constants";
import {
  verifyPlayerPosition,
  removeAcState,
  resetAcState,
  isBanned,
  banPlayer,
} from "./src/server/anticheat";

async function startServer() {
  const app = express();
  const server = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });
  const PORT = 3000;

  // Crucial for parsing standard JSON fallback payloads
  app.use(express.json());

  // In-memory server state
  const activePlayers: Record<string, PlayerData & { lastSeen: number }> = {};
  const socialData: Record<string, { friends: string[]; requests: string[] }> = {};

  // Historical chats synced across WebSocket and HTTP fallbacks
  const globalChats: {
    id: string;
    username: string;
    text: string;
    time: string;
    color: string;
  }[] = [];

  const addGlobalChat = (
    username: string,
    text: string,
    color: string = "#ffffff",
  ) => {
    const chat = {
      id: String(Date.now() + Math.random()),
      username,
      text,
      time: new Date().toLocaleTimeString("pt-BR", {
        hour: "2-digit",
        minute: "2-digit",
      }),
      color,
    };
    globalChats.push(chat);
    if (globalChats.length > 50) {
      globalChats.shift();
    }
    return chat;
  };

  // Orbs states initialization
  let activeOrbs: OrbData[] = ORBS_PRESETS.map((orb) => ({
    id: orb.id,
    x: orb.x * 40,
    y: orb.y * 40,
    z: orb.z,
    color: orb.color,
    points: orb.points,
  }));

  // Track collected orbs on server to allow safe timed respawns
  const collectedOrbsState: Record<string, boolean> = {};

  // Broadcaster utility for WebSockets
  const broadcast = (message: WSMessage) => {
    const raw = JSON.stringify(message);
    wss.clients.forEach((client) => {
      if (client.readyState === WebSocket.OPEN) {
        client.send(raw);
      }
    });
  };

  // Setup WS connection hook
  wss.on("connection", (ws: WebSocket & { username?: string }) => {
    console.log("[WS] Nova conexão estabelecida");

    ws.on("message", (messageRaw: string) => {
      try {
        const msg = JSON.parse(messageRaw) as WSMessage;

        switch (msg.type) {
          case "join": {
            const username = msg.username.trim().substring(0, 15);
            if (!username) return;

            const ban = isBanned(username);
            if (ban) {
              ws.send(
                JSON.stringify({
                  type: "banned",
                  reason: ban.reason,
                  expiresAt: ban.expiresAt,
                }),
              );
              ws.close();
              return;
            }

            ws.username = username;
            const spawn = getSpawnParams();
            resetAcState(username, spawn.x, spawn.y, spawn.z);

            // Set up player in game list
            activePlayers[username] = {
              id: username,
              username: username,
              x: spawn.x + (Math.random() - 0.5) * 10,
              y: spawn.y + (Math.random() - 0.5) * 10,
              z: spawn.z,
              dx: 0,
              dy: 0,
              dz: 0,
              color: msg.color || "#3b82f6",
              score: 0,
              lastSeen: Date.now(),
            };

            console.log(
              `[JOIN] ${username} entrou com cor ${activePlayers[username].color}`,
            );
            addGlobalChat(
              "[SISTEMA]",
              `🟢 ${username} entrou no servidor!`,
              "#10b981",
            );

            // Send full initial game state immediately to this newly joined player
            const stateMessage: WSMessage = {
              type: "state",
              players: { ...activePlayers },
              orbs: activeOrbs.filter((o) => !collectedOrbsState[o.id]),
            };
            ws.send(JSON.stringify(stateMessage));

            // Notify everyone else that they joined
            broadcast({
              type: "system_msg",
              text: `🟢 ${username} entrou no servidor!`,
            });
            break;
          }

          case "pos": {
            if (!ws.username || !activePlayers[ws.username]) return;
            const p = activePlayers[ws.username];

            const currentPos = { x: p.x, y: p.y, z: p.z };
            const newPos = {
              x: msg.x,
              y: msg.y,
              z: msg.z,
              dx: msg.dx,
              dy: msg.dy,
              dz: msg.dz,
            };

            const acResult = verifyPlayerPosition(
              ws.username,
              currentPos,
              newPos,
            );

            if (!acResult.valid) {
              if (acResult.ban) {
                banPlayer(
                  ws.username,
                  acResult.ban.reason,
                  acResult.ban.durationMs,
                );
                ws.send(
                  JSON.stringify({
                    type: "banned",
                    reason: acResult.ban.reason,
                    expiresAt: Date.now() + acResult.ban.durationMs,
                  }),
                );
                ws.close();
                delete activePlayers[ws.username];
                return;
              } else if (acResult.forceKill) {
                const spawn = getSpawnParams();
                p.x = spawn.x;
                p.y = spawn.y;
                p.z = spawn.z;
                p.dz = 0;
                p.dx = 0;
                p.dy = 0;
                resetAcState(ws.username, spawn.x, spawn.y, spawn.z);

                // Force sync to client
                ws.send(
                  JSON.stringify({
                    type: "correction",
                    pos: { x: spawn.x, y: spawn.y, z: spawn.z },
                  }),
                );
                ws.send(
                  JSON.stringify({
                    type: "state",
                    players: { ...activePlayers },
                    orbs: [],
                  }),
                );
                console.log(
                  `[ANTICHEAT] ${ws.username} GodMode/Void death evited detectado. Morto forcado.`,
                );
              } else if (acResult.correctionPos) {
                p.x = acResult.correctionPos.x;
                p.y = acResult.correctionPos.y;
                p.z = acResult.correctionPos.z;
                p.dx = 0;
                p.dy = 0;
                p.dz = 0;

                // Force sync rubberband
                ws.send(
                  JSON.stringify({
                    type: "correction",
                    pos: acResult.correctionPos,
                  }),
                );
                ws.send(
                  JSON.stringify({
                    type: "state",
                    players: { ...activePlayers },
                    orbs: [],
                  }),
                );
                console.log(
                  `[ANTICHEAT] ${ws.username} hack movimento: rubberband.`,
                );
              }
              p.lastSeen = Date.now();
              return;
            }

            p.x = msg.x;
            p.y = msg.y;
            p.z = msg.z;
            p.dx = msg.dx;
            p.dy = msg.dy;
            p.dz = msg.dz;
            p.score = msg.score;
            p.lastSeen = Date.now();
            break;
          }

          case "chat": {
            if (!ws.username) return;
            const sender = ws.username;
            const playerColor = activePlayers[sender]?.color || "#ffffff";

            console.log(`[CHAT] ${sender}: ${msg.text}`);
            addGlobalChat(sender, msg.text, playerColor);

            // Broadcast the chat message to everyone
            broadcast({
              type: "chat",
              username: sender,
              text: msg.text,
              color: playerColor,
            });
            break;
          }

          case "died": {
            if (!ws.username || !activePlayers[ws.username]) return;
            const p = activePlayers[ws.username];
            const spawn = getSpawnParams();
            p.x = spawn.x;
            p.y = spawn.y;
            p.z = spawn.z;
            p.dz = 0;
            p.dx = 0;
            p.dy = 0;
            p.lastSeen = Date.now();
            resetAcState(ws.username, spawn.x, spawn.y, spawn.z);

            addGlobalChat(
              "[SISTEMA]",
              `🔥 ${ws.username} morreu na lava ou caiu no vazio!`,
              "#ef4444",
            );
            broadcast({
              type: "system_msg",
              text: `🔥 ${ws.username} morreu na lava ou caiu no vazio!`,
            });
            break;
          }

          case "win": {
            if (!ws.username || !activePlayers[ws.username]) return;
            const p = activePlayers[ws.username];
            p.score += 100;
            const spawn = getSpawnParams();
            p.x = spawn.x;
            p.y = spawn.y;
            p.z = spawn.z;
            p.dz = 0;
            p.dx = 0;
            p.dy = 0;
            p.lastSeen = Date.now();
            resetAcState(ws.username, spawn.x, spawn.y, spawn.z);

            addGlobalChat(
              "[SISTEMA]",
              `👑 PARABÉNS! ${ws.username} completou o Obby (+100 Pontos)!`,
              "#fbbf24",
            );
            broadcast({
              type: "system_msg",
              text: `👑 PARABÉNS! ${ws.username} completou o Obby (+100 Pontos)!`,
            });
            // Update score immediately across active users
            broadcast({
              type: "state",
              players: { ...activePlayers },
              orbs: activeOrbs.filter((o) => !collectedOrbsState[o.id]),
            });
            break;
          }

          case "orb_collected": {
            if (!ws.username || !activePlayers[ws.username]) return;
            const username = ws.username;
            const { orbId } = msg;

            if (!collectedOrbsState[orbId]) {
              // Lock orb immediately on server
              collectedOrbsState[orbId] = true;

              const p = activePlayers[username];
              const foundOrb = activeOrbs.find((o) => o.id === orbId);
              const points = foundOrb ? foundOrb.points : 10;
              p.score += points;
              p.lastSeen = Date.now();

              console.log(
                `[ORB] ${username} coletou cristal ${orbId} (+${points} pts)`,
              );
              addGlobalChat(
                "[SISTEMA]",
                `💎 ${username} coletou um cristal mágico (+${points} pts)!`,
                "#f59e0b",
              );

              // Notify everyone of the collection
              broadcast({
                type: "orb_collected",
                orbId,
                username,
                score: p.score,
              });

              broadcast({
                type: "system_msg",
                text: `💎 ${username} coletou um cristal mágico (+${points} pts)!`,
              });

              // Respawn orb after 15 seconds
              setTimeout(() => {
                delete collectedOrbsState[orbId];
                addGlobalChat(
                  "[SISTEMA]",
                  `🔮 Um cristal mágico reapareceu no mapa!`,
                  "#10b981",
                );
                broadcast({
                  type: "state",
                  players: { ...activePlayers },
                  orbs: activeOrbs.filter((o) => !collectedOrbsState[o.id]),
                });
                broadcast({
                  type: "system_msg",
                  text: `🔮 Um cristal mágico reapareceu no mapa!`,
                });
              }, 15000);
            }
            break;
          }
        }
      } catch (err) {
        console.error("[WS] Erro ao analisar comando de rede:", err);
      }
    });

    ws.on("close", () => {
      if (ws.username) {
        console.log(`[WS] Conexão fechada para ${ws.username}`);
        delete activePlayers[ws.username];
        removeAcState(ws.username);
        addGlobalChat(
          "[SISTEMA]",
          `🔴 ${ws.username} desconectou do servidor.`,
          "#ef4444",
        );

        broadcast({
          type: "system_msg",
          text: `🔴 ${ws.username} desconectou do servidor.`,
        });
      }
    });
  });

  // Upgrade normal HTTP request to WebSockets cleanly on /ws route
  server.on("upgrade", (request, socket, head) => {
    const pathname = request.url
      ? new URL(request.url, `http://${request.headers.host}`).pathname
      : "";
    if (pathname === "/ws") {
      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit("connection", ws, request);
      });
    }
    // We intentionally removed socket.destroy() here to let Vite's HMR websocket upgrades operate normally!
  });

  // We removed the inactivity sweep interval to ensure players are never kicked for being inactive, as requested.

  // Periodically broadcast players positions and state updates (25Hz / matching physical 40ms scale)
  setInterval(() => {
    if (Object.keys(activePlayers).length > 0) {
      broadcast({
        type: "state",
        players: { ...activePlayers },
        orbs: activeOrbs.filter((o) => !collectedOrbsState[o.id]),
      });
    }
  }, 40);

  // High-performance HTTP sync api fallback router for sandboxed preview configurations
  app.post("/api/sync", (req, res) => {
    const { username, color, pos, action, chatToSend, collectedOrbId } =
      req.body;
    if (!username) {
      return res.status(400).json({ error: "Username is required" });
    }

    const name = username.trim().substring(0, 15);
    if (!name) {
      return res.status(400).json({ error: "Invalid username" });
    }

    const ban = isBanned(name);
    if (ban) {
      return res.json({
        banned: true,
        reason: ban.reason,
        expiresAt: ban.expiresAt,
      });
    }

    // Join player if they under-the-radar do not have an active session
    let p = activePlayers[name];
    if (!p) {
      const spawn = getSpawnParams();
      p = {
        id: name,
        username: name,
        x: spawn.x + (Math.random() - 0.5) * 10,
        y: spawn.y + (Math.random() - 0.5) * 10,
        z: spawn.z,
        dx: 0,
        dy: 0,
        dz: 0,
        color: color || "#3b82f6",
        score: 0,
        lastSeen: Date.now(),
      };
      activePlayers[name] = p;
      addGlobalChat(
        "[SISTEMA]",
        `🟢 ${name} entrou no servidor (HTTP)!`,
        "#10b981",
      );
    }

    let correction = null;

    // Sync positions
    if (pos) {
      const currentPos = { x: p.x, y: p.y, z: p.z };
      const newPos = {
        x: pos.x,
        y: pos.y,
        z: pos.z,
        dx: pos.dx,
        dy: pos.dy,
        dz: pos.dz,
      };

      const acResult = verifyPlayerPosition(name, currentPos, newPos);

      if (!acResult.valid) {
        if (acResult.ban) {
          banPlayer(name, acResult.ban.reason, acResult.ban.durationMs);
          delete activePlayers[name];
          return res.json({
            banned: true,
            reason: acResult.ban.reason,
            expiresAt: Date.now() + acResult.ban.durationMs,
          });
        } else if (acResult.forceKill) {
          const spawn = getSpawnParams();
          p.x = spawn.x;
          p.y = spawn.y;
          p.z = spawn.z;
          p.dz = 0;
          p.dx = 0;
          p.dy = 0;
          correction = { x: spawn.x, y: spawn.y, z: spawn.z };
          resetAcState(name, spawn.x, spawn.y, spawn.z);
        } else if (acResult.correctionPos) {
          p.x = acResult.correctionPos.x;
          p.y = acResult.correctionPos.y;
          p.z = acResult.correctionPos.z;
          p.dx = 0;
          p.dy = 0;
          p.dz = 0;
          correction = acResult.correctionPos;
        }
      } else {
        p.x = pos.x;
        p.y = pos.y;
        p.z = pos.z;
        p.dx = pos.dx;
        p.dy = pos.dy;
        p.dz = pos.dz;
        p.score = pos.score;
      }
    }
    p.lastSeen = Date.now();

    // Sync custom events
    if (action === "died") {
      const spawn = getSpawnParams();
      p.x = spawn.x;
      p.y = spawn.y;
      p.z = spawn.z;
      p.dz = 0;
      p.dx = 0;
      p.dy = 0;
      resetAcState(name, spawn.x, spawn.y, spawn.z);
      addGlobalChat(
        "[SISTEMA]",
        `🔥 ${name} morreu na lava ou caiu no vazio!`,
        "#ef4444",
      );
    } else if (action === "win") {
      p.score += 100;
      const spawn = getSpawnParams();
      p.x = spawn.x;
      p.y = spawn.y;
      p.z = spawn.z;
      p.dz = 0;
      p.dx = 0;
      p.dy = 0;
      resetAcState(name, spawn.x, spawn.y, spawn.z);
      addGlobalChat(
        "[SISTEMA]",
        `👑 PARABÉNS! ${name} completou o Obby (+100 Pontos)!`,
        "#fbbf24",
      );
    }

    if (chatToSend) {
      const text = chatToSend.trim().substring(0, 80);
      if (text) {
        addGlobalChat(name, text, p.color);
      }
    }

    if (collectedOrbId) {
      if (!collectedOrbsState[collectedOrbId]) {
        collectedOrbsState[collectedOrbId] = true;
        const foundOrb = activeOrbs.find((o) => o.id === collectedOrbId);
        const points = foundOrb ? foundOrb.points : 10;
        p.score += points;

        addGlobalChat(
          "[SISTEMA]",
          `💎 ${name} coletou um cristal mágico (+${points} pts)!`,
          "#f59e0b",
        );

        setTimeout(() => {
          delete collectedOrbsState[collectedOrbId];
          addGlobalChat(
            "[SISTEMA]",
            `🔮 Um cristal mágico reapareceu no mapa!`,
            "#10b981",
          );
        }, 15000);
      }
    }

    // Return the latest active state
    res.json({
      players: { ...activePlayers },
      orbs: activeOrbs.filter((o) => !collectedOrbsState[o.id]),
      chats: globalChats,
      correction,
    });
  });


  // API endpoints for social
  app.get("/api/social/:username", (req, res) => {
    const { username } = req.params;
    if (!socialData[username]) socialData[username] = { friends: [], requests: [] };
    res.json(socialData[username]);
  });

  app.post("/api/social/request", (req, res) => {
    const { from, to } = req.body;
    if (!socialData[to]) socialData[to] = { friends: [], requests: [] };
    if (!socialData[to].requests.includes(from)) {
        socialData[to].requests.push(from);
    }
    res.json({ success: true });
  });

  app.post("/api/social/accept", (req, res) => {
    const { accepter, requester } = req.body;
    if (!socialData[accepter]) socialData[accepter] = { friends: [], requests: [] };
    if (!socialData[requester]) socialData[requester] = { friends: [], requests: [] };
    socialData[accepter].requests = socialData[accepter].requests.filter(r => r !== requester);
    if (!socialData[accepter].friends.includes(requester)) socialData[accepter].friends.push(requester);
    if (!socialData[requester].friends.includes(accepter)) socialData[requester].friends.push(accepter);
    res.json({ success: true });
  });

  // API health check
  app.get("/api/health", (req, res) => {
    res.json({
      status: "ok",
      onlinePlayers: Object.keys(activePlayers).length,
    });
  });

  // Integration of Vite Hot Middleware Asset routing
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  server.listen(PORT, "0.0.0.0", () => {
    console.log(
      `[SERVER] Servidor full-stack rodando em http://localhost:${PORT}`,
    );
  });
}

startServer();
