import os from "node:os";

const VIRTUAL_IFACE_PATTERN = /^(lo|utun|docker|veth|br-|vmnet|vbox|wsl|vethernet|tun|tap|awdl|llw|anpi)/i;

function scoreIpv4(ip: string): number {
  if (ip.startsWith("192.168.")) return 3;
  if (ip.startsWith("10.")) return 2;
  const match = /^172\.(\d{1,3})\./.exec(ip);
  if (match) {
    const second = Number(match[1]);
    if (second >= 16 && second <= 31) return 1;
  }
  return 0;
}

export function detectLanIpv4Addresses(): string[] {
  const ifaces = os.networkInterfaces();
  const candidates: Array<{ ip: string; score: number }> = [];
  const seen = new Set<string>();

  for (const [name, entries] of Object.entries(ifaces)) {
    if (!entries || VIRTUAL_IFACE_PATTERN.test(name)) continue;
    for (const entry of entries) {
      const isV4 = entry.family === "IPv4" || (entry.family as unknown) === 4;
      if (!isV4 || entry.internal) continue;
      if (entry.address.startsWith("169.254.")) continue;
      if (seen.has(entry.address)) continue;
      seen.add(entry.address);
      candidates.push({ ip: entry.address, score: scoreIpv4(entry.address) });
    }
  }

  candidates.sort((a, b) => b.score - a.score || a.ip.localeCompare(b.ip));
  return candidates.map((c) => c.ip);
}
