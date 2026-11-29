import {
  ImpostorPlayerEndRevealDTO,
  ImpostorStateDTO,
  ImpostorVoteStateDTO,
  TurnLogEntry,
} from '../../shared/types.ts';
import { IMPOSTOR_LOCATIONS } from '../data/impostorLocations.ts';
import { InternalRoom, ImpostorInternalState } from '../roomTypes.ts';

const FINAL_SHOT_MS = 15_000;

const ALL_LOCATION_NAMES: string[] = IMPOSTOR_LOCATIONS.map((l) => l.name).sort((a, b) =>
  a.localeCompare(b, 'pt-BR')
);

function shuffleArray<T>(items: readonly T[]): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

export class ImpostorEngine {
  private addLog(room: InternalRoom, message: string): void {
    const entry: TurnLogEntry = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      timestamp: Date.now(),
      type: 'SYSTEM',
      message,
    };
    room.eventLog.unshift(entry);
    if (room.eventLog.length > 40) {
      room.eventLog.length = 40;
    }
  }

  public startMatch(
    room: InternalRoom,
    playerId: string
  ): { ok: boolean; room?: InternalRoom; error?: string } {
    if (room.phase === 'PLAYING') {
      return { ok: false, error: 'Já existe uma partida em andamento.' };
    }
    if (room.hostId !== playerId) {
      return { ok: false, error: 'Apenas o Host pode iniciar a partida.' };
    }

    const activePlayers = Array.from(room.players.values()).filter((p) => p.connected);
    if (activePlayers.length < 3) {
      return {
        ok: false,
        error: 'São necessários pelo menos 3 jogadores conectados para jogar O Impostor.',
      };
    }

    const availableLocations = IMPOSTOR_LOCATIONS.filter(
      (loc) => loc.name !== room.lastImpostorLocation
    );
    const pool = availableLocations.length > 0 ? availableLocations : IMPOSTOR_LOCATIONS;
    const chosenLocation = pool[Math.floor(Math.random() * pool.length)];
    room.lastImpostorLocation = chosenLocation.name;

    const shuffledPlayers = shuffleArray(activePlayers);
    const impostor = shuffledPlayers[Math.floor(Math.random() * shuffledPlayers.length)];
    const firstQuestioner =
      shuffledPlayers[Math.floor(Math.random() * shuffledPlayers.length)];

    const shuffledRoles = shuffleArray(chosenLocation.occupations);
    const occupationByPlayer = new Map<string, string>();

    let roleIdx = 0;
    for (const p of shuffledPlayers) {
      if (p.playerId === impostor.playerId) continue;
      const role = shuffledRoles[roleIdx % shuffledRoles.length];
      occupationByPlayer.set(p.playerId, role);
      roleIdx += 1;
    }

    const durationMinutes = room.impostorConfig.durationMinutes;
    const now = Date.now();

    const state: ImpostorInternalState = {
      subphase: 'QUESTIONING',
      secretLocation: chosenLocation.name,
      impostorId: impostor.playerId,
      occupationByPlayer,
      participantIds: shuffledPlayers.map((p) => p.playerId),
      firstQuestionerId: firstQuestioner.playerId,
      durationMinutes,
      timerEndsAt: now + durationMinutes * 60 * 1000,
      pausedRemainingMs: null,
      finalShotEndsAt: null,
      voteCallers: new Set(),
      currentVote: null,
      riskedBeforeEnd: false,
      winner: null,
      winReason: null,
      lastLocationGuess: null,
    };

    room.impostor = state;
    room.matchNumber += 1;
    room.phase = 'PLAYING';
    room.eventLog = [];

    this.addLog(
      room,
      `Partida #${room.matchNumber} de O Impostor iniciada! ${firstQuestioner.nickname} faz a primeira pergunta.`
    );

    return { ok: true, room };
  }

  public callVote(
    room: InternalRoom,
    playerId: string
  ): { ok: boolean; room?: InternalRoom; error?: string } {
    const spy = room.impostor;
    if (!spy || room.currentGame !== 'impostor' || room.phase !== 'PLAYING') {
      return { ok: false, error: 'Partida de O Impostor não está ativa.' };
    }
    if (spy.subphase !== 'QUESTIONING') {
      return { ok: false, error: 'Já existe uma votação ou cartada final em andamento.' };
    }
    if (!spy.participantIds.includes(playerId)) {
      return { ok: false, error: 'Apenas participantes da rodada podem chamar votação.' };
    }
    if (spy.voteCallers.has(playerId)) {
      return {
        ok: false,
        error: 'Você já utilizou seu direito de chamar votação nesta partida.',
      };
    }

    const caller = room.players.get(playerId);
    const connectedParticipantIds = spy.participantIds.filter((id) => {
      const p = room.players.get(id);
      return Boolean(p && p.connected);
    });

    const eligibleVoters =
      connectedParticipantIds.length > 0 ? connectedParticipantIds : spy.participantIds;

    spy.voteCallers.add(playerId);
    spy.pausedRemainingMs = Math.max(
      0,
      (spy.timerEndsAt ?? Date.now()) - Date.now()
    );
    spy.timerEndsAt = null;
    spy.subphase = 'VOTING';
    spy.currentVote = {
      calledById: playerId,
      calledByNickname: caller?.nickname ?? 'Jogador',
      voterIds: eligibleVoters,
      votes: new Map(),
    };

    this.addLog(
      room,
      `🚨 ${caller?.nickname ?? 'Um jogador'} pausou o relógio e abriu uma votação!`
    );

    return { ok: true, room };
  }

  public castVote(
    room: InternalRoom,
    playerId: string,
    suspectId: string
  ): { ok: boolean; room?: InternalRoom; error?: string } {
    const spy = room.impostor;
    if (!spy || room.currentGame !== 'impostor' || room.phase !== 'PLAYING') {
      return { ok: false, error: 'Partida não está ativa.' };
    }
    if (spy.subphase !== 'VOTING' || !spy.currentVote) {
      return { ok: false, error: 'Nenhuma votação aberta no momento.' };
    }
    if (!spy.participantIds.includes(playerId)) {
      return { ok: false, error: 'Você não está participando desta rodada.' };
    }
    if (!spy.participantIds.includes(suspectId)) {
      return { ok: false, error: 'Suspeito inválido.' };
    }

    if (!spy.currentVote.voterIds.includes(playerId)) {
      spy.currentVote.voterIds.push(playerId);
    }

    spy.currentVote.votes.set(playerId, suspectId);
    this.resolveVoteIfComplete(room);

    return { ok: true, room };
  }

  public resolveVoteIfComplete(room: InternalRoom): boolean {
    const spy = room.impostor;
    if (!spy || spy.subphase !== 'VOTING' || !spy.currentVote || room.phase !== 'PLAYING') {
      return false;
    }

    const activeVoters = spy.currentVote.voterIds.filter((id) => {
      const p = room.players.get(id);
      return Boolean(p && p.connected);
    });
    const votersToWait = activeVoters.length > 0 ? activeVoters : spy.currentVote.voterIds;

    const allVoted = votersToWait.every((id) => spy.currentVote!.votes.has(id));
    if (!allVoted) {
      return false;
    }

    const counts = new Map<string, number>();
    let totalVotes = 0;
    for (const id of votersToWait) {
      const target = spy.currentVote.votes.get(id);
      if (target) {
        counts.set(target, (counts.get(target) ?? 0) + 1);
        totalVotes += 1;
      }
    }

    let accusedId: string | null = null;
    for (const [candidateId, count] of counts.entries()) {
      if (count > totalVotes / 2) {
        accusedId = candidateId;
        break;
      }
    }

    if (!accusedId) {
      // No absolute majority: resume the questioning timer
      const remaining = spy.pausedRemainingMs ?? 0;
      spy.timerEndsAt = Date.now() + remaining;
      spy.pausedRemainingMs = null;
      spy.subphase = 'QUESTIONING';
      spy.currentVote = null;
      this.addLog(room, 'Sem maioria absoluta na votação! O cronômetro voltou a rodar.');
      return true;
    }

    const accusedPlayer = room.players.get(accusedId);
    if (accusedId === spy.impostorId) {
      // Impostor exposed -> final shot (15s)
      spy.currentVote = null;
      spy.pausedRemainingMs = null;
      spy.subphase = 'FINAL_SHOT';
      spy.finalShotEndsAt = Date.now() + FINAL_SHOT_MS;
      this.addLog(
        room,
        `🎯 Maioria absoluta votou em ${accusedPlayer?.nickname ?? 'Impostor'}! Ele era o Impostor e tem 15s para a Cartada Final!`
      );
      return true;
    }

    // Majority voted for an innocent -> impostor wins immediately
    spy.currentVote = null;
    spy.pausedRemainingMs = null;
    spy.timerEndsAt = null;
    spy.finalShotEndsAt = null;
    room.phase = 'FINISHED';
    spy.winner = 'impostor';
    spy.winReason = 'INNOCENT_VOTED';
    this.addLog(
      room,
      `💀 A maioria acusou ${accusedPlayer?.nickname ?? 'um Inocente'}, que era INOCENTE! Vitória imediata do Impostor!`
    );
    return true;
  }

  public impostorRiskLocation(
    room: InternalRoom,
    playerId: string
  ): { ok: boolean; room?: InternalRoom; error?: string } {
    const spy = room.impostor;
    if (!spy || room.currentGame !== 'impostor' || room.phase !== 'PLAYING') {
      return { ok: false, error: 'Partida não está ativa.' };
    }
    if (playerId !== spy.impostorId) {
      return { ok: false, error: 'Apenas o Impostor pode arriscar o local.' };
    }
    if (spy.subphase !== 'QUESTIONING') {
      return { ok: false, error: 'Ação disponível apenas durante o interrogatório.' };
    }

    const impostor = room.players.get(playerId);
    spy.riskedBeforeEnd = true;
    spy.timerEndsAt = null;
    spy.pausedRemainingMs = null;
    spy.currentVote = null;
    spy.subphase = 'FINAL_SHOT';
    spy.finalShotEndsAt = Date.now() + FINAL_SHOT_MS;

    this.addLog(
      room,
      `🎯 ${impostor?.nickname ?? 'O Impostor'} revelou sua identidade para arriscar o local agora! (15s)`
    );

    return { ok: true, room };
  }

  public impostorGuessLocation(
    room: InternalRoom,
    playerId: string,
    guessedLocation: string
  ): { ok: boolean; room?: InternalRoom; error?: string } {
    const spy = room.impostor;
    if (!spy || room.currentGame !== 'impostor' || room.phase !== 'PLAYING') {
      return { ok: false, error: 'Partida não está ativa.' };
    }
    if (spy.subphase !== 'FINAL_SHOT') {
      return { ok: false, error: 'Não estamos na fase de Cartada Final.' };
    }
    if (playerId !== spy.impostorId) {
      return { ok: false, error: 'Apenas o Impostor pode escolher o local na Cartada Final.' };
    }

    const valid = ALL_LOCATION_NAMES.includes(guessedLocation);
    if (!valid) {
      return { ok: false, error: 'Local inválido.' };
    }

    spy.lastLocationGuess = guessedLocation;
    spy.timerEndsAt = null;
    spy.finalShotEndsAt = null;
    spy.pausedRemainingMs = null;
    room.phase = 'FINISHED';

    const isCorrect = guessedLocation === spy.secretLocation;
    if (isCorrect) {
      spy.winner = 'impostor';
      spy.winReason = spy.riskedBeforeEnd ? 'RISK_HIT' : 'FINAL_SHOT_HIT';
      this.addLog(
        room,
        `🕵️ O Impostor arriscou "${guessedLocation}" e ACERTOU! Vitória do Impostor!`
      );
    } else {
      spy.winner = 'innocents';
      spy.winReason = spy.riskedBeforeEnd ? 'RISK_MISS' : 'FINAL_SHOT_MISS';
      this.addLog(
        room,
        `✅ O Impostor chutou "${guessedLocation}", mas o local era "${spy.secretLocation}"! Vitória dos Inocentes!`
      );
    }

    return { ok: true, room };
  }

  /**
   * Called when a disconnected player runs out of grace time. Without the
   * impostor the round cannot finish, so it ends with no winner. Anyone else
   * is simply left out of votes (they already are while disconnected).
   */
  public handlePlayerAbsent(room: InternalRoom, playerId: string): string | null {
    const spy = room.impostor;
    if (!spy || room.currentGame !== 'impostor' || room.phase !== 'PLAYING') return null;

    if (playerId === spy.impostorId) {
      const nickname = room.players.get(playerId)?.nickname ?? 'O Impostor';
      const message = `${nickname} caiu e era o Impostor! Partida encerrada sem vencedor. O local era "${spy.secretLocation}".`;
      room.phase = 'LOBBY';
      room.impostor = null;
      this.addLog(room, message);
      return message;
    }

    this.resolveVoteIfComplete(room);
    return null;
  }

  public tickRoomTimer(room: InternalRoom, now: number = Date.now()): boolean {
    const spy = room.impostor;
    if (!spy || room.currentGame !== 'impostor' || room.phase !== 'PLAYING') {
      return false;
    }

    if (
      spy.subphase === 'QUESTIONING' &&
      spy.timerEndsAt !== null &&
      now >= spy.timerEndsAt
    ) {
      spy.subphase = 'FINAL_SHOT';
      spy.timerEndsAt = null;
      spy.pausedRemainingMs = null;
      spy.finalShotEndsAt = now + FINAL_SHOT_MS;
      const impostor = room.players.get(spy.impostorId);
      this.addLog(
        room,
        `⏰ Tempo esgotado! ${impostor?.nickname ?? 'O Impostor'} foi exposto e tem 15s para a Cartada Final!`
      );
      return true;
    }

    if (
      spy.subphase === 'FINAL_SHOT' &&
      spy.finalShotEndsAt !== null &&
      now >= spy.finalShotEndsAt
    ) {
      spy.finalShotEndsAt = null;
      room.phase = 'FINISHED';
      spy.winner = 'innocents';
      spy.winReason = 'FINAL_SHOT_TIMEOUT';
      this.addLog(
        room,
        `⌛ Os 15 segundos da Cartada Final acabaram! Vitória dos Inocentes! (Local: ${spy.secretLocation})`
      );
      return true;
    }

    return false;
  }

  /**
   * Builds the sanitized (anti-cheat) Impostor state for the target player.
   * The impostor NEVER receives the location or occupations before phase === 'FINISHED'.
   */
  public buildDTO(room: InternalRoom, targetPlayerId: string): ImpostorStateDTO | undefined {
    const spy = room.impostor;
    if (!spy || room.currentGame !== 'impostor') {
      return undefined;
    }

    const isImpostor = targetPlayerId === spy.impostorId;
    const isParticipant = spy.participantIds.includes(targetPlayerId);
    const isGameOver = room.phase === 'FINISHED';
    const isFinalShotOrEnd = spy.subphase === 'FINAL_SHOT' || isGameOver;
    const now = Date.now();

    let remainingMs = 0;
    if (spy.subphase === 'QUESTIONING' && spy.timerEndsAt !== null) {
      remainingMs = Math.max(0, spy.timerEndsAt - now);
    } else if (spy.subphase === 'VOTING' && spy.pausedRemainingMs !== null) {
      remainingMs = Math.max(0, spy.pausedRemainingMs);
    }

    const finalShotRemainingMs =
      spy.subphase === 'FINAL_SHOT' && spy.finalShotEndsAt !== null
        ? Math.max(0, spy.finalShotEndsAt - now)
        : 0;

    let currentVoteDTO: ImpostorVoteStateDTO | null = null;
    if (spy.currentVote) {
      const activeVoters = spy.currentVote.voterIds.filter((id) => {
        const p = room.players.get(id);
        return Boolean(p && p.connected);
      });
      const votersPool =
        activeVoters.length > 0 ? activeVoters : spy.currentVote.voterIds;
      const votesReceived = votersPool.filter((id) =>
        spy.currentVote!.votes.has(id)
      ).length;

      currentVoteDTO = {
        calledById: spy.currentVote.calledById,
        calledByNickname: spy.currentVote.calledByNickname,
        totalVoters: votersPool.length,
        votesReceived,
        hasVoted: spy.currentVote.votes.has(targetPlayerId),
        myVoteId: spy.currentVote.votes.get(targetPlayerId) ?? null,
      };
    }

    const playerReveals: ImpostorPlayerEndRevealDTO[] = isGameOver
      ? spy.participantIds.map((id) => {
          const p = room.players.get(id);
          const isImp = id === spy.impostorId;
          return {
            playerId: id,
            nickname: p?.nickname ?? 'Jogador',
            isImpostor: isImp,
            occupation: isImp ? null : spy.occupationByPlayer.get(id) ?? null,
          };
        })
      : [];

    const firstQuestioner = room.players.get(spy.firstQuestionerId);
    const impostorPlayer = room.players.get(spy.impostorId);

    return {
      subphase: spy.subphase,
      isImpostor: isImpostor,
      secretLocation: isImpostor || !isParticipant ? null : spy.secretLocation,
      occupation: isImpostor || !isParticipant ? null : spy.occupationByPlayer.get(targetPlayerId) ?? null,
      locationList: ALL_LOCATION_NAMES,
      firstQuestionerId: spy.firstQuestionerId,
      firstQuestionerNickname: firstQuestioner?.nickname ?? 'Jogador',
      durationMinutes: spy.durationMinutes,
      timerEndsAt: spy.timerEndsAt,
      remainingMs,
      finalShotEndsAt: spy.finalShotEndsAt,
      finalShotRemainingMs,
      revealedImpostorId: isFinalShotOrEnd ? spy.impostorId : null,
      revealedImpostorNickname: isFinalShotOrEnd ? impostorPlayer?.nickname ?? 'Impostor' : null,
      hasCalledVote: spy.voteCallers.has(targetPlayerId),
      currentVote: currentVoteDTO,
      winner: spy.winner,
      winReason: spy.winReason,
      revealedLocation: isGameOver ? spy.secretLocation : null,
      playerReveals,
      lastLocationGuess: spy.lastLocationGuess,
    };
  }
}
