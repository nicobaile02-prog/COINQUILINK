(function (root) {
  const HOUSE_META_KEY = 'coinquilink_cloud_house_v1';
  const V37_CLEAN_FLAG = 'cql_v37_clean_done';

  function getStorageKey() {
    return root.CQL_STORAGE_KEY || 'coinquilink_pro_v4';
  }

  function purgeLegacyAuroraOnce() {
    try {
      if (localStorage.getItem(V37_CLEAN_FLAG) === '1') return;
      const meta = JSON.parse(localStorage.getItem(HOUSE_META_KEY) || 'null');
      const rawS = localStorage.getItem(getStorageKey());
      const st = rawS ? JSON.parse(rawS) : null;
      const isAuroraMeta = meta?.name && String(meta.name).trim().toLowerCase() === 'casa aurora';
      const isAuroraState = st?.house?.name && String(st.house.name).trim().toLowerCase() === 'casa aurora';
      const isDemoMembers = Array.isArray(st?.members) && ['Luca', 'Marta', 'Marco'].every(n => st.members.some(m => m.name === n));
      if (isAuroraMeta || isAuroraState || isDemoMembers) {
        localStorage.removeItem(HOUSE_META_KEY);
        localStorage.removeItem(getStorageKey());
        localStorage.removeItem('safehouse_pro_v3');
      }
      localStorage.setItem(V37_CLEAN_FLAG, '1');
    } catch (_) {}
  }
  purgeLegacyAuroraOnce();

  let cloudMeta = (() => {
    try { return JSON.parse(localStorage.getItem(HOUSE_META_KEY) || 'null'); } catch (_) { return null; }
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
    console.error('[CQL-HOUSE]', text);
    const el = document.body.appendChild(document.createElement('div'));
    el.textContent = '❌ ' + text + ' (tocca per chiudere)';
    el.style.cssText = 'position:fixed;left:10px;right:10px;top:calc(56px + env(safe-area-inset-top));z-index:99999;padding:12px;border-radius:12px;background:#b91c1c;color:#fff;font:700 14px system-ui';
    el.onclick = () => el.remove();
    setTimeout(() => { try { el.remove(); } catch (_) {} }, 7000);
  }

  function genInviteCode() {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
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
        let { error } = await sb.from('house_members').upsert(rows, { onConflict: 'house_id,id' });
        if (error) ({ error } = await sb.from('house_members').upsert(rows, { onConflict: 'id' }));
        if (error) console.warn('[CQLCloud] house_members:', error.message);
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

  async function doHouseUpdate(houseId, payload, expectedVersion) {
    let q = sb.from('houses').update(payload).eq('id', houseId);
    if (typeof expectedVersion === 'number') q = q.eq('version', expectedVersion);
    let res = await q.select();
    if (res.error && /updated_at/i.test(res.error.message || '')) {
      const slim = { ...payload };
      delete slim.updated_at;
      let q2 = sb.from('houses').update(slim).eq('id', houseId);
      if (typeof expectedVersion === 'number') q2 = q2.eq('version', expectedVersion);
      res = await q2.select();
    }
    return res;
  }

  // Rilegge la riga e scrive con CAS + fallback finale sicuro
  async function casUpdate(houseId, mutate) {
    let lastRow = null;
    for (let i = 0; i < 6; i++) {
      const { data: row, error } = await sb.from('houses').select('*').eq('id', houseId).maybeSingle();
      if (error || !row) throw new Error(error?.message || 'Casa non trovata');
      lastRow = row;
      const next = mutate(clone(row.state_json || {}));
      const payload = {
        name: next.house?.name || row.name,
        state_json: next,
        version: (Number(row.version) || 0) + 1,
        updated_at: new Date().toISOString()
      };
      const { data, error: e2 } = await doHouseUpdate(houseId, payload, typeof row.version === 'number' ? row.version : undefined);
      if (e2) throw new Error(e2.message);
      if (data?.length) return data[0];
      await new Promise(res => setTimeout(res, 100 + Math.random() * 250));
    }
    if (lastRow) {
      const next = mutate(clone(lastRow.state_json || {}));
      const payload = {
        name: next.house?.name || lastRow.name,
        state_json: next,
        version: (Number(lastRow.version) || 0) + 1
      };
      const { data, error: e3 } = await doHouseUpdate(houseId, payload, undefined);
      if (!e3 && data?.length) return data[0];
    }
    throw new Error('Troppi aggiornamenti simultanei, riprova');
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
      root.toast?.('⚠️ Sync casa: ' + e.message);
    });
    return pushQueue;
  }

  function onLocalSave() {
    if (!sb || !cloudMeta?.houseId || applyingRemote) return;
    clearTimeout(saveDebounce);
    saveDebounce = setTimeout(() => { pushStateNow(); }, 300);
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
    if (!force && row.version && row.version <= lastSyncedVersion) return false;
    lastSyncedVersion = row.version || lastSyncedVersion;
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

  async function pullHouseNow() {
    if (!sb || !cloudMeta?.houseId) return;
    try {
      const { data, error } = await sb
        .from('houses')
        .select('*')
        .eq('id', cloudMeta.houseId)
        .maybeSingle();
      if (!error && data && (!lastSyncedVersion || (data.version || 0) > lastSyncedVersion)) {
        applyRemoteHouseRow(data);
      }
    } catch (_) {}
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
      if (!document.hidden && cloudMeta?.houseId) pullHouseNow();
    }, 4000);
  }

  async function subscribeToHouse(houseId) {
    if (!sb || !houseId) return;
    if (houseChannel) {
      try { await sb.removeChannel(houseChannel); } catch (_) {}
      houseChannel = null;
    }

    houseChannel = sb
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
      })
      .subscribe();

    startPolling();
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

    let code = (preferredCode && /^[A-Z0-9]{6}$/.test(preferredCode)) ? preferredCode : genInviteCode();
    let data = null;
    let error = null;

    for (let attempt = 0; attempt < 3; attempt++) {
      if (S.house && typeof S.house === 'object') {
        S.house.code = code;
        try { root.__CQL_SAVE_LOCAL_ONLY?.(); } catch (_) {}
      }
      const sharedState = JSON.parse(JSON.stringify(S));
      delete sharedState.me;
      delete sharedState.step;

      const res = await sb
        .from('houses')
        .insert({
          invite_code: code,
          name: S.house?.name || 'La nostra Casa',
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
      console.error('[CQLCloud] Insert house error:', error);
      showError('Casa non creata: ' + (error?.message || 'errore sconosciuto'));
      return null;
    }

    const sharedFinal = shared(S);
    cloudMeta = { houseId: data.id, inviteCode: data.invite_code, name: data.name };
    lastSyncedVersion = data.version || 1;
    base = clone(sharedFinal);
    persistMeta();
    console.log('[CQL-HOUSE] casa creata', data.invite_code);
    await uploadInlinePhotos(S);
    await pushStateNow();
    await subscribeToHouse(data.id);
    updateBadge();
    if (typeof root.render === 'function') root.render();
    if (openModalAfter) {
      root.toast?.(`☁️ Casa online creata! Codice: ${data.invite_code}`);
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
    if (!root.CQLCloudCore?.isCloudConfigured()) return null;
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
      await new Promise(r => setTimeout(r, 350));
    }
    return sb.from('houses').select('*').eq('invite_code', code).maybeSingle();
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

    const { data, error } = await fetchHouseByCode(code);

    if (error) {
      showError('Errore connessione Supabase: ' + error.message);
      return false;
    }
    if (!data) {
      showError('Casa non trovata per il codice ' + code);
      return false;
    }

    const prof = overrideProf || root.__CQL_GET_MY_PROFILE();
    const known = data.state_json?.members?.some(m => m.id === prof.id);
    if (!known && !overrideProf) { openInviteJoinModal(data); return false; }
    if (!known && data.state_json?.members?.length >= 6) { alert('Questa casa è al completo (6/6).'); return false; }
    let row = data;
    try {
      if (!known) row = await casUpdate(data.id, st => { ensureLocalMemberInHouse(st, prof); return shared(st); });
    } catch (e) { showError('Ingresso non riuscito: ' + e.message); return false; }

    cloudMeta = { houseId: row.id, inviteCode: row.invite_code, name: row.name };
    persistMeta();
    base = null;
    lastSyncedVersion = row.version || 1;
    const st = clone(row.state_json);
    base = clone(st);
    st.me = prof.id;
    st.step = 3;
    if (st.house) st.house.code = row.invite_code;
    applyingRemote = true;
    try { root.__CQL_APPLY_STATE(st); } finally { applyingRemote = false; }
    console.log('[CQL-HOUSE] ingresso', row.invite_code, prof.id);
    await subscribeToHouse(row.id);
    broadcastHouseRow(row);
    syncMembersTable(st);
    updateBadge();
    root.toast?.(`🟢 Sei entrato in "${row.name}"!`);
    closeCloudModal();
    return true;
  }

  function disconnectCloudHouse() {
    detach();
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
      badgeEl.innerHTML = `<span class="cql-cloud-dot"></span><span>☁️ ${cloudMeta.inviteCode} · v37</span>`;
    } else if (configured) {
      badgeEl.classList.add('ready');
      badgeEl.innerHTML = `<span class="cql-cloud-dot"></span><span>☁️ Cloud · v37</span>`;
    } else {
      badgeEl.innerHTML = `<span class="cql-cloud-dot"></span><span>☁️ Setup · v37</span>`;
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
        <select class="cql-cloud-in" id="cql-inv-ar" style="flex:none">${Object.keys(arMap).map(k => `<option value="${k}" ${k === prof.ar ? 'selected' : ''}>${arMap[k].emoji} ${arMap[k].name}</option>`).join('')}</select>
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
      const newProf = { id: prof.id, name: nm, hasCustomName: true, sp: pickedSp, ar: wrap.querySelector('#cql-inv-ar').value };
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
          <input class="cql-cloud-in upper" id="cql-join-in" maxlength="12" placeholder="Codice casa (es. KPMWQZ)">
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
      sb = client;
      const { data } = await fetchHouseByCode(code);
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
      await pullHouseNow();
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

  async function migrateOld() {
    const S = root.__CQL_GET_STATE?.();
    if (cloudMeta?.houseId) {
      if (/^[A-Z2-9]{6}$/.test(cloudMeta.inviteCode)) return;
      const code = genInviteCode();
      const { data, error } = await sb.from('houses').update({ invite_code: code }).eq('id', cloudMeta.houseId).select();
      if (error || !data?.length) return;
      cloudMeta.inviteCode = code;
      persistMeta();
      if (S?.house) { S.house.code = code; root.__CQL_SAVE_LOCAL_ONLY(); root.render?.(); }
      return;
    }
    if (!S?.house || !S.members?.length) return;
    const names = S.members.map(m => m.name);
    const isLegacyDemo = ['Luca', 'Marta', 'Marco'].every(n => names.includes(n)) ||
      String(S.house.name || '').trim().toLowerCase() === 'casa aurora';
    if (isLegacyDemo) {
      localStorage.removeItem(getStorageKey());
      localStorage.removeItem('safehouse_pro_v3');
      localStorage.removeItem(HOUSE_META_KEY);
      root.location.reload();
      return;
    }
    await createOnce(false, null);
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

          const { data } = await fetchHouseByCode(code);
          if (data) {
            const prof = root.__CQL_GET_MY_PROFILE?.();
            const alreadyIn = Array.isArray(data.state_json?.members) && data.state_json.members.some(m => m.id === prof?.id);
            if (alreadyIn) {
              await joinCloudHouse(code);
            } else {
              openInviteJoinModal(data);
            }
          } else {
            showError('Casa non trovata per il codice ' + code);
          }
        } else if (cloudMeta?.houseId) {
          const { data, error } = await sb.from('houses').select('*').eq('id', cloudMeta.houseId).maybeSingle();
          if (data) {
            applyRemoteHouseRow(data, { force: true });
            await subscribeToHouse(data.id);
          } else if (!error) {
            cloudMeta = null;
            persistMeta();
          }
        }
        if (!rawJoin) await migrateOld();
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
    if (!document.hidden && cloudMeta?.houseId) pullHouseNow();
  });
  window.addEventListener('focus', () => {
    if (cloudMeta?.houseId) pullHouseNow();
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
    window.addEventListener('DOMContentLoaded', () => setTimeout(initCloud, 40));
  } else {
    setTimeout(initCloud, 40);
  }
})(window);
