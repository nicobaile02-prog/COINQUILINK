(function (root) {
  const GL = (root.GL3D = root.GL3D || {});

  function formatEur(val) {
    const n = Math.round(Number(val) || 0);
    const sign = n < 0 ? '-' : '';
    const abs = Math.abs(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
    return `${sign}${abs} €`;
  }

  function formatDeltaEur(val) {
    const n = Math.round(Number(val) || 0);
    if (n === 0) return '0 €';
    const sign = n > 0 ? '+' : '-';
    const abs = Math.abs(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
    return `${sign}${abs} €`;
  }

  const LIFE_MAPS = [
    {
      id: 'classic_city',
      name: 'Valle Verde & Città',
      emoji: '🏙️',
      badge: 'Giorno',
      accent: '#10B981',
      bgGrad: 'linear-gradient(135deg, #0284C7 0%, #22C55E 100%)',
      desc: 'Fiume con diga e faro, grattacieli e pale eoliche'
    },
    {
      id: 'dino_volcano',
      name: 'Isola Preistorica',
      emoji: '🌋',
      badge: 'Vulcano',
      accent: '#F97316',
      bgGrad: 'linear-gradient(135deg, #EA580C 0%, #15803D 100%)',
      desc: 'Vulcano con lava, laguna e dinosauri nella giungla'
    },
    {
      id: 'haunted_hills',
      name: 'Valle Stregata',
      emoji: '👻',
      badge: 'Notte',
      accent: '#A855F7',
      bgGrad: 'linear-gradient(135deg, #1E1B4B 0%, #9333EA 100%)',
      desc: 'Notte lunare, luna park stregato e cascata magenta'
    }
  ];

  function normalizeMapId(mapId) {
    if (LIFE_MAPS.some(m => m.id === mapId)) return mapId;
    return 'classic_city';
  }

  const CAR_TYPES = [
    { id: 'rossa',  name: 'Spider Rossa',  emoji: '🏎️', color: '#EF4444', accent: '#FCA5A5' },
    { id: 'blu',    name: 'Coupé Blu',     emoji: '🚙', color: '#3B82F6', accent: '#93C5FD' },
    { id: 'verde',  name: 'Cabrio Verde',  emoji: '🚗', color: '#10B981', accent: '#6EE7B7' },
    { id: 'gialla', name: 'GT Gialla',     emoji: '🚕', color: '#F59E0B', accent: '#FDE68A' },
    { id: 'viola',  name: 'Berlina Viola', emoji: '🚘', color: '#8B5CF6', accent: '#C4B5FD' },
    { id: 'rosa',   name: 'Citycar Rosa',  emoji: '🎀', color: '#EC4899', accent: '#F9A8D4' }
  ];

  const TOKEN_FALLBACK_MAP = {
    pinguino: 'blu', gatto: 'rossa', cane: 'gialla', volpe: 'rossa',
    panda: 'verde', coniglio: 'rosa', gufo: 'viola', orso: 'gialla',
    capybara: 'verde', axolotl: 'rosa', procione: 'viola', shiba_inu: 'gialla'
  };

  function normalizeCarToken(token) {
    if (!token) return 'rossa';
    if (CAR_TYPES.some(c => c.id === token)) return token;
    return TOKEN_FALLBACK_MAP[token] || 'rossa';
  }

  const WHEEL_COLORS = [
    '#EF4444', '#F97316', '#F59E0B', '#10B981', '#06B6D4',
    '#3B82F6', '#6366F1', '#8B5CF6', '#EC4899', '#14B8A6'
  ];

  const TILE_META = {
    start:         { color: '#EAB308', badge: '🚗', name: 'Start' },
    payday:        { color: '#16A34A', badge: '💶', name: 'Giorno di Paga' },
    action:        { color: '#F59E0B', badge: '✨', name: 'Azione / Vita' },
    spin_to_win:   { color: '#2563EB', badge: '🎡', name: 'Gira per Vincere' },
    baby:          { color: '#EC4899', badge: '👶', name: 'Fiocco in Arrivo!' },
    twins:         { color: '#DB2777', badge: '👶👶', name: 'Gemelli!' },
    stop_grad:     { color: '#DC2626', badge: '🎓', name: 'STOP Laurea' },
    stop_marriage: { color: '#DC2626', badge: '💍', name: 'STOP Matrimonio' },
    stop_family:   { color: '#DC2626', badge: '🧭', name: 'STOP Bivio Vita' },
    stop_house:    { color: '#DC2626', badge: '🏡', name: 'STOP Acquisto Casa' },
    stop_career:   { color: '#DC2626', badge: '📈', name: 'STOP Scatto Carriera' },
    retire:        { color: '#1E293B', badge: '🏁', name: 'Pensione' }
  };

  // Tracciato panoramico fluido e bilanciato (zero incroci spezzati, curve morbide ovunque)
  const BOARD_TILES = [
    { id: 0,  type: 'start', label: 'START', sub: 'Università o Lavoro', x: -6.40, z: 5.05, next: [1, 11], zone: 'start' },

    // RAMO UNIVERSITÀ (1..10) - anello sinistro
    { id: 1,  type: 'action', label: 'Matricola', sub: 'Vita da campus', x: -7.30, z: 4.45, next: [2], zone: 'uni' },
    { id: 2,  type: 'action', label: 'Esame 30L', sub: 'Premio merito', x: -7.80, z: 3.55, next: [3], zone: 'uni' },
    { id: 3,  type: 'spin_to_win', label: 'Gira & Vinci', sub: 'Sfida 50.000 €', x: -7.68, z: 2.55, next: [4], zone: 'uni' },
    { id: 4,  type: 'action', label: 'Erasmus', sub: 'Esperienza estero', x: -6.95, z: 1.88, next: [5], zone: 'uni' },
    { id: 5,  type: 'action', label: 'Ripetizioni', sub: 'Lavoretto extra', x: -5.95, z: 1.82, next: [6], zone: 'uni' },
    { id: 6,  type: 'action', label: 'Borsa Studio', sub: 'Gettone Vita', x: -5.05, z: 2.22, next: [7], zone: 'uni' },
    { id: 7,  type: 'spin_to_win', label: 'Gira & Vinci', sub: 'Sfida 50.000 €', x: -4.40, z: 3.00, next: [8], zone: 'uni' },
    { id: 8,  type: 'action', label: 'Stage Finale', sub: 'Primi contatti', x: -3.85, z: 3.82, next: [9], zone: 'uni' },
    { id: 9,  type: 'action', label: 'Tesi Pronta', sub: 'Ultimo sforzo', x: -3.15, z: 4.38, next: [10], zone: 'uni' },
    { id: 10, type: 'stop_grad', label: 'STOP LAUREA', sub: 'Scegli Carriera', x: -2.25, z: 4.62, next: [15], isStop: true, zone: 'uni' },

    // RAMO LAVORO SUBITO (11..14) - corsia diretta inferiore
    { id: 11, type: 'payday', label: 'GIORNO PAGA', sub: 'Primo stipendio', x: -5.45, z: 5.50, next: [12], zone: 'work' },
    { id: 12, type: 'action', label: 'Primo Ufficio', sub: 'Nuovi colleghi', x: -4.48, z: 5.68, next: [13], zone: 'work' },
    { id: 13, type: 'spin_to_win', label: 'Gira & Vinci', sub: 'Sfida 50.000 €', x: -3.48, z: 5.65, next: [14], zone: 'work' },
    { id: 14, type: 'payday', label: 'GIORNO PAGA', sub: 'Incassa stipendio', x: -2.48, z: 5.45, next: [15], zone: 'work' },

    // VALLE INFERIORE (15..28)
    { id: 15, type: 'action', label: 'Nuova Vita', sub: 'Indipendenza', x: -1.35, z: 4.98, next: [16], zone: 'main' },
    { id: 16, type: 'payday', label: 'GIORNO PAGA', sub: 'Incassa stipendio', x: -0.42, z: 4.68, next: [17], zone: 'main' },
    { id: 17, type: 'action', label: 'Weekend', sub: 'Gita fuori porta', x: 0.52, z: 4.45, next: [18], zone: 'main' },
    { id: 18, type: 'action', label: 'Aperitivo', sub: 'Serata amici', x: 1.48, z: 4.40, next: [19], zone: 'main' },
    { id: 19, type: 'spin_to_win', label: 'Gira & Vinci', sub: 'Sfida 50.000 €', x: 2.45, z: 4.58, next: [20], zone: 'main' },
    { id: 20, type: 'action', label: 'Incontro', sub: 'Scocca la scintilla', x: 3.38, z: 4.88, next: [21], zone: 'main' },
    { id: 21, type: 'stop_marriage', label: 'MATRIMONIO', sub: 'STOP - Fiori d\'arancio', x: 4.32, z: 5.12, next: [22], isStop: true, zone: 'main' },
    { id: 22, type: 'payday', label: 'GIORNO PAGA', sub: 'Incassa stipendio', x: 5.28, z: 5.08, next: [23], zone: 'main' },
    { id: 23, type: 'action', label: 'Luna di Miele', sub: 'Viaggio da sogno', x: 6.18, z: 4.72, next: [24], zone: 'main' },
    { id: 24, type: 'action', label: 'Trasloco', sub: 'Scatoloni ovunque', x: 6.92, z: 4.12, next: [25], zone: 'main' },
    { id: 25, type: 'spin_to_win', label: 'Gira & Vinci', sub: 'Sfida 50.000 €', x: 7.38, z: 3.30, next: [26], zone: 'main' },
    { id: 26, type: 'payday', label: 'GIORNO PAGA', sub: 'Incassa stipendio', x: 7.52, z: 2.38, next: [27], zone: 'main' },
    { id: 27, type: 'stop_house', label: 'COMPRA CASA', sub: 'STOP - Agenzia', x: 7.35, z: 1.52, next: [28], isStop: true, zone: 'main' },
    {
      id: 28, type: 'stop_family', label: 'BIVIO VITA', sub: 'Famiglia o Carriera',
      x: 7.02, z: 0.80, next: [29, 40],
      branchLabels: ['👨‍👩‍👧‍👦 Strada della Famiglia', '💼 Strada della Carriera'],
      branchDescs: ['Più figli e Gettoni Vita segreti', 'Più Giorni di Paga e Scatto Carriera'],
      isStop: true, zone: 'main'
    },

    // STRADA DELLA FAMIGLIA - PONTE ESTERNO & ARCO NORD ISOLA (29..39)
    { id: 29, type: 'baby', label: 'È NATO!', sub: '+1 Peg & 10.000 €', x: 7.12, z: -0.18, next: [30], babies: 1, zone: 'family' },
    { id: 30, type: 'action', label: 'Cameretta', sub: 'Gettone Vita', x: 6.82, z: -1.12, next: [31], zone: 'family' },
    { id: 31, type: 'action', label: 'Asilo Nido', sub: 'Primi passi', x: 6.12, z: -1.80, next: [32], zone: 'family' },
    { id: 32, type: 'twins', label: 'GEMELLI!', sub: '+2 Peg & 20.000 €', x: 5.22, z: -2.18, next: [33], babies: 2, zone: 'family' },
    { id: 33, type: 'payday', label: 'GIORNO PAGA', sub: 'Incassa stipendio', x: 4.25, z: -2.35, next: [34], zone: 'family' },
    { id: 34, type: 'action', label: 'Vacanza Mare', sub: 'Ricordi d\'oro', x: 3.28, z: -2.32, next: [35], zone: 'family' },
    { id: 35, type: 'spin_to_win', label: 'Gira & Vinci', sub: 'Sfida 50.000 €', x: 2.32, z: -2.18, next: [36], zone: 'family' },
    { id: 36, type: 'baby', label: 'NUOVO BEBÈ', sub: '+1 Peg & 10.000 €', x: 1.35, z: -2.02, next: [37], babies: 1, zone: 'family' },
    { id: 37, type: 'action', label: 'Festa Scuola', sub: 'Gettone Vita', x: 0.38, z: -1.90, next: [38], zone: 'family' },
    { id: 38, type: 'payday', label: 'GIORNO PAGA', sub: 'Incassa stipendio', x: -0.58, z: -1.88, next: [39], zone: 'family' },
    { id: 39, type: 'action', label: 'Pranzo Domenica', sub: 'Famiglia riunita', x: -1.52, z: -1.92, next: [49], zone: 'family' },

    // STRADA DELLA CARRIERA - PONTE INTERNO & ARCO DOWNTOWN (40..48)
    { id: 40, type: 'payday', label: 'GIORNO PAGA', sub: 'Incassa stipendio', x: 6.02, z: 0.52, next: [41], zone: 'career' },
    { id: 41, type: 'action', label: 'Progetto Top', sub: 'Bonus azienda', x: 5.32, z: -0.22, next: [42], zone: 'career' },
    { id: 42, type: 'spin_to_win', label: 'Gira & Vinci', sub: 'Sfida 50.000 €', x: 4.52, z: -0.82, next: [43], zone: 'career' },
    { id: 43, type: 'payday', label: 'GIORNO PAGA', sub: 'Incassa stipendio', x: 3.60, z: -1.08, next: [44], zone: 'career' },
    { id: 44, type: 'action', label: 'Congresso', sub: 'Networking', x: 2.65, z: -1.10, next: [45], zone: 'career' },
    { id: 45, type: 'stop_career', label: 'SCATTO CARRIERA', sub: 'STOP - Aumento o Cambio', x: 1.68, z: -0.98, next: [46], isStop: true, zone: 'career' },
    { id: 46, type: 'payday', label: 'GIORNO PAGA', sub: 'Nuovo stipendio', x: 0.72, z: -0.85, next: [47], zone: 'career' },
    { id: 47, type: 'action', label: 'Premio Annuale', sub: 'Gettone Vita', x: -0.25, z: -0.88, next: [48], zone: 'career' },
    { id: 48, type: 'payday', label: 'GIORNO PAGA', sub: 'Incassa stipendio', x: -1.22, z: -1.12, next: [49], zone: 'career' },

    // DOPPIA S CENTRALE (49..65)
    { id: 49, type: 'action', label: 'Nuovo Capitolo', sub: 'Ricominciano le sfide', x: -2.42, z: -1.65, next: [50], zone: 'main' },
    { id: 50, type: 'payday', label: 'GIORNO PAGA', sub: 'Incassa stipendio', x: -2.55, z: -2.62, next: [51], zone: 'main' },
    { id: 51, type: 'action', label: 'Ristrutturazione', sub: 'Lavori in casa', x: -1.85, z: -3.32, next: [52], zone: 'main' },
    { id: 52, type: 'baby', label: 'FIOCCHETTO!', sub: '+1 Peg & 10.000 €', x: -0.90, z: -3.55, next: [53], babies: 1, zone: 'main' },
    { id: 53, type: 'action', label: 'Auto Nuova', sub: 'Comfort di viaggio', x: 0.08, z: -3.52, next: [54], zone: 'main' },
    { id: 54, type: 'stop_house', label: 'SECONDA CASA', sub: 'STOP - Immobiliare', x: 1.05, z: -3.40, next: [55], isStop: true, zone: 'main' },
    { id: 55, type: 'action', label: 'Investimento', sub: 'Mercati in movimento', x: 2.02, z: -3.38, next: [56], zone: 'main' },
    { id: 56, type: 'payday', label: 'GIORNO PAGA', sub: 'Incassa stipendio', x: 2.96, z: -3.56, next: [57], zone: 'main' },
    { id: 57, type: 'action', label: 'Gala Benefico', sub: 'Gettone Vita', x: 3.70, z: -4.10, next: [58], zone: 'main' },
    { id: 58, type: 'spin_to_win', label: 'Gira & Vinci', sub: 'Sfida 50.000 €', x: 3.72, z: -4.92, next: [59], zone: 'main' },
    { id: 59, type: 'action', label: 'Crociera', sub: 'Relax sul mare', x: 2.96, z: -5.32, next: [60], zone: 'main' },
    { id: 60, type: 'twins', label: 'GEMELLI!', sub: '+2 Peg & 20.000 €', x: 2.02, z: -5.22, next: [61], babies: 2, zone: 'main' },
    { id: 61, type: 'action', label: 'Hobby Creativo', sub: 'Gettone Vita', x: 1.10, z: -4.98, next: [62], zone: 'main' },
    { id: 62, type: 'payday', label: 'GIORNO PAGA', sub: 'Incassa stipendio', x: 0.20, z: -4.72, next: [63], zone: 'main' },
    { id: 63, type: 'action', label: 'Anniversario', sub: 'Festa grande', x: -0.70, z: -4.48, next: [64], zone: 'main' },
    { id: 64, type: 'action', label: 'Bilancio', sub: 'Verso il traguardo', x: -1.60, z: -4.34, next: [65], zone: 'main' },
    {
      id: 65, type: 'stop_family', label: 'ULTIMO BIVIO', sub: 'Rischio o Serenità',
      x: -2.50, z: -4.28, next: [66, 72],
      branchLabels: ['🎲 Strada del Rischio', '🌿 Strada della Serenità'],
      branchDescs: ['Più Gira per Vincere e colpi di scena', 'Stipendi sicuri e acquisto casa finale'],
      isStop: true, zone: 'main'
    },

    // RAMO RISCHIO (66..71) - arco superiore fluido
    { id: 66, type: 'spin_to_win', label: 'Gira & Vinci', sub: 'Sfida 50.000 €', x: -3.42, z: -4.65, next: [67], zone: 'end' },
    { id: 67, type: 'action', label: 'Borsa Valori', sub: 'Alti e bassi', x: -4.38, z: -4.82, next: [68], zone: 'end' },
    { id: 68, type: 'spin_to_win', label: 'Gira & Vinci', sub: 'Sfida 50.000 €', x: -5.30, z: -4.62, next: [69], zone: 'end' },
    { id: 69, type: 'payday', label: 'GIORNO PAGA', sub: 'Incassa stipendio', x: -6.00, z: -4.02, next: [70], zone: 'end' },
    { id: 70, type: 'action', label: 'Startup Exit', sub: 'Gettone Vita', x: -6.40, z: -3.22, next: [71], zone: 'end' },
    { id: 71, type: 'spin_to_win', label: 'Gira & Vinci', sub: 'Sfida 50.000 €', x: -6.68, z: -2.42, next: [78], zone: 'end' },

    // RAMO SERENITÀ (72..77) - arco inferiore fluido
    { id: 72, type: 'payday', label: 'GIORNO PAGA', sub: 'Incassa stipendio', x: -3.28, z: -3.68, next: [73], zone: 'end' },
    { id: 73, type: 'action', label: 'Orto Bio', sub: 'Gettone Vita', x: -3.95, z: -3.02, next: [74], zone: 'end' },
    { id: 74, type: 'action', label: 'Viaggio Orient', sub: 'Gettone Vita', x: -4.58, z: -2.35, next: [75], zone: 'end' },
    { id: 75, type: 'stop_house', label: 'CASA VACANZE', sub: 'STOP - Ultima Casa', x: -5.22, z: -1.72, next: [76], isStop: true, zone: 'end' },
    { id: 76, type: 'payday', label: 'GIORNO PAGA', sub: 'Incassa stipendio', x: -5.88, z: -1.28, next: [77], zone: 'end' },
    { id: 77, type: 'action', label: 'Libro Memorie', sub: 'Gettone Vita', x: -6.62, z: -1.25, next: [78], zone: 'end' },

    // TRAGUARDO FINALE A SCACCHI IN ALTO A SINISTRA (78..79)
    { id: 78, type: 'payday', label: 'ULTIMA PAGA', sub: 'Liquidazione TFR', x: -7.18, z: -1.75, next: [79], zone: 'end' },
    { id: 79, type: 'retire', label: 'TRAGUARDO', sub: 'Villa o Tenuta', x: -7.98, z: -1.68, next: [], isStop: true, zone: 'end' }
  ];

  const CAREER_CARDS = [
    { id: 'c_med',  title: 'Medico Chirurgo',       icon: '🩺', degreeRequired: true,  salary: 100000, maxSalary: 140000, desc: 'Turni intensi ma stipendio ai vertici.' },
    { id: 'c_ing',  title: 'Ingegnere AI',          icon: '🤖', degreeRequired: true,  salary: 90000,  maxSalary: 130000, desc: 'Progetti algoritmi e sistemi del futuro.' },
    { id: 'c_avv',  title: 'Avvocato Penalista',    icon: '⚖️', degreeRequired: true,  salary: 90000,  maxSalary: 120000, desc: 'Brillante in aula e parcelle d\'oro.' },
    { id: 'c_arch', title: 'Architetto Urbano',     icon: '🏛️', degreeRequired: true,  salary: 80000,  maxSalary: 110000, desc: 'Disegni skyline sostenibili in tutta Europa.' },
    { id: 'c_pil',  title: 'Pilota di Linea',       icon: '✈️', degreeRequired: true,  salary: 95000,  maxSalary: 130000, desc: 'Voli intercontinentali e vista sulle nuvole.' },
    { id: 'c_fin',  title: 'Direttore Finanziario', icon: '📊', degreeRequired: true,  salary: 100000, maxSalary: 140000, desc: 'Gestisci capitali e fusioni aziendali.' },
    { id: 'c_ric',  title: 'Ricercatore Biomedico', icon: '🧬', degreeRequired: true,  salary: 80000,  maxSalary: 110000, desc: 'Innovazione scientifica e brevetti.' },
    { id: 'c_vet',  title: 'Veterinario Clinico',   icon: '🐾', degreeRequired: true,  salary: 75000,  maxSalary: 105000, desc: 'Clinica privata amatissima nel quartiere.' },
    { id: 'c_chef', title: 'Chef Stellato',         icon: '👨‍🍳', degreeRequired: false, salary: 65000,  maxSalary: 100000, desc: 'Cucina d\'autore e ristorante sempre pieno.' },
    { id: 'c_des',  title: 'UX/UI Designer',        icon: '🎨', degreeRequired: false, salary: 60000,  maxSalary: 95000,  desc: 'Prototipi rapidi e interfacce premiate.' },
    { id: 'c_atl',  title: 'Atleta Professionista', icon: '🏅', degreeRequired: false, salary: 70000,  maxSalary: 110000, desc: 'Sponsorizzazioni, podi e adrenalina.' },
    { id: 'c_fot',  title: 'Fotografo Freelance',   icon: '📸', degreeRequired: false, salary: 50000,  maxSalary: 85000,  desc: 'Reportage di viaggio e campagne moda.' },
    { id: 'c_mec',  title: 'Meccanico Racing',      icon: '🔧', degreeRequired: false, salary: 55000,  maxSalary: 90000,  desc: 'Motori preparati nei box di gara.' },
    { id: 'c_ora',  title: 'Artigiano Orafo',       icon: '💎', degreeRequired: false, salary: 60000,  maxSalary: 95000,  desc: 'Bottega storica di gioielli su misura.' },
    { id: 'c_pt',   title: 'Personal Trainer',      icon: '🏋️', degreeRequired: false, salary: 50000,  maxSalary: 80000,  desc: 'Clientela VIP e programmi su misura.' },
    { id: 'c_cre',  title: 'Creator Digitale',      icon: '🎬', degreeRequired: false, salary: 55000,  maxSalary: 100000, desc: 'Community enorme e collaborazioni brand.' }
  ];

  const HOUSE_CARDS = [
    { id: 'h_mono',  title: 'Monolocale in Centro',    icon: '🏢', price: 100000, sellValue: 130000, desc: 'Piccolo ma a due passi dalla metro.' },
    { id: 'h_bilo',  title: 'Bilocale Vintage',        icon: '🏠', price: 140000, sellValue: 180000, desc: 'Pavimenti in graniglia e balconcino fiorito.' },
    { id: 'h_loft',  title: 'Loft Industriale',        icon: '🏭', price: 180000, sellValue: 230000, desc: 'Open space con travi a vista e lucernari.' },
    { id: 'h_schie', title: 'Villetta a Schiera',      icon: '🏡', price: 200000, sellValue: 260000, desc: 'Giardino privato e barbecue la domenica.' },
    { id: 'h_trul',  title: 'Trullo in Valle d\'Itria', icon: '⛺', price: 160000, sellValue: 220000, desc: 'Pietra bianca e ulivi secolari.' },
    { id: 'h_chal',  title: 'Chalet sulle Dolomiti',   icon: '🏔️', price: 240000, sellValue: 310000, desc: 'Camino acceso e piste da sci sotto casa.' },
    { id: 'h_att',   title: 'Attico Panoramico',       icon: '🌆', price: 280000, sellValue: 360000, desc: 'Terrazza di 80 mq con vista tramonto.' },
    { id: 'h_cas',   title: 'Casale in Toscana',       icon: '🍷', price: 300000, sellValue: 390000, desc: 'Vigneto privato tra le colline del Chianti.' },
    { id: 'h_mare',  title: 'Casa in Costiera',        icon: '🌊', price: 340000, sellValue: 440000, desc: 'Limonaia e discesa privata al mare.' },
    { id: 'h_villa', title: 'Villa con Piscina',       icon: '🏊', price: 400000, sellValue: 520000, desc: 'Parco alberato, piscina a sfioro e spa.' },
    { id: 'h_pal',   title: 'Palazzo Storico',         icon: '🏰', price: 460000, sellValue: 600000, desc: 'Affreschi originali e corte interna.' },
    { id: 'h_pent',  title: 'Penthouse Vista Cupola',  icon: '👑', price: 520000, sellValue: 680000, desc: 'L\'immobile più esclusivo della capitale.' }
  ];

  const ACTION_CARDS = [
    { id: 'a1',  title: 'Rimborso 730!',         icon: '🧾', delta:  25000, type: 'gain',        text: 'Il commercialista porta ottime notizie: incassi un rimborso fiscale inatteso!' },
    { id: 'a2',  title: 'Multa ZTL in Centro',   icon: '🚓', delta: -15000, type: 'pay',         text: 'Hai attraversato il varco attivo senza accorgertene. Paghi sanzione e spese.' },
    { id: 'a3',  title: 'Torneo di Calcetto',    icon: '⚽', delta:  20000, type: 'gain',        text: 'Gol decisivo al 90°! Vinci il premio del torneo aziendale.' },
    { id: 'a4',  title: 'Guasto alla Caldaia',   icon: '🔥', delta: -20000, type: 'pay',         text: 'Proprio a dicembre serve il tecnico d\'urgenza. Spesa imprevista!' },
    { id: 'a5',  title: 'Eredità della Prozia',  icon: '📜', delta:  50000, type: 'gain',        text: 'La prozia ti ha lasciato un vecchio libretto postale pieno di sorprese!' },
    { id: 'a6',  title: 'Vacanza in Giappone',   icon: '🗾', delta: -30000, type: 'pay',         text: 'Tokyo, Kyoto e Shinkansen: viaggio indimenticabile ma il portafoglio piange!' },
    { id: 'a7',  title: 'Carte Collezionabili!', icon: '🃏', delta:  35000, type: 'gain',        text: 'Trovi in soffitta una scatola di carte vintage rarissime e le vendi all\'asta.' },
    { id: 'a8',  title: 'Cena Stellata',         icon: '🍽️', delta: -15000, type: 'pay',         text: 'Offri la cena degustazione a tutta la tavolata per festeggiare.' },
    { id: 'a9',  title: 'Brevetto Approvato',    icon: '💡', delta:  45000, type: 'gain',        text: 'Una tua idea nata per gioco viene acquistata da una grande azienda!' },
    { id: 'a10', title: 'Rifacimento Facciata',  icon: '🏗️', delta: -25000, type: 'pay',         text: 'L\'assemblea di condominio delibera lavori straordinari immediati.' },
    { id: 'a11', title: 'Lotteria di Quartiere', icon: '🎟️', delta:  30000, type: 'gain',        text: 'Il biglietto comprato al bar sotto casa è quello vincente!' },
    { id: 'a12', title: 'Concerto a San Siro',   icon: '🎸', delta: -10000, type: 'pay',         text: 'Biglietti VIP sottopalco e trasferta con gli amici.' },
    { id: 'a13', title: 'Consulenza Lampo',      icon: '💻', delta:  40000, type: 'gain',        text: 'Risolvi un problema critico in un weekend: fattura saldata subito!' },
    { id: 'a14', title: 'Tagliando & Gomme',     icon: '🛞', delta: -15000, type: 'pay',         text: 'Revisione completa dell\'auto prima del ponte estivo.' },
    { id: 'a15', title: 'Mostra Fotografica',    icon: '🖼️', delta:  25000, type: 'gain',        text: 'Le tue stampe vanno sold-out alla galleria di quartiere!' },
    { id: 'a16', title: 'Festa a Sorpresa',      icon: '🎉', delta:  10000, type: 'collect_all', text: 'È il tuo compleanno! Ogni altro giocatore ti fa un regalo da 10.000 €.' },
    { id: 'a17', title: 'Colletta Regalo',       icon: '🎁', delta: -10000, type: 'pay_all',     text: 'Organizzi una cena per tutti: offri 10.000 € a ciascun giocatore.' },
    { id: 'a18', title: 'Premio Innovazione',    icon: '🏆', delta:  60000, type: 'gain',        text: 'Il tuo progetto vince il bando nazionale per l\'innovazione!' },
    { id: 'a19', title: 'Corso di Cucina',       icon: '🍝', delta: -10000, type: 'pay',         text: 'Impari i segreti della pasta fresca fatta a mano.' },
    { id: 'a20', title: 'Dividendi Azionari',    icon: '📈', delta:  35000, type: 'gain',        text: 'I tuoi risparmi investiti maturano un ottimo rendimento annuo.' },
    { id: 'a21', title: 'Dentista Imprevisto',   icon: '🦷', delta: -20000, type: 'pay',         text: 'Controllo urgente e nuova corona: sorriso smagliante, conto salato.' },
    { id: 'a22', title: 'Libro Bestseller',      icon: '📚', delta:  45000, type: 'gain',        text: 'Il tuo manuale scala le classifiche e incassi le royalty!' },
    { id: 'a23', title: 'Weekend in Barchetta',  icon: '⛵', delta: -15000, type: 'pay',         text: 'Noleggio barca a vela all\'Isola d\'Elba con tramonto epico.' },
    { id: 'a24', title: 'Bonus Produzione',      icon: '💼', delta:  30000, type: 'gain',        text: 'Obiettivi superati del 140%: arriva il premio extra in busta paga!' },
    { id: 'a25', title: 'Donazione Canile',      icon: '🐶', delta: -10000, type: 'pay',         text: 'Sostieni il rifugio locale: un gesto che vale oro (e un Gettone Vita!).' },
    { id: 'a26', title: 'Quiz Televisivo',       icon: '📺', delta:  50000, type: 'gain',        text: 'Indovini la parola finale in diretta TV e porti a casa il montepremi!' },
    { id: 'a27', title: 'Smartphone Rotto',      icon: '📱', delta: -10000, type: 'pay',         text: 'Caduta fatale sul sanpietrino: serve subito il modello nuovo.' },
    { id: 'a28', title: 'Affitto Breve',         icon: '🔑', delta:  20000, type: 'gain',        text: 'Ospiti turisti durante le festività e incassi un extra immediato.' }
  ];

  const LIFE_TOKEN_POOL = [
    10000, 10000, 10000, 10000,
    20000, 20000, 20000, 20000, 20000, 20000,
    30000, 30000, 30000, 30000, 30000,
    40000, 40000, 40000, 40000,
    50000, 50000, 50000
  ];

  GL.formatEur = formatEur;
  GL.formatDeltaEur = formatDeltaEur;
  GL.LIFE_MAPS = LIFE_MAPS;
  GL.normalizeMapId = normalizeMapId;
  GL.CAR_TYPES = CAR_TYPES;
  GL.normalizeCarToken = normalizeCarToken;
  GL.WHEEL_COLORS = WHEEL_COLORS;
  GL.TILE_META = TILE_META;
  GL.BOARD_TILES = BOARD_TILES;
  GL.CAREER_CARDS = CAREER_CARDS;
  GL.HOUSE_CARDS = HOUSE_CARDS;
  GL.ACTION_CARDS = ACTION_CARDS;
  GL.LIFE_TOKEN_POOL = LIFE_TOKEN_POOL;
})(window);
