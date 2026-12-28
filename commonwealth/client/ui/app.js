'use strict';

(() => {
  const state = {
    view: 'rooms',
    status: null,
    members: [],
    rooms: [],
    activeRoomSlug: null,
    watchedWritersByRoom: {},
    roomMessages: [],
    mailBox: 'all',
    mailItems: [],
    selectedMailId: null,
    repos: [],
    vpnGateways: [],
    vpnDevices: [],
    selectedVpnConfig: null
  };

  function el(tag, className, textContent) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (textContent !== undefined && textContent !== null) {
      node.textContent = String(textContent);
    }
    return node;
  }

  function shortId(value) {
    const text = String(value || '');
    if (text.length <= 16) return text;
    return `${text.slice(0, 8)}..${text.slice(-6)}`;
  }

  function formatTimestamp(ts) {
    if (!ts) return 'Unknown time';
    const ms = Number(ts) > 1e12 ? Number(ts) : Number(ts) * 1000;
    if (!Number.isFinite(ms)) return String(ts);
    try {
      return new Date(ms).toLocaleString();
    } catch {
      return String(ts);
    }
  }

  function showBanner(message, isError = false) {
    const banner = document.getElementById('status-banner');
    if (!message) {
      banner.hidden = true;
      banner.textContent = '';
      banner.classList.remove('is-error');
      return;
    }
    banner.textContent = message;
    banner.classList.toggle('is-error', Boolean(isError));
    banner.hidden = false;
  }

  async function apiRequest(path, options = {}) {
    const method = options.method || 'GET';
    const headers = {};
    let body;

    if (method === 'POST') {
      headers['Content-Type'] = 'application/json';
      headers['X-CW-Request'] = '1';
      body = JSON.stringify(options.body || {});
    }

    const res = await fetch(path, {
      method,
      headers,
      body,
      credentials: 'same-origin'
    });

    const data = await res.json().catch(() => ({
      ok: false,
      error: { code: 'INVALID_RESPONSE', message: `HTTP ${res.status}` }
    }));

    if (!res.ok || !data.ok) {
      const errMsg =
        (data && data.error && data.error.message) || `Request failed (${res.status})`;
      throw new Error(errMsg);
    }
    return data;
  }

  async function withBusyButton(button, fn) {
    if (!button) return fn();
    button.setAttribute('aria-busy', 'true');
    button.disabled = true;
    try {
      return await fn();
    } finally {
      button.removeAttribute('aria-busy');
      button.disabled = false;
    }
  }

  async function copyText(text, label) {
    if (!text) return;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const tmp = document.createElement('textarea');
        tmp.value = text;
        document.body.appendChild(tmp);
        tmp.select();
        document.execCommand('copy');
        document.body.removeChild(tmp);
      }
      showBanner(`Copied ${label} to clipboard.`);
    } catch {
      showBanner(`Unable to copy ${label} automatically.`, true);
    }
  }

  function switchView(viewName) {
    state.view = viewName;
    const tabs = document.querySelectorAll('.nav-tab');
    for (const tab of tabs) {
      const selected = tab.dataset.view === viewName;
      tab.setAttribute('aria-selected', selected ? 'true' : 'false');
    }
    const panels = document.querySelectorAll('.view-panel');
    for (const panel of panels) {
      panel.hidden = panel.id !== `panel-${viewName}`;
    }
  }

  function renderTopbarStatus() {
    const indicator = document.getElementById('member-indicator');
    const st = state.status;
    if (!st) {
      indicator.textContent = 'Offline';
      return;
    }
    const member = st.member && typeof st.member === 'object' ? st.member : st;
    const handle = member.label || member.handle || 'member';
    const idText = shortId(member.id || member.memberId || '');
    indicator.textContent = idText ? `${handle} · ${idText}` : handle;
  }

  /* Rooms view */

  function getActiveRoom() {
    return state.rooms.find((r) => r.slug === state.activeRoomSlug) || null;
  }

  function renderRoomsList() {
    const list = document.getElementById('rooms-list');
    list.textContent = '';

    if (state.rooms.length === 0) {
      list.appendChild(el('li', 'empty-note', 'No rooms joined or created yet.'));
      return;
    }

    for (const room of state.rooms) {
      const li = document.createElement('li');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'list-item-btn';
      btn.setAttribute('aria-current', room.slug === state.activeRoomSlug ? 'true' : 'false');

      const top = el('div', 'list-item-top');
      top.appendChild(el('span', 'list-item-title', room.title || room.slug));
      const isPublic = room.visibility === 'public-archive';
      const tag = el(
        'span',
        isPublic ? 'tag tag-gold' : 'tag tag-pine',
        isPublic ? 'Public archive' : 'Private encrypted'
      );
      top.appendChild(tag);

      btn.appendChild(top);
      btn.appendChild(el('span', 'list-item-sub', `#${room.slug}`));
      btn.addEventListener('click', () => selectRoom(room.slug));

      li.appendChild(btn);
      list.appendChild(li);
    }
  }

  function renderActiveRoomHeader() {
    const room = getActiveRoom();
    const titleEl = document.getElementById('active-room-title');
    const metaEl = document.getElementById('active-room-meta');
    const visTag = document.getElementById('active-room-visibility');
    const consentWrap = document.getElementById('room-public-consent-wrap');
    const consentCheckbox = document.getElementById('room-public-consent');

    if (!room) {
      titleEl.textContent = 'Select a room';
      metaEl.textContent = 'Choose a room on the left or create a new one.';
      visTag.hidden = true;
      consentWrap.hidden = true;
      consentCheckbox.checked = false;
      return;
    }

    const isPublic = room.visibility === 'public-archive';
    titleEl.textContent = room.title || room.slug;

    const persistedWatched = Array.isArray(room.watchedWriterFeedKeys) ? room.watchedWriterFeedKeys : [];
    const localWatched = state.watchedWritersByRoom[room.slug] || [];
    const watched = [...new Set([...persistedWatched, ...localWatched])];
    const epochLabel = room.epoch ? ` · Epoch ${room.epoch}` : '';
    const watchedLabel = watched.length > 0 ? ` · Watching ${watched.length} writer feed(s)` : '';
    const writerLabel = room.feedKeyHex ? ` · Local feed ${shortId(room.feedKeyHex)}` : '';
    metaEl.textContent = `#${room.slug}${epochLabel}${watchedLabel}${writerLabel}`;

    visTag.textContent = isPublic ? 'Public archive' : 'Private encrypted';
    visTag.className = isPublic ? 'tag tag-gold' : 'tag tag-pine';
    visTag.hidden = false;

    consentWrap.hidden = !isPublic;
    if (!isPublic) {
      consentCheckbox.checked = false;
    }
  }

  function renderRoomMessages() {
    const container = document.getElementById('room-messages');
    container.textContent = '';

    const room = getActiveRoom();
    if (!room) {
      return;
    }
    if (state.roomMessages.length === 0) {
      container.appendChild(el('p', 'empty-note', 'No messages in this room yet.'));
      return;
    }

    for (const msg of state.roomMessages) {
      const card = el('article', 'message-card');
      const head = el('div', 'message-card-head');

      const authorName = msg.authorHandle || msg.authorLabel || shortId(msg.authorId || 'member');
      head.appendChild(el('span', 'message-author', authorName));

      const meta = el('div', 'message-meta');
      meta.appendChild(el('span', '', formatTimestamp(msg.postedAt || msg.publishedAt)));
      const badgeParts = [];
      if (msg.epoch) badgeParts.push(`Epoch ${msg.epoch}`);
      if (msg.signature || msg.verified !== false) badgeParts.push('Signed');
      if (badgeParts.length > 0) {
        meta.appendChild(el('span', 'tag', badgeParts.join(' · ')));
      }
      head.appendChild(meta);

      card.appendChild(head);
      card.appendChild(el('p', 'message-text', msg.text || ''));
      container.appendChild(card);
    }
  }

  async function selectRoom(slug) {
    state.activeRoomSlug = slug;
    renderRoomsList();
    renderActiveRoomHeader();
    await refreshRoomMessages();
  }

  async function refreshRoomMessages() {
    const room = getActiveRoom();
    if (!room) {
      state.roomMessages = [];
      renderRoomMessages();
      return;
    }

    const writers = state.watchedWritersByRoom[room.slug] || [];
    const query = writers.length > 0 ? `?writers=${encodeURIComponent(writers.join(','))}` : '';
    const data = await apiRequest(`/api/rooms/${encodeURIComponent(room.slug)}/messages${query}`);
    state.roomMessages = Array.isArray(data.messages)
      ? data.messages
      : Array.isArray(data.entries)
        ? data.entries
        : [];
    renderRoomMessages();
  }

  async function loadRooms() {
    const data = await apiRequest('/api/rooms');
    state.rooms = Array.isArray(data.rooms) ? data.rooms : [];
    if (!state.activeRoomSlug && state.rooms.length > 0) {
      state.activeRoomSlug = state.rooms[0].slug;
    } else if (state.activeRoomSlug && !state.rooms.some((r) => r.slug === state.activeRoomSlug)) {
      state.activeRoomSlug = state.rooms.length > 0 ? state.rooms[0].slug : null;
    }
    renderRoomsList();
    renderActiveRoomHeader();
    if (state.activeRoomSlug) {
      await refreshRoomMessages();
    } else {
      renderRoomMessages();
    }
  }

  /* Mail view */

  function isExternalRecipient(address) {
    return String(address || '').includes('@');
  }

  function updateMailComposeMode() {
    const toValue = document.getElementById('mail-to-input').value;
    const isExternal = isExternalRecipient(toValue);
    const consentWrap = document.getElementById('mail-external-consent-wrap');
    const sendBtn = document.getElementById('mail-send-btn');
    const liveOutbound = Boolean(state.status && state.status.outboundGatewayConfigured);

    consentWrap.hidden = !isExternal;
    if (!isExternal) {
      document.getElementById('mail-external-consent').checked = false;
    }
    sendBtn.textContent = isExternal
      ? liveOutbound
        ? 'Send external mail'
        : 'Queue external mail'
      : 'Send internal mail';
  }

  function isExternalMailItem(item) {
    return (
      item &&
      (item.confidentialityIndicator === '[EXTERNAL-UNENCRYPTED-GATEWAY]' ||
        item.confidentialityIndicator === 'EXTERNAL-UNENCRYPTED-GATEWAY' ||
        item.lane === 'external' ||
        item.isExternal === true ||
        String(item.to || item.toExternalAddress || item.recipientAddress || '').includes('@') ||
        String(item.from || item.externalFrom || item.senderAddress || '').includes('@'))
    );
  }

  function mailItemId(item) {
    return item.messageId || item.envelopeId || item.id || `${item.subject || ''}-${item.sentAt || ''}`;
  }

  function renderMailList() {
    const list = document.getElementById('mail-list');
    list.textContent = '';

    if (state.mailItems.length === 0) {
      list.appendChild(el('li', 'empty-note', 'No correspondence in this folder.'));
      return;
    }

    for (const item of state.mailItems) {
      const id = mailItemId(item);
      const li = document.createElement('li');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'list-item-btn';
      btn.setAttribute('aria-current', id === state.selectedMailId ? 'true' : 'false');

      const top = el('div', 'list-item-top');
      top.appendChild(el('span', 'list-item-title', item.subject || '(No subject)'));
      const external = isExternalMailItem(item);
      top.appendChild(
        el(
          'span',
          external ? 'tag tag-gold' : 'tag tag-pine',
          external ? '[EXTERNAL-UNENCRYPTED-GATEWAY]' : '[INTERNAL-E2EE]'
        )
      );

      const party = item.from || item.senderLabel || item.senderId || item.to || item.recipientId || '';
      const subText = `${shortId(party)} · ${formatTimestamp(item.sentAtMs || item.sentAt)}`;
      btn.appendChild(top);
      btn.appendChild(el('span', 'list-item-sub', subText));

      btn.addEventListener('click', () => {
        state.selectedMailId = id;
        renderMailList();
        renderMailReader();
      });

      li.appendChild(btn);
      list.appendChild(li);
    }
  }

  function renderMailReader() {
    const subjectEl = document.getElementById('mail-reader-subject');
    const tagEl = document.getElementById('mail-reader-tag');
    const metaEl = document.getElementById('mail-reader-meta');
    const authEl = document.getElementById('mail-auth-summary');
    const bodyEl = document.getElementById('mail-reader-body');

    const item = state.mailItems.find((m) => mailItemId(m) === state.selectedMailId) || null;
    if (!item) {
      subjectEl.textContent = 'No message selected';
      tagEl.hidden = true;
      metaEl.textContent = 'Select a message from the list to read it here.';
      authEl.hidden = true;
      bodyEl.textContent = '';
      return;
    }

    const external = isExternalMailItem(item);
    subjectEl.textContent = item.subject || '(No subject)';
    tagEl.textContent = external ? '[EXTERNAL-UNENCRYPTED-GATEWAY]' : '[INTERNAL-E2EE]';
    tagEl.className = external ? 'tag tag-gold' : 'tag tag-pine';
    tagEl.hidden = false;

    const fromLabel = item.externalFrom || item.from || item.senderLabel || item.senderId || 'Unknown sender';
    const toLabel = item.toExternalAddress || item.to || item.toLabel || item.recipientLabel || item.recipientId || 'Local member';
    metaEl.textContent = `From: ${fromLabel} · To: ${toLabel} · ${formatTimestamp(item.sentAtMs || item.sentAt)}`;

    const auth = item.authentication || item.authResults || item.authSummary || null;
    if (auth && typeof auth === 'object') {
      const parts = [];
      if (auth.spf) parts.push(`SPF: ${auth.spf}`);
      if (auth.dkim) parts.push(`DKIM: ${auth.dkim}`);
      if (auth.dmarc) parts.push(`DMARC: ${auth.dmarc}`);
      if (parts.length > 0) {
        authEl.textContent = `Authentication summary: ${parts.join(' · ')}`;
        authEl.hidden = false;
      } else {
        authEl.hidden = true;
      }
    } else if (typeof auth === 'string' && auth.trim()) {
      authEl.textContent = `Authentication summary: ${auth.trim()}`;
      authEl.hidden = false;
    } else {
      authEl.hidden = true;
    }

    bodyEl.textContent = item.body || '';
  }

  async function loadMail() {
    const data = await apiRequest(`/api/mail?box=${encodeURIComponent(state.mailBox)}`);
    let items = [];
    if (Array.isArray(data.messages)) {
      items = data.messages;
    } else if (Array.isArray(data.mail)) {
      items = data.mail;
    } else if (Array.isArray(data.items)) {
      items = data.items;
    } else if (state.mailBox === 'inbox' && Array.isArray(data.inbox)) {
      items = data.inbox;
    } else if (state.mailBox === 'sent' && Array.isArray(data.sent)) {
      items = data.sent;
    } else if (Array.isArray(data.inbox) || Array.isArray(data.sent)) {
      items = [...(data.inbox || []), ...(data.sent || [])].sort(
        (a, b) => (Number(a.sentAtMs || 0) - Number(b.sentAtMs || 0))
      );
    }
    state.mailItems = items;
    if (state.mailItems.length > 0 && !state.mailItems.some((m) => mailItemId(m) === state.selectedMailId)) {
      state.selectedMailId = mailItemId(state.mailItems[0]);
    } else if (state.mailItems.length === 0) {
      state.selectedMailId = null;
    }
    renderMailList();
    renderMailReader();
  }

  /* Code (Git bundles) view */

  function renderRepos() {
    const list = document.getElementById('repos-list');
    list.textContent = '';

    if (state.repos.length === 0) {
      list.appendChild(el('li', 'empty-note', 'No repository bundles published or cloned yet.'));
      return;
    }

    for (const repo of state.repos) {
      const li = el('li', 'repo-card');
      const head = el('div', 'repo-card-head');
      head.appendChild(el('strong', '', repo.repoSlug || 'repository'));

      if (repo.feedKeyHex) {
        const copyBtn = el('button', 'btn btn-secondary btn-small', 'Copy feed key');
        copyBtn.type = 'button';
        copyBtn.addEventListener('click', () => copyText(repo.feedKeyHex, 'repository feed key'));
        head.appendChild(copyBtn);
      }
      li.appendChild(head);

      if (repo.description) {
        li.appendChild(el('p', 'meta-line', repo.description));
      }

      const details = [
        repo.headCommit ? `HEAD ${repo.headCommit}` : null,
        repo.bundleSha256 ? `SHA-256 ${repo.bundleSha256}` : null,
        repo.feedKeyHex ? `Feed ${repo.feedKeyHex}` : null,
        repo.targetDir ? `Local path ${repo.targetDir}` : null
      ].filter(Boolean);

      for (const line of details) {
        li.appendChild(el('div', 'list-item-sub', line));
      }

      list.appendChild(li);
    }
  }

  async function loadRepos() {
    const data = await apiRequest('/api/repos');
    state.repos = Array.isArray(data.repos) ? data.repos : [];
    renderRepos();
  }

  /* VPN view */

  function renderVpnGateways() {
    const list = document.getElementById('vpn-gateways-list');
    const select = document.getElementById('vpn-enroll-gateway-select');
    const previousSelection = select.value;

    list.textContent = '';
    select.textContent = '';

    if (state.vpnGateways.length === 0) {
      list.appendChild(el('li', 'empty-note', 'No exit gateways registered yet.'));
      const opt = document.createElement('option');
      opt.value = '';
      opt.textContent = 'Register or sync a gateway first';
      select.appendChild(opt);
      select.disabled = true;
      return;
    }

    select.disabled = false;
    for (const gw of state.vpnGateways) {
      const li = el('li', 'repo-card');
      const head = el('div', 'repo-card-head');
      head.appendChild(el('strong', '', gw.name));
      if (gw.region) {
        head.appendChild(el('span', 'tag tag-pine', gw.region));
      }
      li.appendChild(head);

      const dnsText = Array.isArray(gw.dnsAddresses) && gw.dnsAddresses.length > 0
        ? `DNS ${gw.dnsAddresses.join(', ')}`
        : 'DNS default';
      const maxText = gw.maxDevicesPerMember
        ? `Max devices ${gw.maxDevicesPerMember}`
        : null;
      const lines = [
        gw.wgEndpoint ? `Endpoint ${gw.wgEndpoint}` : 'Endpoint pending sync',
        dnsText,
        maxText,
        `Key ${shortId(gw.gatewayEd25519Pub)}`
      ].filter(Boolean);
      for (const line of lines) {
        li.appendChild(el('div', 'list-item-sub', line));
      }
      list.appendChild(li);

      const opt = document.createElement('option');
      opt.value = gw.name;
      opt.textContent = gw.region ? `${gw.name} (${gw.region})` : gw.name;
      select.appendChild(opt);
    }

    if (previousSelection && state.vpnGateways.some((g) => g.name === previousSelection)) {
      select.value = previousSelection;
    }
  }

  function renderVpnQr(qr) {
    const container = document.getElementById('vpn-qr-container');
    container.textContent = '';

    if (!qr || !Array.isArray(qr.modules) || qr.modules.length === 0) {
      container.appendChild(el('p', 'empty-note', 'QR matrix unavailable.'));
      return;
    }

    const svgNs = 'http://www.w3.org/2000/svg';
    const quietZone = 4;
    const size = qr.modules.length;
    const dim = size + quietZone * 2;

    const svg = document.createElementNS(svgNs, 'svg');
    svg.setAttribute('class', 'vpn-qr-svg');
    svg.setAttribute('viewBox', `0 0 ${dim} ${dim}`);
    svg.setAttribute('shape-rendering', 'crispEdges');
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', 'WireGuard configuration QR code');

    const bgRect = document.createElementNS(svgNs, 'rect');
    bgRect.setAttribute('class', 'vpn-qr-bg');
    bgRect.setAttribute('x', '0');
    bgRect.setAttribute('y', '0');
    bgRect.setAttribute('width', String(dim));
    bgRect.setAttribute('height', String(dim));
    svg.appendChild(bgRect);

    for (let r = 0; r < size; r += 1) {
      const row = qr.modules[r];
      if (!Array.isArray(row)) continue;
      for (let c = 0; c < row.length; c += 1) {
        if (row[c] !== 1) continue;
        const rect = document.createElementNS(svgNs, 'rect');
        rect.setAttribute('class', 'vpn-qr-module');
        rect.setAttribute('x', String(c + quietZone));
        rect.setAttribute('y', String(r + quietZone));
        rect.setAttribute('width', '1');
        rect.setAttribute('height', '1');
        svg.appendChild(rect);
      }
    }

    container.appendChild(svg);
  }

  function renderVpnConfigCard() {
    const card = document.getElementById('vpn-config-card');
    const titleEl = document.getElementById('vpn-config-title');
    const metaEl = document.getElementById('vpn-config-meta');
    const preEl = document.getElementById('vpn-config-text');
    const selected = state.selectedVpnConfig;

    if (!selected || !selected.configText) {
      card.hidden = true;
      preEl.textContent = '';
      document.getElementById('vpn-qr-container').textContent = '';
      return;
    }

    const dev = selected.device || {};
    titleEl.textContent = `${dev.deviceId || 'Device'} · ${dev.gatewayName || 'Gateway'}`;
    const ips = [dev.assignedIpv4, dev.assignedIpv6].filter(Boolean).join(', ');
    metaEl.textContent = ips
      ? `Tunnel IP ${ips} · Expires ${formatTimestamp(dev.expiresAt)}`
      : `Expires ${formatTimestamp(dev.expiresAt)}`;
    preEl.textContent = selected.configText;
    renderVpnQr(selected.qr);
    card.hidden = false;
  }

  function renderVpnDevices() {
    const tbody = document.getElementById('vpn-devices-list');
    tbody.textContent = '';

    if (state.vpnDevices.length === 0) {
      const tr = document.createElement('tr');
      const td = el('td', '', 'No VPN devices enrolled yet.');
      td.colSpan = 5;
      tr.appendChild(td);
      tbody.appendChild(tr);
      return;
    }

    for (const dev of state.vpnDevices) {
      const tr = document.createElement('tr');
      const isRevoked = dev.revokedAt !== null && dev.revokedAt !== undefined;

      tr.appendChild(el('td', 'mono', dev.deviceId || ''));
      tr.appendChild(el('td', '', dev.gatewayName || ''));
      const ipLabel = [dev.assignedIpv4, dev.assignedIpv6].filter(Boolean).join(' / ') || 'Unassigned';
      tr.appendChild(el('td', 'mono', ipLabel));
      tr.appendChild(
        el('td', '', isRevoked ? `Revoked (${formatTimestamp(dev.revokedAt)})` : formatTimestamp(dev.expiresAt))
      );

      const actionsTd = document.createElement('td');
      const actionsWrap = el('div', 'vpn-device-actions');

      if (!isRevoked) {
        const showBtn = el('button', 'btn btn-secondary btn-small', 'Show config and QR');
        showBtn.type = 'button';
        showBtn.addEventListener('click', () => {
          withBusyButton(showBtn, async () => {
            showBanner('');
            const query = `gateway=${encodeURIComponent(dev.gatewayName)}&device=${encodeURIComponent(dev.deviceId)}`;
            const cfgRes = await apiRequest(`/api/vpn/config?${query}`);
            state.selectedVpnConfig = cfgRes;
            renderVpnConfigCard();
          }).catch((err) => showBanner(err.message, true));
        });
        actionsWrap.appendChild(showBtn);

        const revokeBtn = el('button', 'btn btn-quiet btn-small', 'Revoke');
        revokeBtn.type = 'button';
        revokeBtn.addEventListener('click', () => {
          withBusyButton(revokeBtn, async () => {
            showBanner('');
            await apiRequest('/api/vpn/revoke', {
              method: 'POST',
              body: { gateway: dev.gatewayName, deviceId: dev.deviceId }
            });
            if (
              state.selectedVpnConfig &&
              state.selectedVpnConfig.device &&
              state.selectedVpnConfig.device.deviceId === dev.deviceId &&
              state.selectedVpnConfig.device.gatewayName === dev.gatewayName
            ) {
              state.selectedVpnConfig = null;
              renderVpnConfigCard();
            }
            await loadVpn();
            showBanner(`Revoked VPN device ${dev.deviceId}.`);
          }).catch((err) => showBanner(err.message, true));
        });
        actionsWrap.appendChild(revokeBtn);
      } else {
        actionsWrap.appendChild(el('span', 'tag', 'Revoked'));
      }

      actionsTd.appendChild(actionsWrap);
      tr.appendChild(actionsTd);
      tbody.appendChild(tr);
    }
  }

  async function loadVpn() {
    const [gwData, devData] = await Promise.all([
      apiRequest('/api/vpn/gateways'),
      apiRequest('/api/vpn/devices')
    ]);
    state.vpnGateways = Array.isArray(gwData.gateways) ? gwData.gateways : [];
    state.vpnDevices = Array.isArray(devData.devices) ? devData.devices : [];
    renderVpnGateways();
    renderVpnDevices();
    renderVpnConfigCard();
  }

  /* Identity and peers view */

  function appendIdentityRow(dl, label, value, copyLabel) {
    dl.appendChild(el('dt', '', label));
    const dd = document.createElement('dd');
    dd.appendChild(el('span', '', value || 'Not set'));
    if (value && copyLabel) {
      const btn = el('button', 'btn btn-secondary btn-small', 'Copy');
      btn.type = 'button';
      btn.addEventListener('click', () => copyText(value, copyLabel));
      dd.appendChild(btn);
    }
    dl.appendChild(dd);
  }

  function renderIdentity() {
    const dl = document.getElementById('identity-summary');
    dl.textContent = '';
    const st = state.status;
    if (!st) return;
    const member = st.member && typeof st.member === 'object' ? st.member : st;
    const outbox = st.outboxFeeds && typeof st.outboxFeeds === 'object' ? st.outboxFeeds : st;

    appendIdentityRow(dl, 'Handle', member.label || member.handle || 'Not set');
    appendIdentityRow(dl, 'Member ID', member.id || member.memberId || 'Not set', 'member ID');
    appendIdentityRow(dl, 'Ed25519 public key', member.ed25519Pub || 'Not set', 'Ed25519 public key');
    appendIdentityRow(dl, 'X25519 public key', member.x25519Pub || 'Not set', 'X25519 public key');

    const endpoints = Array.isArray(st.bootstrapEndpoints)
      ? st.bootstrapEndpoints.join(', ')
      : String(st.bootstrapEndpoints || 'None configured');
    appendIdentityRow(dl, 'Bootstrap endpoints', endpoints || 'None configured');
    appendIdentityRow(
      dl,
      'Active peer connections',
      String(st.activePeerConnections ?? 0)
    );
    appendIdentityRow(
      dl,
      'Mail outbox feed key',
      outbox.mailOutboxFeedKeyHex || 'Not initialized',
      'mail outbox feed key'
    );
    appendIdentityRow(
      dl,
      'Rooms outbox feed key',
      outbox.channelsOutboxFeedKeyHex || 'Not initialized',
      'rooms outbox feed key'
    );
  }

  function renderPeers() {
    const tbody = document.getElementById('peers-table-body');
    tbody.textContent = '';

    if (state.members.length === 0) {
      const tr = document.createElement('tr');
      const td = el('td', '', 'No known peers registered yet.');
      td.colSpan = 4;
      tr.appendChild(td);
      tbody.appendChild(tr);
      return;
    }

    for (const member of state.members) {
      const tr = document.createElement('tr');
      tr.appendChild(el('td', '', member.label || member.handle || 'unnamed'));
      tr.appendChild(el('td', 'mono', member.id || ''));
      tr.appendChild(el('td', 'mono', shortId(member.ed25519Pub || '')));
      tr.appendChild(el('td', 'mono', shortId(member.mailOutboxFeedKey || member.mailOutboxFeedKeyHex || '')));
      tbody.appendChild(tr);
    }
  }

  async function loadStatusAndPeers() {
    const [statusData, peersData] = await Promise.all([
      apiRequest('/api/status'),
      apiRequest('/api/peers')
    ]);
    state.status = statusData.status || null;
    state.members = Array.isArray(peersData.members) ? peersData.members : [];
    renderTopbarStatus();
    renderIdentity();
    renderPeers();
    updateMailComposeMode();
  }

  async function refreshAll() {
    await Promise.all([loadStatusAndPeers(), loadRooms(), loadMail(), loadRepos(), loadVpn()]);
  }

  function wireEvents() {
    for (const tab of document.querySelectorAll('.nav-tab')) {
      tab.addEventListener('click', () => switchView(tab.dataset.view));
    }

    const syncNetBtn = document.getElementById('sync-network-btn');
    syncNetBtn.addEventListener('click', () => {
      withBusyButton(syncNetBtn, async () => {
        showBanner('');
        await apiRequest('/api/sync', { method: 'POST', body: {} });
        await refreshAll();
        showBanner('Network state synchronized.');
      }).catch((err) => showBanner(err.message, true));
    });

    document.getElementById('create-room-form').addEventListener('submit', (event) => {
      event.preventDefault();
      const btn = document.getElementById('create-room-btn');
      withBusyButton(btn, async () => {
        showBanner('');
        const slug = document.getElementById('room-slug-input').value.trim();
        const title = document.getElementById('room-title-input').value.trim();
        const membersRaw = document.getElementById('room-members-input').value.trim();
        const isPublic = document.getElementById('room-public-input').checked;
        const memberIds = membersRaw
          ? membersRaw.split(',').map((s) => s.trim()).filter(Boolean)
          : [];

        const data = await apiRequest('/api/rooms', {
          method: 'POST',
          body: {
            slug,
            title,
            memberIds,
            publicArchiveOptIn: isPublic,
            visibility: isPublic ? 'public-archive' : 'private'
          }
        });
        document.getElementById('create-room-form').reset();
        state.activeRoomSlug = (data.room && data.room.slug) || slug;
        await loadRooms();
        showBanner(`Room #${state.activeRoomSlug} is ready.`);
      }).catch((err) => showBanner(err.message, true));
    });

    document.getElementById('watch-room-form').addEventListener('submit', (event) => {
      event.preventDefault();
      const btn = document.getElementById('watch-room-btn');
      withBusyButton(btn, async () => {
        showBanner('');
        const slug = state.activeRoomSlug;
        if (!slug) {
          throw new Error('Select a room before watching a writer feed.');
        }
        const writerFeedKey = document.getElementById('watch-feed-input').value.trim();
        await apiRequest('/api/rooms/watch', {
          method: 'POST',
          body: { slug, feedKeyHex: writerFeedKey, writerFeedKey }
        });
        const list = state.watchedWritersByRoom[slug] || [];
        if (writerFeedKey && !list.includes(writerFeedKey)) {
          state.watchedWritersByRoom[slug] = [...list, writerFeedKey];
        }
        document.getElementById('watch-feed-input').value = '';
        renderActiveRoomHeader();
        await refreshRoomMessages();
        showBanner(`Watching writer feed on #${slug}.`);
      }).catch((err) => showBanner(err.message, true));
    });

    document.getElementById('room-post-form').addEventListener('submit', (event) => {
      event.preventDefault();
      const btn = document.getElementById('room-post-btn');
      withBusyButton(btn, async () => {
        showBanner('');
        const room = getActiveRoom();
        if (!room) {
          throw new Error('Select a room before posting.');
        }
        const textEl = document.getElementById('room-post-text');
        const text = textEl.value;
        const acknowledgePublicArchive =
          room.visibility === 'public-archive'
            ? document.getElementById('room-public-consent').checked
            : false;

        await apiRequest(`/api/rooms/${encodeURIComponent(room.slug)}/messages`, {
          method: 'POST',
          body: { text, acknowledgePublicArchive }
        });
        textEl.value = '';
        await refreshRoomMessages();
        showBanner(`Posted message to #${room.slug}.`);
      }).catch((err) => showBanner(err.message, true));
    });

    for (const subTab of document.querySelectorAll('#mail-box-tabs .sub-tab')) {
      subTab.addEventListener('click', () => {
        state.mailBox = subTab.dataset.box;
        for (const t of document.querySelectorAll('#mail-box-tabs .sub-tab')) {
          t.setAttribute('aria-pressed', t === subTab ? 'true' : 'false');
        }
        loadMail().catch((err) => showBanner(err.message, true));
      });
    }

    document.getElementById('mail-to-input').addEventListener('input', updateMailComposeMode);

    document.getElementById('mail-compose-form').addEventListener('submit', (event) => {
      event.preventDefault();
      const btn = document.getElementById('mail-send-btn');
      withBusyButton(btn, async () => {
        showBanner('');
        const to = document.getElementById('mail-to-input').value.trim();
        const subject = document.getElementById('mail-subject-input').value.trim();
        const body = document.getElementById('mail-body-input').value;
        const acknowledgeUnencryptedGateway = isExternalRecipient(to)
          ? document.getElementById('mail-external-consent').checked
          : false;

        const sendRes = await apiRequest('/api/mail/send', {
          method: 'POST',
          body: { to, subject, body, acknowledgeUnencryptedGateway }
        });
        document.getElementById('mail-compose-form').reset();
        updateMailComposeMode();
        await loadMail();
        const sentViaResend = Boolean(
          sendRes && sendRes.result && sendRes.result.deliveryStatus === 'sent'
        );
        showBanner(
          isExternalRecipient(to)
            ? sentViaResend
              ? 'External mail sent via Resend.'
              : 'External mail queued for gateway delivery.'
            : 'Encrypted internal mail sent.'
        );
      }).catch((err) => showBanner(err.message, true));
    });

    document.getElementById('mail-sync-form').addEventListener('submit', (event) => {
      event.preventDefault();
      const btn = document.getElementById('mail-sync-btn');
      withBusyButton(btn, async () => {
        showBanner('');
        const rawKey = document.getElementById('mail-sync-feed-input').value.trim();
        const senderFeedKeys = rawKey
          ? rawKey.split(',').map((s) => s.trim()).filter(Boolean)
          : [];
        await apiRequest('/api/mail/sync', {
          method: 'POST',
          body: senderFeedKeys.length > 0 ? { senderFeedKeys } : {}
        });
        await loadMail();
        showBanner('Correspondence synchronized.');
      }).catch((err) => showBanner(err.message, true));
    });

    document.getElementById('repo-publish-form').addEventListener('submit', (event) => {
      event.preventDefault();
      const btn = document.getElementById('repo-publish-btn');
      withBusyButton(btn, async () => {
        showBanner('');
        const repoDir = document.getElementById('repo-dir-input').value.trim();
        const repoSlug = document.getElementById('repo-slug-input').value.trim();
        const description = document.getElementById('repo-desc-input').value.trim();
        await apiRequest('/api/repos/publish', {
          method: 'POST',
          body: { repoDir, repoSlug, description }
        });
        document.getElementById('repo-publish-form').reset();
        await loadRepos();
        showBanner(`Published repository bundle for ${repoSlug}.`);
      }).catch((err) => showBanner(err.message, true));
    });

    document.getElementById('repo-clone-form').addEventListener('submit', (event) => {
      event.preventDefault();
      const btn = document.getElementById('repo-clone-btn');
      withBusyButton(btn, async () => {
        showBanner('');
        const feedKeyHex = document.getElementById('repo-clone-feed-input').value.trim();
        const targetDir = document.getElementById('repo-clone-dir-input').value.trim();
        await apiRequest('/api/repos/clone', {
          method: 'POST',
          body: { feedKeyHex, targetDir }
        });
        document.getElementById('repo-clone-form').reset();
        await loadRepos();
        showBanner(`Cloned repository bundle to ${targetDir}.`);
      }).catch((err) => showBanner(err.message, true));
    });

    document.getElementById('register-peer-form').addEventListener('submit', (event) => {
      event.preventDefault();
      const btn = document.getElementById('register-peer-btn');
      withBusyButton(btn, async () => {
        showBanner('');
        const rawJson = document.getElementById('peer-json-input').value.trim();
        let payload;
        if (rawJson) {
          payload = JSON.parse(rawJson);
        } else {
          payload = {
            id: document.getElementById('peer-id-input').value.trim(),
            label: document.getElementById('peer-label-input').value.trim(),
            ed25519Pub: document.getElementById('peer-ed-input').value.trim(),
            x25519Pub: document.getElementById('peer-x-input').value.trim()
          };
          const mailFeed = document.getElementById('peer-mail-feed-input').value.trim();
          if (mailFeed) payload.mailOutboxFeedKey = mailFeed;
        }
        await apiRequest('/api/peers', { method: 'POST', body: payload });
        document.getElementById('register-peer-form').reset();
        await loadStatusAndPeers();
        showBanner('Peer registered.');
      }).catch((err) => showBanner(err.message, true));
    });

    document.getElementById('vpn-gateway-form').addEventListener('submit', (event) => {
      event.preventDefault();
      const btn = document.getElementById('vpn-gw-save-btn');
      withBusyButton(btn, async () => {
        showBanner('');
        const name = document.getElementById('vpn-gw-name-input').value.trim();
        const gatewayEd25519Pub = document.getElementById('vpn-gw-pub-input').value.trim();
        const controlUrl = document.getElementById('vpn-gw-control-input').value.trim() || null;
        const feedKeyHex = document.getElementById('vpn-gw-feed-input').value.trim() || null;
        const region = document.getElementById('vpn-gw-region-input').value.trim();

        await apiRequest('/api/vpn/gateways', {
          method: 'POST',
          body: { name, gatewayEd25519Pub, controlUrl, feedKeyHex, region }
        });
        document.getElementById('vpn-gateway-form').reset();
        await loadVpn();
        showBanner(`Registered exit gateway ${name}.`);
      }).catch((err) => showBanner(err.message, true));
    });

    const vpnSyncBtn = document.getElementById('vpn-sync-btn');
    vpnSyncBtn.addEventListener('click', () => {
      withBusyButton(vpnSyncBtn, async () => {
        showBanner('');
        const feedInput = document.getElementById('vpn-gw-feed-input').value.trim();
        const gatewayFeedKeys = feedInput
          ? feedInput.split(',').map((s) => s.trim()).filter(Boolean)
          : [];
        const res = await apiRequest('/api/vpn/gateways', {
          method: 'POST',
          body: { sync: true, gatewayFeedKeys }
        });
        await loadVpn();
        showBanner(`Synchronized ${res.syncedCount || 0} VPN gateway feed(s).`);
      }).catch((err) => showBanner(err.message, true));
    });

    document.getElementById('vpn-enroll-form').addEventListener('submit', (event) => {
      event.preventDefault();
      const btn = document.getElementById('vpn-enroll-btn');
      withBusyButton(btn, async () => {
        showBanner('');
        const gateway = document.getElementById('vpn-enroll-gateway-select').value.trim();
        const deviceId = document.getElementById('vpn-enroll-device-input').value.trim();
        const ttlDays = Number(document.getElementById('vpn-enroll-ttl-input').value || 90);
        const enrolled = await apiRequest('/api/vpn/enroll', {
          method: 'POST',
          body: { gateway, deviceId, ttlDays }
        });
        state.selectedVpnConfig = enrolled;
        document.getElementById('vpn-enroll-device-input').value = '';
        await loadVpn();
        showBanner(`Enrolled VPN device ${deviceId} on ${gateway}.`);
      }).catch((err) => showBanner(err.message, true));
    });

    document.getElementById('vpn-config-copy-btn').addEventListener('click', () => {
      if (!state.selectedVpnConfig || !state.selectedVpnConfig.configText) return;
      copyText(state.selectedVpnConfig.configText, 'WireGuard configuration');
    });

    document.getElementById('vpn-config-download-btn').addEventListener('click', () => {
      if (!state.selectedVpnConfig || !state.selectedVpnConfig.configText) return;
      const dev = state.selectedVpnConfig.device || {};
      const filename = `${dev.gatewayName || 'pineroot'}-${dev.deviceId || 'device'}.conf`;
      const blob = new Blob([state.selectedVpnConfig.configText], { type: 'text/plain;charset=utf-8' });
      const blobUrl = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = blobUrl;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(blobUrl);
      showBanner(`Downloaded ${filename}.`);
    });
  }

  document.addEventListener('DOMContentLoaded', () => {
    wireEvents();
    updateMailComposeMode();
    refreshAll().catch((err) => showBanner(err.message, true));
  });
})();
