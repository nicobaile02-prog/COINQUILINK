(function (root) {
  const QZ = (root.QZ3D = root.QZ3D || {});

  const CATEGORIES = [
    { id: 'cultura',     name: 'Cultura Generale',       emoji: '🌍', color: '#3B82F6' },
    { id: 'cinema',      name: 'Cinema & Serie TV',      emoji: '🎬', color: '#E11D48' },
    { id: 'musica',      name: 'Musica & Pop',           emoji: '🎵', color: '#9333EA' },
    { id: 'scienza',     name: 'Scienza & Tech',         emoji: '🚀', color: '#0891B2' },
    { id: 'sport',       name: 'Sport',                  emoji: '⚽', color: '#16A34A' },
    { id: 'coinquilini', name: 'Curiosità & Coinquilini', emoji: '🏠', color: '#EA580C' }
  ];

  const ROUND_MODES = [
    { id: 'classic', name: 'Round Classico',  badge: '1× Punti',    mult: 1.0, timeSec: 15, desc: '15 secondi a domanda · punteggio standard + bonus rapidità.' },
    { id: 'blitz',   name: 'Domanda Lampo',   badge: '1.5× · 10s',  mult: 1.5, timeSec: 10, desc: 'Solo 10 secondi per rispondere! Riflessi pronti, +50% punti.' },
    { id: 'double',  name: 'Doppia Puntata',  badge: '2× Punti 🔥', mult: 2.0, timeSec: 15, desc: 'Round finale ad alta tensione: ogni risposta esatta vale DOPPIO!' }
  ];

  const ANSWER_META = [
    { idx: 0, letter: 'A', shape: '▲', label: 'Rosso',  hex: '#E11D48', cbHex: '#D55E00' },
    { idx: 1, letter: 'B', shape: '◆', label: 'Blu',    hex: '#2563EB', cbHex: '#0072B2' },
    { idx: 2, letter: 'C', shape: '●', label: 'Giallo', hex: '#D97706', cbHex: '#E69F00' },
    { idx: 3, letter: 'D', shape: '■', label: 'Verde',  hex: '#059669', cbHex: '#009E73' }
  ];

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

  // ============================================================================
  // DATABASE: 120 DOMANDE IN ITALIANO (20 PER CIASCUNA DELLE 6 CATEGORIE)
  // ============================================================================
  const QUESTIONS = [
    // --- 1. CULTURA GENERALE (20) ---
    { id: 'cg01', cat: 'cultura', q: 'Qual è la capitale dell’Australia?', a: ['Sydney', 'Melbourne', 'Canberra', 'Perth'], ok: 2 },
    { id: 'cg02', cat: 'cultura', q: 'In quale anno è caduto il Muro di Berlino?', a: ['1987', '1989', '1991', '1985'], ok: 1 },
    { id: 'cg03', cat: 'cultura', q: 'Qual è il fiume più lungo d’Italia?', a: ['Tevere', 'Adige', 'Arno', 'Po'], ok: 3 },
    { id: 'cg04', cat: 'cultura', q: 'Chi ha dipinto "La notte stellata"?', a: ['Claude Monet', 'Vincent van Gogh', 'Pablo Picasso', 'Salvador Dalí'], ok: 1 },
    { id: 'cg05', cat: 'cultura', q: 'Quale Paese europeo ha il maggior numero di isole?', a: ['Grecia', 'Norvegia', 'Svezia', 'Croazia'], ok: 2 },
    { id: 'cg06', cat: 'cultura', q: 'Quanti sono i colori dell’arcobaleno tradizionale?', a: ['6', '7', '8', '5'], ok: 1 },
    { id: 'cg07', cat: 'cultura', q: 'In quale città italiana si trova la Mole Antonelliana?', a: ['Milano', 'Torino', 'Genova', 'Bologna'], ok: 1 },
    { id: 'cg08', cat: 'cultura', q: 'Chi ha scritto "Il Piccolo Principe"?', a: ['Jules Verne', 'Victor Hugo', 'Antoine de Saint-Exupéry', 'Albert Camus'], ok: 2 },
    { id: 'cg09', cat: 'cultura', q: 'Qual è la valuta ufficiale del Giappone?', a: ['Won', 'Yuan', 'Yen', 'Baht'], ok: 2 },
    { id: 'cg10', cat: 'cultura', q: 'Quale oceano bagna le coste del Perù?', a: ['Atlantico', 'Pacifico', 'Indiano', 'Artico'], ok: 1 },
    { id: 'cg11', cat: 'cultura', q: 'Quante stelle compaiono sulla bandiera dell’Unione Europea?', a: ['10', '12', '15', '27'], ok: 1 },
    { id: 'cg12', cat: 'cultura', q: 'In che anno fu unificata l’Italia (Regno d’Italia)?', a: ['1848', '1861', '1870', '1918'], ok: 1 },
    { id: 'cg13', cat: 'cultura', q: 'Quale civiltà antica costruì Machu Picchu?', a: ['Maya', 'Aztechi', 'Inca', 'Olmec'], ok: 2 },
    { id: 'cg14', cat: 'cultura', q: 'Qual è il deserto caldo più esteso del mondo?', a: ['Gobi', 'Kalahari', 'Sahara', 'Arabico'], ok: 2 },
    { id: 'cg15', cat: 'cultura', q: 'Chi scolpì il "David" esposto alla Galleria dell’Accademia di Firenze?', a: ['Donatello', 'Bernini', 'Michelangelo', 'Canova'], ok: 2 },
    { id: 'cg16', cat: 'cultura', q: 'Quale lingua è parlata ufficialmente in Brasile?', a: ['Spagnolo', 'Portoghese', 'Francese', 'Italiano'], ok: 1 },
    { id: 'cg17', cat: 'cultura', q: 'Qual è la montagna più alta d’Europa (catena del Caucaso esclusa, Alpi)?', a: ['Monte Rosa', 'Cervino', 'Monte Bianco', 'Gran Paradiso'], ok: 2 },
    { id: 'cg18', cat: 'cultura', q: 'In quale museo di Parigi è custodita la Gioconda?', a: ['Musée d’Orsay', 'Louvre', 'Centre Pompidou', 'Rodin'], ok: 1 },
    { id: 'cg19', cat: 'cultura', q: 'Quale città è soprannominata "La Grande Mela"?', a: ['Chicago', 'Los Angeles', 'New York', 'Boston'], ok: 2 },
    { id: 'cg20', cat: 'cultura', q: 'Quanti giorni ha un anno bisestile?', a: ['364', '365', '366', '367'], ok: 2 },

    // --- 2. CINEMA & SERIE TV (20) ---
    { id: 'ci01', cat: 'cinema', q: 'Chi ha diretto "Inception" e "Interstellar"?', a: ['Denis Villeneuve', 'Christopher Nolan', 'Ridley Scott', 'Steven Spielberg'], ok: 1 },
    { id: 'ci02', cat: 'cinema', q: 'In quale città immaginaria si svolge "Stranger Things"?', a: ['Hawkins', 'Derry', 'Riverdale', 'Twin Peaks'], ok: 0 },
    { id: 'ci03', cat: 'cinema', q: 'Qual è il vero nome di Heisenberg in "Breaking Bad"?', a: ['Jesse Pinkman', 'Walter White', 'Saul Goodman', 'Hank Schrader'], ok: 1 },
    { id: 'ci04', cat: 'cinema', q: 'Quale film italiano ha vinto l’Oscar nel 1999 con Roberto Benigni?', a: ['Nuovo Cinema Paradiso', 'La Grande Bellezza', 'La Vita è Bella', 'Il Postino'], ok: 2 },
    { id: 'ci05', cat: 'cinema', q: 'Quante Gemme dell’Infinito esistono nel Marvel Cinematic Universe?', a: ['4', '5', '6', '7'], ok: 2 },
    { id: 'ci06', cat: 'cinema', q: 'Chi interpreta Jack Dawson in "Titanic"?', a: ['Brad Pitt', 'Leonardo DiCaprio', 'Matt Damon', 'Johnny Depp'], ok: 1 },
    { id: 'ci07', cat: 'cinema', q: 'Come si chiama il caffè dove si ritrovano i protagonisti di "Friends"?', a: ['MacLaren’s', 'Central Perk', 'Luke’s Diner', 'Monk’s'], ok: 1 },
    { id: 'ci08', cat: 'cinema', q: 'Quale studio giapponese ha prodotto "La città incantata"?', a: ['Toei Animation', 'Studio Ghibli', 'MAPPA', 'Kyoto Animation'], ok: 1 },
    { id: 'ci09', cat: 'cinema', q: 'In "Harry Potter", a quale casa appartiene Luna Lovegood?', a: ['Grifondoro', 'Tassorosso', 'Corvonero', 'Serpeverde'], ok: 2 },
    { id: 'ci10', cat: 'cinema', q: 'Qual è il cognome del protagonista della saga "Il Padrino"?', a: ['Soprano', 'Corleone', 'Montana', 'Barzini'], ok: 1 },
    { id: 'ci11', cat: 'cinema', q: 'In "The Office" (US), in quale città si trova la filiale della Dunder Mifflin?', a: ['Scranton', 'Stamford', 'Buffalo', 'Utica'], ok: 0 },
    { id: 'ci12', cat: 'cinema', q: 'Quale film coreano ha vinto l’Oscar come Miglior Film nel 2020?', a: ['Oldboy', 'Minari', 'Parasite', 'Train to Busan'], ok: 2 },
    { id: 'ci13', cat: 'cinema', q: 'Come si chiama il drago di Daenerys più grande in "Game of Thrones"?', a: ['Viserion', 'Rhaegal', 'Drogon', 'Balerion'], ok: 2 },
    { id: 'ci14', cat: 'cinema', q: 'Quale regista ha diretto "Pulp Fiction" e "Kill Bill"?', a: ['Martin Scorsese', 'Quentin Tarantino', 'Guy Ritchie', 'Coen Brothers'], ok: 1 },
    { id: 'ci15', cat: 'cinema', q: 'In "Matrix", quale pillola sceglie Neo per scoprire la verità?', a: ['Blu', 'Rossa', 'Verde', 'Bianca'], ok: 1 },
    { id: 'ci16', cat: 'cinema', q: 'Quale attore interpreta Tony Stark / Iron Man?', a: ['Chris Evans', 'Robert Downey Jr.', 'Mark Ruffalo', 'Chris Hemsworth'], ok: 1 },
    { id: 'ci17', cat: 'cinema', q: 'In "Squid Game", qual è il numero di tuta del protagonista Gi-hun?', a: ['001', '218', '456', '067'], ok: 2 },
    { id: 'ci18', cat: 'cinema', q: 'Quale film d’animazione Pixar parla delle emozioni dentro la mente di Riley?', a: ['Soul', 'Coco', 'Inside Out', 'Up'], ok: 2 },
    { id: 'ci19', cat: 'cinema', q: 'Chi ha composto la colonna sonora iconica di "Star Wars" e "Jurassic Park"?', a: ['Hans Zimmer', 'Ennio Morricone', 'John Williams', 'Danny Elfman'], ok: 2 },
    { id: 'ci20', cat: 'cinema', q: 'Come si chiama la serie italiana ambientata nel dietro le quinte della TV con René Ferretti?', a: ['Suburra', 'Boris', 'Gomorra', 'Romanzo Criminale'], ok: 1 },

    // --- 3. MUSICA & POP (20) ---
    { id: 'mu01', cat: 'musica', q: 'Quale band italiana ha vinto l’Eurovision Song Contest 2021?', a: ['Pinguini Tattici Nucleari', 'Måneskin', 'The Kolors', 'Coma_Cose'], ok: 1 },
    { id: 'mu02', cat: 'musica', q: 'Chi è il cantante della celebre "Bohemian Rhapsody"?', a: ['Elton John', 'David Bowie', 'Freddie Mercury', 'Mick Jagger'], ok: 2 },
    { id: 'mu03', cat: 'musica', q: 'Quale album di Michael Jackson è il più venduto di tutti i tempi?', a: ['Bad', 'Thriller', 'Dangerous', 'Off the Wall'], ok: 1 },
    { id: 'mu04', cat: 'musica', q: 'Quante corde ha una chitarra classica standard?', a: ['4', '5', '6', '7'], ok: 2 },
    { id: 'mu05', cat: 'musica', q: 'Chi canta "Brividi", vincitrice di Sanremo 2022?', a: ['Mahmood & Blanco', 'Marco Mengoni', 'Angelina Mango', 'Diodato'], ok: 0 },
    { id: 'mu06', cat: 'musica', q: 'Quale artista pop ha lanciato il "The Eras Tour"?', a: ['Dua Lipa', 'Taylor Swift', 'Ariana Grande', 'Billie Eilish'], ok: 1 },
    { id: 'mu07', cat: 'musica', q: 'In quale città inglese sono nati i Beatles?', a: ['Londra', 'Manchester', 'Liverpool', 'Birmingham'], ok: 2 },
    { id: 'mu08', cat: 'musica', q: 'Quale rapper italiano ha pubblicato l’album "Persona"?', a: ['Salmo', 'Marracash', 'Lazza', 'Sfera Ebbasta'], ok: 1 },
    { id: 'mu09', cat: 'musica', q: 'Quale duo francese di musica elettronica indossava caschi da robot?', a: ['Justice', 'Daft Punk', 'Air', 'Disclosure'], ok: 1 },
    { id: 'mu10', cat: 'musica', q: 'Chi ha scritto e cantato "Nel blu dipinto di blu (Volare)"?', a: ['Lucio Battisti', 'Domenico Modugno', 'Fabrizio De André', 'Adriano Celentano'], ok: 1 },
    { id: 'mu11', cat: 'musica', q: 'Quale band rock ha pubblicato l’iconico album "The Dark Side of the Moon"?', a: ['Led Zeppelin', 'Pink Floyd', 'Deep Purple', 'Nirvana'], ok: 1 },
    { id: 'mu12', cat: 'musica', q: 'Chi interpreta la hit globale "Blinding Lights"?', a: ['Bruno Mars', 'The Weeknd', 'Drake', 'Post Malone'], ok: 1 },
    { id: 'mu13', cat: 'musica', q: 'Quanti tasti ha un pianoforte moderno standard?', a: ['76', '84', '88', '92'], ok: 2 },
    { id: 'mu14', cat: 'musica', q: 'Quale cantautrice ha vinto Sanremo 2024 con "La noia"?', a: ['Annalisa', 'Elodie', 'Angelina Mango', 'Madame'], ok: 2 },
    { id: 'mu15', cat: 'musica', q: 'Quale gruppo K-Pop ha reso celebre "Dynamite"?', a: ['BLACKPINK', 'BTS', 'Stray Kids', 'EXO'], ok: 1 },
    { id: 'mu16', cat: 'musica', q: 'Quale cantautore bolognese ha scritto "Caruso"?', a: ['Vasco Rossi', 'Lucio Dalla', 'Cesare Cremonini', 'Francesco Guccini'], ok: 1 },
    { id: 'mu17', cat: 'musica', q: 'Quale strumento suonava principalmente Jimi Hendrix?', a: ['Batteria', 'Basso', 'Chitarra elettrica', 'Sassofono'], ok: 2 },
    { id: 'mu18', cat: 'musica', q: 'In quale festival musicale americano del 1969 si esibirono oltre 30 artisti leggendari?', a: ['Coachella', 'Woodstock', 'Glastonbury', 'Lollapalooza'], ok: 1 },
    { id: 'mu19', cat: 'musica', q: 'Chi è la voce di "Rolling in the Deep" e "Hello"?', a: ['Sia', 'Adele', 'Amy Winehouse', 'Lady Gaga'], ok: 1 },
    { id: 'mu20', cat: 'musica', q: 'Quale band grunge era guidata da Kurt Cobain?', a: ['Pearl Jam', 'Soundgarden', 'Nirvana', 'Foo Fighters'], ok: 2 },

    // --- 4. SCIENZA & TECH (20) ---
    { id: 'sc01', cat: 'scienza', q: 'Qual è il simbolo chimico dell’oro?', a: ['Ag', 'Au', 'Fe', 'Gd'], ok: 1 },
    { id: 'sc02', cat: 'scienza', q: 'Qual è il pianeta del Sistema Solare più vicino al Sole?', a: ['Venere', 'Marte', 'Mercurio', 'Terra'], ok: 2 },
    { id: 'sc03', cat: 'scienza', q: 'Cosa significa l’acronimo "HTTP" nel web?', a: ['HyperText Transfer Protocol', 'High Tech Transmission Port', 'Hyper Terminal Text Path', 'Host Transfer Tool Process'], ok: 0 },
    { id: 'sc04', cat: 'scienza', q: 'Quale gas costituisce circa il 78% dell’atmosfera terrestre?', a: ['Ossigeno', 'Anidride carbonica', 'Azoto', 'Argon'], ok: 2 },
    { id: 'sc05', cat: 'scienza', q: 'Quanti bit compongono 1 byte?', a: ['4', '8', '16', '32'], ok: 1 },
    { id: 'sc06', cat: 'scienza', q: 'Quale metallo è liquido a temperatura ambiente?', a: ['Alluminio', 'Mercurio', 'Rame', 'Stagno'], ok: 1 },
    { id: 'sc07', cat: 'scienza', q: 'In quale anno l’uomo è sbarcato per la prima volta sulla Luna?', a: ['1965', '1969', '1972', '1961'], ok: 1 },
    { id: 'sc08', cat: 'scienza', q: 'Qual è l’organo più esteso del corpo umano?', a: ['Fegato', 'Cervello', 'Pelle', 'Polmoni'], ok: 2 },
    { id: 'sc09', cat: 'scienza', q: 'Chi ha formulato la teoria della relatività generale?', a: ['Isaac Newton', 'Nikola Tesla', 'Albert Einstein', 'Galileo Galilei'], ok: 2 },
    { id: 'sc10', cat: 'scienza', q: 'Quale linguaggio di programmazione è nativo di tutti i browser web?', a: ['Python', 'JavaScript', 'C++', 'Swift'], ok: 1 },
    { id: 'sc11', cat: 'scienza', q: 'A quanti gradi Celsius bolle l’acqua a livello del mare?', a: ['90 °C', '95 °C', '100 °C', '110 °C'], ok: 2 },
    { id: 'sc12', cat: 'scienza', q: 'Qual è la velocità approssimativa della luce nel vuoto?', a: ['300.000 km/s', '150.000 km/s', '30.000 km/s', '1.000.000 km/s'], ok: 0 },
    { id: 'sc13', cat: 'scienza', q: 'Quale azienda ha progettato la prima console PlayStation?', a: ['Nintendo', 'Sega', 'Sony', 'Atari'], ok: 2 },
    { id: 'sc14', cat: 'scienza', q: 'Come si chiama la molecola che contiene il codice genetico?', a: ['ATP', 'DNA', 'CO2', 'H2O'], ok: 1 },
    { id: 'sc15', cat: 'scienza', q: 'Quale pianeta è famoso per la sua Grande Macchia Rossa?', a: ['Marte', 'Saturno', 'Giove', 'Nettuno'], ok: 2 },
    { id: 'sc16', cat: 'scienza', q: 'Che cosa misura l’unità di misura "Watt"?', a: ['Tensione', 'Potenza', 'Resistenza', 'Frequenza'], ok: 1 },
    { id: 'sc17', cat: 'scienza', q: 'Chi è considerata la prima programmatrice della storia?', a: ['Marie Curie', 'Ada Lovelace', 'Grace Hopper', 'Katherine Johnson'], ok: 1 },
    { id: 'sc18', cat: 'scienza', q: 'Quante ossa ha all’incirca lo scheletro umano adulto?', a: ['156', '206', '256', '306'], ok: 1 },
    { id: 'sc19', cat: 'scienza', q: 'Quale tecnologia grafica permette il rendering 3D nativo su canvas HTML5?', a: ['WebGL', 'SQL', 'FTP', 'SMTP'], ok: 0 },
    { id: 'sc20', cat: 'scienza', q: 'Quale pianeta del Sistema Solare ha il sistema di anelli più visibile?', a: ['Urano', 'Giove', 'Saturno', 'Venere'], ok: 2 },

    // --- 5. SPORT (20) ---
    { id: 'sp01', cat: 'sport', q: 'Quanti Mondiali di calcio ha vinto la Nazionale italiana?', a: ['3', '4', '5', '2'], ok: 1 },
    { id: 'sp02', cat: 'sport', q: 'Quanti giocatori per squadra scendono in campo nel basket?', a: ['5', '6', '7', '11'], ok: 0 },
    { id: 'sp03', cat: 'sport', q: 'In quale sport eccelle Jannik Sinner?', a: ['Nuoto', 'Tennis', 'Sci alpino', 'Scherma'], ok: 1 },
    { id: 'sp04', cat: 'sport', q: 'Quanti anelli compongono il simbolo olimpico?', a: ['4', '5', '6', '7'], ok: 1 },
    { id: 'sp05', cat: 'sport', q: 'Quale pilota italiano è soprannominato "Il Dottore" nella MotoGP?', a: ['Giacomo Agostini', 'Valentino Rossi', 'Pecco Bagnaia', 'Max Biaggi'], ok: 1 },
    { id: 'sp06', cat: 'sport', q: 'Quanto è lunga ufficialmente una maratona?', a: ['40,0 km', '42,195 km', '45,5 km', '38,2 km'], ok: 1 },
    { id: 'sp07', cat: 'sport', q: 'Quale squadra di Formula 1 ha sede a Maranello?', a: ['Lamborghini', 'Alfa Romeo', 'Ferrari', 'Maserati'], ok: 2 },
    { id: 'sp08', cat: 'sport', q: 'Quanti punti vale un tiro da fuori arco nel basket?', a: ['1', '2', '3', '4'], ok: 2 },
    { id: 'sp09', cat: 'sport', q: 'In quale città si sono svolte le Olimpiadi estive 2024?', a: ['Tokyo', 'Londra', 'Parigi', 'Los Angeles'], ok: 2 },
    { id: 'sp10', cat: 'sport', q: 'Quale nazione ha vinto i Mondiali di calcio 2022 in Qatar?', a: ['Francia', 'Brasile', 'Argentina', 'Spagna'], ok: 2 },
    { id: 'sp11', cat: 'sport', q: 'Quanti set servono per vincere una partita di pallavolo?', a: ['2', '3', '4', '5'], ok: 1 },
    { id: 'sp12', cat: 'sport', q: 'Quale tennista detiene il record di titoli vinti al Roland Garros?', a: ['Roger Federer', 'Rafael Nadal', 'Novak Djokovic', 'Carlos Alcaraz'], ok: 1 },
    { id: 'sp13', cat: 'sport', q: 'Nel calcio, quanto dura un tempo regolamentare?', a: ['40 minuti', '45 minuti', '50 minuti', '35 minuti'], ok: 1 },
    { id: 'sp14', cat: 'sport', q: 'Chi ha vinto l’oro olimpico nei 100 metri piani a Tokyo 2020?', a: ['Usain Bolt', 'Marcell Jacobs', 'Filippo Tortu', 'Noah Lyles'], ok: 1 },
    { id: 'sp15', cat: 'sport', q: 'Quale superficie si usa nel torneo di tennis di Wimbledon?', a: ['Terra rossa', 'Cemento', 'Erba', 'Sintetico'], ok: 2 },
    { id: 'sp16', cat: 'sport', q: 'Quanti giocatori formano una squadra di rugby a 15?', a: ['11', '13', '15', '17'], ok: 2 },
    { id: 'sp17', cat: 'sport', q: 'Quale ciclista indossa la "Maglia Rosa"?', a: ['Leader del Tour de France', 'Leader del Giro d’Italia', 'Leader della Vuelta', 'Campione del Mondo'], ok: 1 },
    { id: 'sp18', cat: 'sport', q: 'Quanti secondi ha una squadra NBA per effettuare un tiro?', a: ['14 secondi', '20 secondi', '24 secondi', '30 secondi'], ok: 2 },
    { id: 'sp19', cat: 'sport', q: 'In quale sport si usa il termine "Strike"?', a: ['Golf', 'Bowling', 'Pallanuoto', 'Curling'], ok: 1 },
    { id: 'sp20', cat: 'sport', q: 'Quale nuotatrice italiana è soprannominata "La Divina"?', a: ['Simona Quadarella', 'Federica Pellegrini', 'Benedetta Pilato', 'Tania Cagnotto'], ok: 1 },

    // --- 6. CURIOSITÀ & COINQUILINI (20) ---
    { id: 'cq01', cat: 'coinquilini', q: 'Qual è il nemico #1 universale del lavello in cucina alle 23:30?', a: ['La padella "a mollo"', 'Il bollitore vuoto', 'Lo scolapasta pulito', 'Il tostapane'], ok: 0 },
    { id: 'cq02', cat: 'coinquilini', q: 'Se finisci l’ultimo rotolo di carta igienica, qual è la mossa da vero MVP?', a: ['Lasciare il tubo vuoto', 'Mettere subito il rotolo nuovo', 'Scrivere domani sul gruppo', 'Chiudere la porta e scappare'], ok: 1 },
    { id: 'cq03', cat: 'coinquilini', q: 'Quale carta del Monopoly italiano classico è la proprietà più costosa?', a: ['Viale dei Giardini', 'Parco della Vittoria', 'Via Roma', 'Corso Raffaello'], ok: 1 },
    { id: 'cq04', cat: 'coinquilini', q: 'Nel gioco UNO ufficiale, quante carte compongono l’intero mazzo?', a: ['52', '84', '108', '120'], ok: 2 },
    { id: 'cq05', cat: 'coinquilini', q: 'Quale ingrediente NON fa parte della ricetta tradizionale della carbonara?', a: ['Guanciale', 'Pecorino Romano', 'Panna da cucina', 'Tuorlo d’uovo'], ok: 2 },
    { id: 'cq06', cat: 'coinquilini', q: 'Qual è l’unico cibo naturale che praticamente non scade mai?', a: ['Riso bianco', 'Miele', 'Olio d’oliva', 'Caffè macinato'], ok: 1 },
    { id: 'cq07', cat: 'coinquilini', q: 'Quante carte si ricevono all’inizio di una partita standard a UNO?', a: ['5', '6', '7', '8'], ok: 2 },
    { id: 'cq08', cat: 'coinquilini', q: 'Quale animale dorme fino a 20 ore al giorno ed è simbolo di relax?', a: ['Koala', 'Lupo', 'Cavallo', 'Delfino'], ok: 0 },
    { id: 'cq09', cat: 'coinquilini', q: 'A che temperatura si lava solitamente un bucato misto colorato per evitare disastri?', a: ['30 °C', '60 °C', '90 °C', '75 °C'], ok: 0 },
    { id: 'cq10', cat: 'coinquilini', q: 'Quale Paese ha inventato la pizza Margherita a Napoli nel 1889?', a: ['Grecia', 'Italia', 'Spagna', 'Francia'], ok: 1 },
    { id: 'cq11', cat: 'coinquilini', q: 'In quale anno è stato lanciato il gioco da tavolo Monopoly?', a: ['1935', '1958', '1972', '1910'], ok: 0 },
    { id: 'cq12', cat: 'coinquilini', q: 'Quale elettrodomestico consuma di più se lasciato aperto a lungo?', a: ['Frigorifero', 'Frullatore', 'Tostapane', 'Cappa'], ok: 0 },
    { id: 'cq13', cat: 'coinquilini', q: 'Qual è il formato di pasta più amato dagli studenti universitari fuorisede a mezzanotte?', a: ['Aglio, olio e peperoncino', 'Lasagne fatte a mano', 'Tortellini in brodo', 'Risotto allo zafferano'], ok: 0 },
    { id: 'cq14', cat: 'coinquilini', q: 'Quanti semi ci sono in un mazzo di carte italiane da Briscola?', a: ['2', '3', '4', '5'], ok: 2 },
    { id: 'cq15', cat: 'coinquilini', q: 'Nella Briscola italiana, quanti punti vale l’Asso?', a: ['10', '11', '12', '4'], ok: 1 },
    { id: 'cq16', cat: 'coinquilini', q: 'Cosa succede se mescoli bicarbonato e aceto per pulire lo scarico?', a: ['Diventa ghiaccio', 'Reazione effervescente', 'Diventa blu elettrico', 'Nulla'], ok: 1 },
    { id: 'cq17', cat: 'coinquilini', q: 'Qual è il vero significato dell’emoji "🫡" nelle chat di casa?', a: ['Ho già fatto il turno!', 'Ricevuto / agli ordini', 'Sto dormendo', 'Ho perso le chiavi'], ok: 1 },
    { id: 'cq18', cat: 'coinquilini', q: 'Quale caffè italiano si prepara con la classica moka sul fornello?', a: ['Caffè filtrato', 'Caffè della moka', 'Cold brew', 'Matcha'], ok: 1 },
    { id: 'cq19', cat: 'coinquilini', q: 'Qual è il metodo più equo per decidere chi butta la spazzatura stasera?', a: ['Sparire in camera', 'Chi arriva ultimo al Quiz!', 'Guardare il soffitto', 'Rimandare a lunedì'], ok: 1 },
    { id: 'cq20', cat: 'coinquilini', q: 'Quanti minuti dura in media un "5 minuti e libero il bagno" tra coinquilini?', a: ['5 minuti esatti', 'Almeno 20 minuti', '30 secondi', '2 minuti'], ok: 1 }
  ];

  QZ.CATEGORIES = CATEGORIES;
  QZ.ROUND_MODES = ROUND_MODES;
  QZ.ANSWER_META = ANSWER_META;
  QZ.AVATAR_TYPES = AVATAR_TYPES;
  QZ.normalizeAvatar = normalizeAvatar;
  QZ.QUESTIONS = QUESTIONS;
})(window);
