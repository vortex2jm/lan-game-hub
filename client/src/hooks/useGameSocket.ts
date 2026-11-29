import { useCallback, useEffect, useRef, useState } from 'react';
import { io, Socket } from 'socket.io-client';
import {
  ClientToServerEvents,
  GameId,
  RoomStateDTO,
  ServerToClientEvents,
  ImpostorDurationMinutes,
} from '../../../shared/types';

const STORAGE_KEYS = {
  PLAYER_ID: 'lan_game_hub_player_id',
  NICKNAME: 'lan_game_hub_nickname',
  ROOM_CODE: 'lan_game_hub_room_code',
};

function generateUUID(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

function getOrCreatePlayerId(): string {
  const existing = localStorage.getItem(STORAGE_KEYS.PLAYER_ID);
  if (existing && existing.length > 8) {
    return existing;
  }
  const newId = generateUUID();
  localStorage.setItem(STORAGE_KEYS.PLAYER_ID, newId);
  return newId;
}

function getRoomCodeFromUrl(): string | null {
  if (typeof window === 'undefined') return null;
  const params = new URLSearchParams(window.location.search);
  const raw = params.get('room') || params.get('sala');
  if (!raw) return null;
  const clean = raw.trim().toUpperCase().slice(0, 4);
  return clean.length === 4 ? clean : null;
}

function updateUrlRoomParam(roomCode: string | null): void {
  if (typeof window === 'undefined') return;
  const url = new URL(window.location.href);
  if (roomCode) {
    url.searchParams.set('room', roomCode.toUpperCase());
    url.searchParams.delete('sala');
  } else {
    url.searchParams.delete('room');
    url.searchParams.delete('sala');
  }
  window.history.replaceState({}, '', url.toString());
}

// Keep a shared instance so React.StrictMode in dev does not
// open and kill the WebSocket within 1ms, which causes EPIPE errors in the Vite proxy.
let sharedSocket: Socket<ServerToClientEvents, ClientToServerEvents> | null = null;

function getSharedSocket(): Socket<ServerToClientEvents, ClientToServerEvents> {
  if (!sharedSocket) {
    sharedSocket = io({
      path: '/socket.io',
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 800,
    });
  }
  return sharedSocket;
}

export function useGameSocket() {
  const [playerId] = useState<string>(() => getOrCreatePlayerId());
  const [nickname, setNicknameState] = useState<string>(
    () => localStorage.getItem(STORAGE_KEYS.NICKNAME) || ''
  );
  const [invitedRoomCode, setInvitedRoomCode] = useState<string>(
    () => getRoomCodeFromUrl() || ''
  );
  const [roomState, setRoomState] = useState<RoomStateDTO | null>(null);
  const [isConnected, setIsConnected] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [noticeMessage, setNoticeMessage] = useState<string | null>(null);
  const noticeTimerRef = useRef<number | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(false);

  const socketRef = useRef<Socket<ServerToClientEvents, ClientToServerEvents> | null>(null);
  const errorTimerRef = useRef<number | null>(null);

  const showError = useCallback((msg: string) => {
    setErrorMessage(msg);
    if (errorTimerRef.current) {
      window.clearTimeout(errorTimerRef.current);
    }
    errorTimerRef.current = window.setTimeout(() => {
      setErrorMessage(null);
    }, 4500);
  }, []);

  const clearError = useCallback(() => {
    setErrorMessage(null);
  }, []);

  const showNotice = useCallback((msg: string) => {
    setNoticeMessage(msg);
    if (noticeTimerRef.current) {
      window.clearTimeout(noticeTimerRef.current);
    }
    noticeTimerRef.current = window.setTimeout(() => {
      setNoticeMessage(null);
    }, 8000);
  }, []);

  const clearNotice = useCallback(() => {
    setNoticeMessage(null);
  }, []);

  const setNickname = useCallback((name: string) => {
    setNicknameState(name);
    localStorage.setItem(STORAGE_KEYS.NICKNAME, name.trim());
  }, []);

  useEffect(() => {
    const socket = getSharedSocket();
    socketRef.current = socket;

    const attemptAutoRejoin = () => {
      const urlRoom = getRoomCodeFromUrl();
      const savedRoom = localStorage.getItem(STORAGE_KEYS.ROOM_CODE);
      const targetRoom = urlRoom || savedRoom;
      const savedNick = localStorage.getItem(STORAGE_KEYS.NICKNAME);

      if (urlRoom) {
        setInvitedRoomCode(urlRoom);
      }

      if (targetRoom && savedNick && savedNick.trim()) {
        socket.emit(
          'join_room',
          {
            playerId,
            nickname: savedNick.trim(),
            roomCode: targetRoom.trim().toUpperCase(),
          },
          (res) => {
            if (!res.ok) {
              localStorage.removeItem(STORAGE_KEYS.ROOM_CODE);
              updateUrlRoomParam(null);
              setRoomState(null);
              showNotice(
                `A sala ${targetRoom.trim().toUpperCase()} não existe mais (todos saíram ou o servidor reiniciou). Crie uma nova sala ou entre em outra.`
              );
            }
          }
        );
      }
    };

    const onConnect = () => {
      setIsConnected(true);
      attemptAutoRejoin();
    };

    const onDisconnect = () => {
      setIsConnected(false);
    };

    const onUpdateState = (state: RoomStateDTO) => {
      setRoomState(state);
      localStorage.setItem(STORAGE_KEYS.ROOM_CODE, state.roomCode);
      updateUrlRoomParam(state.roomCode);
      setIsLoading(false);
    };

    const onOperationError = ({ message }: { message: string }) => {
      showError(message);
      setIsLoading(false);
    };

    const onRoomNotice = ({ message }: { message: string }) => {
      showNotice(message);
    };

    const onRoomClosed = ({ message }: { message: string }) => {
      localStorage.removeItem(STORAGE_KEYS.ROOM_CODE);
      updateUrlRoomParam(null);
      setRoomState(null);
      showError(message);
    };

    socket.on('connect', onConnect);
    socket.on('disconnect', onDisconnect);
    socket.on('state_update', onUpdateState);
    socket.on('operation_error', onOperationError);
    socket.on('room_closed', onRoomClosed);
    socket.on('room_notice', onRoomNotice);

    if (socket.connected) {
      onConnect();
    }

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        if (!socket.connected) {
          socket.connect();
        } else {
          attemptAutoRejoin();
        }
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      socket.off('connect', onConnect);
      socket.off('disconnect', onDisconnect);
      socket.off('state_update', onUpdateState);
      socket.off('operation_error', onOperationError);
      socket.off('room_closed', onRoomClosed);
      socket.off('room_notice', onRoomNotice);
    };
  }, [playerId, showError, showNotice]);

  const createRoom = useCallback(
    (nickInput: string) => {
      const cleanNick = nickInput.trim();
      if (!cleanNick) {
        showError('Digite seu codinome (Nickname) antes de criar uma sala.');
        return;
      }
      setNickname(cleanNick);
      setIsLoading(true);
      socketRef.current?.emit(
        'create_room',
        { playerId, nickname: cleanNick },
        (res) => {
          setIsLoading(false);
          if (res.ok && res.roomCode) {
            localStorage.setItem(STORAGE_KEYS.ROOM_CODE, res.roomCode);
            updateUrlRoomParam(res.roomCode);
          } else if (res.error) {
            showError(res.error);
          }
        }
      );
    },
    [playerId, setNickname, showError]
  );

  const joinRoom = useCallback(
    (nickInput: string, roomCodeInput: string) => {
      const cleanNick = nickInput.trim();
      const cleanCode = roomCodeInput.trim().toUpperCase();
      if (!cleanNick) {
        showError('Digite seu codinome (Nickname) antes de entrar na sala.');
        return;
      }
      if (cleanCode.length !== 4) {
        showError('O código da sala deve ter 4 caracteres.');
        return;
      }
      setNickname(cleanNick);
      setIsLoading(true);
      socketRef.current?.emit(
        'join_room',
        { playerId, nickname: cleanNick, roomCode: cleanCode },
        (res) => {
          setIsLoading(false);
          if (res.ok && res.roomCode) {
            localStorage.setItem(STORAGE_KEYS.ROOM_CODE, res.roomCode);
            updateUrlRoomParam(res.roomCode);
          } else if (res.error) {
            showError(res.error);
          }
        }
      );
    },
    [playerId, setNickname, showError]
  );

  const selectGame = useCallback(
    (game: GameId) => {
      if (!roomState) return;
      socketRef.current?.emit('select_game', {
        roomCode: roomState.roomCode,
        playerId,
        game,
      });
    },
    [roomState, playerId]
  );

  const configureImpostor = useCallback(
    (durationMinutes: ImpostorDurationMinutes) => {
      if (!roomState) return;
      socketRef.current?.emit('configure_impostor', {
        roomCode: roomState.roomCode,
        playerId,
        durationMinutes,
      });
    },
    [roomState, playerId]
  );

  const switchTeam = useCallback(() => {
    if (!roomState) return;
    socketRef.current?.emit('switch_team', {
      roomCode: roomState.roomCode,
      playerId,
    });
  }, [roomState, playerId]);

  const shuffleTeams = useCallback(() => {
    if (!roomState) return;
    socketRef.current?.emit('shuffle_teams', {
      roomCode: roomState.roomCode,
      playerId,
    });
  }, [roomState, playerId]);

  const startGame = useCallback(() => {
    if (!roomState) return;
    socketRef.current?.emit('start_match', {
      roomCode: roomState.roomCode,
      playerId,
    });
  }, [roomState, playerId]);

  const sendClue = useCallback(
    (word: string, number: number) => {
      if (!roomState) return;
      socketRef.current?.emit('send_clue', {
        roomCode: roomState.roomCode,
        playerId,
        word,
        number,
      });
    },
    [roomState, playerId]
  );

  const pointCard = useCallback(
    (cardIndex: number | null) => {
      if (!roomState) return;
      socketRef.current?.emit('point_card', {
        roomCode: roomState.roomCode,
        playerId,
        cardIndex,
      });
    },
    [roomState, playerId]
  );

  const revealCard = useCallback(
    (cardIndex: number) => {
      if (!roomState) return;
      socketRef.current?.emit('reveal_card', {
        roomCode: roomState.roomCode,
        playerId,
        cardIndex,
      });
    },
    [roomState, playerId]
  );

  const passTurn = useCallback(() => {
    if (!roomState) return;
    socketRef.current?.emit('pass_turn', {
      roomCode: roomState.roomCode,
      playerId,
    });
  }, [roomState, playerId]);

  const nextMatch = useCallback(() => {
    if (!roomState) return;
    socketRef.current?.emit('next_match', {
      roomCode: roomState.roomCode,
      playerId,
    });
  }, [roomState, playerId]);

  const endMatch = useCallback(() => {
    if (!roomState) return;
    socketRef.current?.emit('end_match', {
      roomCode: roomState.roomCode,
      playerId,
    });
  }, [roomState, playerId]);

  const backToLobby = useCallback(() => {
    if (!roomState) return;
    socketRef.current?.emit('back_to_lobby', {
      roomCode: roomState.roomCode,
      playerId,
    });
  }, [roomState, playerId]);

  const callImpostorVote = useCallback(() => {
    if (!roomState) return;
    socketRef.current?.emit('impostor_call_vote', {
      roomCode: roomState.roomCode,
      playerId,
    });
  }, [roomState, playerId]);

  const castImpostorVote = useCallback(
    (suspectId: string) => {
      if (!roomState) return;
      socketRef.current?.emit('impostor_vote', {
        roomCode: roomState.roomCode,
        playerId,
        suspectId,
      });
    },
    [roomState, playerId]
  );

  const impostorRiskLocation = useCallback(() => {
    if (!roomState) return;
    socketRef.current?.emit('impostor_risk_location', {
      roomCode: roomState.roomCode,
      playerId,
    });
  }, [roomState, playerId]);

  const impostorGuessLocation = useCallback(
    (guessedLocation: string) => {
      if (!roomState) return;
      socketRef.current?.emit('impostor_guess_location', {
        roomCode: roomState.roomCode,
        playerId,
        guessedLocation,
      });
    },
    [roomState, playerId]
  );

  const leaveRoom = useCallback(() => {
    if (roomState) {
      socketRef.current?.emit('leave_room', {
        roomCode: roomState.roomCode,
        playerId,
      });
    }
    localStorage.removeItem(STORAGE_KEYS.ROOM_CODE);
    updateUrlRoomParam(null);
    setInvitedRoomCode('');
    setRoomState(null);
  }, [roomState, playerId]);

  return {
    playerId,
    nickname,
    setNickname,
    invitedRoomCode,
    roomState,
    isConnected,
    isLoading,
    errorMessage,
    clearError,
    createRoom,
    joinRoom,
    selectGame,
    configureImpostor,
    switchTeam,
    shuffleTeams,
    startGame,
    sendClue,
    pointCard,
    revealCard,
    passTurn,
    nextMatch,
    backToLobby,
    endMatch,
    noticeMessage,
    clearNotice,
    callImpostorVote,
    castImpostorVote,
    impostorRiskLocation,
    impostorGuessLocation,
    leaveRoom,
  };
}
