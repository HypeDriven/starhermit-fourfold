// StarHermit owns queue tickets, invitations, and the move socket. The
// rendering client only acts on authenticated snapshots from the game script.
import { connectGame, friends, gameInfo, leaderboards, matchmaking, player, sessions, type Friend, type GameSocket, type GameStats, type LeaderboardEntry, type Session, type SessionInvite } from "starhermit:platform";
import type { JsonValue } from "starhermit:engine";
import type { State } from "./classic.ts";

export interface MatchProfile {
  id: string;
  name: string;
  elo: number;
  wins: number;
  losses: number;
  draws: number;
}
export interface View {
  board: State;
  players: MatchProfile[];
  deadline: number;
}

export const lobby = {
  searching: false,
  busy: false,
  notice: "",
  games: [] as Session[],
  incoming: [] as SessionInvite[],
  outgoing: [] as SessionInvite[],
  contacts: [] as Friend[],
  ranking: [] as LeaderboardEntry[],
  record: null as GameStats | null,
};
let generation = 0;
let timer: ReturnType<typeof setTimeout> | null = null;
let openMatch: ((id: string) => void) | null = null;
let lastProfile: MatchProfile | null = null;

export function closeLobby(cancelSearch = false): void {
  generation++;
  openMatch = null;
  if (timer != null) clearTimeout(timer);
  timer = null;
  lobby.searching = false;
  lobby.busy = false;
  if (cancelSearch) void matchmaking.cancel().catch(() => {});
}
export function enterLobby(open: (id: string) => void): void {
  closeLobby();
  openMatch = open;
  lobby.notice = "";
  lobby.games = [];
  lobby.incoming = [];
  lobby.outgoing = [];
  lobby.contacts = [];
  lobby.ranking = [];
  lobby.record = null;
  publicProfile.entry = null;
  if (!player()) return;
  const token = generation;
  void friends.list().then((list) => {
    if (generation === token) lobby.contacts = list;
  }, () => {});
  void refresh(token);
  void gameInfo().then(async (info) => {
    if (token !== generation) return;
    const recent = lastProfile?.id === player()?.userId ? lastProfile : null;
    lobby.record = recent ? { ...recent, ...info.me } : info.me;
    if (!info.leaderboardId) return;
    const { items } = await leaderboards.entries(info.leaderboardId, { pageSize: 20 });
    if (token === generation) lobby.ranking = items;
  }).catch(() => {});
}
async function refresh(token: number): Promise<void> {
  if (token !== generation) return;
  const [games, invites, ticket] = await Promise.allSettled([sessions.list(), sessions.invites(), matchmaking.ticket()]);
  if (token !== generation) return;
  if (games.status === "fulfilled") lobby.games = games.value.filter((game) => game.status === "active" && game.players.length === 2);
  if (invites.status === "fulfilled") {
    lobby.incoming = invites.value.incoming.filter((invite) => invite.status.toLowerCase() === "pending");
    lobby.outgoing = invites.value.outgoing.filter((invite) => invite.status.toLowerCase() === "pending");
  }
  if (ticket.status === "fulfilled" && !lobby.busy) {
    if (lobby.searching && ticket.value?.status === "matched" && ticket.value.sessionId) {
      lobby.searching = false;
      openMatch?.(ticket.value.sessionId);
      return;
    }
    lobby.searching = ticket.value?.status === "queued";
  }
  timer = setTimeout(() => { void refresh(token); }, 2000);
}

async function action(run: () => Promise<void>): Promise<void> {
  if (lobby.busy || !openMatch) return;
  const token = generation;
  lobby.busy = true;
  lobby.notice = "";
  try { await run(); }
  catch { if (token === generation) lobby.notice = "Online play could not complete that action. Try again."; }
  finally { if (token === generation) lobby.busy = false; }
}

export function queue(): void {
  const token = generation;
  void action(async () => {
    const ticket = await matchmaking.enqueue(["classic"]);
    if (token !== generation) return;
    lobby.searching = ticket.status === "queued";
    if (ticket.status === "matched" && ticket.sessionId) openMatch?.(ticket.sessionId);
  });
}
export function cancel(): void {
  const token = generation;
  void action(async () => {
    await matchmaking.cancel();
    if (token === generation) lobby.searching = false;
  });
}
export function sendInvite(id: string): void {
  const token = generation;
  void action(async () => {
    const invite = await sessions.invite(id);
    if (token === generation) {
      lobby.outgoing = [...lobby.outgoing.filter((item) => item.to !== id), invite];
      lobby.notice = "Invite sent";
    }
  });
}
export function acceptInvite(id: string): void {
  const token = generation;
  void action(async () => {
    const sessionId = await sessions.acceptInvite(id);
    if (token === generation) openMatch?.(sessionId);
  });
}
export function declineInvite(id: string): void {
  const token = generation;
  void action(async () => {
    await sessions.declineInvite(id);
    if (token === generation) lobby.incoming = lobby.incoming.filter((invite) => invite.inviteId !== id);
  });
}

export const link = { connected: false, view: null as View | null, sessionId: null as string | null };
let socket: GameSocket | null = null;
let response: ReturnType<typeof setTimeout> | null = null;

function clearResponse(): void {
  if (response != null) clearTimeout(response);
  response = null;
}
export function closeLink(): void {
  const old = socket;
  socket = null;
  old?.close();
  clearResponse();
  link.sessionId = null;
  link.view = null;
  link.connected = false;
}
export function connect(id: string, receive: (view: View, seat: number) => void, fail: (exited: boolean) => void): void {
  closeLink();
  link.sessionId = id;
  const client = connectGame(id);
  socket = client;
  client.on("open", () => {
    if (socket === client) client.sendCommand({ type: "sync" });
  });
  client.on("disconnected", () => {
    if (socket === client) { link.connected = false; clearResponse(); }
  });
  const stopped = (): void => {
    if (socket !== client || link.view?.board.terminal) return;
    link.connected = false;
    clearResponse();
    fail(true);
  };
  client.on("stopped", stopped);
  client.on("abandoned", stopped);
  client.on("error", () => {
    if (socket !== client) return;
    clearResponse();
    fail(false);
  });
  client.on("game", (data: JsonValue) => {
    if (socket !== client || !data || typeof data !== "object" || Array.isArray(data) || data.type !== "fourfold") return;
    const view = data as unknown as View;
    const me = player()?.userId;
    if (!me || !Array.isArray(view.players) || !view.board || !Array.isArray(view.board.grid) || view.board.grid.length !== 42) return;
    const seat = view.players.findIndex(({ id: userId }) => userId === me) + 1;
    if (!seat || (link.view && link.view.board.turn > view.board.turn)) return;
    clearResponse();
    link.connected = true;
    link.view = view;
    lastProfile = view.players[seat - 1] ?? null;
    receive(view, seat);
  });
}
export function command(type: "drop" | "resign", col?: number): boolean {
  const view = link.view;
  const client = socket;
  if (!client || !link.connected || response != null || !view || view.board.terminal) return false;
  if (!client.sendCommand(type === "drop" ? { type, turn: view.board.turn, col: col! } : { type })) return false;
  response = setTimeout(() => {
    response = null;
    if (socket === client) client.sendCommand({ type: "sync" });
  }, 2200);
  return true;
}


// Public counts live on the game's server-written stats boards. An active
// match already has those counts in its authenticated public snapshot.
export const publicProfile = {
  entry: null as LeaderboardEntry | null,
  games: null as number | null,
  wins: null as number | null,
};
export async function showProfile(entry: LeaderboardEntry): Promise<void> {
  publicProfile.entry = entry;
  publicProfile.games = null;
  publicProfile.wins = null;
  try {
    const boards = await leaderboards.list();
    for (const [key, property] of [["online-games", "games"], ["online-wins", "wins"]] as const) {
      const board = boards.find((item) => item.key === key);
      if (!board) continue;
      for (let page = 1; publicProfile.entry === entry; page++) {
        const { items, total } = await leaderboards.entries(board.id, { page, pageSize: 100 });
        if (publicProfile.entry !== entry) return;
        const row = items.find((item) => item.userId === entry.userId);
        if (row) { publicProfile[property] = row.score; break; }
        if (page * 100 >= total || items.length === 0) break;
      }
    }
  } catch { /* Keep the player's public rating visible. */ }
}
