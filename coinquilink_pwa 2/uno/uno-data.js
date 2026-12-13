(function (root) {
  const U = (root.UNO3D = root.UNO3D || {});

  const COLORS = {
    rosso:  { id: 'rosso',  label: 'Rosso',  hex: '#EF4444', dark: '#B91C1C', cbIcon: '▲', cbName: 'Triangolo' },
    verde:  { id: 'verde',  label: 'Verde',  hex: '#10B981', dark: '#047857', cbIcon: '●', cbName: 'Cerchio' },
    blu:    { id: 'blu',    label: 'Blu',    hex: '#3B82F6', dark: '#1D4ED8', cbIcon: '■', cbName: 'Quadrato' },
    giallo: { id: 'giallo', label: 'Giallo', hex: '#F59E0B', dark: '#B45309', cbIcon: '◆', cbName: 'Rombo' },
    wild:   { id: 'wild',   label: 'Jolly',  hex: '#1E293B', dark: '#0F172A', cbIcon: '★', cbName: 'Stella' }
  };

  const PLAY_COLORS = ['rosso', 'verde', 'blu', 'giallo'];

  const SPECIAL_META = {
    skip:    { id: 'skip',    label: 'Salta',           short: '⊘',  points: 20, desc: 'Il giocatore successivo salta il turno.' },
    reverse: { id: 'reverse', label: 'Inverti',         short: '⇄',  points: 20, desc: 'Inverte la direzione (in 2 giocatori vale come Salta).' },
    draw2:   { id: 'draw2',   label: 'Pesca Due (+2)',  short: '+2', points: 20, desc: 'Il giocatore successivo pesca 2 carte e salta il turno.' },
    wild:    { id: 'wild',    label: 'Jolly Colore',    short: '🌈', points: 50, desc: 'Scegli il nuovo colore attivo.' },
    wild4:   { id: 'wild4',   label: 'Jolly +4',        short: '+4', points: 50, desc: 'Scegli il colore: il successivo pesca 4 carte e salta.' }
  };

  const AVATAR_TYPES = [
    { id: 'pinguino',  label: 'Pinguino',  emoji: '🐧', color: '#3B82F6' },
    { id: 'gatto',     label: 'Gatto',     emoji: '🐱', color: '#EF4444' },
    { id: 'shiba_inu', label: 'Shiba Inu', emoji: '🐶', color: '#F59E0B' },
    { id: 'capybara',  label: 'Capibara',  emoji: '🦫', color: '#10B981' },
    { id: 'axolotl',   label: 'Axolotl',   emoji: '🦎', color: '#EC4899' },
    { id: 'procione',  label: 'Procione',  emoji: '🦝', color: '#8B5CF6' }
  ];

  function normalizeAvatar(token) {
    if (!token) return 'pinguino';
    if (AVATAR_TYPES.some(a => a.id === token)) return token;
    return 'pinguino';
  }

  function shuffleFisherYates(arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = a[i];
      a[i] = a[j];
      a[j] = tmp;
    }
    return a;
  }

  /**
   * Crea il mazzo ufficiale UNO da esattamente 108 carte:
   * - Per ciascuno dei 4 colori (Rosso, Verde, Blu, Giallo):
   *   1x "0", 2x "1".."9", 2x "skip", 2x "reverse", 2x "draw2" (25 * 4 = 100)
   * - 4x "wild" (Jolly) + 4x "wild4" (Jolly +4) = 8
   * Totale = 108 carte.
   */
  function createOfficialDeck() {
    const deck = [];
    let seq = 1;

    for (const color of PLAY_COLORS) {
      deck.push({ id: `u_${seq++}`, color, type: 'number', value: '0', points: 0 });
      for (let n = 1; n <= 9; n++) {
        deck.push({ id: `u_${seq++}`, color, type: 'number', value: String(n), points: n });
        deck.push({ id: `u_${seq++}`, color, type: 'number', value: String(n), points: n });
      }
      for (const sp of ['skip', 'reverse', 'draw2']) {
        deck.push({ id: `u_${seq++}`, color, type: sp, value: sp, points: 20 });
        deck.push({ id: `u_${seq++}`, color, type: sp, value: sp, points: 20 });
      }
    }

    for (let i = 0; i < 4; i++) {
      deck.push({ id: `u_${seq++}`, color: 'wild', type: 'wild', value: 'wild', points: 50 });
      deck.push({ id: `u_${seq++}`, color: 'wild', type: 'wild4', value: 'wild4', points: 50 });
    }

    return deck;
  }

  function cardPoints(card) {
    if (!card) return 0;
    if (typeof card.points === 'number') return card.points;
    if (card.type === 'number') return Number(card.value) || 0;
    return SPECIAL_META[card.type]?.points || 0;
  }

  function formatCardLabel(card) {
    if (!card) return '';
    if (card.type === 'number') return `${COLORS[card.color]?.label || ''} ${card.value}`;
    const sp = SPECIAL_META[card.type]?.label || card.value;
    return card.color === 'wild' ? sp : `${sp} ${COLORS[card.color]?.label || ''}`;
  }

  function cardSymbol(card) {
    if (!card) return '';
    if (card.type === 'number') return card.value;
    return SPECIAL_META[card.type]?.short || '?';
  }

  U.COLORS = COLORS;
  U.PLAY_COLORS = PLAY_COLORS;
  U.SPECIAL_META = SPECIAL_META;
  U.AVATAR_TYPES = AVATAR_TYPES;
  U.normalizeAvatar = normalizeAvatar;
  U.shuffleFisherYates = shuffleFisherYates;
  U.createOfficialDeck = createOfficialDeck;
  U.cardPoints = cardPoints;
  U.formatCardLabel = formatCardLabel;
  U.cardSymbol = cardSymbol;
})(window);
