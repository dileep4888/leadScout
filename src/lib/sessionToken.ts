// Holds the server-issued Railway Bearer session token strictly in memory (never web storage).
let memoryRailwayToken: string | null = null;

export function getRailwayToken(): string | null {
  return memoryRailwayToken;
}

export function setRailwayToken(token: string | null): void {
  memoryRailwayToken = token ? token.trim() : null;
}
