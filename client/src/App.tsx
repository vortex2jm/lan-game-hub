import React from 'react';
import { AlertTriangle, Info, X } from 'lucide-react';
import { GameBoardScreen } from './components/GameBoardScreen';
import { HomeScreen } from './components/HomeScreen';
import { LobbyScreen } from './components/LobbyScreen';
import { ImpostorBoard } from './components/ImpostorBoard';
import { useGameSocket } from './hooks/useGameSocket';

export const App: React.FC = () => {
  const {
    nickname,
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
    callImpostorVote,
    castImpostorVote,
    impostorRiskLocation,
    impostorGuessLocation,
    leaveRoom,
    endMatch,
    noticeMessage,
    clearNotice,
  } = useGameSocket();

  return (
    <div className="relative min-h-[100dvh] text-zinc-900">
      {/* Floating alert / operation error toast */}
      {errorMessage && (
        <div className="fixed top-4 left-1/2 -translate-x-1/2 z-50 w-[92%] max-w-md bg-[#E11D48] border-2 border-zinc-900 text-white px-4 py-3 rounded-xl shadow-[0_4px_0_0_#18181b] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-xs sm:text-sm font-bold">
            <AlertTriangle className="w-5 h-5 text-[#FACC15] shrink-0" />
            <span>{errorMessage}</span>
          </div>
          <button
            type="button"
            onClick={clearError}
            className="p-1.5 rounded-lg bg-zinc-900/20 hover:bg-zinc-900/40 text-white border border-zinc-900/30 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Room notice toast (host changes, dropped players, match ended) */}
      {noticeMessage && (
        <div className={`fixed ${errorMessage ? 'top-24' : 'top-4'} left-1/2 -translate-x-1/2 z-50 w-[92%] max-w-md bg-[#FACC15] border-2 border-zinc-900 text-zinc-900 px-4 py-3 rounded-xl shadow-[0_4px_0_0_#18181b] flex items-center justify-between gap-3`}>
          <div className="flex items-center gap-2.5 text-xs sm:text-sm font-bold">
            <Info className="w-5 h-5 shrink-0" />
            <span>{noticeMessage}</span>
          </div>
          <button
            type="button"
            onClick={clearNotice}
            className="p-1.5 rounded-lg bg-zinc-900/10 hover:bg-zinc-900/20 border border-zinc-900/30 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {!roomState ? (
        <HomeScreen
          initialNickname={nickname}
          invitedRoomCode={invitedRoomCode}
          isConnected={isConnected}
          isLoading={isLoading}
          onCreateRoom={createRoom}
          onJoinRoom={joinRoom}
        />
      ) : roomState.phase === 'LOBBY' ? (
        <LobbyScreen
          roomState={roomState}
          onSelectGame={selectGame}
          onConfigureImpostor={configureImpostor}
          onSwitchTeam={switchTeam}
          onShuffleTeams={shuffleTeams}
          onStartGame={startGame}
          onLeaveRoom={leaveRoom}
        />
      ) : roomState.currentGame === 'impostor' ? (
        <ImpostorBoard
          roomState={roomState}
          onCallVote={callImpostorVote}
          onCastVote={castImpostorVote}
          onRiskLocation={impostorRiskLocation}
          onGuessLocation={impostorGuessLocation}
          onNextMatch={nextMatch}
          onBackToLobby={backToLobby}
          onEndMatch={endMatch}
          onLeaveRoom={leaveRoom}
        />
      ) : (
        <GameBoardScreen
          roomState={roomState}
          onSendClue={sendClue}
          onPointCard={pointCard}
          onRevealCard={revealCard}
          onPassTurn={passTurn}
          onNextMatch={nextMatch}
          onBackToLobby={backToLobby}
          onEndMatch={endMatch}
          onLeaveRoom={leaveRoom}
        />
      )}
    </div>
  );
};

export default App;
