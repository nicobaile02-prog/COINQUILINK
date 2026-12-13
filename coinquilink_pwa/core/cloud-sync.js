(function (root) {
  const HOUSE_META_KEY = 'coinquilink_cloud_house_v1';

  let cloudMeta = (() => {
    try { return JSON.parse(localStorage.getItem(HOUSE_META_KEY) || 'null'); } catch (_) { return null; }
  })();

  let sb = null;
  let houseChannel = null;
  let applyingRemote = false;
  let saveDebounce = null;
  let lastSyncedVersion = 0;
  let readyResolve = null;
  const readyPromise = new Promise((res) => { readyResolve = res; });

  function genInviteCode() {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let out = '';
    for (let i = 0; i < 6; i++) out += chars[Math.floor(Math.random() * chars.length)];
    return out;
  }

  function persistMeta() {
    try {
      if (cloudMeta) localStorage.setItem(HOUSE_META_KEY, JSON.stringify(cloudMeta));
      else localStorage.removeItem(HOUSE_META_KEY);
    } catch (_) {}
  }

  function dataUrlToBlob(dataUrl) {
    const parts = dataUrl.split(',');
    const mimeMatch = parts[0].match(/:(.*?);/);
    const mime = mimeMatch ? mimeMatch[1] : 'image/jpeg';
    const bstr = atob(parts[1]);
    const u8 = new Uint8Array(bstr.length);
    for (let i = 0; i < bstr.length; i++) u8[i] = bstr.charCodeAt(i);
    return new Blob([u8], { type: mime });
  }

  async function uploadInlinePhotos(state) {
    if (!sb || !cloudMeta?.houseId || !state) return false;
    const bucket = (root.CQL_CLOUD_CONFIG?.STORAGE_BUCKET) || 'chore-proofs';
    let changed = false;

    const uploadOne = async (dataUrl, prefix, metaInfo = null) => {
      try {
        const blob = dataUrlToBlob(dataUrl);
        const path = `${cloudMeta.houseId}/${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}.jpg`;
        const { error } = await sb.storage.from(bucket).upload(path, blob, {
          contentType: blob.type || 'image/jpeg',
          upsert: true
        });
        if (error) {
          console.warn('[CQLCloud] Storage upload error:', error.message);
          return null;
        }
        const { data: pub } = sb.storage.from(bucket).getPublicUrl(path);
        const publicUrl = pub?.publicUrl || null;
        if (publicUrl && metaInfo) {
          sb.from('chore_proofs').insert({
            house_id: cloudMeta.houseId,
            task_id: String(metaInfo.taskId || prefix),
            task_title: String(metaInfo.title || 'Faccenda'),
            submitted_by: String(metaInfo.userId || state.me || 'member'),
            photo_url: publicUrl,
            status: 'pending',
            reward_pts: Number(metaInfo.pts || 15)
          }).then(() => {}).catch(() => {});
        }
        return publicUrl;
      } catch (e) {
        console.warn('[CQLCloud] uploadOne exception:', e);
        return null;
      }
    };

    if (Array.isArray(state.tasks)) {
      for (const t of state.tasks) {
        if (typeof t.ph === 'string' && t.ph.startsWith('data:image/')) {
          const url = await uploadOne(t.ph, 'task_' + (t.id || 'x'), {
            taskId: t.id, title: t.t, userId: t.who || state.me, pts: t.pts || 15
          });
          if (url) { t.ph = url; changed = true; }
        }
      }
    }
    if (Array.isArray(state.repairs)) {
      for (const r of state.repairs) {
        if (typeof r.ph === 'string' && r.ph.startsWith('data:image/')) {
          const url = await uploadOne(r.ph, 'repair_' + (r.id || 'x'));
          if (url) { r.ph = url; changed = true; }
        }
      }
    }
    if (Array.isArray(state.reports)) {
      for (const rep of state.reports) {
        if (typeof rep.evidence === 'string' && rep.evidence.startsWith('data:image/')) {
          const url = await uploadOne(rep.evidence, 'report_' + (rep.id || 'x'));
          if (url) { rep.evidence = url; changed = true; }
        }
      }
    }
    return changed;
  }

  async function syncMembersTable(state) {
    if (!sb || !cloudMeta?.houseId || !Array.isArray(state?.members)) return;
    try {
      const rows = state.members.map((m, idx) => ({
        id: String(m.id),
        house_id: cloudMeta.houseId,
        name: String(m.name || 'Coinquilino'),
        avatar: String(m.sp || 'pinguino'),
        role: idx === 0 ? 'admin' : 'member',
        points: Number(m.monthPt || m.us || 0),
        coins: Number(m.coins != null ? m.coins : 200),
        updated_at: new Date().toISOString()
      }));
      if (rows.length) {
        await sb.from('house_members').upsert(rows, { onConflict: 'house_id,id' });
      }
    } catch (_) {}
  }

  async function pushStateNow() {
    if (!sb || !cloudMeta?.houseId || applyingRemote) return;
    const S = root.__CQL_GET_STATE?.();
    if (!S || !Array.isArray(S.members) || !S.members.length) return;

    const uploaded = await uploadInlinePhotos(S);
    if (uploaded) {
      try { root.__CQL_SAVE_LOCAL_ONLY?.(); } catch (_) {}
    }

    const sharedState = JSON.parse(JSON.stringify(S));
    delete sharedState.me;
    // Non sovrascrivere lo step locale degli altri dispositivi con step 2 se hanno già aperto la casa
    delete sharedState.step;

    const nextVer = (lastSyncedVersion || 0) + 1;
    lastSyncedVersion = nextVer;

    const { error } = await sb
      .from('houses')
      .update({
        name: S.house?.name || cloudMeta.name || 'Casa Coinquilink',
        state_json: sharedState,
        version: nextVer,
        updated_at: new Date().toISOString()
      })
      .eq('id', cloudMeta.houseId);

    if (!error) {
      syncMembersTable(S);
    } else {
      console.warn('[CQLCloud] pushStateNow error:', error.message);
    }
  }

  function onLocalSave() {
    if (!sb || !cloudMeta?.houseId || applyingRemote) return;
    clearTimeout(saveDebounce);
    saveDebounce = setTimeout(() => { pushStateNow(); }, 350);
  }

  function ensureLocalMemberInHouse(incoming, overrideProf = null) {
    if (!incoming || !Array.isArray(incoming.members)) return;
    const myProfile = overrideProf || root.__CQL_GET_MY_PROFILE?.() || {
      id: 'u_' + Math.random().toString(36).slice(2, 7),
      name: 'Coinquilino',
      sp: 'capybara',
      ar: 'turbo'
    };
    let existing = incoming.members.find(m => m.id === myProfile.id);
    if (!existing) {
      const used = new Set(incoming.members.map(m => m.sp));
      const allSp = ['gatto', 'cane', 'rana', 'volpe', 'pinguino', 'panda', 'capybara', 'axolotl', 'shiba_inu'];
      const chosenSp = !used.has(myProfile.sp)
        ? myProfile.sp
        : (allSp.find(s => !used.has(s)) || myProfile.sp);
      existing = {
        id: myProfile.id,
        name: myProfile.name || 'Coinquilino',
        sp: chosenSp,
        ar: myProfile.ar || 'turbo',
        us: 0,
        monthPt: 0,
        done: 0,
        rescues: 0,
        apprGiven: 0,
        stars: 0,
        inf: [],
        debt: 0,
        selfAt: 0,
        coins: 200
      };
      incoming.members.push(existing);

      // Riassegna equamente le faccende 'todo' ancora non fatte così anche il nuovo coinquilino ha le sue!
      if (Array.isArray(incoming.tasks) && incoming.tasks.length > 0) {
        const todoTasks = incoming.tasks.filter(t => t.st === 'todo');
        const share = Math.max(1, Math.floor(todoTasks.length / incoming.members.length));
        for (let i = 0; i < share && i < todoTasks.length; i++) {
          todoTasks[todoTasks.length - 1 - i].who = myProfile.id;
        }
      }
    } else if (overrideProf?.name) {
      existing.name = overrideProf.name;
      if (overrideProf.sp) existing.sp = overrideProf.sp;
      if (overrideProf.ar) existing.ar = overrideProf.ar;
    }

    incoming.me = myProfile.id;
    incoming.step = 3;
    return myProfile.id;
  }

  function applyRemoteHouseRow(row, { isJoining = false, overrideProf = null } = {}) {
    if (!row || !row.state_json || typeof row.state_json !== 'object') return false;
    if (!isJoining && row.version && row.version <= lastSyncedVersion) return false;
    lastSyncedVersion = row.version || lastSyncedVersion;

    const curS = root.__CQL_GET_STATE?.() || {};
    applyingRemote = true;
    try {
      const incoming = JSON.parse(JSON.stringify(row.state_json));
      if (!Array.isArray(incoming.members) || !incoming.members.length) {
        return false;
      }

      if (incoming.house && typeof incoming.house === 'object' && row.invite_code) {
        incoming.house.code = row.invite_code;
      }

      if (isJoining) {
        ensureLocalMemberInHouse(incoming, overrideProf);
        incoming.step = 3;
      } else {
        const localMe = curS.me;
        const hasMe = incoming.members.some(m => m.id === localMe);
        if (!hasMe) {
          ensureLocalMemberInHouse(incoming);
        } else {
          incoming.me = localMe;
        }
        // Mantieni lo step locale (2 se il creatore sta ancora sulla schermata invita, 3 altrimenti)
        incoming.step = (curS.step === 2) ? 2 : 3;
      }

      root.__CQL_APPLY_STATE?.(incoming);
      // Se per qualsiasi motivo non ci fossero ancora faccende generate, aprile subito
      const afterS = root.__CQL_GET_STATE?.();
      if (afterS && (!Array.isArray(afterS.tasks) || !afterS.tasks.length)) {
        root.__CQL_ROT_TASKS?.();
        root.__CQL_SAVE_LOCAL_ONLY?.();
        root.render?.();
      }
      return true;
    } finally {
      applyingRemote = false;
    }
  }

  async function subscribeToHouse(houseId) {
    if (!sb || !houseId) return;
    if (houseChannel) {
      try { await sb.removeChannel(houseChannel); } catch (_) {}
      houseChannel = null;
    }

    houseChannel = sb
      .channel('cql-house-' + houseId)
      .on('postgres_changes', {
        event: 'UPDATE',
        schema: 'public',
        table: 'houses',
        filter: `id=eq.${houseId}`
      }, (payload) => {
        if (payload?.new) applyRemoteHouseRow(payload.new, { isJoining: false });
      })
      .subscribe();
  }

  async function _insertCloudHouseFromState(openModalAfter = true, preferredCode = null) {
    const client = await root.CQLCloudCore.ensureSupabaseClient();
    if (!client) {
      if (openModalAfter) openCloudModal('Chiavi Supabase non configurate in core/cloud-config.js');
      return null;
    }
    sb = client;
    const S = root.__CQL_GET_STATE?.() || {};
    if (!Array.isArray(S.members) || !S.members.length) {
      if (openModalAfter) root.toast?.('Completa prima la creazione del personaggio!');
      return null;
    }
    if (!Array.isArray(S.tasks) || !S.tasks.length) {
      root.__CQL_ROT_TASKS?.();
    }

    const code = (preferredCode && /^[A-Z0-9]{6}$/.test(preferredCode)) ? preferredCode : genInviteCode();
    if (S.house && typeof S.house === 'object') {
      S.house.code = code;
      try { root.__CQL_SAVE_LOCAL_ONLY?.(); } catch (_) {}
    }
    const sharedState = JSON.parse(JSON.stringify(S));
    delete sharedState.me;
    delete sharedState.step;

    const { data, error } = await sb
      .from('houses')
      .insert({
        invite_code: code,
        name: S.house?.name || 'Casa Coinquilink',
        state_json: sharedState,
        version: 1
      })
      .select()
      .single();

    if (error) {
      console.error('[CQLCloud] Insert house error:', error);
      root.toast?.('Errore Supabase: ' + error.message);
      return null;
    }

    cloudMeta = { houseId: data.id, inviteCode: data.invite_code, name: data.name };
    lastSyncedVersion = data.version || 1;
    persistMeta();
    await uploadInlinePhotos(S);
    await pushStateNow();
    await subscribeToHouse(data.id);
    updateBadge();
    if (typeof root.render === 'function') root.render();
    if (openModalAfter) {
      root.toast?.(`☁️ Casa online creata! Codice: ${code}`);
      openCloudModal();
    }
    return data;
  }

  async function createCloudHouse() {
    return _insertCloudHouseFromState(true, null);
  }

  async function createHouseFromOnboarding(preferredCode = null) {
    if (!root.CQLCloudCore?.isCloudConfigured()) return null;
    return _insertCloudHouseFromState(false, preferredCode);
  }

  async function ensureCloudHouseForCopy() {
    if (cloudMeta?.inviteCode) return cloudMeta.inviteCode;
    if (!root.CQLCloudCore?.isCloudConfigured()) return null;
    const S = root.__CQL_GET_STATE?.();
    if (!S || !S.members?.length) return null;
    const data = await _insertCloudHouseFromState(false, null);
    return data?.invite_code || null;
  }

  async function joinCloudHouse(rawCode, overrideProf = null) {
    const code = String(rawCode || '').trim().toUpperCase().replace(/[^A-Z0-9-]/g, '');
    if (code.length < 4) {
      root.toast?.('Inserisci un codice casa valido (6 caratteri)');
      return false;
    }
    const client = await root.CQLCloudCore.ensureSupabaseClient();
    if (!client) {
      openCloudModal('Chiavi Supabase non configurate in core/cloud-config.js');
      return false;
    }
    sb = client;

    const { data, error } = await sb
      .from('houses')
      .select('*')
      .eq('invite_code', code)
      .maybeSingle();

    if (error) {
      root.toast?.('Errore connessione Supabase: ' + error.message);
      return false;
    }
    if (!data) {
      root.toast?.('❌ Nessuna casa trovata con codice ' + code + '. Chiedi il codice aggiornato!');
      return false;
    }

    cloudMeta = { houseId: data.id, inviteCode: data.invite_code, name: data.name };
    lastSyncedVersion = 0;
    persistMeta();
    const ok = applyRemoteHouseRow(data, { isJoining: true, overrideProf });
    await subscribeToHouse(data.id);
    if (ok) {
      await pushStateNow();
    }
    updateBadge();
    root.toast?.(`🟢 Sei entrato in "${data.name}"!`);
    closeCloudModal();
    return ok;
  }

  function disconnectCloudHouse() {
    if (houseChannel && sb) {
      sb.removeChannel(houseChannel).catch(() => {});
      houseChannel = null;
    }
    cloudMeta = null;
    lastSyncedVersion = 0;
    persistMeta();
    updateBadge();
    root.toast?.('Disconnesso dalla casa cloud');
    closeCloudModal();
  }

  function getInviteUrl(code) {
    try {
      const u = new URL(window.location.origin + window.location.pathname);
      u.searchParams.set('joinHouse', code);
      return u.toString();
    } catch (_) {
      return `?joinHouse=${code}`;
    }
  }

  let badgeEl = null;
  let modalEl = null;

  function ensureStyles() {
    if (document.getElementById('cql-cloud-style')) return;
    const st = document.createElement('style');
    st.id = 'cql-cloud-style';
    st.textContent = `
      .cql-cloud-pill {
        position: fixed; top: max(10px, env(safe-area-inset-top)); right: 10px; z-index: 950;
        display: flex; align-items: center; gap: 6px; padding: 6px 11px; border-radius: 999px;
        background: rgba(15, 23, 42, 0.88); color: #F8FAFC; border: 1px solid rgba(255,255,255,.18);
        font: 700 12px/1 'Plus Jakarta Sans', system-ui, sans-serif; cursor: pointer;
        box-shadow: 0 6px 18px rgba(0,0,0,.22); backdrop-filter: blur(8px);
      }
      .cql-cloud-dot { width: 8px; height: 8px; border-radius: 50%; background: #94A3B8; }
      .cql-cloud-pill.online .cql-cloud-dot { background: #10B981; box-shadow: 0 0 8px #10B981; }
      .cql-cloud-pill.ready .cql-cloud-dot { background: #F59E0B; }
      .cql-cloud-backdrop {
        position: fixed; inset: 0; z-index: 9800; background: rgba(2, 6, 23, 0.78);
        display: flex; align-items: center; justify-content: center; padding: 16px;
        font-family: 'Plus Jakarta Sans', system-ui, sans-serif;
      }
      .cql-cloud-card {
        width: 100%; max-width: 390px; background: #0F172A; color: #F8FAFC;
        border: 1px solid rgba(255,255,255,.16); border-radius: 22px; padding: 18px;
        box-shadow: 0 24px 60px rgba(0,0,0,.55); display: flex; flex-direction: column; gap: 12px;
      }
      .cql-cloud-head { display: flex; justify-content: space-between; align-items: center; }
      .cql-cloud-head h3 { margin: 0; font-size: 17px; }
      .cql-cloud-x {
        width: 32px; height: 32px; border-radius: 10px; border: 1px solid rgba(255,255,255,.16);
        background: rgba(30,41,59,.9); color: #fff; cursor: pointer; font-size: 15px;
      }
      .cql-cloud-box {
        background: rgba(30,41,59,.82); border: 1px solid rgba(255,255,255,.12);
        border-radius: 14px; padding: 12px; font-size: 13px; line-height: 1.45;
      }
      .cql-cloud-code { font-size: 24px; font-weight: 900; letter-spacing: 3px; color: #34D399; text-align: center; margin: 4px 0; }
      .cql-cloud-row { display: flex; gap: 8px; }
      .cql-cloud-in {
        flex: 1; background: #1E293B; border: 1px solid rgba(255,255,255,.2); color: #fff;
        border-radius: 12px; padding: 10px 12px; font-size: 14px; outline: none;
      }
      .cql-cloud-in.upper { text-transform: uppercase; }
      .cql-cloud-btn {
        padding: 11px 14px; border-radius: 12px; border: 1px solid rgba(255,255,255,.16);
        background: #1E293B; color: #fff; font-weight: 700; font-size: 13px; cursor: pointer;
      }
      .cql-cloud-btn.pri { background: linear-gradient(135deg, #6D4AFF, #4F46E5); border-color: transparent; }
      .cql-cloud-btn.ok { background: #059669; border-color: transparent; }
      .cql-cloud-btn.err { background: rgba(239,68,68,.18); color: #FCA5A5; border-color: rgba(239,68,68,.35); }
      .cql-sp-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; }
      .cql-sp-btn {
        padding: 8px 4px; border-radius: 10px; border: 1px solid rgba(255,255,255,.14);
        background: #1E293B; color: #E2E8F0; font-size: 12px; font-weight: 700; cursor: pointer;
      }
      .cql-sp-btn.on { border-color: #818CF8; background: rgba(99,102,241,.28); color: #fff; }
    `;
    document.head.appendChild(st);
  }

  function updateBadge() {
    ensureStyles();
    if (!badgeEl) {
      badgeEl = document.createElement('button');
      badgeEl.className = 'cql-cloud-pill';
      badgeEl.onclick = () => openCloudModal();
      document.body.appendChild(badgeEl);
    }
    const configured = root.CQLCloudCore?.isCloudConfigured();
    badgeEl.classList.remove('online', 'ready');
    if (cloudMeta?.inviteCode && configured) {
      badgeEl.classList.add('online');
      badgeEl.innerHTML = `<span class="cql-cloud-dot"></span><span>☁️ ${cloudMeta.inviteCode}</span>`;
    } else if (configured) {
      badgeEl.classList.add('ready');
      badgeEl.innerHTML = `<span class="cql-cloud-dot"></span><span>☁️ Cloud</span>`;
    } else {
      badgeEl.innerHTML = `<span class="cql-cloud-dot"></span><span>☁️ Setup</span>`;
    }
  }

  function closeCloudModal() {
    if (modalEl) { modalEl.remove(); modalEl = null; }
  }

  /**
   * Schermata dedicata di benvenuto quando qualcuno apre un link ?joinHouse=CODICE:
   * mostra il VERO nome della casa e i membri già presenti, fa inserire il proprio nome
   * e mascotte e unisce l'utente alla casa reale su Supabase (mai più Casa Aurora!).
   */
  function openInviteJoinModal(houseRow) {
    ensureStyles();
    closeCloudModal();
    const prof = root.__CQL_GET_MY_PROFILE?.() || { id: 'u_' + Math.random().toString(36).slice(2, 8), name: '', sp: 'capybara', ar: 'turbo' };
    let pickedSp = prof.sp || 'capybara';
    const members = Array.isArray(houseRow.state_json?.members) ? houseRow.state_json.members : [];
    const memberNames = members.map(m => m.name).filter(Boolean).join(', ') || 'il creatore';
    const pets = [
      ['gatto', '🐱 Gatto'], ['cane', '🐶 Cane'], ['capybara', '🦫 Capybara'],
      ['pinguino', '🐧 Pinguino'], ['panda', '🐼 Panda'], ['axolotl', '🦎 Axolotl']
    ];

    const wrap = document.createElement('div');
    wrap.className = 'cql-cloud-backdrop';
    wrap.innerHTML = `
      <div class="cql-cloud-card">
        <div class="cql-cloud-head">
          <h3>🏠 Invito in ${houseRow.name || 'Casa'}</h3>
          <button class="cql-cloud-x" id="cql-close-m">✕</button>
        </div>
        <div class="cql-cloud-box">
          Sei stato invitato nella casa <b>${houseRow.name || 'Casa Coinquilink'}</b>
          (codice <b style="color:#34D399">${houseRow.invite_code}</b>)<br>
          <span style="color:#94A3B8;font-size:12px">Già presenti: ${memberNames}</span>
        </div>
        <input class="cql-cloud-in" id="cql-inv-name" placeholder="Scrivi il tuo nome (es. Marco)" value="${prof.hasCustomName ? prof.name : ''}">
        <div class="cql-sp-grid">
          ${pets.map(([id, lbl]) => `<button type="button" class="cql-sp-btn ${pickedSp === id ? 'on' : ''}" data-sp="${id}">${lbl}</button>`).join('')}
        </div>
        <button class="cql-cloud-btn ok" id="cql-inv-go">🚀 Entra in ${houseRow.name || 'Casa'}!</button>
      </div>
    `;
    document.body.appendChild(wrap);
    modalEl = wrap;

    wrap.querySelector('#cql-close-m').onclick = closeCloudModal;
    wrap.querySelectorAll('[data-sp]').forEach(btn => {
      btn.onclick = () => {
        pickedSp = btn.dataset.sp;
        wrap.querySelectorAll('[data-sp]').forEach(b => b.classList.toggle('on', b.dataset.sp === pickedSp));
      };
    });
    wrap.querySelector('#cql-inv-go').onclick = async () => {
      const nm = (wrap.querySelector('#cql-inv-name').value || '').trim();
      if (!nm) { root.toast?.('Scrivi prima il tuo nome!'); return; }
      const newProf = { id: prof.id, name: nm, hasCustomName: true, sp: pickedSp, ar: prof.ar || 'turbo' };
      try { localStorage.setItem('cql_device_profile', JSON.stringify(newProf)); } catch (_) {}
      await joinCloudHouse(houseRow.invite_code, newProf);
    };
  }

  function openCloudModal(warnMsg = '') {
    ensureStyles();
    closeCloudModal();
    const configured = root.CQLCloudCore?.isCloudConfigured();
    const wrap = document.createElement('div');
    wrap.className = 'cql-cloud-backdrop';
    wrap.onclick = (e) => { if (e.target === wrap) closeCloudModal(); };

    let bodyHtml = '';
    if (!configured) {
      bodyHtml = `
        <div class="cql-cloud-box">
          <strong>⚙️ Chiavi Supabase da inserire</strong><br>
          Apri <code>core/cloud-config.js</code> e inserisci SUPABASE_URL e SUPABASE_ANON_KEY.
        </div>
      `;
    } else if (cloudMeta?.inviteCode) {
      bodyHtml = `
        <div class="cql-cloud-box">
          <div style="text-align:center;color:#94A3B8;font-size:12px">Casa sincronizzata in tempo reale</div>
          <div class="cql-cloud-code">${cloudMeta.inviteCode}</div>
          <div style="text-align:center;font-size:12px;color:#CBD5E1">
            Manda questo link su WhatsApp ai coinquilini per entrare subito nella stessa casa:
          </div>
        </div>
        <button class="cql-cloud-btn ok" id="cql-copy-invite">📋 Copia Link Invito Casa (${cloudMeta.inviteCode})</button>
        <button class="cql-cloud-btn" id="cql-force-sync">🔄 Forza Sincronizzazione Ora</button>
        <button class="cql-cloud-btn err" id="cql-leave-house">Esci dalla Casa Cloud</button>
      `;
    } else {
      bodyHtml = `
        <div class="cql-cloud-box">
          🟢 <b>Supabase connesso!</b><br>
          Crea una casa online con codice a 6 caratteri per condividerla con i coinquilini, oppure entra con un codice invito.
        </div>
        <button class="cql-cloud-btn pri" id="cql-create-house">✨ Crea Casa Online (Genera Codice 6 car.)</button>
        <div class="cql-cloud-row">
          <input class="cql-cloud-in upper" id="cql-join-in" maxlength="12" placeholder="Codice casa (es. K7M9P2)">
          <button class="cql-cloud-btn ok" id="cql-join-house">Entra</button>
        </div>
      `;
    }

    wrap.innerHTML = `
      <div class="cql-cloud-card">
        <div class="cql-cloud-head">
          <h3>☁️ Coinquilink Cloud</h3>
          <button class="cql-cloud-x" id="cql-close-m">✕</button>
        </div>
        ${warnMsg ? `<div style="color:#FCA5A5;font-size:12px">${warnMsg}</div>` : ''}
        ${bodyHtml}
      </div>
    `;
    document.body.appendChild(wrap);
    modalEl = wrap;

    wrap.querySelector('#cql-close-m').onclick = closeCloudModal;
    const createBtn = wrap.querySelector('#cql-create-house');
    if (createBtn) createBtn.onclick = () => createCloudHouse();
    const joinBtn = wrap.querySelector('#cql-join-house');
    if (joinBtn) joinBtn.onclick = async () => {
      const code = (wrap.querySelector('#cql-join-in').value || '').trim().toUpperCase();
      if (code.length < 4) { root.toast?.('Inserisci un codice valido'); return; }
      const client = await root.CQLCloudCore.ensureSupabaseClient();
      const { data } = await client.from('houses').select('*').eq('invite_code', code).maybeSingle();
      if (!data) { root.toast?.('❌ Nessuna casa trovata con codice ' + code); return; }
      openInviteJoinModal(data);
    };
    const copyBtn = wrap.querySelector('#cql-copy-invite');
    if (copyBtn) copyBtn.onclick = () => {
      navigator.clipboard?.writeText(getInviteUrl(cloudMeta.inviteCode));
      root.toast?.('Link invito copiato! Incollalo su WhatsApp');
    };
    const syncBtn = wrap.querySelector('#cql-force-sync');
    if (syncBtn) syncBtn.onclick = async () => {
      await pushStateNow();
      root.toast?.('☁️ Stato sincronizzato!');
    };
    const leaveBtn = wrap.querySelector('#cql-leave-house');
    if (leaveBtn) leaveBtn.onclick = disconnectCloudHouse;
  }

  function handleDeepGameLink() {
    try {
      const params = new URLSearchParams(window.location.search);
      let game = String(params.get('game') || '').toLowerCase().trim();
      let room = String(params.get('room') || '').toUpperCase().trim();
      const tvMode = params.get('tv') === '1' || !!params.get('quizTV');

      if (!game || !room) {
        if (params.get('lifeRoom')) { game = 'life'; room = params.get('lifeRoom').toUpperCase().trim(); }
        else if (params.get('monopolyRoom')) { game = 'monopoly'; room = params.get('monopolyRoom').toUpperCase().trim(); }
        else if (params.get('unoRoom')) { game = 'uno'; room = params.get('unoRoom').toUpperCase().trim(); }
        else if (params.get('quizRoom')) { game = 'quiz'; room = params.get('quizRoom').toUpperCase().trim(); }
        else if (params.get('quizTV')) { game = 'quiz'; room = params.get('quizTV').toUpperCase().trim(); }
      }

      if (!game || !room) return;

      ['game', 'room', 'tv', 'lifeRoom', 'monopolyRoom', 'unoRoom', 'quizRoom', 'quizTV'].forEach(k => params.delete(k));
      const cleanUrl = window.location.pathname + (params.toString() ? '?' + params.toString() : '');
      try { window.history.replaceState({}, '', cleanUrl); } catch (_) {}

      setTimeout(() => {
        if (game === 'life') root.__SG?.launchLife3D?.(room);
        else if (game === 'monopoly') root.__SG?.launchMonopoly3D?.(room);
        else if (game === 'uno') root.__SG?.launchUno3D?.(room);
        else if (game === 'quiz') root.__SG?.launchQuizArena?.({ roomCode: room, tvMode });
      }, 150);
    } catch (_) {}
  }

  async function initCloud() {
    updateBadge();
    try {
      if (root.CQLCloudCore?.isCloudConfigured()) {
        sb = await root.CQLCloudCore.ensureSupabaseClient();
        const params = new URLSearchParams(window.location.search);
        const rawJoin = params.get('joinHouse') || params.get('invite');

        if (rawJoin) {
          const code = String(rawJoin).trim().toUpperCase().replace(/[^A-Z0-9-]/g, '');
          params.delete('joinHouse');
          params.delete('invite');
          const cleanUrl = window.location.pathname + (params.toString() ? '?' + params.toString() : '');
          try { window.history.replaceState({}, '', cleanUrl); } catch (_) {}

          const { data } = await sb.from('houses').select('*').eq('invite_code', code).maybeSingle();
          if (data) {
            const prof = root.__CQL_GET_MY_PROFILE?.();
            const alreadyIn = Array.isArray(data.state_json?.members) && data.state_json.members.some(m => m.id === prof?.id);
            if (alreadyIn) {
              await joinCloudHouse(code, prof);
            } else {
              // Mostra schermata pulita per scegliere il proprio nome ed entrare nella casa reale!
              openInviteJoinModal(data);
            }
          } else {
            root.toast?.('❌ Invito non trovato (' + code + '): fatti rimandare il nuovo link casa!');
          }
        } else if (cloudMeta?.houseId) {
          const { data } = await sb.from('houses').select('*').eq('id', cloudMeta.houseId).maybeSingle();
          if (data) {
            applyRemoteHouseRow(data, { isJoining: false });
            await subscribeToHouse(data.id);
          } else {
            // Casa rimossa su DB: pulisci meta locale
            cloudMeta = null;
            persistMeta();
          }
        }
        updateBadge();
      }
    } catch (e) {
      console.warn('[CQLCloud] Init warning:', e.message || e);
    } finally {
      readyResolve?.(true);
      handleDeepGameLink();
    }
  }

  root.CQLCloud = {
    whenReady: () => readyPromise,
    getHouseId: () => cloudMeta?.houseId || null,
    getInviteCode: () => cloudMeta?.inviteCode || null,
    onLocalSave,
    openCloudModal,
    createCloudHouse,
    createHouseFromOnboarding,
    ensureCloudHouseForCopy,
    joinCloudHouse,
    createRoomAdapter(gameType, userId) {
      return root.CQLCloudCore?.createRoomAdapter(gameType, {
        houseId: cloudMeta?.houseId || null,
        userId
      }) || null;
    }
  };

  if (document.readyState === 'loading') {
    window.addEventListener('DOMContentLoaded', () => setTimeout(initCloud, 40));
  } else {
    setTimeout(initCloud, 40);
  }
})(window);
