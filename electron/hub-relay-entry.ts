import os from "node:os";
import { formatInviteCode, generateRoomKey, normalizeRoomKey } from "./core/hub-crypto";
import { HubDiscovery } from "./core/hub-discovery";
import { detectLanIpv4Addresses } from "./core/hub-network";
import { HubServer } from "./core/hub-server";
import { HUB_DEFAULT_PORT } from "./core/hub-types";

function parseFlag(args: string[], flag: string): string | undefined {
  const idx = args.indexOf(flag);
  if (idx === -1 || idx + 1 >= args.length) return undefined;
  return args[idx + 1];
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (args.includes("--help") || args.includes("-h")) {
    process.stdout.write(
      [
        "Orchestrator Agent Hub headless relay",
        "",
        "Usage:",
        "  node dist-electron/hub-relay.cjs [--port 47821] [--host 0.0.0.0] [--name \"Hackathon\"] [--key XXXX-XXXX-XXXX-XXXX] [--password <pw>] [--no-discovery]"
      ].join("\n") + "\n"
    );
    return;
  }

  const portRaw = Number(parseFlag(args, "--port") ?? String(HUB_DEFAULT_PORT));
  const port = Number.isFinite(portRaw) && portRaw >= 1 && portRaw <= 65535 ? Math.round(portRaw) : HUB_DEFAULT_PORT;
  const host = parseFlag(args, "--host") ?? "0.0.0.0";
  const roomName = parseFlag(args, "--name") ?? "Orchestrator Relay";
  const rawKey = parseFlag(args, "--key");
  const roomKey = rawKey ? normalizeRoomKey(rawKey) : generateRoomKey();
  const password = parseFlag(args, "--password") ?? null;
  const disableDiscovery = args.includes("--no-discovery");

  const server = new HubServer({
    roomName,
    roomKey,
    password,
    host,
    port,
    allowFallbackPort: false
  });
  const boundPort = await server.start();
  const localIps = detectLanIpv4Addresses();
  const discovery = new HubDiscovery();

  if (!disableDiscovery) {
    discovery.startAnnouncing({
      roomName,
      hostName: os.hostname() || "Relay",
      port: boundPort,
      localIps
    });
  }

  process.stdout.write(`Agent Hub relay listening on ${host}:${boundPort}\n`);
  process.stdout.write(`Room: ${roomName}\n`);
  process.stdout.write(`Key:  ${roomKey}\n`);
  if (localIps.length > 0) {
    process.stdout.write("\nInvite codes:\n");
    for (const ip of localIps) {
      process.stdout.write(`  ${formatInviteCode(ip, boundPort, roomKey)}\n`);
    }
  } else {
    process.stdout.write(`\nInvite: ${formatInviteCode("127.0.0.1", boundPort, roomKey)}\n`);
  }

  const shutdown = async () => {
    discovery.stopAll();
    await server.stop();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());
}

void main().catch((err) => {
  process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
