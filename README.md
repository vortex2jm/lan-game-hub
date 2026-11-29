# LAN Game Hub

A hub of multiplayer party games for your local network. One computer runs the server; everyone else joins from their phone's browser on the same Wi-Fi. No installs, no accounts, no internet required.

The game UI is in Brazilian Portuguese.

## Games

### Grade Tática (4+ players)

Team word-association game on a 5×5 board.

- Two teams (blue and red). The board has 25 words: 9 for the starting team, 8 for the other, 7 neutral and 1 assassin.
- Each team has a **captain**, the only one who sees the card colors. On their turn the captain gives a one-word clue and a number (e.g. `FRUTA – 2`).
- The **spokesperson** is the one who selects and confirms the card to reveal, after discussing with the other **agents**. The spokesperson role rotates among the agents every turn.
- The team gets up to `number` guesses and can end the turn early. Hitting a neutral or enemy card ends the turn; hitting the assassin loses the game.
- First team to reveal all of its cards wins. Captains rotate every match.

### O Impostor (3+ players)

Social deduction against the clock.

- Everyone gets the same secret **location** and a personal **occupation** in it, except the **impostor**, who gets nothing.
- Players take turns asking each other questions to expose the impostor without giving the location away.
- Each player can call one emergency vote per match. The impostor can reveal themselves at any time and try to guess the location.
- Your identity only shows while you hold your finger on the card, so nobody can peek at your phone.

## Features

- Real-time multiplayer over WebSocket (Socket.io).
- Rooms with 4-character codes, shareable via link or QR Code (generated locally).
- Automatic LAN IP detection so the invite link works from other devices.
- Authoritative server: clients only send intents; the server validates them and owns all game state and timers.
- Per-player state: each client only receives what its role is allowed to see (captains get card colors, the impostor never gets the location).
- Seamless reconnection: a player ID stored in `localStorage` puts you back in the same room, team and role.
- Mobile-first UI.

## Room and connection rules

- **Dropped connection:** the phone reconnects on its own and the player returns to the same room, team and role. For the first **2 minutes** nothing changes; other players see "reconectando…" next to their name.
- **After 2 minutes away:** the player is skipped.
  - If they were the host, the next connected player becomes host.
  - In Grade Tática, their captain or spokesperson role passes to the next player in the team's queue. If a team is left with fewer than 2 players, the match ends and everyone returns to the lobby.
  - In O Impostor, if they were the impostor, the match ends with no winner and the location is revealed. Anyone else is just left out of votes.
- **After 5 minutes away:** the player is removed from the room. A room with nobody left is deleted.
- **Leaving:** the "leave" button removes the player right away, with the same rules.
- **Ending a match:** the host can end a match at any time (flag button). Everyone returns to the lobby with no winner.
- **Server restart:** rooms live in memory, so restarting the container closes them. Players are sent back to the home screen with a notice.

## Tech stack

- **Client:** React, Vite, Tailwind CSS
- **Server:** Node.js, Express, Socket.io
- **Language:** TypeScript end to end, with Socket.io events typed in `shared/`

## Running

The hub is meant to run with Docker on the computer that will host the games.

**Requirements:** Docker with Compose, on a Linux host. The container uses host networking so the server can detect the machine's LAN IP for invite links and QR Codes.

```bash
git clone https://github.com/vortex2jm/lan-game-hub.git
cd lan-game-hub
docker compose up -d --build
```

Then open `http://<host-ip>:3000` on any device connected to the same network. The startup logs print the exact address:

```bash
docker compose logs -f
```

The container restarts automatically, including after a reboot. To stop it:

```bash
docker compose down
```

To update after pulling new changes, run `docker compose up -d --build` again.

### Configuration

Set these under `environment` in `docker-compose.yml`:

| Variable  | Default       | Description                                                                      |
|-----------|---------------|----------------------------------------------------------------------------------|
| `PORT`    | `3000`        | HTTP/WebSocket port                                                              |
| `HOST_IP` | auto-detected | LAN IP used in invite links and QR Codes, if detection picks the wrong interface |

## Development

Requires Node.js 18+.

```bash
npm install
npm run dev
```

Starts the server on `0.0.0.0:3000` and the Vite dev server on port `5173` with hot reload, exposed to the LAN and proxying `/socket.io`. Open the `Network` address printed in the terminal on any device on the same Wi-Fi.

## Project structure

```text
lan-game-hub/
├── client/
│   └── src/
│       ├── components/   # Screens: home, lobby, Grade Tática board, Impostor board, share modal
│       ├── hooks/        # useGameSocket: Socket.io connection, reconnection, actions
│       └── utils/        # QR Code generator
├── server/
│   ├── engines/          # Game rules: gridEngine.ts, impostorEngine.ts
│   ├── data/             # Word list and Impostor locations (PT-BR)
│   ├── roomManager.ts    # Rooms, players, connections; delegates to the engines
│   └── index.ts          # HTTP/WebSocket server, LAN IP detection, timer tick
└── shared/
    ├── branding.ts       # Hub/game titles, team and role names
    └── types.ts          # DTOs and typed Socket.io events
```

## Adding a game

1. Add its ID to `GameId` and its metadata to `BRANDING.games`.
2. Write an engine in `server/engines/` and wire it into `RoomManager`.
3. Add its events to `ClientToServerEvents` and a board component in `client/src/components/`.
