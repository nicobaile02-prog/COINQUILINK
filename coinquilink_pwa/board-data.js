(function (root) {
  const MP = (root.MP3D = root.MP3D || {});

  MP.COLOR_GROUPS = {
    brown:     { hex: '#8B4513', name: 'Marrone',    ids: [1, 3] },
    lightblue: { hex: '#7CC7E8', name: 'Azzurro',    ids: [6, 8, 9] },
    pink:      { hex: '#D93A96', name: 'Fucsia',     ids: [11, 13, 14] },
    orange:    { hex: '#F7941D', name: 'Arancione',  ids: [16, 18, 19] },
    red:       { hex: '#E31E24', name: 'Rosso',      ids: [21, 23, 24] },
    yellow:    { hex: '#FFED00', name: 'Giallo',     ids: [26, 27, 29] },
    green:     { hex: '#1CA64C', name: 'Verde',      ids: [31, 32, 34] },
    darkblue:  { hex: '#0066B3', name: 'Blu',        ids: [37, 39] }
  };

  MP.PLAYER_COLORS = ['#EF4444', '#3B82F6', '#10B981', '#F59E0B', '#A855F7', '#EC4899'];

  MP.TOKEN_TYPES = [
    { id: 'pinguino',  label: 'Pinguino',  emoji: '🐧' },
    { id: 'gatto',     label: 'Gatto',     emoji: '🐱' },
    { id: 'shiba_inu', label: 'Shiba Inu', emoji: '🐶' },
    { id: 'capybara',  label: 'Capibara',  emoji: '🦫' },
    { id: 'axolotl',   label: 'Axolotl',   emoji: '🦎' },
    { id: 'procione',  label: 'Procione',  emoji: '🦝' }
  ];

  MP.SPACES = [
    { id: 0,  name: 'VIA!',                    type: 'go' },
    { id: 1,  name: 'Vicolo Corto',            type: 'property', group: 'brown',     price: 60,  mortgage: 30,  houseCost: 50,  rent: [2, 10, 30, 90, 160, 250] },
    { id: 2,  name: 'Probabilità',             type: 'chest' },
    { id: 3,  name: 'Vicolo Stretto',          type: 'property', group: 'brown',     price: 60,  mortgage: 30,  houseCost: 50,  rent: [4, 20, 60, 180, 320, 450] },
    { id: 4,  name: 'Tassa Patrimoniale',      type: 'tax',      amount: 200 },
    { id: 5,  name: 'Stazione Sud',            type: 'railroad', price: 200, mortgage: 100 },
    { id: 6,  name: 'Bastioni Gran Sasso',     type: 'property', group: 'lightblue', price: 100, mortgage: 50,  houseCost: 50,  rent: [6, 30, 90, 270, 400, 550] },
    { id: 7,  name: 'Imprevisti',              type: 'chance' },
    { id: 8,  name: 'Viale Monterosa',         type: 'property', group: 'lightblue', price: 100, mortgage: 50,  houseCost: 50,  rent: [6, 30, 90, 270, 400, 550] },
    { id: 9,  name: 'Piazza Vesuvio',          type: 'property', group: 'lightblue', price: 120, mortgage: 60,  houseCost: 50,  rent: [8, 40, 100, 300, 450, 600] },
    { id: 10, name: 'Prigione / Transito',     type: 'jail' },
    { id: 11, name: 'Via Accademia',           type: 'property', group: 'pink',      price: 140, mortgage: 70,  houseCost: 100, rent: [10, 50, 150, 450, 625, 750] },
    { id: 12, name: 'Società Elettrica',       type: 'utility',  price: 150, mortgage: 75 },
    { id: 13, name: 'Corso Raffaello',         type: 'property', group: 'pink',      price: 140, mortgage: 70,  houseCost: 100, rent: [10, 50, 150, 450, 625, 750] },
    { id: 14, name: 'Via Dante',               type: 'property', group: 'pink',      price: 160, mortgage: 80,  houseCost: 100, rent: [12, 60, 180, 500, 700, 900] },
    { id: 15, name: 'Stazione Ovest',          type: 'railroad', price: 200, mortgage: 100 },
    { id: 16, name: 'Via Marco Polo',          type: 'property', group: 'orange',    price: 180, mortgage: 90,  houseCost: 100, rent: [14, 70, 200, 550, 750, 950] },
    { id: 17, name: 'Probabilità',             type: 'chest' },
    { id: 18, name: 'Corso Magellano',         type: 'property', group: 'orange',    price: 180, mortgage: 90,  houseCost: 100, rent: [14, 70, 200, 550, 750, 950] },
    { id: 19, name: 'Largo Colombo',           type: 'property', group: 'orange',    price: 200, mortgage: 100, houseCost: 100, rent: [16, 80, 220, 600, 800, 1000] },
    { id: 20, name: 'Parcheggio Gratuito',     type: 'free' },
    { id: 21, name: 'Viale Europa',            type: 'property', group: 'red',       price: 220, mortgage: 110, houseCost: 150, rent: [18, 90, 250, 700, 875, 1050] },
    { id: 22, name: 'Imprevisti',              type: 'chance' },
    { id: 23, name: 'Corso Sempione',          type: 'property', group: 'red',       price: 220, mortgage: 110, houseCost: 150, rent: [18, 90, 250, 700, 875, 1050] },
    { id: 24, name: 'Largo Augusto',           type: 'property', group: 'red',       price: 240, mortgage: 120, houseCost: 150, rent: [20, 100, 300, 750, 925, 1100] },
    { id: 25, name: 'Stazione Nord',           type: 'railroad', price: 200, mortgage: 100 },
    { id: 26, name: 'Via Roma',                type: 'property', group: 'yellow',    price: 260, mortgage: 130, houseCost: 150, rent: [22, 110, 330, 800, 975, 1150] },
    { id: 27, name: 'Corso Impero',            type: 'property', group: 'yellow',    price: 260, mortgage: 130, houseCost: 150, rent: [22, 110, 330, 800, 975, 1150] },
    { id: 28, name: 'Società Acqua Potabile',  type: 'utility',  price: 150, mortgage: 75 },
    { id: 29, name: 'Piazza Giulio Cesare',    type: 'property', group: 'yellow',    price: 280, mortgage: 140, houseCost: 150, rent: [24, 120, 360, 850, 1025, 1200] },
    { id: 30, name: 'Andate in Prigione!',     type: 'gotojail' },
    { id: 31, name: 'Viale Traiano',           type: 'property', group: 'green',     price: 300, mortgage: 150, houseCost: 200, rent: [26, 130, 390, 900, 1100, 1275] },
    { id: 32, name: 'Viale Costantino',        type: 'property', group: 'green',     price: 300, mortgage: 150, houseCost: 200, rent: [26, 130, 390, 900, 1100, 1275] },
    { id: 33, name: 'Probabilità',             type: 'chest' },
    { id: 34, name: 'Viale dei Giardini',      type: 'property', group: 'green',     price: 320, mortgage: 160, houseCost: 200, rent: [28, 150, 450, 1000, 1200, 1400] },
    { id: 35, name: 'Stazione Est',            type: 'railroad', price: 200, mortgage: 100 },
    { id: 36, name: 'Imprevisti',              type: 'chance' },
    { id: 37, name: 'Via del Corso',           type: 'property', group: 'darkblue',  price: 350, mortgage: 175, houseCost: 200, rent: [35, 175, 500, 1100, 1300, 1500] },
    { id: 38, name: 'Tassa di Lusso',          type: 'tax',      amount: 100 },
    { id: 39, name: 'Parco della Vittoria',    type: 'property', group: 'darkblue',  price: 400, mortgage: 200, houseCost: 200, rent: [50, 200, 600, 1400, 1700, 2000] }
  ];

  // ============================================================================
  // MAZZO PROBABILITÀ (16 CARTE)
  // ============================================================================
  const mazzoProbabilita = [
    {
      id: 'prob_01',
      mazzo: 'probabilita',
      tipo: 'moveTo',
      testo: 'Avanzate fino al "VIA!" (ritirate 200 €).',
      valore: 0,
      target: 0,
      extra: { passaDalVia: true }
    },
    {
      id: 'prob_02',
      mazzo: 'probabilita',
      tipo: 'cash',
      testo: 'Errore della Banca a vostro favore: incassate 200 €.',
      valore: 200,
      target: null,
      extra: null
    },
    {
      id: 'prob_03',
      mazzo: 'probabilita',
      tipo: 'cash',
      testo: 'Spese mediche: pagate 50 €.',
      valore: -50,
      target: null,
      extra: null
    },
    {
      id: 'prob_04',
      mazzo: 'probabilita',
      tipo: 'cash',
      testo: 'Dalla vendita di azioni ricavate 50 €.',
      valore: 50,
      target: null,
      extra: null
    },
    {
      id: 'prob_05',
      mazzo: 'probabilita',
      tipo: 'goojf',
      testo: 'Uscite gratis di prigione: questa carta può essere conservata fino al momento di servirsene, oppure venduta.',
      valore: 0,
      target: null,
      extra: { conservabile: true }
    },
    {
      id: 'prob_06',
      mazzo: 'probabilita',
      tipo: 'jail',
      testo: 'Andate in prigione direttamente e senza passare dal "VIA!".',
      valore: 0,
      target: 10,
      extra: { passaDalVia: false }
    },
    {
      id: 'prob_07',
      mazzo: 'probabilita',
      tipo: 'collectAll',
      testo: 'È il vostro compleanno: ogni giocatore vi regala 10 €.',
      valore: 10,
      target: null,
      extra: null
    },
    {
      id: 'prob_08',
      mazzo: 'probabilita',
      tipo: 'cash',
      testo: 'Rimborso tassa sul reddito: incassate 20 €.',
      valore: 20,
      target: null,
      extra: null
    },
    {
      id: 'prob_09',
      mazzo: 'probabilita',
      tipo: 'cash',
      testo: 'Maturano le cedole delle vostre azioni: incassate 100 €.',
      valore: 100,
      target: null,
      extra: null
    },
    {
      id: 'prob_10',
      mazzo: 'probabilita',
      tipo: 'cash',
      testo: "Pagate l'assicurazione sulla vita: pagate 100 €.",
      valore: -100,
      target: null,
      extra: null
    },
    {
      id: 'prob_11',
      mazzo: 'probabilita',
      tipo: 'cash',
      testo: 'Pagate la retta ospedaliera: pagate 100 €.',
      valore: -100,
      target: null,
      extra: null
    },
    {
      id: 'prob_12',
      mazzo: 'probabilita',
      tipo: 'cash',
      testo: 'Pagate le tasse scolastiche: pagate 50 €.',
      valore: -50,
      target: null,
      extra: null
    },
    {
      id: 'prob_13',
      mazzo: 'probabilita',
      tipo: 'cash',
      testo: 'Ricevete 25 € per una consulenza.',
      valore: 25,
      target: null,
      extra: null
    },
    {
      id: 'prob_14',
      mazzo: 'probabilita',
      tipo: 'cash',
      testo: 'Avete vinto il secondo premio in un concorso di bellezza: incassate 10 €.',
      valore: 10,
      target: null,
      extra: null
    },
    {
      id: 'prob_15',
      mazzo: 'probabilita',
      tipo: 'cash',
      testo: 'Ereditate 100 €.',
      valore: 100,
      target: null,
      extra: null
    },
    {
      id: 'prob_16',
      mazzo: 'probabilita',
      tipo: 'repairs',
      testo: 'Siete incaricati di eseguire lavori di manutenzione su tutti i vostri edifici: pagate 40 € per ogni casa e 115 € per ogni albergo che possedete.',
      valore: 0,
      target: null,
      extra: { casa: 40, albergo: 115 }
    }
  ];

  // ============================================================================
  // MAZZO IMPREVISTI (16 CARTE - INCLUSA DOPPIA COPIA STAZIONE PIÙ VICINA)
  // ============================================================================
  const mazzoImprevisti = [
    {
      id: 'imp_01',
      mazzo: 'imprevisti',
      tipo: 'moveTo',
      testo: 'Avanzate fino al "VIA!" (ritirate 200 €).',
      valore: 0,
      target: 0,
      extra: { passaDalVia: true }
    },
    {
      id: 'imp_02',
      mazzo: 'imprevisti',
      tipo: 'moveTo',
      testo: 'Andate fino a Parco della Vittoria (se passate dal "VIA!" ritirate 200 €).',
      valore: 0,
      target: 39,
      extra: { passaDalVia: true }
    },
    {
      id: 'imp_03',
      mazzo: 'imprevisti',
      tipo: 'moveTo',
      testo: 'Andate fino a Via Accademia: se passate dal "VIA!" ritirate 200 €.',
      valore: 0,
      target: 11,
      extra: { passaDalVia: true }
    },
    {
      id: 'imp_04',
      mazzo: 'imprevisti',
      tipo: 'moveTo',
      testo: 'Andate fino a Largo Colombo: se passate dal "VIA!" ritirate 200 €.',
      valore: 0,
      target: 19,
      extra: { passaDalVia: true }
    },
    {
      id: 'imp_05',
      mazzo: 'imprevisti',
      tipo: 'moveTo',
      testo: 'Andate fino alla Stazione Sud: se passate dal "VIA!" ritirate 200 €.',
      valore: 0,
      target: 5,
      extra: { passaDalVia: true }
    },
    {
      id: 'imp_06',
      mazzo: 'imprevisti',
      tipo: 'nearest',
      testo: "Andate alla stazione più vicina: se è libera potete acquistarla dalla Banca; se è di un altro giocatore, pagate al proprietario il doppio dell'affitto normale (se passate dal \"VIA!\" ritirate 200 €).",
      valore: 0,
      target: null,
      extra: { categoria: 'railroad', moltiplicatore: 2, passaDalVia: true }
    },
    {
      id: 'imp_07',
      mazzo: 'imprevisti',
      tipo: 'nearest',
      testo: "Andate alla stazione più vicina: se è libera potete acquistarla dalla Banca; se è di un altro giocatore, pagate al proprietario il doppio dell'affitto normale (se passate dal \"VIA!\" ritirate 200 €).",
      valore: 0,
      target: null,
      extra: { categoria: 'railroad', moltiplicatore: 2, passaDalVia: true }
    },
    {
      id: 'imp_08',
      mazzo: 'imprevisti',
      tipo: 'nearest',
      testo: 'Andate fino alla società più vicina (Elettrica o Acqua Potabile): se è libera potete acquistarla; se è di un altro giocatore, lanciate i dadi e pagate al proprietario 10 volte il punteggio ottenuto (se passate dal "VIA!" ritirate 200 €).',
      valore: 0,
      target: null,
      extra: { categoria: 'utility', moltiplicatore: 10, lanciaDadi: true, passaDalVia: true }
    },
    {
      id: 'imp_09',
      mazzo: 'imprevisti',
      tipo: 'cash',
      testo: 'La Banca vi paga gli interessi del vostro conto: incassate 50 €.',
      valore: 50,
      target: null,
      extra: null
    },
    {
      id: 'imp_10',
      mazzo: 'imprevisti',
      tipo: 'goojf',
      testo: 'Uscite gratis di prigione: questa carta può essere conservata fino al momento di servirsene, oppure venduta.',
      valore: 0,
      target: null,
      extra: { conservabile: true }
    },
    {
      id: 'imp_11',
      mazzo: 'imprevisti',
      tipo: 'moveRel',
      testo: 'Fate 3 passi indietro.',
      valore: -3,
      target: null,
      extra: { passaDalVia: false }
    },
    {
      id: 'imp_12',
      mazzo: 'imprevisti',
      tipo: 'jail',
      testo: 'Andate in prigione direttamente e senza passare dal "VIA!".',
      valore: 0,
      target: 10,
      extra: { passaDalVia: false }
    },
    {
      id: 'imp_13',
      mazzo: 'imprevisti',
      tipo: 'repairs',
      testo: 'Dovete effettuare riparazioni su tutte le vostre proprietà: pagate 25 € per ogni casa e 100 € per ogni albergo che possedete.',
      valore: 0,
      target: null,
      extra: { casa: 25, albergo: 100 }
    },
    {
      id: 'imp_14',
      mazzo: 'imprevisti',
      tipo: 'cash',
      testo: 'Multa per eccesso di velocità: pagate 15 €.',
      valore: -15,
      target: null,
      extra: null
    },
    {
      id: 'imp_15',
      mazzo: 'imprevisti',
      tipo: 'payAll',
      testo: 'Siete stati eletti presidente del consiglio di amministrazione: pagate 50 € a ogni giocatore.',
      valore: 50,
      target: null,
      extra: null
    },
    {
      id: 'imp_16',
      mazzo: 'imprevisti',
      tipo: 'cash',
      testo: 'Maturano le vostre cedole: incassate 150 €.',
      valore: 150,
      target: null,
      extra: null
    }
  ];

  MP.mazzoProbabilita = mazzoProbabilita;
  MP.mazzoImprevisti = mazzoImprevisti;
  MP.CHANCE_CARDS = mazzoImprevisti;
  MP.CHEST_CARDS = mazzoProbabilita;
})(window);
