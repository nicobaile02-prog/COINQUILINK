(function (root) {
  const HOUSE_META_KEY = 'coinquilink_v38_cloud';
  const LEGACY_KEYS = [
    'coinquilink_cloud_house_v1',
    'coinquilink_pro_v4',
    'safehouse_pro_v3',
    'cql_v37_clean_done'
  ];

  // Pulizia totale e incondizionata di tutte le vecchie chiavi (Casa Aurora / Luca, Marta, Marco)
  try {
    for (const k of LEGACY_KEYS) localStorage.removeItem(k);
  } catch (_) {}

  function getStorageKey() {
    return root.CQL_STORAGE_KEY || 'coinquilink_v38_state';
  }

  function isForbiddenDemoHouse(st, houseName) {
    const nm = String(houseName || st?.house?.name || '').trim().toLowerCase();
    if (nm === 'casa aurora') return true;
    if (Array.isArray(st?.members)) {
      const names = st.members.map(m => String(m?.name || '').trim().toLowerCase());
      if (['luca', 'marta', 'marco'].every(x => names.includes(x))) return true;
    }
    return false;
  }

  let cloudMeta = (() => {
    try {
      const m = JSON.parse(localStorage.getItem(HOUSE_META_KEY) || 'null');
      if (m && String(m.name || '').trim().toLowerCase() === 'casa aurora') {
        localStorage.removeItem(HOUSE_META_KEY);
        return null;
      }
      return m;
    } catch (_) { return null; }
  })();

  let sb = null;
  let houseChannel = null;
  let pollTimer = null;
  let applyingRemote = false;
  let saveDebounce = null;
  let lastSyncedVersion = 0;
  let readyResolve = null;
  const readyPromise = new Promise((res) => { readyResolve = res; });

  function showError(text) {
    console.error('[CQL-CERCHIO]', text);
    try {
      document.querySelectorAll('.cql-err-banner').forEach(x => x.remove());
      const el = document.body.appendChild(document.createElement('div'));
      el.className = 'cql-err-banner';
      el.textContent = '❌ ' + text + ' (tocca per chiudere)';
      el.style.cssText = 'position:fixed;left:10px;right:10px;top:calc(56px + env(safe-area-inset-top));z-index:99999;padding:12px 14px;border-radius:14px;background:#b91c1c;color:#fff;font:700 13.5px/1.35 system-ui;box-shadow:0 10px 30px rgba(0,0,0,.4)';
      el.onclick = () => el.remove();
      setTimeout(() => { try { el.remove(); } catch (_) {} }, 8000);
    } catch (_) {}
  }

  function genInviteCode() {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
    let out = '';
    for (let i = 0; i < 6; i++) out += chars[Math.floor(Math.random() * chars.length)];
    return out;
  }

  function extractCode(raw) {
    let txt = String(raw || '').trim();
    try {
      if (txt.includes('http') || txt.includes('?')) {
        const q = txt.includes('?') ? txt.slice(txt.indexOf('?')) : '';
        const sp = new URLSearchParams(q);
        txt = sp.get('joinHouse') || sp.get('invite') || sp.get('code') || txt;
      }
    } catch (_) {}
    return String(txt || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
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
        if (error) return null;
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
      } catch (_) {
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
        coins: Number(m.coins != null ? m.coins : 200)
      }));
      if (rows.length) {
        let { error } = await sb.from('house_members').upsert(rows, { onConflict: 'house_id,id' });
        if (error) ({ error } = await sb.from('house_members').upsert(rows, { onConflict: 'id' }));
        if (error) console.warn('[CQLCloud] house_members (non bloccante):', error.message);
      }
    } catch (_) {}
  }

  let base = null, pushQueue = Promise.resolve();
  const stable = (o) => JSON.stringify(o, (k, v) => v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort()) : v);
  const same = (a, b) => stable(a) === stable(b);
  const clone = (o) => JSON.parse(JSON.stringify(o));
  const shared = (o) => { const c = clone(o); delete c.me; delete c.step; return c; };
  const isObj = (o) => o && typeof o === 'object' && !Array.isArray(o);
  const isList = (a) => Array.isArray(a) && a.every(x => x && x.id != null);

  function merge(b, l, r) {
    if (same(l, b) || (l === undefined && b === undefined)) return r;
    if (same(r, b)) return l;
    if (isList(l) && isList(r)) {
      const find = (a, id) => Array.isArray(a) ? a.find(x => x && x.id === id) : undefined;
      return [...new Set([...r, ...l].map(x => x.id))].map(id => {
        const bx = find(b, id), lx = find(l, id), rx = find(r, id);
        if (bx && (!lx || !rx)) return null;
        return !lx ? rx : !rx ? lx : merge(bx, lx, rx);
      }).filter(Boolean);
    }
    if (isObj(l) && isObj(r)) {
      const out = {};
      for (const k of new Set([...Object.keys(r), ...Object.keys(l)])) {
        const v = merge(b?.[k], l[k], r[k]);
        if (v !== undefined) out[k] = v;
      }
      return out;
    }
    return l;
  }

  // Aggiornamento sicuro senza colonne opzionali (usa solo name, state_json, version)
  async function casUpdate(houseId, mutate) {
    let lastRow = null;
    for (let i = 0; i < 4; i++) {
      const { data: row, error } = await sb.from('houses').select('*').eq('id', houseId).maybeSingle();
      if (error) throw new Error(error.message);
      if (!row) throw new Error('Cerchio non trovato su Supabase');
      lastRow = row;

      const next = mutate(clone(row.state_json || {}));
      const payload = {
        name: next.house?.name || row.name,
        state_json: next,
        version: (Number(row.version) || 0) + 1
      };

      let q = sb.from('houses').update(payload).eq('id', houseId);
      if (row.version != null) q = q.eq('version', row.version);
      const { data, error: e2 } = await q.select();
      if (e2) throw new Error(e2.message);
      if (Array.isArray(data) && data.length > 0) return data[0];
      await new Promise(res => setTimeout(res, 120 + Math.random() * 200));
    }

    // Fallback diretto su id senza vincolo di version
    if (lastRow) {
      const next = mutate(clone(lastRow.state_json || {}));
      const payload = {
        name: next.house?.name || lastRow.name,
        state_json: next,
        version: (Number(lastRow.version) || 0) + 1
      };
      const { data, error: e3 } = await sb.from('houses').update(payload).eq('id', houseId).select();
      if (e3) throw new Error(e3.message);
      if (Array.isArray(data) && data.length > 0) return data[0];
      const { data: reread } = await sb.from('houses').select('*').eq('id', houseId).maybeSingle();
      if (reread) return reread;
    }
    throw new Error('Permessi UPDATE su Supabase (tabella houses) negati o conflitto');
  }

  function broadcastHouseRow(row) {
    if (!houseChannel || !row) return;
    try {
      houseChannel.send({
        type: 'broadcast',
        event: 'house_sync',
        payload: { row }
      });
    } catch (_) {}
  }

  function pushStateNow() {
    pushQueue = pushQueue.then(async () => {
      const id = cloudMeta?.houseId, S = root.__CQL_GET_STATE?.();
      if (!sb || !id || !S?.members?.length) return;
      if (isForbiddenDemoHouse(S, S.house?.name)) return;
      if (await uploadInlinePhotos(S)) root.__CQL_SAVE_LOCAL_ONLY?.();
      const local = shared(S);
      if (base && same(local, base)) return;
      const row = await casUpdate(id, remote => base ? merge(base, local, remote) : local);
      if (cloudMeta?.houseId !== id) return;
      applyRemoteHouseRow(row, { force: true, since: local });
      broadcastHouseRow(row);
      syncMembersTable(root.__CQL_GET_STATE());
    }).catch(e => {
      console.warn('[CQLCloud] push:', e.message);
      root.toast?.('⚠️ Sync Cerchio: ' + e.message);
    });
    return pushQueue;
  }

  function onLocalSave() {
    if (!sb || !cloudMeta?.houseId || applyingRemote) return;
    clearTimeout(saveDebounce);
    saveDebounce = setTimeout(() => { pushStateNow(); }, 280);
  }

  function ensureLocalMemberInHouse(incoming, overrideProf = null) {
    if (!incoming || !Array.isArray(incoming.members)) return;
    const myProfile = overrideProf || root.__CQL_GET_MY_PROFILE?.() || {
      id: 'u_' + Math.random().toString(36).slice(2, 7),
      name: 'Coinquilino',
      sp: 'capybara',
      ar: 'turbo'
    };
    const allSp = ['capybara', 'pinguino', 'gatto', 'shiba_inu', 'axolotl', 'procione'];
    const validSp = allSp.includes(myProfile.sp) ? myProfile.sp : 'capybara';
    let existing = incoming.members.find(m => m.id === myProfile.id);
    if (!existing) {
      const used = new Set(incoming.members.map(m => m.sp));
      const chosenSp = !used.has(validSp) ? validSp : (allSp.find(s => !used.has(s)) || validSp);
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
        paciereAt: 0,
        duel: false,
        mic: { d: '', n: 0, w: 0 },
        coins: 200
      };
      incoming.members.push(existing);

      if (Array.isArray(incoming.tasks) && incoming.tasks.length > 0) {
        const todoTasks = incoming.tasks.filter(t => t.st === 'todo');
        const share = Math.max(1, Math.floor(todoTasks.length / incoming.members.length));
        for (let i = 0; i < share && i < todoTasks.length; i++) {
          todoTasks[todoTasks.length - 1 - i].who = myProfile.id;
        }
      }
    } else if (overrideProf?.name) {
      existing.name = overrideProf.name;
      if (allSp.includes(overrideProf.sp)) existing.sp = overrideProf.sp;
      if (overrideProf.ar) existing.ar = overrideProf.ar;
    }

    incoming.me = myProfile.id;
    incoming.step = 3;
    return myProfile.id;
  }

  function applyRemoteHouseRow(row, { force = false, since = null } = {}) {
    if (!row?.state_json?.members?.length) return false;
    if (isForbiddenDemoHouse(row.state_json, row.name)) {
      detach();
      root.__CQL_RESET_TO_ONBOARDING?.();
      return false;
    }
    const rowVer = Number(row.version) || 0;
    if (!force && rowVer > 0 && rowVer <= lastSyncedVersion) return false;
    lastSyncedVersion = Math.max(lastSyncedVersion, rowVer);

    const cur = root.__CQL_GET_STATE?.() || {};
    const from = since || base;
    const incoming = from && cur.members ? merge(from, shared(cur), clone(row.state_json)) : clone(row.state_json);
    base = clone(row.state_json);
    if (incoming.house) incoming.house.code = row.invite_code;
    incoming.me = cur.me || root.__CQL_GET_MY_PROFILE?.().id;
    incoming.step = cur.step === 2 ? 2 : 3;
    applyingRemote = true;
    try { root.__CQL_APPLY_STATE?.(incoming); } finally { applyingRemote = false; }
    if (!same(shared(incoming), base)) onLocalSave();
    return true;
  }

  async function pullHouseNow(force = false) {
    if (!sb || !cloudMeta?.houseId) return false;
    try {
      const { data, error } = await sb
        .from('houses')
        .select('*')
        .eq('id', cloudMeta.houseId)
        .maybeSingle();
      if (!error && data) {
        if (force || !lastSyncedVersion || (Number(data.version) || 0) > lastSyncedVersion) {
          return applyRemoteHouseRow(data, { force });
        }
      }
    } catch (_) {}
    return false;
  }

  function stopPolling() {
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
  }

  function startPolling() {
    stopPolling();
    pollTimer = setInterval(() => {
      if (!document.hidden && cloudMeta?.houseId) pullHouseNow(false);
    }, 3000);
  }

  async function subscribeToHouse(houseId) {
    if (!sb || !houseId) return;
    if (houseChannel) {
      try { await sb.removeChannel(houseChannel); } catch (_) {}
      houseChannel = null;
    }

    const ch = sb
      .channel('cql-house-' + houseId, {
        config: { broadcast: { self: false, ack: false } }
      })
      .on('postgres_changes', {
        event: 'UPDATE',
        schema: 'public',
        table: 'houses',
        filter: `id=eq.${houseId}`
      }, (payload) => {
        if (payload?.new) applyRemoteHouseRow(payload.new);
      })
      .on('broadcast', { event: 'house_sync' }, ({ payload }) => {
        if (payload?.row) applyRemoteHouseRow(payload.row);
      });

    houseChannel = ch;

    // Attendi SUBSCRIBED (max 2.5s) così broadcastHouseRow consegna subito
    await new Promise((resolve) => {
      let done = false;
      const tm = setTimeout(() => { if (!done) { done = true; resolve(); } }, 2500);
      ch.subscribe((status) => {
        if (!done && (status === 'SUBSCRIBED' || status === 'CHANNEL_ERROR' || status === 'TIMED_OUT')) {
          done = true;
          clearTimeout(tm);
          resolve();
        }
      });
    });

    startPolling();
  }

  async function _insertCloudHouseFromState(openModalAfter = true, preferredCode = null) {
    const client = await root.CQLCloudCore?.ensureSupabaseClient?.();
    if (!client) {
      const msg = 'Connessione Supabase non pronta. Controlla internet e riprova.';
      showError(msg);
      if (openModalAfter) openCloudModal(msg);
      return null;
    }
    sb = client;

    const S = root.__CQL_GET_STATE?.() || {};
    if (!Array.isArray(S.members) || !S.members.length) {
      showError('Crea prima il tuo personaggio!');
      return null;
    }
    if (!Array.isArray(S.tasks) || !S.tasks.length) {
      root.__CQL_ROT_TASKS?.();
    }

    let code = (preferredCode && /^[A-Z0-9]{6}$/.test(preferredCode)) ? preferredCode : genInviteCode();
    let data = null;
    let error = null;

    for (let attempt = 0; attempt < 3; attempt++) {
      if (S.house && typeof S.house === 'object') {
        S.house.code = code;
      }
      const sharedState = shared(S);

      const res = await sb
        .from('houses')
        .insert({
          invite_code: code,
          name: S.house?.name || 'Il nostro Cerchio',
          state_json: sharedState,
          version: 1
        })
        .select()
        .single();

      data = res.data;
      error = res.error;
      if (!error && data) break;
      if (error?.code === '23505') {
        code = genInviteCode();
        continue;
      }
      break;
    }

    if (error || !data) {
      console.error('[CQLCloud] Insert Cerchio error:', error);
      showError('Impossibile creare il Cerchio su Supabase: ' + (error?.message || 'errore di rete'));
      return null;
    }

    if (S.house) S.house.code = data.invite_code;
    try { root.__CQL_SAVE_LOCAL_ONLY?.(); } catch (_) {}

    cloudMeta = { houseId: data.id, inviteCode: data.invite_code, name: data.name };
    lastSyncedVersion = Number(data.version) || 1;
    base = clone(shared(S));
    persistMeta();
    console.log('[CQL-CERCHIO] Cerchio creato su Supabase:', data.invite_code, data.id);

    // Non bloccante: aggiorna tabella house_members e sottoscrive Realtime
    syncMembersTable(S).catch(() => {});
    await subscribeToHouse(data.id);
    updateBadge();
    if (typeof root.render === 'function') root.render();
    if (openModalAfter) {
      root.toast?.(`☁️ Cerchio creato! Codice: ${data.invite_code}`);
      openCloudModal();
    }
    return data;
  }

  let creating = null;
  function createOnce(modal, code) {
    return creating || (creating = _insertCloudHouseFromState(modal, code).finally(() => { creating = null; }));
  }

  function detach() {
    stopPolling();
    if (houseChannel && sb) {
      sb.removeChannel(houseChannel).catch(() => {});
    }
    houseChannel = null;
    cloudMeta = null;
    base = null;
    lastSyncedVersion = 0;
    clearTimeout(saveDebounce);
    persistMeta();
    updateBadge();
  }

  async function createCloudHouse() {
    return createOnce(true, null);
  }

  async function createHouseFromOnboarding(preferredCode = null) {
    if (!root.CQLCloudCore?.isCloudConfigured()) {
      showError('Chiavi Supabase mancanti in core/cloud-config.js');
      return null;
    }
    return createOnce(false, preferredCode);
  }

  async function ensureCloudHouseForCopy() {
    if (cloudMeta?.inviteCode) return cloudMeta.inviteCode;
    if (!root.CQLCloudCore?.isCloudConfigured()) return null;
    const S = root.__CQL_GET_STATE?.();
    if (!S || !S.members?.length) return null;
    const data = await createOnce(false, null);
    return data?.invite_code || null;
  }

  async function fetchHouseByCode(code) {
    for (let i = 0; i < 2; i++) {
      const res = await sb.from('houses').select('*').eq('invite_code', code).maybeSingle();
      if (!res.error) return res;
      await new Promise(r => setTimeout(r, 300));
    }
    return sb.from('houses').select('*').eq('invite_code', code).maybeSingle();
  }

  async function joinCloudHouse(rawCode, overrideProf = null) {
    const code = extractCode(rawCode);
    if (code.length < 4) {
      root.toast?.('Inserisci un codice Cerchio valido (6 caratteri)');
      return false;
    }
    const client = await root.CQLCloudCore?.ensureSupabaseClient?.();
    if (!client) {
      showError('Connessione Supabase non disponibile. Controlla internet.');
      return false;
    }
    sb = client;

    const { data, error } = await fetchHouseByCode(code);

    if (error) {
      showError('Errore Supabase: ' + error.message);
      return false;
    }
    if (!data) {
      showError('Nessun Cerchio trovato con il codice ' + code);
      return false;
    }
    if (isForbiddenDemoHouse(data.state_json, data.name)) {
      showError('Questo era un vecchio Cerchio demo disattivato. Creane uno nuovo!');
      return false;
    }

    const prof = overrideProf || root.__CQL_GET_MY_PROFILE();
    const known = data.state_json?.members?.some(m => m.id === prof.id);
    if (!known && !overrideProf) {
      openInviteJoinModal(data);
      return false;
    }
    if (!known && (data.state_json?.members?.length || 0) >= 6) {
      showError('Questo Cerchio è già al completo (6/6).');
      return false;
    }

    let row = data;
    try {
      if (!known) {
        row = await casUpdate(data.id, st => {
          ensureLocalMemberInHouse(st, prof);
          return shared(st);
        });
      }
    } catch (e) {
      showError('Ingresso nel Cerchio non riuscito: ' + e.message);
      return false;
    }

    cloudMeta = { houseId: row.id, inviteCode: row.invite_code, name: row.name };
    persistMeta();
    base = null;
    lastSyncedVersion = Number(row.version) || 1;

    const st = clone(row.state_json);
    base = clone(st);
    st.me = prof.id;
    st.step = 3;
    if (st.house) st.house.code = row.invite_code;

    applyingRemote = true;
    try { root.__CQL_APPLY_STATE(st); } finally { applyingRemote = false; }

    console.log('[CQL-CERCHIO] Ingresso riuscito:', row.invite_code, prof.id);
    await subscribeToHouse(row.id);
    broadcastHouseRow(row);
    syncMembersTable(st).catch(() => {});
    updateBadge();
    root.toast?.(`🟢 Sei entrato nel Cerchio "${row.name}"!`);
    closeCloudModal();
    return true;
  }

  function disconnectCloudHouse() {
    detach();
    closeCloudModal();
    root.__CQL_RESET_TO_ONBOARDING?.();
    root.toast?.('Sei uscito dal Cerchio');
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
        position: fixed; bottom: calc(74px + env(safe-area-inset-bottom)); right: 12px; z-index: 24;
        display: flex; align-items: center; gap: 6px; padding: 6px 11px; border-radius: 999px;
        background: rgba(15, 23, 42, 0.90); color: #F8FAFC; border: 1px solid rgba(255,255,255,.22);
        font: 700 11.5px/1 'Plus Jakarta Sans', system-ui, sans-serif; cursor: pointer;
        box-shadow: 0 6px 18px rgba(0,0,0,.28); backdrop-filter: blur(8px);
      }
      .cql-cloud-dot { width: 8px; height: 8px; border-radius: 50%; background: #94A3B8; }
      .cql-cloud-pill.online .cql-cloud-dot { background: #10B981; box-shadow: 0 0 8px #10B981; }
      .cql-cloud-pill.ready .cql-cloud-dot { background: #F59E0B; }
      .cql-cloud-backdrop {
        position: fixed; inset: 0; z-index: 9800; background: rgba(2, 6, 23, 0.80);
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
      .cql-cloud-code { font-size: 26px; font-weight: 900; letter-spacing: 3px; color: #34D399; text-align: center; margin: 4px 0; }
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
      badgeEl.innerHTML = `<span class="cql-cloud-dot"></span><span>☁️ ${cloudMeta.inviteCode} · v38</span>`;
    } else if (configured) {
      badgeEl.classList.add('ready');
      badgeEl.innerHTML = `<span class="cql-cloud-dot"></span><span>☁️ Cerchi · v38</span>`;
    } else {
      badgeEl.innerHTML = `<span class="cql-cloud-dot"></span><span>☁️ Setup · v38</span>`;
    }
  }

  function closeCloudModal() {
    if (modalEl) { modalEl.remove(); modalEl = null; }
  }

  function getArchetypesMap() {
    return root.AR || {
      turbo: { emoji: '⚡', name: 'Turbo Pulizie' },
      bro: { emoji: '🦸‍♂️', name: 'Bro di Casa' },
      paciere: { emoji: '🕊️', name: 'Paciere' },
      ispettore: { emoji: '📸', name: 'Ispettore' }
    };
  }

  function openInviteJoinModal(houseRow) {
    ensureStyles();
    closeCloudModal();
    const prof = root.__CQL_GET_MY_PROFILE?.() || { id: 'u_' + Math.random().toString(36).slice(2, 8), name: '', sp: 'capybara', ar: 'turbo' };
    const pets = [
      ['capybara', '🦫 Capibara'], ['pinguino', '🐧 Pinguino'], ['gatto', '🐱 Gatto'],
      ['shiba_inu', '🐶 Shiba Inu'], ['axolotl', '🦎 Axolotl'], ['procione', '🦝 Procione']
    ];
    let pickedSp = pets.some(([id]) => id === prof.sp) ? prof.sp : 'capybara';
    const members = Array.isArray(houseRow.state_json?.members) ? houseRow.state_json.members : [];
    const memberNames = members.map(m => m.name).filter(Boolean).join(', ') || 'il creatore';
    const arMap = getArchetypesMap();

    const wrap = document.createElement('div');
    wrap.className = 'cql-cloud-backdrop';
    wrap.innerHTML = `
      <div class="cql-cloud-card">
        <div class="cql-cloud-head">
          <h3>⭕ Invito in ${houseRow.name || 'Cerchio'}</h3>
          <button class="cql-cloud-x" id="cql-close-m">✕</button>
        </div>
        <div class="cql-cloud-box">
          Sei stato invitato nel Cerchio <b>${houseRow.name || 'Coinquilink'}</b>
          (codice <b style="color:#34D399">${houseRow.invite_code}</b>)<br>
          <span style="color:#94A3B8;font-size:12px">Già dentro: ${memberNames}</span>
        </div>
        <input class="cql-cloud-in" id="cql-inv-name" placeholder="Scrivi il tuo nome" value="${prof.hasCustomName ? prof.name : ''}">
        <div class="cql-sp-grid">
          ${pets.map(([id, lbl]) => `<button type="button" class="cql-sp-btn ${pickedSp === id ? 'on' : ''}" data-sp="${id}">${lbl}</button>`).join('')}
        </div>
        <select class="cql-cloud-in" id="cql-inv-ar" style="flex:none">${Object.keys(arMap).map(k => `<option value="${k}" ${k === prof.ar ? 'selected' : ''}>${arMap[k].emoji} ${arMap[k].name}</option>`).join('')}</select>
        <button class="cql-cloud-btn ok" id="cql-inv-go">🚀 Entra nel Cerchio!</button>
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
    const goBtn = wrap.querySelector('#cql-inv-go');
    goBtn.onclick = async () => {
      const nm = (wrap.querySelector('#cql-inv-name').value || '').trim();
      if (!nm) { root.toast?.('Scrivi prima il tuo nome!'); return; }
      goBtn.disabled = true;
      goBtn.textContent = '⏳ Ingresso in corso…';
      const newProf = { id: prof.id, name: nm, hasCustomName: true, sp: pickedSp, ar: wrap.querySelector('#cql-inv-ar').value };
      try { localStorage.setItem('cql_device_profile', JSON.stringify(newProf)); } catch (_) {}
      const ok = await joinCloudHouse(houseRow.invite_code, newProf);
      if (!ok) {
        goBtn.disabled = false;
        goBtn.textContent = '🚀 Entra nel Cerchio!';
      }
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
          <div style="text-align:center;color:#94A3B8;font-size:12px">Cerchio online sincronizzato · <b>${cloudMeta.name || ''}</b></div>
          <div class="cql-cloud-code">${cloudMeta.inviteCode}</div>
          <div style="text-align:center;font-size:12px;color:#CBD5E1">
            Manda il link o il codice ai coinquilini per farli entrare subito nel tuo Cerchio:
          </div>
        </div>
        <div class="cql-cloud-row">
          <button class="cql-cloud-btn ok" style="flex:1" id="cql-copy-invite">📋 Copia Link</button>
          <button class="cql-cloud-btn" style="flex:1" id="cql-copy-code">🔑 Copia Codice</button>
        </div>
        <button class="cql-cloud-btn" id="cql-force-sync">🔄 Aggiorna Cerchio Ora</button>
        <div class="cql-cloud-row">
          <input class="cql-cloud-in upper" id="cql-join-in" maxlength="80" placeholder="Entra in altro codice…">
          <button class="cql-cloud-btn pri" id="cql-join-house">Entra</button>
        </div>
        <button class="cql-cloud-btn err" id="cql-leave-house">🚪 Esci e crea un nuovo Cerchio</button>
      `;
    } else {
      bodyHtml = `
        <div class="cql-cloud-box">
          🟢 <b>Supabase connesso!</b><br>
          Crea un Cerchio nuovo dall'onboarding oppure incolla qui sotto un codice a 6 lettere per unirti a un Cerchio esistente.
        </div>
        <button class="cql-cloud-btn pri" id="cql-new-circle">✨ Crea un nuovo Cerchio</button>
        <div class="cql-cloud-row">
          <input class="cql-cloud-in upper" id="cql-join-in" maxlength="80" placeholder="Codice Cerchio (es. KPMWQZ)">
          <button class="cql-cloud-btn ok" id="cql-join-house">Entra</button>
        </div>
      `;
    }

    wrap.innerHTML = `
      <div class="cql-cloud-card">
        <div class="cql-cloud-head">
          <h3>⭕ Cerchio Online (v38)</h3>
          <button class="cql-cloud-x" id="cql-close-m">✕</button>
        </div>
        ${warnMsg ? `<div style="color:#FCA5A5;font-size:12px">${warnMsg}</div>` : ''}
        ${bodyHtml}
      </div>
    `;
    document.body.appendChild(wrap);
    modalEl = wrap;

    wrap.querySelector('#cql-close-m').onclick = closeCloudModal;

    const newBtn = wrap.querySelector('#cql-new-circle');
    if (newBtn) newBtn.onclick = () => {
      closeCloudModal();
      root.__CQL_RESET_TO_ONBOARDING?.();
    };

    const joinBtn = wrap.querySelector('#cql-join-house');
    if (joinBtn) joinBtn.onclick = async () => {
      const code = extractCode(wrap.querySelector('#cql-join-in').value);
      if (code.length < 4) { root.toast?.('Inserisci un codice Cerchio valido'); return; }
      joinBtn.disabled = true;
      joinBtn.textContent = '…';
      try {
        const client = await root.CQLCloudCore.ensureSupabaseClient();
        sb = client;
        const { data, error } = await fetchHouseByCode(code);
        if (error) { showError('Errore Supabase: ' + error.message); return; }
        if (!data) { root.toast?.('❌ Nessun Cerchio trovato con codice ' + code); return; }
        openInviteJoinModal(data);
      } finally {
        joinBtn.disabled = false;
        joinBtn.textContent = 'Entra';
      }
    };

    const copyBtn = wrap.querySelector('#cql-copy-invite');
    if (copyBtn) copyBtn.onclick = () => {
      root.copyTxt ? root.copyTxt(getInviteUrl(cloudMeta.inviteCode)) : navigator.clipboard?.writeText(getInviteUrl(cloudMeta.inviteCode));
    };

    const copyCodeBtn = wrap.querySelector('#cql-copy-code');
    if (copyCodeBtn) copyCodeBtn.onclick = () => {
      root.copyTxt ? root.copyTxt(cloudMeta.inviteCode) : navigator.clipboard?.writeText(cloudMeta.inviteCode);
    };

    const syncBtn = wrap.querySelector('#cql-force-sync');
    if (syncBtn) syncBtn.onclick = async () => {
      await pushStateNow();
      await pullHouseNow(true);
      root.toast?.('☁️ Cerchio aggiornato!');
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
          const code = extractCode(rawJoin);
          params.delete('joinHouse');
          params.delete('invite');
          const cleanUrl = window.location.pathname + (params.toString() ? '?' + params.toString() : '');
          try { window.history.replaceState({}, '', cleanUrl); } catch (_) {}

          const { data, error } = await fetchHouseByCode(code);
          if (error) {
            showError('Errore Supabase: ' + error.message);
          } else if (data) {
            if (isForbiddenDemoHouse(data.state_json, data.name)) {
              showError('Vecchio Cerchio demo scaduto: creane uno nuovo!');
            } else {
              const prof = root.__CQL_GET_MY_PROFILE?.();
              const alreadyIn = Array.isArray(data.state_json?.members) && data.state_json.members.some(m => m.id === prof?.id);
              if (alreadyIn) {
                await joinCloudHouse(code);
              } else {
                openInviteJoinModal(data);
              }
            }
          } else {
            showError('Nessun Cerchio trovato per il codice ' + code);
          }
        } else if (cloudMeta?.houseId) {
          const { data, error } = await sb.from('houses').select('*').eq('id', cloudMeta.houseId).maybeSingle();
          if (data) {
            if (isForbiddenDemoHouse(data.state_json, data.name)) {
              detach();
              root.__CQL_RESET_TO_ONBOARDING?.();
            } else {
              applyRemoteHouseRow(data, { force: true });
              await subscribeToHouse(data.id);
            }
          } else if (!error) {
            detach();
            root.__CQL_RESET_TO_ONBOARDING?.();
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

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && cloudMeta?.houseId) pullHouseNow(false);
  });
  window.addEventListener('focus', () => {
    if (cloudMeta?.houseId) pullHouseNow(false);
  });

  root.CQLCloud = {
    whenReady: () => readyPromise,
    getHouseId: () => cloudMeta?.houseId || null,
    getInviteCode: () => cloudMeta?.inviteCode || null,
    onLocalSave,
    openCloudModal,
    createCloudHouse,
    createHouseFromOnboarding,
    detach,
    ensureCloudHouseForCopy,
    joinCloudHouse,
    pullHouseNow,
    createRoomAdapter(gameType, userId) {
      return root.CQLCloudCore?.createRoomAdapter(gameType, {
        houseId: cloudMeta?.houseId || null,
        userId
      }) || null;
    }
  };

  if (document.readyState === 'loading') {
    window.addEventListener('DOMContentLoaded', () => setTimeout(initCloud, 30));
  } else {
    setTimeout(initCloud, 30);
  }
})(window);
