export type GameId = 'grid' | 'impostor';

export type TeamColor = 'blue' | 'red';

export type CardRealColor = 'blue' | 'red' | 'neutral' | 'assassin';

export type CardVisibleColor = CardRealColor | 'hidden';

export type GamePhase = 'LOBBY' | 'PLAYING' | 'FINISHED';

export type PlayerRole = 'captain' | 'spokesperson' | 'agent';

export type WinReason = 'ALL_CARDS' | 'ASSASSIN' | 'ENEMY_CARDS';

export type ImpostorDurationMinutes = 5 | 7 | 8;

export type ImpostorSubphase = 'QUESTIONING' | 'VOTING' | 'FINAL_SHOT';

export type ImpostorWinner = 'impostor' | 'innocents';

export type ImpostorWinReason =
  | 'INNOCENT_VOTED'
  | 'FINAL_SHOT_HIT'
  | 'FINAL_SHOT_MISS'
  | 'FINAL_SHOT_TIMEOUT'
  | 'RISK_HIT'
  | 'RISK_MISS';

export interface ImpostorVoteStateDTO {
  calledById: string;
  calledByNickname: string;
  totalVoters: number;
  votesReceived: number;
  hasVoted: boolean;
  myVoteId: string | null;
}

export interface ImpostorPlayerEndRevealDTO {
  playerId: string;
  nickname: string;
  isImpostor: boolean;
  occupation: string | null;
}

export interface ImpostorStateDTO {
  subphase: ImpostorSubphase;
  isImpostor: boolean;
  secretLocation: string | null;
  occupation: string | null;
  locationList: string[];
  firstQuestionerId: string;
  firstQuestionerNickname: string;
  durationMinutes: ImpostorDurationMinutes;
  timerEndsAt: number | null;
  remainingMs: number;
  finalShotEndsAt: number | null;
  finalShotRemainingMs: number;
  revealedImpostorId: string | null;
  revealedImpostorNickname: string | null;
  hasCalledVote: boolean;
  currentVote: ImpostorVoteStateDTO | null;
  winner: ImpostorWinner | null;
  winReason: ImpostorWinReason | null;
  revealedLocation: string | null;
  playerReveals: ImpostorPlayerEndRevealDTO[];
  lastLocationGuess: string | null;
}

export interface PlayerDTO {
  playerId: string;
  nickname: string;
  team: TeamColor;
  connected: boolean;
  isHost: boolean;
  role: PlayerRole;
  queuePosition: number;
}

export interface CardDTO {
  index: number;
  word: string;
  revealed: boolean;
  color: CardVisibleColor;
  highlighted: boolean;
}

export interface ClueDTO {
  word: string;
  number: number;
  authorNickname: string;
  team: TeamColor;
}

export interface TurnLogEntry {
  id: string;
  timestamp: number;
  type: 'CLUE' | 'GUESS_CORRECT' | 'GUESS_NEUTRAL' | 'GUESS_ENEMY' | 'GUESS_ASSASSIN' | 'TURN_PASSED' | 'SYSTEM';
  team?: TeamColor;
  message: string;
}

export interface RoomStateDTO {
  roomCode: string;
  hostId: string;
  currentGame: GameId;
  phase: GamePhase;
  matchNumber: number;
  myPlayerId: string;
  myTeam: TeamColor;
  myRole: PlayerRole;
  players: PlayerDTO[];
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
  currentCaptainId: {
    blue: string | null;
    red: string | null;
  };
  currentSpokespersonId: {
    blue: string | null;
    red: string | null;
  };
  currentTurn: TeamColor;
  startingTeam: TeamColor;
  awaitingClue: boolean;
  currentClue: ClueDTO | null;
  guessesRemaining: number;
  remainingCards: {
    blue: number;
    red: number;
  };
  board: CardDTO[];
  pointedCardIndex: number | null;
  winner: TeamColor | null;
  winReason: WinReason | null;
  eventLog: TurnLogEntry[];
  impostorConfig: {
    durationMinutes: ImpostorDurationMinutes;
  };
  impostor?: ImpostorStateDTO;
  lanUrl?: string;
}

// Client -> server payloads
export interface CreateRoomPayload {
  playerId: string;
  nickname: string;
}

export interface JoinRoomPayload {
  playerId: string;
  nickname: string;
  roomCode: string;
}

export interface SendCluePayload {
  roomCode: string;
  playerId: string;
  word: string;
  number: number;
}

export interface PointCardPayload {
  roomCode: string;
  playerId: string;
  cardIndex: number | null;
}

export interface RevealCardPayload {
  roomCode: string;
  playerId: string;
  cardIndex: number;
}

export interface RoomActionPayload {
  roomCode: string;
  playerId: string;
}

// Typed Socket.io events
export interface ServerToClientEvents {
  state_update: (state: RoomStateDTO) => void;
  operation_error: (data: { message: string }) => void;
  room_closed: (data: { message: string }) => void;
  room_notice: (data: { message: string }) => void;
}

export interface ClientToServerEvents {
  create_room: (payload: CreateRoomPayload, callback?: (res: { ok: boolean; roomCode?: string; error?: string }) => void) => void;
  join_room: (payload: JoinRoomPayload, callback?: (res: { ok: boolean; roomCode?: string; error?: string }) => void) => void;
  select_game: (payload: { roomCode: string; playerId: string; game: GameId }) => void;
  configure_impostor: (payload: { roomCode: string; playerId: string; durationMinutes: ImpostorDurationMinutes }) => void;
  switch_team: (payload: RoomActionPayload) => void;
  shuffle_teams: (payload: RoomActionPayload) => void;
  start_match: (payload: RoomActionPayload) => void;
  send_clue: (payload: SendCluePayload) => void;
  point_card: (payload: PointCardPayload) => void;
  reveal_card: (payload: RevealCardPayload) => void;
  pass_turn: (payload: RoomActionPayload) => void;
  next_match: (payload: RoomActionPayload) => void;
  back_to_lobby: (payload: RoomActionPayload) => void;
  end_match: (payload: RoomActionPayload) => void;
  leave_room: (payload: RoomActionPayload) => void;
  impostor_call_vote: (payload: RoomActionPayload) => void;
  impostor_vote: (payload: { roomCode: string; playerId: string; suspectId: string }) => void;
  impostor_risk_location: (payload: RoomActionPayload) => void;
  impostor_guess_location: (payload: { roomCode: string; playerId: string; guessedLocation: string }) => void;
}
