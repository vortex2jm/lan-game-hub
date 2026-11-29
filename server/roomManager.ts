import { BRANDING } from '../shared/branding.ts';
import {
  GameId,
  RoomStateDTO,
  ImpostorDurationMinutes,
  TeamColor,
  TurnLogEntry,
} from '../shared/types.ts';
import {
  GridEngine,
  createInitialGridState,
} from './engines/gridEngine.ts';
import { ImpostorEngine } from './engines/impostorEngine.ts';
import { InternalPlayer, InternalRoom } from './roomTypes.ts';

export type { InternalPlayer, InternalRoom } from './roomTypes.ts';

/** Time a dropped player keeps their place and roles before being skipped. */
export const DISCONNECT_GRACE_MS = 120_000;
/** Time after which a dropped player is removed from the room for good. */
export const DISCONNECT_REMOVE_MS = 5 * 60_000;

export interface RoomNotice {
  room: InternalRoom;
  message: string;
}

export class RoomManager {
  private rooms: Map<string, InternalRoom> = new Map();
  private socketToRoom: Map<string, { roomCode: string; playerId: string }> = new Map();
  private lanUrl: string = '';

  private gridEngine = new GridEngine();
  private impostorEngine = new ImpostorEngine();

  public setLanUrl(url: string): void {
    this.lanUrl = url;
  }

  private generateRoomCode(): string {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let code = '';
    do {
      code = '';
      for (let i = 0; i < 4; i++) {
        code += chars.charAt(Math.floor(Math.random() * chars.length));
      }
    } while (this.rooms.has(code));
    return code;
  }

  private addLog(
    room: InternalRoom,
    type: TurnLogEntry['type'],
    message: string,
    team?: TeamColor
  ): void {
    room.eventLog.unshift({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      timestamp: Date.now(),
      type,
      team,
      message,
    });
    if (room.eventLog.length > 40) {
      room.eventLog.length = 40;
    }
  }

  public getRoom(roomCode: string): InternalRoom | undefined {
    return this.rooms.get(roomCode.toUpperCase());
  }

  public createRoom(
    socketId: string,
    playerId: string,
    nickname: string
  ): { ok: boolean; room?: InternalRoom; error?: string } {
    const cleanNick = nickname.trim().slice(0, 20);
    if (!cleanNick) {
      return { ok: false, error: 'Informe um nickname válido.' };
    }

    const roomCode = this.generateRoomCode();
    const initialPlayer: InternalPlayer = {
      playerId,
      socketId,
      nickname: cleanNick,
      team: 'blue',
      connected: true,
      disconnectedAt: null,
      absent: false,
    };

    const room: InternalRoom = {
      roomCode,
      hostId: playerId,
      currentGame: 'grid',
      phase: 'LOBBY',
      matchNumber: 0,
      players: new Map([[playerId, initialPlayer]]),
      impostorConfig: {
        durationMinutes: 5,
      },
      lastImpostorLocation: null,
      grid: createInitialGridState(playerId),
      impostor: null,
      eventLog: [],
      createdAt: Date.now(),
    };

    this.rooms.set(roomCode, room);
    this.socketToRoom.set(socketId, { roomCode, playerId });
    this.addLog(room, 'SYSTEM', `Sala ${roomCode} criada por ${cleanNick}.`);

    return { ok: true, room };
  }

  public joinRoom(
    socketId: string,
    playerId: string,
    nickname: string,
    rawRoomCode: string
  ): { ok: boolean; room?: InternalRoom; error?: string } {
    const roomCode = rawRoomCode.trim().toUpperCase();
    const cleanNick = nickname.trim().slice(0, 20);

    if (!cleanNick) {
      return { ok: false, error: 'Informe um nickname válido.' };
    }

    const room = this.rooms.get(roomCode);
    if (!room) {
      return { ok: false, error: `Sala "${roomCode}" não encontrada.` };
    }

    const existing = room.players.get(playerId);
    if (existing) {
      // Reconnect keeping queue position, team and role
      if (existing.socketId && existing.socketId !== socketId) {
        this.socketToRoom.delete(existing.socketId);
      }
      existing.socketId = socketId;
      existing.nickname = cleanNick || existing.nickname;
      existing.connected = true;
      existing.disconnectedAt = null;
      existing.absent = false;
      this.socketToRoom.set(socketId, { roomCode, playerId });
      return { ok: true, room };
    }

    const assignedTeam = this.gridEngine.chooseSmallestTeam(room);
    const newPlayer: InternalPlayer = {
      playerId,
      socketId,
      nickname: cleanNick,
      team: assignedTeam,
      connected: true,
      disconnectedAt: null,
      absent: false,
    };

    room.players.set(playerId, newPlayer);
    room.grid.queues[assignedTeam].push(playerId);
    this.gridEngine.syncQueues(room);

    this.socketToRoom.set(socketId, { roomCode, playerId });
    this.addLog(
      room,
      'SYSTEM',
      `${cleanNick} entrou na sala (${assignedTeam === 'blue' ? 'Esquadrão Azul' : 'Esquadrão Vermelho'}).`,
      assignedTeam
    );

    return { ok: true, room };
  }

  public handleDisconnect(socketId: string): InternalRoom | null {
    const mapping = this.socketToRoom.get(socketId);
    if (!mapping) return null;

    this.socketToRoom.delete(socketId);
    const room = this.rooms.get(mapping.roomCode);
    if (!room) return null;

    const player = room.players.get(mapping.playerId);
    if (player && player.socketId === socketId) {
      player.connected = false;
      player.socketId = null;
      player.disconnectedAt = Date.now();
    }

    if (room.currentGame === 'impostor' && room.phase === 'PLAYING') {
      this.impostorEngine.resolveVoteIfComplete(room);
    }

    return room;
  }

  public leaveRoom(
    socketId: string,
    roomCode: string,
    playerId: string
  ): { room: InternalRoom | null; notices: string[] } {
    const room = this.rooms.get(roomCode.toUpperCase());
    if (!room) return { room: null, notices: [] };
    if (!room.players.has(playerId)) return { room, notices: [] };

    this.socketToRoom.delete(socketId);
    const notices = this.removePlayer(room, playerId, 'saiu da sala');
    return { room: this.rooms.has(room.roomCode) ? room : null, notices };
  }

  /** Removes a player for good. Deletes the room when nobody is left. */
  private removePlayer(room: InternalRoom, playerId: string, reason: string): string[] {
    const player = room.players.get(playerId);
    if (!player) return [];
    const notices: string[] = [];

    if (player.socketId) this.socketToRoom.delete(player.socketId);
    const gridNotice = this.gridEngine.removePlayer(room, playerId);
    if (gridNotice) notices.push(gridNotice);
    room.players.delete(playerId);

    if (room.players.size === 0) {
      this.rooms.delete(room.roomCode);
      return notices;
    }

    if (room.hostId === playerId) {
      const hostNotice = this.reassignHost(room);
      if (hostNotice) notices.push(hostNotice);
    }

    if (room.currentGame === 'impostor' && room.phase === 'PLAYING') {
      if (room.impostor?.impostorId === playerId) {
        const n = this.impostorEngine.handlePlayerAbsent(room, playerId);
        if (n) notices.push(n);
      } else {
        this.impostorEngine.resolveVoteIfComplete(room);
      }
    }

    this.addLog(room, 'SYSTEM', `${player.nickname} ${reason}.`);
    return notices;
  }

  /** Hands the host role to the first player still around, if any. */
  private reassignHost(room: InternalRoom): string | null {
    const candidates = Array.from(room.players.values()).filter(
      (p) => p.playerId !== room.hostId
    );
    const next = candidates.find((p) => p.connected) ?? candidates.find((p) => !p.absent);
    if (!next) return null;
    room.hostId = next.playerId;
    const message = `${next.nickname} agora é o Host da sala.`;
    this.addLog(room, 'SYSTEM', message);
    return message;
  }

  /**
   * Applies the disconnect policy: after the grace period a dropped player is
   * skipped (and loses the host role); after the removal period they leave the
   * room. A room with nobody left is deleted.
   */
  public sweepDisconnected(now: number = Date.now()): { changed: InternalRoom[]; notices: RoomNotice[] } {
    const changed = new Set<InternalRoom>();
    const notices: RoomNotice[] = [];

    for (const room of Array.from(this.rooms.values())) {
      for (const player of Array.from(room.players.values())) {
        if (player.connected || player.disconnectedAt === null) continue;
        const elapsed = now - player.disconnectedAt;

        if (elapsed >= DISCONNECT_REMOVE_MS) {
          const msgs = this.removePlayer(room, player.playerId, 'foi removido por inatividade');
          msgs.forEach((message) => notices.push({ room, message }));
          changed.add(room);
          continue;
        }

        if (!player.absent && elapsed >= DISCONNECT_GRACE_MS) {
          player.absent = true;
          changed.add(room);
          if (room.hostId === player.playerId) {
            const n = this.reassignHost(room);
            if (n) notices.push({ room, message: n });
          }
          const n =
            this.gridEngine.handlePlayerAbsent(room, player.playerId) ??
            this.impostorEngine.handlePlayerAbsent(room, player.playerId);
          if (n) notices.push({ room, message: n });
        }
      }
    }

    return {
      changed: Array.from(changed).filter((r) => this.rooms.has(r.roomCode)),
      notices: notices.filter((n) => this.rooms.has(n.room.roomCode)),
    };
  }

  /** Host ends the current match with no winner and takes everyone to the lobby. */
  public endMatch(
    roomCode: string,
    playerId: string
  ): { ok: boolean; room?: InternalRoom; error?: string; notice?: string } {
    const room = this.getRoom(roomCode);
    if (!room) return { ok: false, error: 'Sala não encontrada.' };
    if (room.hostId !== playerId) {
      return { ok: false, error: 'Apenas o Host pode encerrar a partida.' };
    }
    if (room.phase !== 'PLAYING') {
      return { ok: false, error: 'Não há partida em andamento.' };
    }

    const location = room.currentGame === 'impostor' ? room.impostor?.secretLocation : null;
    room.phase = 'LOBBY';
    room.impostor = null;
    this.gridEngine.resetForLobby(room);
    const notice = location
      ? `O Host encerrou a partida. O local era "${location}".`
      : 'O Host encerrou a partida.';
    this.addLog(room, 'SYSTEM', notice);
    return { ok: true, room, notice };
  }

  public selectGame(
    roomCode: string,
    playerId: string,
    game: GameId
  ): { ok: boolean; room?: InternalRoom; error?: string } {
    const room = this.getRoom(roomCode);
    if (!room) return { ok: false, error: 'Sala não encontrada.' };
    if (room.hostId !== playerId) {
      return { ok: false, error: 'Apenas o Host pode escolher o jogo.' };
    }
    if (room.phase !== 'LOBBY') {
      return { ok: false, error: 'Volte ao Lobby para trocar de jogo.' };
    }
    if (game !== 'grid' && game !== 'impostor') {
      return { ok: false, error: 'Jogo inválido.' };
    }

    room.currentGame = game;
    this.addLog(
      room,
      'SYSTEM',
      `Host selecionou o jogo: ${BRANDING.games[game].title}.`
    );

    return { ok: true, room };
  }

  public configureImpostor(
    roomCode: string,
    playerId: string,
    durationMinutes: ImpostorDurationMinutes
  ): { ok: boolean; room?: InternalRoom; error?: string } {
    const room = this.getRoom(roomCode);
    if (!room) return { ok: false, error: 'Sala não encontrada.' };
    if (room.hostId !== playerId) {
      return { ok: false, error: 'Apenas o Host pode alterar a duração da rodada.' };
    }
    if (room.phase !== 'LOBBY') {
      return { ok: false, error: 'Só é possível alterar a duração no Lobby.' };
    }
    if (durationMinutes !== 5 && durationMinutes !== 7 && durationMinutes !== 8) {
      return { ok: false, error: 'Duração inválida. Escolha 5, 7 ou 8 minutos.' };
    }

    room.impostorConfig.durationMinutes = durationMinutes;
    return { ok: true, room };
  }

  public switchTeam(
    roomCode: string,
    playerId: string
  ): { ok: boolean; room?: InternalRoom; error?: string } {
    const room = this.getRoom(roomCode);
    if (!room) return { ok: false, error: 'Sala não encontrada.' };
    return this.gridEngine.switchTeam(room, playerId);
  }

  public shuffleTeams(
    roomCode: string,
    playerId: string
  ): { ok: boolean; room?: InternalRoom; error?: string } {
    const room = this.getRoom(roomCode);
    if (!room) return { ok: false, error: 'Sala não encontrada.' };
    return this.gridEngine.shuffleTeams(room, playerId);
  }

  public startGame(
    roomCode: string,
    playerId: string
  ): { ok: boolean; room?: InternalRoom; error?: string } {
    const room = this.getRoom(roomCode);
    if (!room) return { ok: false, error: 'Sala não encontrada.' };

    if (room.currentGame === 'impostor') {
      return this.impostorEngine.startMatch(room, playerId);
    }
    return this.gridEngine.startGame(room, playerId);
  }

  public nextMatch(
    roomCode: string,
    playerId: string
  ): { ok: boolean; room?: InternalRoom; error?: string } {
    const room = this.getRoom(roomCode);
    if (!room) return { ok: false, error: 'Sala não encontrada.' };

    if (room.currentGame === 'impostor') {
      return this.impostorEngine.startMatch(room, playerId);
    }
    return this.gridEngine.nextMatchRotateCaptains(room, playerId);
  }

  public backToLobby(
    roomCode: string,
    playerId: string
  ): { ok: boolean; room?: InternalRoom; error?: string } {
    const room = this.getRoom(roomCode);
    if (!room) return { ok: false, error: 'Sala não encontrada.' };
    if (room.hostId !== playerId) {
      return { ok: false, error: 'Apenas o Host pode voltar ao Lobby.' };
    }

    room.phase = 'LOBBY';
    room.impostor = null;
    this.gridEngine.resetForLobby(room);
    this.addLog(room, 'SYSTEM', 'O Host retornou a sala para o Hub Lobby.');

    return { ok: true, room };
  }

  // Grade Tática actions
  public sendClue(roomCode: string, playerId: string, word: string, number: number) {
    const room = this.getRoom(roomCode);
    if (!room) return { ok: false, error: 'Sala não encontrada.' };
    return this.gridEngine.sendClue(room, playerId, word, number);
  }

  public pointCard(roomCode: string, playerId: string, cardIndex: number | null) {
    const room = this.getRoom(roomCode);
    if (!room) return { ok: false, error: 'Sala não encontrada.' };
    return this.gridEngine.pointCard(room, playerId, cardIndex);
  }

  public revealCard(roomCode: string, playerId: string, cardIndex: number) {
    const room = this.getRoom(roomCode);
    if (!room) return { ok: false, error: 'Sala não encontrada.' };
    return this.gridEngine.revealCard(room, playerId, cardIndex);
  }

  public passTurn(roomCode: string, playerId: string) {
    const room = this.getRoom(roomCode);
    if (!room) return { ok: false, error: 'Sala não encontrada.' };
    return this.gridEngine.passTurn(room, playerId);
  }

  // Impostor actions
  public callImpostorVote(roomCode: string, playerId: string) {
    const room = this.getRoom(roomCode);
    if (!room) return { ok: false, error: 'Sala não encontrada.' };
    return this.impostorEngine.callVote(room, playerId);
  }

  public castImpostorVote(roomCode: string, playerId: string, suspectId: string) {
    const room = this.getRoom(roomCode);
    if (!room) return { ok: false, error: 'Sala não encontrada.' };
    return this.impostorEngine.castVote(room, playerId, suspectId);
  }

  public impostorRiskLocation(roomCode: string, playerId: string) {
    const room = this.getRoom(roomCode);
    if (!room) return { ok: false, error: 'Sala não encontrada.' };
    return this.impostorEngine.impostorRiskLocation(room, playerId);
  }

  public impostorGuessLocation(
    roomCode: string,
    playerId: string,
    guessedLocation: string
  ) {
    const room = this.getRoom(roomCode);
    if (!room) return { ok: false, error: 'Sala não encontrada.' };
    return this.impostorEngine.impostorGuessLocation(room, playerId, guessedLocation);
  }

  public tickTimers(): InternalRoom[] {
    const changedRooms: InternalRoom[] = [];
    const now = Date.now();
    for (const room of this.rooms.values()) {
      if (this.impostorEngine.tickRoomTimer(room, now)) {
        changedRooms.push(room);
      }
    }
    return changedRooms;
  }

  public buildStateForPlayer(room: InternalRoom, targetPlayerId: string): RoomStateDTO {
    const gridFields = this.gridEngine.buildDTOFields(room, targetPlayerId);
    const impostorDTO = this.impostorEngine.buildDTO(room, targetPlayerId);

    return {
      roomCode: room.roomCode,
      hostId: room.hostId,
      currentGame: room.currentGame,
      phase: room.phase,
      matchNumber: room.matchNumber,
      ...gridFields,
      impostorConfig: { ...room.impostorConfig },
      ...(impostorDTO ? { impostor: impostorDTO } : {}),
      lanUrl: this.lanUrl || undefined,
    };
  }
}
