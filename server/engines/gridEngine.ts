import { BRANDING } from '../../shared/branding.ts';
import {
  CardRealColor,
  PlayerDTO,
  PlayerRole,
  RoomStateDTO,
  TeamColor,
  TurnLogEntry,
} from '../../shared/types.ts';
import { WORD_DICTIONARY } from '../data/gridWords.ts';
import { GridInternalState, InternalRoom } from '../roomTypes.ts';

function normalizeString(str: string): string {
  return str
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toUpperCase();
}

function shuffleArray<T>(items: readonly T[]): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

export function createInitialGridState(initialPlayerId?: string): GridInternalState {
  return {
    queues: {
      blue: initialPlayerId ? [initialPlayerId] : [],
      red: [],
    },
    captainIndex: { blue: 0, red: 0 },
    spokespersonIndex: { blue: 0, red: 0 },
    currentTurn: 'blue',
    startingTeam: 'blue',
    awaitingClue: true,
    currentClue: null,
    guessesRemaining: 0,
    board: [],
    pointedCardIndex: null,
    previousMatchWords: new Set(),
    winner: null,
    winReason: null,
  };
}

export class GridEngine {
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

  public chooseSmallestTeam(room: InternalRoom): TeamColor {
    return room.grid.queues.blue.length <= room.grid.queues.red.length
      ? 'blue'
      : 'red';
  }

  public syncQueues(room: InternalRoom): void {
    const cn = room.grid;
    cn.queues.blue = cn.queues.blue.filter((id) => {
      const p = room.players.get(id);
      return p && p.team === 'blue';
    });
    cn.queues.red = cn.queues.red.filter((id) => {
      const p = room.players.get(id);
      return p && p.team === 'red';
    });

    for (const [id, p] of room.players.entries()) {
      const targetQueue = cn.queues[p.team];
      if (!targetQueue.includes(id)) {
        targetQueue.push(id);
      }
    }

    if (cn.queues.blue.length > 0) {
      cn.captainIndex.blue = cn.captainIndex.blue % cn.queues.blue.length;
    } else {
      cn.captainIndex.blue = 0;
    }

    if (cn.queues.red.length > 0) {
      cn.captainIndex.red = cn.captainIndex.red % cn.queues.red.length;
    } else {
      cn.captainIndex.red = 0;
    }

    const blueAgents = this.getOrderedActiveAgents(room, 'blue');
    cn.spokespersonIndex.blue =
      blueAgents.length > 0 ? cn.spokespersonIndex.blue % blueAgents.length : 0;

    const redAgents = this.getOrderedActiveAgents(room, 'red');
    cn.spokespersonIndex.red =
      redAgents.length > 0 ? cn.spokespersonIndex.red % redAgents.length : 0;
  }

  public getCaptainId(room: InternalRoom, team: TeamColor): string | null {
    const queue = room.grid.queues[team];
    if (queue.length === 0) return null;
    const idx = room.grid.captainIndex[team] % queue.length;
    return queue[idx] ?? null;
  }

  /**
   * Returns the active agents (everyone except the captain), keeping the circular order
   * starting right after the captain in the queue.
   */
  public getOrderedActiveAgents(room: InternalRoom, team: TeamColor): string[] {
    const queue = room.grid.queues[team];
    if (queue.length <= 1) return [];
    const capIdx = room.grid.captainIndex[team] % queue.length;
    const agents: string[] = [];
    for (let offset = 1; offset < queue.length; offset++) {
      agents.push(queue[(capIdx + offset) % queue.length]);
    }
    return agents;
  }

  public getSpokespersonId(room: InternalRoom, team: TeamColor): string | null {
    const agents = this.getOrderedActiveAgents(room, team);
    if (agents.length === 0) return null;
    const idx = room.grid.spokespersonIndex[team] % agents.length;
    return agents[idx] ?? null;
  }

  public getPlayerRole(room: InternalRoom, playerId: string): PlayerRole {
    if (room.phase === 'LOBBY' || room.currentGame !== 'grid') {
      return 'agent';
    }
    const player = room.players.get(playerId);
    if (!player) return 'agent';

    const captainId = this.getCaptainId(room, player.team);
    if (captainId === playerId) return 'captain';

    const spokespersonId = this.getSpokespersonId(room, player.team);
    if (spokespersonId === playerId) return 'spokesperson';

    return 'agent';
  }

  public switchTeam(
    room: InternalRoom,
    playerId: string
  ): { ok: boolean; room?: InternalRoom; error?: string } {
    if (room.phase !== 'LOBBY') {
      return { ok: false, error: 'Só é possível trocar de time no Lobby.' };
    }

    const player = room.players.get(playerId);
    if (!player) return { ok: false, error: 'Jogador não encontrado.' };

    const oldTeam = player.team;
    const newTeam: TeamColor = oldTeam === 'blue' ? 'red' : 'blue';

    room.grid.queues[oldTeam] = room.grid.queues[oldTeam].filter(
      (id) => id !== playerId
    );
    player.team = newTeam;
    room.grid.queues[newTeam].push(playerId);
    this.syncQueues(room);

    return { ok: true, room };
  }

  public shuffleTeams(
    room: InternalRoom,
    playerId: string
  ): { ok: boolean; room?: InternalRoom; error?: string } {
    if (room.hostId !== playerId) {
      return { ok: false, error: 'Apenas o Host pode sortear os times.' };
    }
    if (room.phase !== 'LOBBY') {
      return { ok: false, error: 'Só é possível sortear os times no Lobby.' };
    }

    const allIds = shuffleArray(Array.from(room.players.keys()));
    room.grid.queues.blue = [];
    room.grid.queues.red = [];

    const firstTeam: TeamColor = Math.random() < 0.5 ? 'blue' : 'red';
    const secondTeam: TeamColor = firstTeam === 'blue' ? 'red' : 'blue';

    allIds.forEach((id, idx) => {
      const p = room.players.get(id);
      if (!p) return;
      const team = idx % 2 === 0 ? firstTeam : secondTeam;
      p.team = team;
      room.grid.queues[team].push(id);
    });

    room.grid.captainIndex = { blue: 0, red: 0 };
    room.grid.spokespersonIndex = { blue: 0, red: 0 };
    this.syncQueues(room);
    this.addLog(room, 'SYSTEM', 'Equipes sorteadas e balanceadas pelo Host.');

    return { ok: true, room };
  }

  private generateBoard(room: InternalRoom): void {
    const cn = room.grid;
    const startingTeam: TeamColor = Math.random() < 0.5 ? 'blue' : 'red';
    const otherTeam: TeamColor = startingTeam === 'blue' ? 'red' : 'blue';

    cn.startingTeam = startingTeam;
    cn.currentTurn = startingTeam;
    cn.awaitingClue = true;
    cn.currentClue = null;
    cn.guessesRemaining = 0;
    cn.pointedCardIndex = null;
    cn.winner = null;
    cn.winReason = null;

    // Skip words used in the previous match
    const availableWords = WORD_DICTIONARY.filter(
      (w) => !cn.previousMatchWords.has(w)
    );
    const pool = availableWords.length >= 25 ? availableWords : WORD_DICTIONARY;
    const selectedWords = shuffleArray(pool).slice(0, 25);

    cn.previousMatchWords = new Set(selectedWords);

    // 9 for the starting team, 8 for the other team, 7 neutral and 1 assassin = 25 cards
    const colors: CardRealColor[] = [
      ...Array(9).fill(startingTeam),
      ...Array(8).fill(otherTeam),
      ...Array(7).fill('neutral'),
      'assassin',
    ];
    const shuffledColors = shuffleArray(colors);

    cn.board = selectedWords.map((word, index) => ({
      index,
      word,
      revealed: false,
      realColor: shuffledColors[index],
    }));
  }

  public startGame(
    room: InternalRoom,
    playerId: string
  ): { ok: boolean; room?: InternalRoom; error?: string } {
    if (room.hostId !== playerId) {
      return { ok: false, error: 'Apenas o Host pode iniciar a partida.' };
    }
    if (room.phase === 'PLAYING') {
      return { ok: false, error: 'Já existe uma partida em andamento.' };
    }
    if (this.presentCount(room, 'blue') < 2 || this.presentCount(room, 'red') < 2) {
      return {
        ok: false,
        error: 'São necessários pelo menos 2 jogadores conectados no Time Azul e 2 no Time Vermelho.',
      };
    }

    this.syncQueues(room);

    if (room.matchNumber === 0) {
      room.grid.captainIndex = { blue: 0, red: 0 };
    }
    room.grid.spokespersonIndex = { blue: 0, red: 0 };
    this.skipAbsentRoles(room);
    room.matchNumber += 1;
    room.phase = 'PLAYING';
    room.eventLog = [];

    this.generateBoard(room);

    const blueCaptainName = room.players.get(this.getCaptainId(room, 'blue') ?? '')?.nickname ?? '?';
    const redCaptainName =
      room.players.get(this.getCaptainId(room, 'red') ?? '')?.nickname ?? '?';

    this.addLog(
      room,
      'SYSTEM',
      `Partida #${room.matchNumber} iniciada! Capitães: ${blueCaptainName} (Azul) & ${redCaptainName} (Vermelho).`
    );

    return { ok: true, room };
  }

  public nextMatchRotateCaptains(
    room: InternalRoom,
    playerId: string
  ): { ok: boolean; room?: InternalRoom; error?: string } {
    if (room.hostId !== playerId) {
      return { ok: false, error: 'Apenas o Host pode iniciar a próxima partida.' };
    }
    if (room.phase !== 'FINISHED') {
      return { ok: false, error: 'A partida atual ainda não terminou.' };
    }
    if (this.presentCount(room, 'blue') < 2 || this.presentCount(room, 'red') < 2) {
      return {
        ok: false,
        error: 'Cada time precisa de pelo menos 2 jogadores conectados para continuar.',
      };
    }

    this.syncQueues(room);

    // Rotate captains by +1 and reset the spokesperson to the first agent after the new captain
    room.grid.captainIndex.blue =
      (room.grid.captainIndex.blue + 1) % room.grid.queues.blue.length;
    room.grid.captainIndex.red =
      (room.grid.captainIndex.red + 1) % room.grid.queues.red.length;
    room.grid.spokespersonIndex = { blue: 0, red: 0 };
    this.skipAbsentRoles(room);

    room.matchNumber += 1;
    room.phase = 'PLAYING';
    room.eventLog = [];

    this.generateBoard(room);

    const blueCaptainName = room.players.get(this.getCaptainId(room, 'blue') ?? '')?.nickname ?? '?';
    const redCaptainName =
      room.players.get(this.getCaptainId(room, 'red') ?? '')?.nickname ?? '?';

    this.addLog(
      room,
      'SYSTEM',
      `Partida #${room.matchNumber} — Capitães rotacionados! Azul: ${blueCaptainName} | Vermelho: ${redCaptainName}.`
    );

    return { ok: true, room };
  }

  /**
   * Removes a player from their team queue without shifting the current captain
   * or spokesperson onto someone else. If a team drops below 2 players during a
   * match, the match can no longer be played and the room goes back to the lobby.
   */
  public removePlayer(room: InternalRoom, playerId: string): string | null {
    const player = room.players.get(playerId);
    if (!player) return null;
    const cn = room.grid;
    const team = player.team;
    const queue = cn.queues[team];
    const removedIdx = queue.indexOf(playerId);
    if (removedIdx === -1) return null;

    const captainId = this.getCaptainId(room, team);
    const spokespersonId = this.getSpokespersonId(room, team);

    queue.splice(removedIdx, 1);
    if (queue.length === 0) {
      cn.captainIndex[team] = 0;
      cn.spokespersonIndex[team] = 0;
    } else if (captainId !== playerId) {
      // Keep the same captain
      cn.captainIndex[team] = queue.indexOf(captainId!);
    } else {
      // Captain left: the next player in the queue takes over
      cn.captainIndex[team] = removedIdx % queue.length;
    }

    const agents = this.getOrderedActiveAgents(room, team);
    const keptSpokesperson =
      spokespersonId && spokespersonId !== playerId ? agents.indexOf(spokespersonId) : -1;
    cn.spokespersonIndex[team] = keptSpokesperson >= 0 ? keptSpokesperson : 0;

    return this.endIfTeamTooSmall(room, player.nickname, team, 'saiu');
  }

  private isPresent(room: InternalRoom, playerId: string): boolean {
    const p = room.players.get(playerId);
    return Boolean(p && !p.absent);
  }

  public presentCount(room: InternalRoom, team: TeamColor): number {
    return room.grid.queues[team].filter((id) => this.isPresent(room, id)).length;
  }

  /**
   * Makes sure the captain and spokesperson of each team are players who are
   * still around, moving each role to the next present player in the queue.
   */
  private skipAbsentRoles(room: InternalRoom): void {
    const cn = room.grid;
    for (const team of ['blue', 'red'] as const) {
      const queue = cn.queues[team];
      for (let i = 0; i < queue.length; i++) {
        const captainId = this.getCaptainId(room, team);
        if (!captainId || this.isPresent(room, captainId)) break;
        cn.captainIndex[team] = (cn.captainIndex[team] + 1) % queue.length;
      }
      const agents = this.getOrderedActiveAgents(room, team);
      for (let i = 0; i < agents.length; i++) {
        const spokespersonId = this.getSpokespersonId(room, team);
        if (!spokespersonId || this.isPresent(room, spokespersonId)) break;
        cn.spokespersonIndex[team] = (cn.spokespersonIndex[team] + 1) % agents.length;
      }
    }
  }

  private endIfTeamTooSmall(
    room: InternalRoom,
    nickname: string,
    team: TeamColor,
    verb: string
  ): string | null {
    if (
      room.currentGame !== 'grid' ||
      room.phase !== 'PLAYING' ||
      (this.presentCount(room, 'blue') >= 2 && this.presentCount(room, 'red') >= 2)
    ) {
      return null;
    }
    room.phase = 'LOBBY';
    this.resetForLobby(room);
    const message = `${nickname} ${verb} e o ${BRANDING.teams[team].name} ficou com menos de 2 jogadores. Partida encerrada.`;
    this.addLog(room, 'SYSTEM', message);
    return message;
  }

  /**
   * Called when a disconnected player runs out of grace time. Their roles pass
   * to the next present player; if a team can no longer play, the match ends.
   */
  public handlePlayerAbsent(room: InternalRoom, playerId: string): string | null {
    const player = room.players.get(playerId);
    if (!player || room.currentGame !== 'grid' || room.phase !== 'PLAYING') return null;

    const ended = this.endIfTeamTooSmall(room, player.nickname, player.team, 'caiu');
    if (ended) return ended;

    const team = player.team;
    const wasCaptain = this.getCaptainId(room, team) === playerId;
    const wasSpokesperson = this.getSpokespersonId(room, team) === playerId;
    this.skipAbsentRoles(room);

    if (wasCaptain || wasSpokesperson) {
      const role = wasCaptain ? 'Capitão' : 'Porta-voz';
      const newId = wasCaptain ? this.getCaptainId(room, team) : this.getSpokespersonId(room, team);
      const newName = room.players.get(newId ?? '')?.nickname ?? '?';
      const message = `${player.nickname} caiu. ${newName} é o novo ${role} do ${BRANDING.teams[team].name}.`;
      this.addLog(room, 'SYSTEM', message, team);
      return message;
    }
    return null;
  }

  public resetForLobby(room: InternalRoom): void {
    room.grid.currentClue = null;
    room.grid.pointedCardIndex = null;
    room.grid.winner = null;
    room.grid.winReason = null;
  }

  private advanceTurn(room: InternalRoom): void {
    const cn = room.grid;
    const teamThatJustPlayed = cn.currentTurn;
    const activeAgents = this.getOrderedActiveAgents(room, teamThatJustPlayed);
    if (activeAgents.length > 0) {
      cn.spokespersonIndex[teamThatJustPlayed] =
        (cn.spokespersonIndex[teamThatJustPlayed] + 1) % activeAgents.length;
    }
    this.skipAbsentRoles(room);

    cn.currentTurn = teamThatJustPlayed === 'blue' ? 'red' : 'blue';
    cn.awaitingClue = true;
    cn.currentClue = null;
    cn.guessesRemaining = 0;
    cn.pointedCardIndex = null;
  }

  private countRemainingCards(room: InternalRoom): { blue: number; red: number } {
    let blue = 0;
    let red = 0;
    for (const card of room.grid.board) {
      if (!card.revealed) {
        if (card.realColor === 'blue') blue++;
        if (card.realColor === 'red') red++;
      }
    }
    return { blue, red };
  }

  public sendClue(
    room: InternalRoom,
    playerId: string,
    rawWord: string,
    number: number
  ): { ok: boolean; room?: InternalRoom; error?: string } {
    const cn = room.grid;
    if (room.currentGame !== 'grid' || room.phase !== 'PLAYING' || !cn.awaitingClue) {
      return { ok: false, error: 'Não é o momento de enviar dica.' };
    }

    const expectedCaptainId = this.getCaptainId(room, cn.currentTurn);
    if (playerId !== expectedCaptainId) {
      return { ok: false, error: 'Apenas o Capitão do time da vez pode enviar a dica.' };
    }

    const trimmed = rawWord.trim().toUpperCase();
    if (!trimmed) {
      return { ok: false, error: 'Digite uma palavra para a dica.' };
    }
    if (/\s/.test(trimmed)) {
      return { ok: false, error: 'A dica deve conter apenas UMA única palavra (sem espaços).' };
    }

    const normalizedClue = normalizeString(trimmed);
    const matchesBoardWord = cn.board.some(
      (c) => normalizeString(c.word) === normalizedClue
    );
    if (matchesBoardWord) {
      return {
        ok: false,
        error: 'A dica não pode ser igual a nenhuma carta presente no tabuleiro!',
      };
    }

    const parsedNum = Number(number);
    if (!Number.isInteger(parsedNum) || parsedNum < 1 || parsedNum > 9) {
      return { ok: false, error: 'O número da dica deve ser entre 1 e 9.' };
    }

    const captain = room.players.get(playerId);
    cn.currentClue = {
      word: trimmed,
      number: parsedNum,
      authorNickname: captain?.nickname ?? 'Capitão',
      team: cn.currentTurn,
    };
    cn.awaitingClue = false;
    cn.guessesRemaining = parsedNum;
    cn.pointedCardIndex = null;

    this.addLog(
      room,
      'CLUE',
      `Capitão ${captain?.nickname ?? ''} transmitiu a dica: "${trimmed} — ${parsedNum}"`,
      cn.currentTurn
    );

    return { ok: true, room };
  }

  public pointCard(
    room: InternalRoom,
    playerId: string,
    cardIndex: number | null
  ): { ok: boolean; room?: InternalRoom; error?: string } {
    const cn = room.grid;
    if (room.currentGame !== 'grid' || room.phase !== 'PLAYING' || cn.awaitingClue) {
      return { ok: false, error: 'Aguarde a dica do Capitão antes de selecionar uma carta.' };
    }

    const expectedSpokespersonId = this.getSpokespersonId(room, cn.currentTurn);
    if (playerId !== expectedSpokespersonId) {
      return { ok: false, error: 'Apenas o Porta-voz da vez pode selecionar cartas.' };
    }

    if (cardIndex === null) {
      cn.pointedCardIndex = null;
      return { ok: true, room };
    }

    const card = Number.isInteger(cardIndex) ? cn.board[cardIndex] : undefined;
    if (!card || card.revealed) {
      return { ok: false, error: 'Carta inválida ou já revelada.' };
    }

    cn.pointedCardIndex = cn.pointedCardIndex === cardIndex ? null : cardIndex;
    return { ok: true, room };
  }

  public revealCard(
    room: InternalRoom,
    playerId: string,
    cardIndex: number
  ): { ok: boolean; room?: InternalRoom; error?: string } {
    const cn = room.grid;
    if (room.currentGame !== 'grid' || room.phase !== 'PLAYING' || cn.awaitingClue) {
      return { ok: false, error: 'Não é possível revelar cartas neste momento.' };
    }

    const expectedSpokespersonId = this.getSpokespersonId(room, cn.currentTurn);
    if (playerId !== expectedSpokespersonId) {
      return {
        ok: false,
        error: 'Ação bloqueada: apenas o Porta-voz do turno atual pode confirmar o palpite.',
      };
    }

    const card = Number.isInteger(cardIndex) ? cn.board[cardIndex] : undefined;
    if (!card || card.revealed) {
      return { ok: false, error: 'Esta carta já foi revelada.' };
    }

    const spokesperson = room.players.get(playerId);
    const activeTeam = cn.currentTurn;
    const opposingTeam: TeamColor = activeTeam === 'blue' ? 'red' : 'blue';

    card.revealed = true;
    cn.pointedCardIndex = null;

    const remaining = this.countRemainingCards(room);

    // 1. Assassin card
    if (card.realColor === 'assassin') {
      room.phase = 'FINISHED';
      cn.winner = opposingTeam;
      cn.winReason = 'ASSASSIN';
      this.addLog(
        room,
        'GUESS_ASSASSIN',
        `${spokesperson?.nickname ?? 'Porta-voz'} acionou o ASSASSINO na carta [${card.word}]! Vitória imediata do time ${BRANDING.teams[opposingTeam].shortName}!`,
        activeTeam
      );
      return { ok: true, room };
    }

    // 2. Own team's card
    if (card.realColor === activeTeam) {
      this.addLog(
        room,
        'GUESS_CORRECT',
        `${spokesperson?.nickname ?? 'Porta-voz'} confirmou [${card.word}] — Agente aliado encontrado!`,
        activeTeam
      );

      if (remaining[activeTeam] === 0) {
        room.phase = 'FINISHED';
        cn.winner = activeTeam;
        cn.winReason = 'ALL_CARDS';
        this.addLog(
          room,
          'SYSTEM',
          `Todos os agentes do Esquadrão ${BRANDING.teams[activeTeam].shortName} foram localizados!`,
          activeTeam
        );
        return { ok: true, room };
      }

      cn.guessesRemaining -= 1;
      if (cn.guessesRemaining <= 0) {
        this.addLog(
          room,
          'SYSTEM',
          `Palpites esgotados para o Esquadrão ${BRANDING.teams[activeTeam].shortName}. Passando o turno.`
        );
        this.advanceTurn(room);
      }
      return { ok: true, room };
    }

    // 3. Neutral card
    if (card.realColor === 'neutral') {
      this.addLog(
        room,
        'GUESS_NEUTRAL',
        `${spokesperson?.nickname ?? 'Porta-voz'} investigou [${card.word}] — Civil Inocente. Turno encerrado.`,
        activeTeam
      );
      this.advanceTurn(room);
      return { ok: true, room };
    }

    // 4. Enemy team's card
    if (card.realColor === opposingTeam) {
      this.addLog(
        room,
        'GUESS_ENEMY',
        `${spokesperson?.nickname ?? 'Porta-voz'} revelou [${card.word}] — Agente INIMIGO (${BRANDING.teams[opposingTeam].shortName})!`,
        activeTeam
      );

      if (remaining[opposingTeam] === 0) {
        room.phase = 'FINISHED';
        cn.winner = opposingTeam;
        cn.winReason = 'ENEMY_CARDS';
        this.addLog(
          room,
          'SYSTEM',
          `A última carta do Esquadrão ${BRANDING.teams[opposingTeam].shortName} foi revelada!`,
          opposingTeam
        );
        return { ok: true, room };
      }

      this.advanceTurn(room);
      return { ok: true, room };
    }

    return { ok: true, room };
  }

  public passTurn(
    room: InternalRoom,
    playerId: string
  ): { ok: boolean; room?: InternalRoom; error?: string } {
    const cn = room.grid;
    if (room.currentGame !== 'grid' || room.phase !== 'PLAYING' || cn.awaitingClue) {
      return { ok: false, error: 'Você só pode encerrar o turno durante a fase de palpites.' };
    }

    const expectedSpokespersonId = this.getSpokespersonId(room, cn.currentTurn);
    if (playerId !== expectedSpokespersonId) {
      return { ok: false, error: 'Apenas o Porta-voz atual pode encerrar o turno.' };
    }

    const spokesperson = room.players.get(playerId);
    this.addLog(
      room,
      'TURN_PASSED',
      `${spokesperson?.nickname ?? 'Porta-voz'} encerrou o turno voluntariamente.`,
      cn.currentTurn
    );

    this.advanceTurn(room);
    return { ok: true, room };
  }

  public buildPlayerDTOs(room: InternalRoom): PlayerDTO[] {
    const playerDTOs: PlayerDTO[] = [];
    for (const team of ['blue', 'red'] as const) {
      room.grid.queues[team].forEach((id, idx) => {
        const p = room.players.get(id);
        if (!p) return;
        playerDTOs.push({
          playerId: p.playerId,
          nickname: p.nickname,
          team: p.team,
          connected: p.connected,
          isHost: p.playerId === room.hostId,
          role: this.getPlayerRole(room, p.playerId),
          queuePosition: idx + 1,
        });
      });
    }
    return playerDTOs;
  }

  /**
   * Builds the sanitized (anti-cheat) Grade Tática fields for `targetPlayerId`.
   * Unless the player is a captain or `phase === 'FINISHED'`, unrevealed cards
   * never expose their `realColor` and are sent as `color: 'hidden'`.
   */
  public buildDTOFields(
    room: InternalRoom,
    targetPlayerId: string
  ): Omit<RoomStateDTO, 'roomCode' | 'hostId' | 'currentGame' | 'phase' | 'matchNumber' | 'impostorConfig' | 'impostor' | 'lanUrl'> {
    const cn = room.grid;
    const targetPlayer = room.players.get(targetPlayerId);
    const myTeam: TeamColor = targetPlayer?.team ?? 'blue';
    const myRole: PlayerRole = this.getPlayerRole(room, targetPlayerId);

    const canSeeHiddenColors = myRole === 'captain' || room.phase === 'FINISHED';
    const remaining = this.countRemainingCards(room);
    const playerDTOs = this.buildPlayerDTOs(room);

    const boardDTO = cn.board.map((card) => ({
      index: card.index,
      word: card.word,
      revealed: card.revealed,
      color: card.revealed || canSeeHiddenColors ? card.realColor : ('hidden' as const),
      highlighted: cn.pointedCardIndex === card.index && !card.revealed,
    }));

    return {
      myPlayerId: targetPlayerId,
      myTeam,
      myRole,
      players: playerDTOs,
      queues: {
        blue: [...cn.queues.blue],
        red: [...cn.queues.red],
      },
      captainIndex: { ...cn.captainIndex },
      spokespersonIndex: { ...cn.spokespersonIndex },
      currentCaptainId: {
        blue: room.phase === 'LOBBY' || room.currentGame !== 'grid' ? null : this.getCaptainId(room, 'blue'),
        red: room.phase === 'LOBBY' || room.currentGame !== 'grid' ? null : this.getCaptainId(room, 'red'),
      },
      currentSpokespersonId: {
        blue: room.phase === 'LOBBY' || room.currentGame !== 'grid' ? null : this.getSpokespersonId(room, 'blue'),
        red: room.phase === 'LOBBY' || room.currentGame !== 'grid' ? null : this.getSpokespersonId(room, 'red'),
      },
      currentTurn: cn.currentTurn,
      startingTeam: cn.startingTeam,
      awaitingClue: cn.awaitingClue,
      currentClue: cn.currentClue ? { ...cn.currentClue } : null,
      guessesRemaining: cn.guessesRemaining,
      remainingCards: remaining,
      board: boardDTO,
      pointedCardIndex: cn.pointedCardIndex,
      winner: cn.winner,
      winReason: cn.winReason,
      eventLog: room.eventLog,
    };
  }
}
