import dgram from "node:dgram";
import { HUB_DISCOVERY_PORT, type HubDiscoveredRoom } from "./hub-types";

interface DiscoveryPacket {
  app: string;
  v: number;
  roomName: string;
  hostName: string;
  port: number;
}

const ANNOUNCE_INTERVAL_MS = 3_000;
const PRUNE_INTERVAL_MS = 4_000;
const STALE_ROOM_MS = 12_000;

export class HubDiscovery {
  private announceSocket: dgram.Socket | null = null;
  private scanSocket: dgram.Socket | null = null;
  private announceTimer: NodeJS.Timeout | null = null;
  private pruneTimer: NodeJS.Timeout | null = null;
  private rooms = new Map<string, HubDiscoveredRoom>();
  private localPort: number | null = null;
  private localIps = new Set<string>();
  private onChange: ((rooms: HubDiscoveredRoom[]) => void) | null = null;

  startAnnouncing(info: { roomName: string; hostName: string; port: number; localIps?: string[] }): void {
    this.stopAnnouncing();
    this.localPort = info.port;
    this.localIps = new Set(info.localIps ?? []);

    try {
      const socket = dgram.createSocket({ type: "udp4", reuseAddr: true });
      socket.on("error", () => {
        // Ignore restricted Wi-Fi / firewall broadcast errors quietly.
      });
      socket.bind(0, () => {
        try {
          socket.setBroadcast(true);
        } catch {
          return;
        }
        const sendPacket = () => {
          if (!this.announceSocket) return;
          // Broadcast never includes the room key.
          const payload: DiscoveryPacket = {
            app: "orchestrator-hub",
            v: 1,
            roomName: info.roomName.slice(0, 64),
            hostName: info.hostName.slice(0, 64),
            port: info.port
          };
          const buf = Buffer.from(JSON.stringify(payload), "utf8");
          try {
            socket.send(buf, 0, buf.length, HUB_DISCOVERY_PORT, "255.255.255.255");
          } catch {
            // Ignore transient broadcast failures.
          }
        };
        sendPacket();
        this.announceTimer = setInterval(sendPacket, ANNOUNCE_INTERVAL_MS);
        this.announceTimer.unref?.();
      });
      this.announceSocket = socket;
    } catch {
      this.announceSocket = null;
    }
  }

  stopAnnouncing(): void {
    if (this.announceTimer) {
      clearInterval(this.announceTimer);
      this.announceTimer = null;
    }
    this.localPort = null;
    this.localIps.clear();
    if (this.announceSocket) {
      try { this.announceSocket.close(); } catch { /* ignore */ }
      this.announceSocket = null;
    }
  }

  startScanning(onChange: (rooms: HubDiscoveredRoom[]) => void, selfIps: string[] = []): void {
    this.stopScanning();
    this.onChange = onChange;
    const selfIpSet = new Set(selfIps);

    try {
      const socket = dgram.createSocket({ type: "udp4", reuseAddr: true });
      socket.on("error", () => {
        // Ignore bind/permission issues on locked-down networks.
      });
      socket.on("message", (msg, rinfo) => {
        if (msg.length > 512) return;
        let parsed: Partial<DiscoveryPacket>;
        try {
          parsed = JSON.parse(msg.toString("utf8")) as Partial<DiscoveryPacket>;
        } catch {
          return;
        }
        if (
          parsed.app !== "orchestrator-hub" ||
          typeof parsed.v !== "number" ||
          typeof parsed.roomName !== "string" ||
          typeof parsed.hostName !== "string" ||
          typeof parsed.port !== "number" ||
          parsed.port < 1 ||
          parsed.port > 65535
        ) {
          return;
        }

        const isSelf =
          this.localPort === parsed.port &&
          (this.localIps.has(rinfo.address) || selfIpSet.has(rinfo.address) || rinfo.address === "127.0.0.1");
        if (isSelf) return;

        const key = `${rinfo.address}:${parsed.port}`;
        const prev = this.rooms.get(key);
        const nowIso = new Date().toISOString();
        const nextRoom: HubDiscoveredRoom = {
          roomName: parsed.roomName.trim().slice(0, 64) || "Room",
          hostName: parsed.hostName.trim().slice(0, 64) || rinfo.address,
          ip: rinfo.address,
          port: Math.round(parsed.port),
          version: parsed.v,
          lastSeenAt: nowIso
        };
        this.rooms.set(key, nextRoom);
        if (!prev || prev.roomName !== nextRoom.roomName || prev.hostName !== nextRoom.hostName) {
          this.emit();
        }
      });

      socket.bind(HUB_DISCOVERY_PORT);
      this.scanSocket = socket;

      this.pruneTimer = setInterval(() => {
        const cutoff = Date.now() - STALE_ROOM_MS;
        let changed = false;
        for (const [key, room] of this.rooms.entries()) {
          if (new Date(room.lastSeenAt).getTime() < cutoff) {
            this.rooms.delete(key);
            changed = true;
          }
        }
        if (changed) this.emit();
      }, PRUNE_INTERVAL_MS);
      this.pruneTimer.unref?.();
    } catch {
      this.scanSocket = null;
    }
  }

  stopScanning(): void {
    if (this.pruneTimer) {
      clearInterval(this.pruneTimer);
      this.pruneTimer = null;
    }
    if (this.scanSocket) {
      try { this.scanSocket.close(); } catch { /* ignore */ }
      this.scanSocket = null;
    }
    this.rooms.clear();
    this.onChange = null;
  }

  getDiscoveredRooms(): HubDiscoveredRoom[] {
    return [...this.rooms.values()].sort((a, b) => a.roomName.localeCompare(b.roomName));
  }

  stopAll(): void {
    this.stopAnnouncing();
    this.stopScanning();
  }

  private emit(): void {
    this.onChange?.(this.getDiscoveredRooms());
  }
}
