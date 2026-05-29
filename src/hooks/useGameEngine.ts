import { useEffect, useRef, useState, useCallback } from "react";
import { PlayerData, OrbData, ChatMessage, WSMessage } from "../types";
import {
  WORLD_GRID,
  getFloorHeight,
  isHazardTile,
  getStandableFloorState,
} from "../world";
import { WORLD_SIZE, TILE_SIZE, getSpawnParams } from "../constants";
import { cheatState } from "../utils/cheatState";

export function useGameEngine(username: string) {
  const [players, setPlayers] = useState<Record<string, PlayerData>>({});
  const [orbs, setOrbs] = useState<OrbData[]>([]);
  const [loading, setLoading] = useState(true);
  const [disconnected, setDisconnected] = useState(false);
  const [alerts, setAlerts] = useState<
    { type: "death" | "win" | "correction"; id: number }[]
  >([]);
  const [chats, setChats] = useState<ChatMessage[]>([]);
  const [banInfo, setBanInfo] = useState<{
    reason: string;
    expiresAt: number;
  } | null>(null);

  // Refs for real-time calculations to prevent layout-stalling state binds
  const playersRef = useRef<
    Record<
      string,
      PlayerData & { inputDx: number; inputDy: number; inputJump: boolean }
    >
  >({});
  const activeOrbsRef = useRef<OrbData[]>([]);
  const collectedOrbsRef = useRef<Record<string, boolean>>({});
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimeoutRef = useRef<any>(null);

  // Hybrid Synchronization Fallback properties
  const isPollingRef = useRef<boolean>(false);
  const pendingChatRef = useRef<string | null>(null);
  const pendingActionRef = useRef<"died" | "win" | null>(null);
  const pendingOrbIdRef = useRef<string | null>(null);

  // Deterministic skin color based on player name
  const getPlayerColor = (name: string) => {
    const colors = [
      "#3b82f6",
      "#10b981",
      "#f59e0b",
      "#ec4899",
      "#8b5cf6",
      "#06b6d4",
      "#f97316",
    ];
    const hash = name
      .split("")
      .reduce((acc, char) => acc + char.charCodeAt(0), 0);
    return colors[Math.abs(hash) % colors.length];
  };

  const addChatMessage = useCallback(
    (sender: string, text: string, color: string) => {
      const timeStr = new Date().toLocaleTimeString("pt-BR", {
        hour: "2-digit",
        minute: "2-digit",
      });
      const newMsg: ChatMessage = {
        id: String(Date.now() + Math.random()),
        username: sender,
        text: text,
        time: timeStr,
        color: color,
      };
      setChats((prev) => [...prev.slice(-49), newMsg]);
    },
    [],
  );

  const addSystemMessage = useCallback((text: string) => {
    const timeStr = new Date().toLocaleTimeString("pt-BR", {
      hour: "2-digit",
      minute: "2-digit",
    });
    const newMsg: ChatMessage = {
      id: String(Date.now() + Math.random()),
      username: "[SISTEMA]",
      text: text,
      time: timeStr,
      color: "#10b981",
    };
    setChats((prev) => [...prev.slice(-49), newMsg]);
  }, []);

  const triggerAlert = useCallback((type: "death" | "win" | "correction") => {
    const id = Date.now();
    setAlerts((prev) => [...prev.filter((a) => a.type !== type), { type, id }]);
    setTimeout(
      () => setAlerts((prev) => prev.filter((a) => a.id !== id)),
      type === "death" ? 2000 : 4000,
    );
  }, []);

  // Update local coordinates inside the reference dictionary (invoked from rendering animation cycle at 60Hz)
  const updateLocalPlayerPosition = useCallback(
    (x: number, y: number, z: number, dz: number) => {
      const p = playersRef.current[username];
      if (p) {
        p.x = x;
        p.y = y;
        p.z = z;
        p.dz = dz;
      }
    },
    [username],
  );

  // Connect to server WebSocket
  const connect = useCallback(() => {
    if (wsRef.current) {
      wsRef.current.close();
    }

    setLoading(true);
    setDisconnected(false);

    const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    const wsUrl = `${protocol}//${window.location.host}/ws`;

    console.log(`[WS] Conectando ao servidor em: ${wsUrl}`);
    const socket = new WebSocket(wsUrl);
    wsRef.current = socket;

    // Trigger backup HTTP fallback if websocket connection takes too long
    const wsTimeout = setTimeout(() => {
      if (socket.readyState !== WebSocket.OPEN) {
        console.warn(
          "[WS] O tempo limite de conexão WebSocket expirou. Ativando sincronização REST de contingência HTTP.",
        );
        isPollingRef.current = true;
        setLoading(false);
      }
    }, 2500);

    socket.onopen = () => {
      clearTimeout(wsTimeout);
      console.log("[WS] Conectado com sucesso ao servidor de jogo!");
      isPollingRef.current = false;
      setDisconnected(false);
      setLoading(false);

      // Join game world
      const myColor = getPlayerColor(username);
      socket.send(
        JSON.stringify({
          type: "join",
          username,
          color: myColor,
        }),
      );
    };

    socket.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data) as WSMessage;

        switch (msg.type) {
          case "state": {
            const serverPlayers = msg.players;
            const currentMyState = playersRef.current[username];
            const updated: Record<
              string,
              PlayerData & {
                inputDx: number;
                inputDy: number;
                inputKeepAlive?: boolean;
                inputJump: boolean;
              }
            > = {};

            Object.entries(serverPlayers).forEach(([pId, p]) => {
              // Client-side local ban feature filter
              if (cheatState.kickedPlayers[p.username]) {
                return; // Exclude entirely!
              }

              if (pId === username) {
                // Client-Authoritative position prediction to prevent rubberbanding entirely
                updated[pId] = {
                  ...p,
                  x: currentMyState ? currentMyState.x : p.x,
                  y: currentMyState ? currentMyState.y : p.y,
                  z: currentMyState ? currentMyState.z : p.z,
                  dz: currentMyState ? currentMyState.dz : p.dz,
                  inputDx: currentMyState ? currentMyState.inputDx : 0,
                  inputDy: currentMyState ? currentMyState.inputDy : 0,
                  inputJump: currentMyState ? currentMyState.inputJump : false,
                };
              } else {
                // Stably sync other players coordinates and speeds
                updated[pId] = {
                  ...p,
                  inputDx: p.dx || 0,
                  inputDy: p.dy || 0,
                  inputJump: false,
                };
              }
            });

            playersRef.current = updated;
            setPlayers(updated);

            // Sync orbs
            activeOrbsRef.current = msg.orbs;
            setOrbs(msg.orbs);
            break;
          }

          case "correction": {
            // Apply hard reset from Vanguard Anti-Cheat Rubberbanding overrides client-authority
            if (msg.pos) {
              const { x, y, z } = msg.pos;
              window.dispatchEvent(
                new CustomEvent("engine_correction", { detail: { x, y, z } }),
              );
              // Also update our state reference
              if (playersRef.current[username]) {
                playersRef.current[username].x = x;
                playersRef.current[username].y = y;
                playersRef.current[username].z = z;
                playersRef.current[username].dz = 0;
              }
              triggerAlert("correction"); // Alert client visually
            }
            break;
          }

          case "banned": {
            setBanInfo({ reason: msg.reason, expiresAt: msg.expiresAt });
            socket.close();
            break;
          }

          case "chat": {
            addChatMessage(msg.username, msg.text, msg.color || "#fff");
            break;
          }

          case "system_msg": {
            addSystemMessage(msg.text);
            break;
          }

          case "orb_collected": {
            collectedOrbsRef.current[msg.orbId] = true;
            // Immediate visual feedback score synchronization
            const user = playersRef.current[msg.username];
            if (user) {
              user.score = msg.score;
              setPlayers({ ...playersRef.current });
            }
            break;
          }
        }
      } catch (err) {
        console.error("[WS] Erro ao tratar mensagem:", err);
      }
    };

    socket.onclose = () => {
      clearTimeout(wsTimeout);
      console.warn(
        "[WS] Conexão remota fechada. Ativando sincronização REST de contingência HTTP.",
      );
      isPollingRef.current = true;
      setLoading(false);
      setDisconnected(false); // Do not block UI in fallback mode!

      // Attempt reconnection in background
      clearTimeout(reconnectTimeoutRef.current);
      reconnectTimeoutRef.current = setTimeout(() => {
        if (isPollingRef.current) {
          // Silent background attempt
          const silentSocket = new WebSocket(wsUrl);
          silentSocket.onopen = () => {
            console.log(
              "[WS] WebSocket reestabelecido! Desativando fallback HTTP Polling.",
            );
            silentSocket.close();
            connect();
          };
        }
      }, 8000);
    };

    socket.onerror = (err) => {
      console.error("[WS] Erro encontrado no canal Socket:", err);
      socket.close();
    };
  }, [username, addChatMessage, addSystemMessage]);

  // Initial connection hook
  useEffect(() => {
    connect();

    return () => {
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
      clearTimeout(reconnectTimeoutRef.current);
    };
  }, [connect]);

  // 120ms contingency HTTP REST polling sync interval
  useEffect(() => {
    const handleHTTPPolling = async () => {
      if (!isPollingRef.current) return;

      const p = playersRef.current[username];
      const myColor = getPlayerColor(username);

      const payload = {
        username: username,
        color: myColor,
        pos: p
          ? {
              x: p.x,
              y: p.y,
              z: p.z,
              dx: p.inputDx,
              dy: p.inputDy,
              dz: p.dz,
              score: p.score,
            }
          : null,
        action: pendingActionRef.current,
        chatToSend: pendingChatRef.current,
        collectedOrbId: pendingOrbIdRef.current,
      };

      try {
        const response = await fetch("/api/sync", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });

        if (!response.ok) throw new Error("API Sync Failed");

        const data = await response.json();

        if (data.banned) {
          setBanInfo({ reason: data.reason, expiresAt: data.expiresAt });
          isPollingRef.current = false;
          return;
        }

        // Clear successfully transmitted events
        pendingActionRef.current = null;
        pendingChatRef.current = null;
        pendingOrbIdRef.current = null;

        // Process HTTP State Sync
        if (data.correction) {
          const { x, y, z } = data.correction;
          window.dispatchEvent(
            new CustomEvent("engine_correction", { detail: { x, y, z } }),
          );
          if (playersRef.current[username]) {
            playersRef.current[username].x = x;
            playersRef.current[username].y = y;
            playersRef.current[username].z = z;
            playersRef.current[username].dz = 0;
          }
          triggerAlert("correction");
        }

        const serverPlayers = data.players;
        const currentMyState = playersRef.current[username];
        const updated: Record<
          string,
          PlayerData & { inputDx: number; inputDy: number; inputJump: boolean }
        > = {};

        Object.entries(serverPlayers).forEach(([pId, pDataAny]) => {
          const p = pDataAny as PlayerData;
          // Client-side local ban feature filter
          if (cheatState.kickedPlayers[p.username]) {
            return; // Exclude entirely!
          }

          if (pId === username) {
            updated[pId] = {
              ...p,
              x: currentMyState ? currentMyState.x : p.x,
              y: currentMyState ? currentMyState.y : p.y,
              z: currentMyState ? currentMyState.z : p.z,
              dz: currentMyState ? currentMyState.dz : p.dz,
              inputDx: currentMyState ? currentMyState.inputDx : 0,
              inputDy: currentMyState ? currentMyState.inputDy : 0,
              inputJump: currentMyState ? currentMyState.inputJump : false,
            };
          } else {
            updated[pId] = {
              ...p,
              inputDx: p.dx || 0,
              inputDy: p.dy || 0,
              inputJump: false,
            };
          }
        });

        playersRef.current = updated;
        setPlayers(updated);

        // Sync Orbs
        activeOrbsRef.current = data.orbs;
        setOrbs(data.orbs);

        // Sync Chats safely preserving chronological order and omitting duplicates
        if (data.chats && data.chats.length > 0) {
          setChats((prev) => {
            const existingIds = new Set(prev.map((c) => c.id));
            const fresh = data.chats.filter((c: any) => !existingIds.has(c.id));
            if (fresh.length === 0) return prev;
            return [...prev, ...fresh].slice(-50);
          });
        }
      } catch (err) {
        console.error("[HTTP SYNC ERROR]:", err);
      }
    };

    const pollTimer = setInterval(handleHTTPPolling, 120);
    return () => clearInterval(pollTimer);
  }, [username]);

  // Real-time Physics tick loop, Environmental Deaths, void fall detection and Gem pickups calculations
  useEffect(() => {
    if (loading) return;

    const interval = setInterval(() => {
      const p = playersRef.current[username];
      if (!p) return;

      const { floorHeight, tileType } = getStandableFloorState(
        p.x,
        p.y,
        p.z,
        14,
      );

      // 1. Check Environmental Deaths (Lava hazards or victory pads)
      if (p.z <= floorHeight + 2) {
        if (isHazardTile(tileType)) {
          // Red Hot Lava or Sky Lava
          if (!cheatState.godModeEnabled) {
            const spawn = getSpawnParams();
            p.x = spawn.x;
            p.y = spawn.y;
            p.z = spawn.z;
            p.dz = 0;
            p.inputDx = 0;
            p.inputDy = 0;
            p.inputJump = false;

            triggerAlert("death");
            if (
              !isPollingRef.current &&
              wsRef.current &&
              wsRef.current.readyState === WebSocket.OPEN
            ) {
              wsRef.current.send(JSON.stringify({ type: "died" }));
            } else {
              pendingActionRef.current = "died";
            }
          }
        } else if (tileType === 6) {
          // Winner platform reach! (Podium)
          const spawn = getSpawnParams();
          p.x = spawn.x;
          p.y = spawn.y;
          p.z = spawn.z;
          p.dz = 0;
          p.inputDx = 0;
          p.inputDy = 0;
          p.inputJump = false;

          triggerAlert("win");
          if (
            !isPollingRef.current &&
            wsRef.current &&
            wsRef.current.readyState === WebSocket.OPEN
          ) {
            wsRef.current.send(JSON.stringify({ type: "win" }));
          } else {
            pendingActionRef.current = "win";
          }
        }
      }

      // 2. Falling down into infinite cosmic void
      if (p.z < -130) {
        if (!cheatState.godModeEnabled) {
          const spawn = getSpawnParams();
          p.x = spawn.x;
          p.y = spawn.y;
          p.z = spawn.z;
          p.dz = 0;
          p.inputDx = 0;
          p.inputDy = 0;
          p.inputJump = false;

          triggerAlert("death");
          if (
            !isPollingRef.current &&
            wsRef.current &&
            wsRef.current.readyState === WebSocket.OPEN
          ) {
            wsRef.current.send(JSON.stringify({ type: "died" }));
          } else {
            pendingActionRef.current = "died";
          }
        }
      }

      // 3. Gemstones overlap checking
      activeOrbsRef.current.forEach((orb) => {
        if (!collectedOrbsRef.current[orb.id]) {
          const dx = p.x - orb.x;
          const dy = p.y - orb.y;
          const dz = p.z - orb.z;
          const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);

          if (dist <= 24) {
            collectedOrbsRef.current[orb.id] = true;
            if (
              !isPollingRef.current &&
              wsRef.current &&
              wsRef.current.readyState === WebSocket.OPEN
            ) {
              wsRef.current.send(
                JSON.stringify({
                  type: "orb_collected",
                  orbId: orb.id,
                  username,
                  score: p.score,
                }),
              );
            } else {
              pendingOrbIdRef.current = orb.id;
            }
          }
        }
      });

      // 4. Periodically broadcast current positions (only when websocket path is perfectly active)
      if (
        !isPollingRef.current &&
        wsRef.current &&
        wsRef.current.readyState === WebSocket.OPEN
      ) {
        wsRef.current.send(
          JSON.stringify({
            type: "pos",
            x: p.x,
            y: p.y,
            z: p.z,
            dx: p.inputDx,
            dy: p.inputDy,
            dz: p.dz,
            score: p.score,
          }),
        );
      }
    }, 40);

    return () => clearInterval(interval);
  }, [loading, username, triggerAlert]);

  // Command to accept movement changes
  const sendInput = useCallback(
    (dx: number, dy: number, jump: boolean) => {
      const userState = playersRef.current[username];
      if (userState) {
        userState.inputDx = dx;
        userState.inputDy = dy;
        userState.inputJump = jump;
      }
    },
    [username],
  );

  // Dispatch live chat messages
  const sendChatMessage = useCallback(
    (text: string) => {
      const trimmed = text.trim().substring(0, 80);
      if (!trimmed) return;

      if (
        !isPollingRef.current &&
        wsRef.current &&
        wsRef.current.readyState === WebSocket.OPEN
      ) {
        wsRef.current.send(
          JSON.stringify({
            type: "chat",
            username,
            text: trimmed,
          }),
        );
      } else {
        pendingChatRef.current = trimmed;
      }
    },
    [username],
  );

  const reconnect = useCallback(() => {
    connect();
  }, [connect]);

  return {
    players,
    orbs,
    loading,
    disconnected,
    alerts,
    chats,
    banInfo,
    sendInput,
    sendChatMessage,
    reconnect,
    updateLocalPlayerPosition,
  };
}
