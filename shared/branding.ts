export const HUB_TITLE = 'LAN Game Hub';

export const BRANDING = {
  title: HUB_TITLE,
  subtitle: 'CENTRAL DE JOGOS // REDE LOCAL',
  version: 'v2.0 // LAN GAME HUB',
  games: {
    grid: {
      id: 'grid',
      title: 'Grade Tática',
      subtitle: 'Associação tática de palavras em grade 5×5 por equipes',
      minPlayers: 4,
      badge: 'EQUIPES 2v2+',
    },
    impostor: {
      id: 'impostor',
      title: 'O Impostor',
      subtitle: 'Dedução social, blefe e interrogatório contra o relógio',
      minPlayers: 3,
      badge: 'DEDUÇÃO SOCIAL',
    },
  },
  teams: {
    blue: {
      name: 'Esquadrão Azul',
      shortName: 'AZUL',
    },
    red: {
      name: 'Esquadrão Vermelho',
      shortName: 'VERMELHO',
    },
  },
  roles: {
    captain: 'Capitão de Inteligência',
    spokesperson: 'Porta-voz de Campo',
    agent: 'Agente Operacional',
  },
} as const;
