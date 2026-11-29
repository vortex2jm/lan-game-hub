import {
  CardRealColor,
  ClueDTO,
  GameId,
  GamePhase,
  ImpostorDurationMinutes,
  ImpostorSubphase,
  ImpostorWinReason,
  ImpostorWinner,
  TeamColor,
  TurnLogEntry,
  WinReason,
} from '../shared/types.ts';

export interface InternalPlayer {
  playerId: string;
  socketId: string | null;
  nickname: string;
  team: TeamColor;
  connected: boolean;
  /** When the socket dropped; null while connected. */
  disconnectedAt: number | null;
  /** Disconnected for longer than the grace period: skipped in rotations. */
  absent: boolean;
}

export interface InternalCard {
  index: number;
  word: string;
  revealed: boolean;
  realColor: CardRealColor;
}

export interface GridInternalState {
  queues: {
    blue: string[];
    red: string[];
  };
  captainIndex: {
    blue: number;
    red: number;
  };
  spokespersonIndex: {
    blue: number;
    red: number;
  };
  currentTurn: TeamColor;
  startingTeam: TeamColor;
  awaitingClue: boolean;
  currentClue: ClueDTO | null;
  guessesRemaining: number;
  board: InternalCard[];
  pointedCardIndex: number | null;
  previousMatchWords: Set<string>;
  winner: TeamColor | null;
  winReason: WinReason | null;
}

export interface ImpostorInternalVote {
  calledById: string;
  calledByNickname: string;
  voterIds: string[];
  votes: Map<string, string>;
}

export interface ImpostorInternalState {
  subphase: ImpostorSubphase;
  secretLocation: string;
  impostorId: string;
  occupationByPlayer: Map<string, string>;
  participantIds: string[];
  firstQuestionerId: string;
  durationMinutes: ImpostorDurationMinutes;
  timerEndsAt: number | null;
  pausedRemainingMs: number | null;
  finalShotEndsAt: number | null;
  voteCallers: Set<string>;
  currentVote: ImpostorInternalVote | null;
  riskedBeforeEnd: boolean;
  winner: ImpostorWinner | null;
  winReason: ImpostorWinReason | null;
  lastLocationGuess: string | null;
}

export interface InternalRoom {
  roomCode: string;
  hostId: string;
  currentGame: GameId;
  phase: GamePhase;
  matchNumber: number;
  players: Map<string, InternalPlayer>;
  impostorConfig: {
    durationMinutes: ImpostorDurationMinutes;
  };
  lastImpostorLocation: string | null;
  grid: GridInternalState;
  impostor: ImpostorInternalState | null;
  eventLog: TurnLogEntry[];
  createdAt: number;
}
