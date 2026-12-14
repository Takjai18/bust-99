/**
 * 爆煲九十九 (Bust 99) — Cloudflare Worker + Durable Object (Mode C)
 * Single Worker serving Static Assets + WebSocket Room State via Bust99Room DO.
 */

export const GAME_CONFIG = {
  SLUG: 'bust-99',
  TITLE: '爆煲九十九',
  MAX_TOTAL: 99,
  MIN_TOTAL: 0,
  MIN_PLAYERS: 3,
  MAX_PLAYERS: 12,
  HAND_SIZE: 3,
  DECK_COUNT: 2,
  DEFAULT_TURN_TIMEOUT_SEC: 20,
  DEFAULT_DRAW_MODE: 'manual', // 'manual' | 'auto'
  DEFAULT_GAME_MODE: 'lives',  // 'lives' | 'elimination'
  STARTING_LIVES: 3,
  POINTS_PER_SURVIVE_ROUND: 10,
  POINTS_PER_CARD_PLAYED: 1,
  AI_DRAW_FORGET_RATE: 0.12,
  MAX_ROOM_NAME_LEN: 16,
  ROOM_CODE_LEN: 4,
};

const SUITS = ['♠', '♥', '♦', '♣'];
const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
const NUMBER_RANKS = new Set(['A', '2', '3', '4', '7', '8', '9', '10']);
const SPECIAL_RANKS = new Set(['5', '6', 'J', 'Q', 'K']);

export function getNumberValue(rank) {
  if (rank === 'A') return 1;
  const n = Number(rank);
  return Number.isFinite(n) ? n : 0;
}

export function createDeck(deckCount = GAME_CONFIG.DECK_COUNT, rng = Math.random) {
  const deck = [];
  let seq = 0;
  for (let d = 0; d < deckCount; d++) {
    for (const suit of SUITS) {
      for (const rank of RANKS) {
        deck.push({
          id: `c_${d}_${suit}_${rank}_${seq++}_${Math.floor(rng() * 1e6)}`,
          suit,
          rank,
          isSpecial: SPECIAL_RANKS.has(rank),
        });
      }
    }
  }
  return shuffle(deck, rng);
}

export function shuffle(arr, rng = Math.random) {
  const copy = arr.slice();
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

export function evaluateCardEffect(currentTotal, card, choice) {
  const rank = card.rank;
  if (rank === 'K') {
    return {
      ok: true,
      newTotal: GAME_CONFIG.MAX_TOTAL,
      deltaLabel: '= 99',
      actionType: 'SET_99',
      reverse: false,
      skip: false,
    };
  }
  if (rank === 'Q') {
    if (choice !== '+20' && choice !== '-20') {
      return { ok: false, error: '出 Q 必須選擇 +20 或 -20' };
    }
    const delta = choice === '+20' ? 20 : -20;
    const newTotal = Math.max(GAME_CONFIG.MIN_TOTAL, currentTotal + delta);
    return {
      ok: true,
      newTotal,
      deltaLabel: choice,
      actionType: delta > 0 ? 'ADD_20' : 'SUB_20',
      reverse: false,
      skip: false,
    };
  }
  if (rank === 'J') {
    if (choice !== '+10' && choice !== '-10') {
      return { ok: false, error: '出 J 必須選擇 +10 或 -10' };
    }
    const delta = choice === '+10' ? 10 : -10;
    const newTotal = Math.max(GAME_CONFIG.MIN_TOTAL, currentTotal + delta);
    return {
      ok: true,
      newTotal,
      deltaLabel: choice,
      actionType: delta > 0 ? 'ADD_10' : 'SUB_10',
      reverse: false,
      skip: false,
    };
  }
  if (rank === '6') {
    return {
      ok: true,
      newTotal: currentTotal,
      deltaLabel: '反轉方向',
      actionType: 'REVERSE',
      reverse: true,
      skip: false,
    };
  }
  if (rank === '5') {
    return {
      ok: true,
      newTotal: currentTotal,
      deltaLabel: '跳過下家',
      actionType: 'SKIP',
      reverse: false,
      skip: true,
    };
  }
  const val = getNumberValue(rank);
  return {
    ok: true,
    newTotal: currentTotal + val,
    deltaLabel: `+${val}`,
    actionType: 'NUMBER',
    reverse: false,
    skip: false,
  };
}

export function chooseBestBotMove(hand, currentTotal) {
  if (!hand || hand.length === 0) return null;
  const candidates = [];
  for (const card of hand) {
    if (card.rank === 'Q') {
      candidates.push({ card, choice: '+20', eff: evaluateCardEffect(currentTotal, card, '+20') });
      candidates.push({ card, choice: '-20', eff: evaluateCardEffect(currentTotal, card, '-20') });
    } else if (card.rank === 'J') {
      candidates.push({ card, choice: '+10', eff: evaluateCardEffect(currentTotal, card, '+10') });
      candidates.push({ card, choice: '-10', eff: evaluateCardEffect(currentTotal, card, '-10') });
    } else {
      candidates.push({ card, choice: null, eff: evaluateCardEffect(currentTotal, card, null) });
    }
  }
  const safe = candidates.filter((c) => c.eff.ok && c.eff.newTotal <= GAME_CONFIG.MAX_TOTAL);
  if (safe.length === 0) {
    // Forced to bust: play first card
    return { cardId: hand[0].id, choice: hand[0].rank === 'Q' ? '+20' : hand[0].rank === 'J' ? '+10' : null };
  }
  // Prefer saving special cards when total < 75; push pressure when total >= 75
  safe.sort((a, b) => {
    const aSpecial = a.card.isSpecial ? 1 : 0;
    const bSpecial = b.card.isSpecial ? 1 : 0;
    if (currentTotal < 75 && aSpecial !== bSpecial) return aSpecial - bSpecial;
    return b.eff.newTotal - a.eff.newTotal;
  });
  return { cardId: safe[0].card.id, choice: safe[0].choice };
}

export function hasSafePlay(hand, currentTotal) {
  for (const card of hand) {
    if (card.rank === 'K' || card.rank === '6' || card.rank === '5') return true;
    if (card.rank === 'Q' || card.rank === 'J') return true;
    if (currentTotal + getNumberValue(card.rank) <= GAME_CONFIG.MAX_TOTAL) return true;
  }
  return false;
}

export function sanitizeName(raw) {
  if (typeof raw !== 'string') return '團友';
  const cleaned = raw.replace(/[<>&"'`]/g, '').trim().slice(0, GAME_CONFIG.MAX_ROOM_NAME_LEN);
  return cleaned || '團友';
}

export class Bust99Room {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
    this.sessions = new Map(); // ws -> { clientId, role }
    this.rng = Math.random;
    this.state = this.createInitialState();
  }

  createInitialState() {
    return {
      phase: 'LOBBY', // LOBBY | PLAYING | BUST_REVEAL | GAME_OVER
      roomCode: '',
      hostClientId: null,
      settings: {
        drawMode: GAME_CONFIG.DEFAULT_DRAW_MODE,
        gameMode: GAME_CONFIG.DEFAULT_GAME_MODE,
        startingLives: GAME_CONFIG.STARTING_LIVES,
        turnTimeoutSec: GAME_CONFIG.DEFAULT_TURN_TIMEOUT_SEC,
      },
      players: [],
      roundNumber: 0,
      turnSeq: 0,
      tableTotal: 0,
      direction: 1,
      currentPlayerIndex: 0,
      pendingDrawPlayerId: null,
      lastMissedDraw: null,
      lastPlay: null,
      lastBust: null,
      drawPile: [],
      discardPile: [],
      turnDeadline: null,
      paused: false,
      pausedRemainingMs: null,
      winnerIds: [],
      eventLog: [],
    };
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/room/')) {
      return new Response(JSON.stringify(this.getPublicState()), {
        headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
      });
    }

    const upgrade = request.headers.get('Upgrade');
    if (!upgrade || upgrade.toLowerCase() !== 'websocket') {
      return new Response('Expected WebSocket upgrade', { status: 426 });
    }

    const roomCode = (url.pathname.split('/').pop() || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
    if (roomCode && !this.state.roomCode) {
      this.state.roomCode = roomCode;
    }

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    server.accept();

    const meta = { clientId: null, role: 'spectator' };
    this.sessions.set(server, meta);

    server.addEventListener('message', (event) => {
      try {
        const msg = JSON.parse(typeof event.data === 'string' ? event.data : '');
        this.handleMessage(server, msg);
      } catch (err) {
        this.sendTo(server, { type: 'ERROR', code: 'BAD_JSON', message: '指令格式錯誤，請重試。' });
      }
    });

    server.addEventListener('close', () => {
      this.handleDisconnect(server);
    });

    server.addEventListener('error', () => {
      this.handleDisconnect(server);
    });

    return new Response(null, { status: 101, webSocket: client });
  }

  async alarm() {
    this.checkTurnTimeout(Date.now());
  }

  scheduleAlarmIfNeeded() {
    if (!this.ctx || !this.ctx.storage || typeof this.ctx.storage.setAlarm !== 'function') return;
    if (this.state.phase === 'PLAYING' && !this.state.paused && this.state.turnDeadline) {
      try {
        this.ctx.storage.setAlarm(this.state.turnDeadline + 250);
      } catch (_) {
        // Environments without alarm support rely on client CHECK_TIMEOUT
      }
    }
  }

  sendTo(ws, payload) {
    try {
      ws.send(JSON.stringify(payload));
    } catch (_) {
      this.sessions.delete(ws);
    }
  }

  broadcast(extraEvent = null) {
    const publicState = this.getPublicState();
    for (const [ws, meta] of this.sessions.entries()) {
      const player = meta.clientId ? this.state.players.find((p) => p.id === meta.clientId) : null;
      const payload = {
        type: 'STATE',
        state: publicState,
        myPlayerId: player ? player.id : null,
        myHand: player ? player.hand : [],
        isHost: this.isHostMeta(meta),
      };
      if (extraEvent) payload.event = extraEvent;
      this.sendTo(ws, payload);
    }
  }

  getPublicState() {
    const alivePlayers = this.state.players.filter((p) => !p.eliminated);
    const currentPlayer = this.state.players[this.state.currentPlayerIndex] || null;
    return {
      phase: this.state.phase,
      roomCode: this.state.roomCode,
      settings: { ...this.state.settings },
      roundNumber: this.state.roundNumber,
      turnSeq: this.state.turnSeq,
      tableTotal: this.state.tableTotal,
      direction: this.state.direction,
      currentPlayerId: currentPlayer ? currentPlayer.id : null,
      currentPlayerIndex: this.state.currentPlayerIndex,
      pendingDrawPlayerId: this.state.pendingDrawPlayerId,
      lastMissedDraw: this.state.lastMissedDraw,
      lastPlay: this.state.lastPlay,
      lastBust: this.state.lastBust,
      drawPileCount: this.state.drawPile.length,
      discardPileCount: this.state.discardPile.length,
      turnDeadline: this.state.turnDeadline,
      paused: this.state.paused,
      pausedRemainingMs: this.state.pausedRemainingMs,
      serverNow: Date.now(),
      aliveCount: alivePlayers.length,
      winnerIds: this.state.winnerIds,
      rankings: this.computeRankings(),
      eventLog: this.state.eventLog.slice(-12),
      players: this.state.players.map((p) => ({
        id: p.id,
        name: p.name,
        avatar: p.avatar,
        isBot: p.isBot,
        connected: p.connected,
        lives: p.lives,
        score: p.score,
        eliminated: p.eliminated,
        handCount: p.hand.length,
      })),
    };
  }

  computeRankings() {
    return this.state.players
      .slice()
      .sort((a, b) => {
        if (a.eliminated !== b.eliminated) return a.eliminated ? 1 : -1;
        if (b.lives !== a.lives) return b.lives - a.lives;
        if (b.score !== a.score) return b.score - a.score;
        return a.name.localeCompare(b.name);
      })
      .map((p, idx) => ({
        rank: idx + 1,
        id: p.id,
        name: p.name,
        avatar: p.avatar,
        lives: p.lives,
        score: p.score,
        eliminated: p.eliminated,
      }));
  }

  pushLog(text) {
    this.state.eventLog.push({ id: `${Date.now()}_${this.state.turnSeq}`, text });
    if (this.state.eventLog.length > 30) {
      this.state.eventLog = this.state.eventLog.slice(-20);
    }
  }

  handleDisconnect(ws) {
    const meta = this.sessions.get(ws);
    this.sessions.delete(ws);
    if (!meta || !meta.clientId) return;
    const stillConnected = Array.from(this.sessions.values()).some((m) => m.clientId === meta.clientId);
    if (!stillConnected) {
      const player = this.state.players.find((p) => p.id === meta.clientId);
      if (player) {
        player.connected = false;
        this.broadcast();
      }
    }
  }

  handleMessage(ws, msg) {
    if (!msg || typeof msg.type !== 'string') {
      return this.sendTo(ws, { type: 'ERROR', code: 'INVALID_MSG', message: '無效的訊息類型。' });
    }

    if (msg.type === 'PING') {
      return this.sendTo(ws, { type: 'PONG', serverNow: Date.now() });
    }

    const meta = this.sessions.get(ws);
    if (!meta) return;

    switch (msg.type) {
      case 'JOIN_HOST':
        return this.onJoinHost(ws, meta, msg);
      case 'JOIN_PLAYER':
        return this.onJoinPlayer(ws, meta, msg);
      case 'UPDATE_SETTINGS':
        return this.onUpdateSettings(ws, meta, msg);
      case 'ADD_BOT':
        return this.onAddBot(ws, meta);
      case 'REMOVE_BOT':
        return this.onRemoveBot(ws, meta, msg);
      case 'START_GAME':
        return this.onStartGame(ws, meta);
      case 'PLAY_CARD':
        return this.onPlayCard(ws, meta, msg);
      case 'DRAW_CARD':
        return this.onDrawCard(ws, meta);
      case 'RUN_BOT_TURN':
        return this.onRunBotTurn(ws, meta);
      case 'RUN_BOT_DRAW':
        return this.onRunBotDraw(ws, meta);
      case 'SURRENDER_BUST':
        return this.onSurrenderBust(ws, meta);
      case 'CHECK_TIMEOUT':
        return this.checkTurnTimeout(Date.now());
      case 'NEXT_ROUND':
        return this.onNextRound(ws, meta);
      case 'HOST_OVERRIDE':
        return this.onHostOverride(ws, meta, msg);
      default:
        return this.sendTo(ws, { type: 'ERROR', code: 'UNKNOWN_TYPE', message: `不支援的動作：${msg.type}` });
    }
  }

  isHostMeta(meta) {
    return meta.role === 'host' || Boolean(meta.clientId && meta.clientId === this.state.hostClientId);
  }

  onJoinHost(ws, meta, msg) {
    const clientId = typeof msg.clientId === 'string' && msg.clientId.trim()
      ? msg.clientId.trim().slice(0, 64)
      : `host_${Date.now()}`;
    meta.clientId = clientId;
    meta.role = 'host';
    if (!this.state.hostClientId) {
      this.state.hostClientId = clientId;
    }
    this.broadcast();
  }

  onJoinPlayer(ws, meta, msg) {
    const clientId = typeof msg.clientId === 'string' && msg.clientId.trim()
      ? msg.clientId.trim().slice(0, 64)
      : `p_${Date.now()}_${Math.floor(this.rng() * 1e5)}`;
    const name = sanitizeName(msg.name);
    const avatar = typeof msg.avatar === 'string' && msg.avatar.trim() ? msg.avatar.trim().slice(0, 4) : '😎';

    meta.clientId = clientId;
    meta.role = 'player';

    const existing = this.state.players.find((p) => p.id === clientId);
    if (existing) {
      existing.connected = true;
      if (this.state.phase === 'LOBBY') {
        existing.name = name;
        existing.avatar = avatar;
      }
      this.broadcast();
      return;
    }

    if (this.state.phase !== 'LOBBY') {
      return this.sendTo(ws, {
        type: 'ERROR',
        code: 'GAME_IN_PROGRESS',
        message: '遊戲已經開始咗，請等下一局再開房加入，或由主持重開大廳！',
      });
    }

    if (this.state.players.length >= GAME_CONFIG.MAX_PLAYERS) {
      return this.sendTo(ws, {
        type: 'ERROR',
        code: 'ROOM_FULL',
        message: `房間已滿（最多 ${GAME_CONFIG.MAX_PLAYERS} 人）。`,
      });
    }

    this.state.players.push({
      id: clientId,
      name,
      avatar,
      isBot: false,
      connected: true,
      lives: this.state.settings.gameMode === 'lives' ? this.state.settings.startingLives : 1,
      score: 0,
      eliminated: false,
      hand: [],
    });

    this.pushLog(`🎉 ${name} 加入咗房間！`);
    this.broadcast();
  }

  onUpdateSettings(ws, meta, msg) {
    if (!this.isHostMeta(meta)) {
      return this.sendTo(ws, { type: 'ERROR', code: 'HOST_ONLY', message: '只有主持可以更改設定。' });
    }
    if (this.state.phase !== 'LOBBY') {
      return this.sendTo(ws, { type: 'ERROR', code: 'SETTINGS_LOCKED', message: '遊戲進行中無法更改規則設定，請返回大廳再修改。' });
    }
    const s = msg.settings || {};
    if (s.drawMode === 'manual' || s.drawMode === 'auto') {
      this.state.settings.drawMode = s.drawMode;
    }
    if (s.gameMode === 'lives' || s.gameMode === 'elimination') {
      this.state.settings.gameMode = s.gameMode;
    }
    if (Number.isInteger(s.startingLives) && s.startingLives >= 1 && s.startingLives <= 5) {
      this.state.settings.startingLives = s.startingLives;
    }
    if (Number.isInteger(s.turnTimeoutSec) && (s.turnTimeoutSec === 0 || (s.turnTimeoutSec >= 10 && s.turnTimeoutSec <= 60))) {
      this.state.settings.turnTimeoutSec = s.turnTimeoutSec;
    }
    if (this.state.phase === 'LOBBY') {
      const lives = this.state.settings.gameMode === 'lives' ? this.state.settings.startingLives : 1;
      for (const p of this.state.players) p.lives = lives;
    }
    this.broadcast({ kind: 'SETTINGS_UPDATED' });
  }

  onAddBot(ws, meta) {
    if (!this.isHostMeta(meta)) {
      return this.sendTo(ws, { type: 'ERROR', code: 'HOST_ONLY', message: '只有主持可以加入 AI 玩家。' });
    }
    if (this.state.phase !== 'LOBBY') {
      return this.sendTo(ws, { type: 'ERROR', code: 'BAD_PHASE', message: '只可於大廳加入 AI 玩家。' });
    }
    if (this.state.players.length >= GAME_CONFIG.MAX_PLAYERS) {
      return this.sendTo(ws, { type: 'ERROR', code: 'ROOM_FULL', message: '房間已滿。' });
    }
    const botNames = ['阿爆AI', '九九AI', '計數機AI', '冷面AI', '手快AI', '補牌王AI', '神抽AI', '穩陣AI'];
    const botAvatars = ['🤖', '🦊', '🐙', '🦖', '🐼', '🦁', '🐸', '🐵'];
    const botCount = this.state.players.filter((p) => p.isBot).length;
    const id = `bot_${Date.now()}_${botCount}_${Math.floor(this.rng() * 1e4)}`;
    const name = botNames[botCount % botNames.length];
    const avatar = botAvatars[botCount % botAvatars.length];
    this.state.players.push({
      id,
      name,
      avatar,
      isBot: true,
      connected: true,
      lives: this.state.settings.gameMode === 'lives' ? this.state.settings.startingLives : 1,
      score: 0,
      eliminated: false,
      hand: [],
    });
    this.pushLog(`🤖 ${name} 已補位加入！`);
    this.broadcast();
  }

  onRemoveBot(ws, meta, msg) {
    if (!this.isHostMeta(meta)) {
      return this.sendTo(ws, { type: 'ERROR', code: 'HOST_ONLY', message: '只有主持可以移除 AI 玩家。' });
    }
    if (this.state.phase !== 'LOBBY') return;
    const idx = msg.playerId
      ? this.state.players.findIndex((p) => p.id === msg.playerId && p.isBot)
      : this.state.players.map((p, i) => (p.isBot ? i : -1)).filter((i) => i >= 0).pop();
    if (idx !== undefined && idx >= 0) {
      this.state.players.splice(idx, 1);
      this.broadcast();
    }
  }

  drawFromPile() {
    if (this.state.drawPile.length === 0) {
      if (this.state.discardPile.length > 1) {
        const top = this.state.discardPile.pop();
        this.state.drawPile = shuffle(this.state.discardPile, this.rng);
        this.state.discardPile = [top];
        this.pushLog('♻️ 牌庫已重新洗牌！');
      } else {
        this.state.drawPile = createDeck(1, this.rng);
        this.pushLog('♻️ 補充全新一副啤牌！');
      }
    }
    return this.state.drawPile.pop();
  }

  drawStartingNumberCard() {
    const idx = this.state.drawPile.findIndex((c) => NUMBER_RANKS.has(c.rank));
    if (idx >= 0) {
      const [card] = this.state.drawPile.splice(idx, 1);
      return card;
    }
    const fresh = createDeck(1, this.rng);
    const numIdx = fresh.findIndex((c) => NUMBER_RANKS.has(c.rank));
    return fresh[numIdx >= 0 ? numIdx : 0];
  }

  onStartGame(ws, meta) {
    if (!this.isHostMeta(meta)) {
      return this.sendTo(ws, { type: 'ERROR', code: 'HOST_ONLY', message: '只有主持可以開始遊戲。' });
    }
    if (this.state.players.length < GAME_CONFIG.MIN_PLAYERS) {
      return this.sendTo(ws, {
        type: 'ERROR',
        code: 'TOO_FEW_PLAYERS',
        message: `至少需要 ${GAME_CONFIG.MIN_PLAYERS} 位玩家先可以開局（目前 ${this.state.players.length} 人）！`,
      });
    }
    const lives = this.state.settings.gameMode === 'lives' ? this.state.settings.startingLives : 1;
    for (const p of this.state.players) {
      p.lives = lives;
      p.score = 0;
      p.eliminated = false;
      p.hand = [];
    }
    this.state.roundNumber = 0;
    this.state.winnerIds = [];
    this.state.eventLog = [];
    this.startNewRound(0);
  }

  startNewRound(preferredStartIndex = 0) {
    const aliveIndices = this.state.players
      .map((p, idx) => (!p.eliminated ? idx : -1))
      .filter((i) => i >= 0);

    if (aliveIndices.length <= 1) {
      this.enterGameOver();
      return;
    }

    this.state.roundNumber += 1;
    this.state.turnSeq += 1;
    this.state.phase = 'PLAYING';
    this.state.direction = 1;
    this.state.pendingDrawPlayerId = null;
    this.state.lastMissedDraw = null;
    this.state.lastBust = null;
    this.state.paused = false;
    this.state.pausedRemainingMs = null;
    this.state.drawPile = createDeck(GAME_CONFIG.DECK_COUNT, this.rng);
    this.state.discardPile = [];

    for (const p of this.state.players) {
      p.hand = [];
      if (!p.eliminated) {
        for (let k = 0; k < GAME_CONFIG.HAND_SIZE; k++) {
          p.hand.push(this.drawFromPile());
        }
      }
    }

    const startCard = this.drawStartingNumberCard();
    this.state.discardPile.push(startCard);
    this.state.tableTotal = getNumberValue(startCard.rank);
    this.state.lastPlay = {
      playerId: null,
      playerName: '系統翻牌',
      card: startCard,
      deltaLabel: `起始 ${this.state.tableTotal}`,
      newTotal: this.state.tableTotal,
      actionType: 'START_CARD',
      seq: this.state.turnSeq,
    };

    let startIdx = preferredStartIndex % this.state.players.length;
    if (startIdx < 0) startIdx += this.state.players.length;
    for (let step = 0; step < this.state.players.length; step++) {
      const candidate = (startIdx + step) % this.state.players.length;
      if (!this.state.players[candidate].eliminated) {
        this.state.currentPlayerIndex = candidate;
        break;
      }
    }

    this.resetTurnDeadline();
    this.pushLog(`🃏 第 ${this.state.roundNumber} 回合開始！起始牌 ${startCard.suit}${startCard.rank}（總分 ${this.state.tableTotal}）`);
    this.broadcast({ kind: 'ROUND_STARTED' });
    this.scheduleAlarmIfNeeded();
  }

  resetTurnDeadline() {
    if (this.state.settings.turnTimeoutSec > 0 && this.state.phase === 'PLAYING' && !this.state.paused) {
      this.state.turnDeadline = Date.now() + this.state.settings.turnTimeoutSec * 1000;
    } else {
      this.state.turnDeadline = null;
    }
  }

  getNextAliveIndex(fromIndex, steps = 1) {
    const n = this.state.players.length;
    if (n === 0) return 0;
    let idx = fromIndex;
    let moved = 0;
    let guard = 0;
    while (moved < steps && guard < n * 4) {
      idx = (idx + this.state.direction + n) % n;
      if (!this.state.players[idx].eliminated) {
        moved += 1;
      }
      guard += 1;
    }
    return idx;
  }

  onRunBotTurn(ws, meta) {
    if (!this.isHostMeta(meta)) return;
    if (this.state.phase !== 'PLAYING' || this.state.paused) return;
    const currentPlayer = this.state.players[this.state.currentPlayerIndex];
    if (!currentPlayer || !currentPlayer.isBot || currentPlayer.eliminated) return;
    const move = chooseBestBotMove(currentPlayer.hand, this.state.tableTotal);
    if (!move) {
      this.resolveBust(currentPlayer, 'NO_CARDS', null, this.state.tableTotal);
      return;
    }
    this.executePlayCard(currentPlayer, move.cardId, move.choice, ws);
  }

  onRunBotDraw(ws, meta) {
    if (!this.isHostMeta(meta)) return;
    if (this.state.phase !== 'PLAYING' || this.state.settings.drawMode !== 'manual') return;
    const pendingId = this.state.pendingDrawPlayerId;
    if (!pendingId) return;
    const pendingPlayer = this.state.players.find((p) => p.id === pendingId);
    if (!pendingPlayer || !pendingPlayer.isBot || pendingPlayer.eliminated) return;
    if (this.rng() < GAME_CONFIG.AI_DRAW_FORGET_RATE) return; // Realistic occasional forget
    this.onDrawCard(ws, meta);
  }

  onPlayCard(ws, meta, msg) {
    if (this.state.phase !== 'PLAYING') {
      return this.sendTo(ws, { type: 'ERROR', code: 'NOT_PLAYING', message: '目前未喺出牌階段。' });
    }
    if (this.state.paused) {
      return this.sendTo(ws, { type: 'ERROR', code: 'PAUSED', message: '主持暫停緊遊戲。' });
    }

    const currentPlayer = this.state.players[this.state.currentPlayerIndex];
    if (!currentPlayer) return;

    const actingPlayerId = currentPlayer.isBot && this.isHostMeta(meta) ? currentPlayer.id : meta.clientId;
    if (actingPlayerId !== currentPlayer.id) {
      return this.sendTo(ws, { type: 'ERROR', code: 'NOT_YOUR_TURN', message: '仲未輪到你出牌！' });
    }

    if (typeof msg.expectedTurnSeq === 'number' && msg.expectedTurnSeq !== this.state.turnSeq) {
      return this.sendTo(ws, { type: 'ERROR', code: 'STALE_TURN', message: '回合狀態已更新，請再確認。' });
    }

    this.executePlayCard(currentPlayer, msg.cardId, msg.choice, ws);
  }

  executePlayCard(currentPlayer, cardId, choice, ws) {
    const cardIdx = currentPlayer.hand.findIndex((c) => c.id === cardId);
    if (cardIdx < 0) {
      if (ws) this.sendTo(ws, { type: 'ERROR', code: 'CARD_NOT_FOUND', message: '你手牌入面冇呢張牌（可能已出過）。' });
      return;
    }

    const card = currentPlayer.hand[cardIdx];
    const effect = evaluateCardEffect(this.state.tableTotal, card, choice);
    if (!effect.ok) {
      if (ws) this.sendTo(ws, { type: 'ERROR', code: 'INVALID_CHOICE', message: effect.error });
      return;
    }

    // 1. Expire previous player's manual draw window if they didn't draw in time
    let missedEvent = null;
    if (
      this.state.settings.drawMode === 'manual' &&
      this.state.pendingDrawPlayerId
    ) {
      const forgotPlayer = this.state.players.find((p) => p.id === this.state.pendingDrawPlayerId);
      if (forgotPlayer && !forgotPlayer.eliminated) {
        this.state.lastMissedDraw = {
          playerId: forgotPlayer.id,
          playerName: forgotPlayer.name,
          handCount: forgotPlayer.hand.length,
          seq: this.state.turnSeq + 1,
        };
        missedEvent = this.state.lastMissedDraw;
        this.pushLog(`😱 ${forgotPlayer.name} 唔記得補牌！而家得返 ${forgotPlayer.hand.length} 張手牌！`);
      }
      this.state.pendingDrawPlayerId = null;
    } else {
      this.state.lastMissedDraw = null;
    }

    // 2. Remove card & discard
    currentPlayer.hand.splice(cardIdx, 1);
    this.state.discardPile.push(card);
    this.state.turnSeq += 1;

    // 3. Bust check
    if (effect.newTotal > GAME_CONFIG.MAX_TOTAL) {
      this.resolveBust(currentPlayer, 'OVER_99', card, effect.newTotal);
      return;
    }

    // 4. Apply safe play
    this.state.tableTotal = effect.newTotal;
    if (effect.reverse) {
      this.state.direction *= -1;
    }
    currentPlayer.score += GAME_CONFIG.POINTS_PER_CARD_PLAYED;

    this.state.lastPlay = {
      playerId: currentPlayer.id,
      playerName: currentPlayer.name,
      card,
      deltaLabel: effect.deltaLabel,
      newTotal: effect.newTotal,
      actionType: effect.actionType,
      seq: this.state.turnSeq,
    };

    // 5. Draw handling
    if (this.state.settings.drawMode === 'auto') {
      currentPlayer.hand.push(this.drawFromPile());
      this.state.pendingDrawPlayerId = null;
    } else {
      this.state.pendingDrawPlayerId = currentPlayer.id;
    }

    this.pushLog(`🎴 ${currentPlayer.name} 出咗 ${card.suit}${card.rank}（${effect.deltaLabel}）→ 總分 ${this.state.tableTotal}`);

    // 6. Advance turn
    const step = effect.skip ? 2 : 1;
    this.state.currentPlayerIndex = this.getNextAliveIndex(this.state.currentPlayerIndex, step);

    // 7. If next player has 0 cards in hand (and cannot still draw from a self-skip), instant bust
    const nextPlayer = this.state.players[this.state.currentPlayerIndex];
    const canStillDraw = this.state.settings.drawMode === 'manual' && this.state.pendingDrawPlayerId === nextPlayer?.id;
    if (nextPlayer && nextPlayer.hand.length === 0 && !canStillDraw) {
      this.state.pendingDrawPlayerId = null;
      this.resolveBust(nextPlayer, 'NO_CARDS', null, this.state.tableTotal);
      return;
    }

    this.resetTurnDeadline();
    this.broadcast({
      kind: 'CARD_PLAYED',
      actionType: effect.actionType,
      missedDraw: missedEvent,
    });
    this.scheduleAlarmIfNeeded();
  }

  onDrawCard(ws, meta) {
    if (this.state.phase !== 'PLAYING') {
      return this.sendTo(ws, { type: 'ERROR', code: 'NOT_PLAYING', message: '目前未喺遊戲進行中。' });
    }
    if (this.state.settings.drawMode !== 'manual') {
      return this.sendTo(ws, { type: 'ERROR', code: 'AUTO_MODE', message: '目前為自動補牌模式，唔使手動抽牌。' });
    }

    const pendingId = this.state.pendingDrawPlayerId;
    const pendingPlayer = pendingId ? this.state.players.find((p) => p.id === pendingId) : null;
    const requesterId = pendingPlayer && pendingPlayer.isBot && this.isHostMeta(meta) ? pendingPlayer.id : meta.clientId;

    if (!pendingId || requesterId !== pendingId) {
      return this.sendTo(ws, {
        type: 'DRAW_EXPIRED',
        message: '太遲啦！下家已經出咗牌，或者你已經補咗牌！',
      });
    }

    if (!pendingPlayer || pendingPlayer.eliminated) {
      this.state.pendingDrawPlayerId = null;
      return;
    }

    const drawn = this.drawFromPile();
    pendingPlayer.hand.push(drawn);
    this.state.pendingDrawPlayerId = null;
    this.pushLog(`🃏 ${pendingPlayer.name} 及時補返 1 張牌！`);
    this.broadcast({ kind: 'CARD_DRAWN', playerId: pendingPlayer.id, playerName: pendingPlayer.name });
  }

  onSurrenderBust(ws, meta) {
    if (this.state.phase !== 'PLAYING' || this.state.paused) return;
    const currentPlayer = this.state.players[this.state.currentPlayerIndex];
    if (!currentPlayer) return;
    const actingId = currentPlayer.isBot && this.isHostMeta(meta) ? currentPlayer.id : meta.clientId;
    if (actingId !== currentPlayer.id) {
      return this.sendTo(ws, { type: 'ERROR', code: 'NOT_YOUR_TURN', message: '唔係你嘅回合。' });
    }
    this.state.pendingDrawPlayerId = null;
    this.resolveBust(currentPlayer, 'NO_SAFE_CARD', null, this.state.tableTotal);
  }

  checkTurnTimeout(nowMs) {
    if (this.state.phase !== 'PLAYING' || this.state.paused || !this.state.turnDeadline) return false;
    if (nowMs < this.state.turnDeadline) return false;
    const currentPlayer = this.state.players[this.state.currentPlayerIndex];
    if (!currentPlayer || currentPlayer.eliminated) return false;
    this.state.pendingDrawPlayerId = null;
    this.resolveBust(currentPlayer, 'TIMEOUT', null, this.state.tableTotal);
    return true;
  }

  resolveBust(player, reason, card, attemptedTotal) {
    this.state.turnDeadline = null;
    this.state.pendingDrawPlayerId = null;
    player.lives = Math.max(0, player.lives - 1);
    if (this.state.settings.gameMode === 'elimination' || player.lives <= 0) {
      player.lives = 0;
      player.eliminated = true;
    }

    if (this.state.settings.gameMode === 'lives') {
      for (const p of this.state.players) {
        if (p.id !== player.id && !p.eliminated) {
          p.score += GAME_CONFIG.POINTS_PER_SURVIVE_ROUND;
        }
      }
    }

    const reasonText =
      reason === 'OVER_99' ? `總分衝爆至 ${attemptedTotal}` :
      reason === 'NO_CARDS' ? '唔記得補牌導致手牌歸零' :
      reason === 'TIMEOUT' ? '思考超時未出牌' : '無安全牌可出，被迫爆煲';

    this.state.lastBust = {
      playerId: player.id,
      playerName: player.name,
      reason,
      reasonText,
      card,
      attemptedTotal,
      livesLeft: player.lives,
      eliminated: player.eliminated,
    };

    this.pushLog(`💥 ${player.name} 爆煲！（${reasonText}）${player.eliminated ? '正式出局！' : `剩返 ${player.lives} 條命！`}`);

    const aliveCount = this.state.players.filter((p) => !p.eliminated).length;
    if (aliveCount <= 1) {
      this.enterGameOver();
    } else {
      this.state.phase = 'BUST_REVEAL';
      this.broadcast({ kind: 'PLAYER_BUSTED', bust: this.state.lastBust });
    }
  }

  onNextRound(ws, meta) {
    if (!this.isHostMeta(meta)) {
      return this.sendTo(ws, { type: 'ERROR', code: 'HOST_ONLY', message: '只有主持可以開始下一回合。' });
    }
    if (this.state.phase !== 'BUST_REVEAL') return;
    const bustedIdx = this.state.lastBust
      ? this.state.players.findIndex((p) => p.id === this.state.lastBust.playerId)
      : this.state.currentPlayerIndex;
    const nextStart = this.getNextAliveIndex(bustedIdx >= 0 ? bustedIdx : 0, 1);
    this.startNewRound(nextStart);
  }

  enterGameOver() {
    this.state.phase = 'GAME_OVER';
    this.state.turnDeadline = null;
    this.state.pendingDrawPlayerId = null;
    const rankings = this.computeRankings();
    this.state.winnerIds = rankings.length > 0 ? [rankings[0].id] : [];
    this.pushLog(`🏆 遊戲結束！冠軍係 ${rankings[0] ? rankings[0].name : '—'}！`);
    this.broadcast({ kind: 'GAME_OVER' });
  }

  onHostOverride(ws, meta, msg) {
    if (!this.isHostMeta(meta)) {
      return this.sendTo(ws, { type: 'ERROR', code: 'HOST_ONLY', message: '只有主持可以使用後台控制。' });
    }
    const action = msg.action;
    switch (action) {
      case 'ADJUST_LIVES': {
        const p = this.state.players.find((x) => x.id === msg.playerId);
        if (!p) return;
        const delta = Number(msg.delta) || 0;
        p.lives = Math.max(0, Math.min(9, p.lives + delta));
        p.eliminated = p.lives <= 0;
        if (p.eliminated && this.state.pendingDrawPlayerId === p.id) {
          this.state.pendingDrawPlayerId = null;
        }
        this.pushLog(`🛠️ 主持調整 ${p.name} 生命值 → ${p.lives}`);
        if (this.state.phase === 'PLAYING') {
          if (this.state.players.filter((x) => !x.eliminated).length <= 1) {
            this.enterGameOver();
            return;
          }
          const cur = this.state.players[this.state.currentPlayerIndex];
          if (cur && cur.eliminated) {
            this.state.turnSeq += 1;
            this.state.currentPlayerIndex = this.getNextAliveIndex(this.state.currentPlayerIndex, 1);
            this.resetTurnDeadline();
            this.scheduleAlarmIfNeeded();
          }
        }
        this.broadcast();
        return;
      }
      case 'ADJUST_SCORE': {
        const p = this.state.players.find((x) => x.id === msg.playerId);
        if (!p) return;
        const delta = Number(msg.delta) || 0;
        p.score = Math.max(0, p.score + delta);
        this.pushLog(`🛠️ 主持調整 ${p.name} 分數 → ${p.score}`);
        this.broadcast();
        return;
      }
      case 'FORCE_SKIP': {
        if (this.state.phase !== 'PLAYING') return;
        const cur = this.state.players[this.state.currentPlayerIndex];
        this.state.turnSeq += 1;
        this.state.pendingDrawPlayerId = null;
        this.state.currentPlayerIndex = this.getNextAliveIndex(this.state.currentPlayerIndex, 1);
        this.resetTurnDeadline();
        this.pushLog(`🛠️ 主持強制跳過 ${cur ? cur.name : ''} 回合`);
        this.broadcast();
        this.scheduleAlarmIfNeeded();
        return;
      }
      case 'TOGGLE_PAUSE': {
        if (this.state.phase !== 'PLAYING') return;
        if (!this.state.paused) {
          this.state.paused = true;
          this.state.pausedRemainingMs = this.state.turnDeadline
            ? Math.max(1000, this.state.turnDeadline - Date.now())
            : null;
          this.state.turnDeadline = null;
        } else {
          this.state.paused = false;
          if (this.state.settings.turnTimeoutSec > 0) {
            const rem = this.state.pausedRemainingMs || this.state.settings.turnTimeoutSec * 1000;
            this.state.turnDeadline = Date.now() + rem;
          }
          this.state.pausedRemainingMs = null;
        }
        this.broadcast();
        this.scheduleAlarmIfNeeded();
        return;
      }
      case 'KICK_PLAYER': {
        const idx = this.state.players.findIndex((x) => x.id === msg.playerId);
        if (idx < 0) return;
        const wasCurrent = idx === this.state.currentPlayerIndex;
        const [removed] = this.state.players.splice(idx, 1);
        if (this.state.pendingDrawPlayerId === removed.id) {
          this.state.pendingDrawPlayerId = null;
        }
        this.pushLog(`🛠️ 主持移除玩家 ${removed.name}`);
        if (this.state.players.length === 0) {
          this.state.phase = 'LOBBY';
          this.state.currentPlayerIndex = 0;
        } else {
          if (idx < this.state.currentPlayerIndex) {
            this.state.currentPlayerIndex = Math.max(0, this.state.currentPlayerIndex - 1);
          } else if (wasCurrent && this.state.direction === -1) {
            this.state.currentPlayerIndex = (idx - 1 + this.state.players.length) % this.state.players.length;
          } else if (this.state.currentPlayerIndex >= this.state.players.length) {
            this.state.currentPlayerIndex = 0;
          }
          if (this.state.phase === 'PLAYING') {
            if (this.state.players.filter((x) => !x.eliminated).length <= 1) {
              this.enterGameOver();
              return;
            }
            if (this.state.players[this.state.currentPlayerIndex]?.eliminated) {
              this.state.currentPlayerIndex = this.getNextAliveIndex(this.state.currentPlayerIndex, 1);
            }
            if (wasCurrent) {
              this.state.turnSeq += 1;
              this.resetTurnDeadline();
              this.scheduleAlarmIfNeeded();
            }
          }
        }
        this.broadcast();
        return;
      }
      case 'FORCE_END_GAME': {
        this.enterGameOver();
        return;
      }
      case 'RESET_LOBBY': {
        const keepPlayers = this.state.players.map((p) => ({
          ...p,
          lives: this.state.settings.gameMode === 'lives' ? this.state.settings.startingLives : 1,
          score: 0,
          eliminated: false,
          hand: [],
        }));
        const keepSettings = { ...this.state.settings };
        const keepHost = this.state.hostClientId;
        const keepCode = this.state.roomCode;
        this.state = this.createInitialState();
        this.state.roomCode = keepCode;
        this.state.hostClientId = keepHost;
        this.state.settings = keepSettings;
        this.state.players = keepPlayers;
        this.pushLog('🔄 主持重開大廳！');
        this.broadcast();
        return;
      }
      default:
        return this.sendTo(ws, { type: 'ERROR', code: 'UNKNOWN_OVERRIDE', message: '未知後台操作。' });
    }
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname.startsWith('/ws/') || url.pathname.startsWith('/api/room/')) {
      const rawCode = url.pathname.split('/').pop() || 'DEFAULT';
      const roomCode = rawCode.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6) || 'DEFAULT';
      const id = env.GAME_ROOMS.idFromName(roomCode);
      const stub = env.GAME_ROOMS.get(id);
      return stub.fetch(request);
    }

    if (url.pathname === '/api/health') {
      return new Response(JSON.stringify({ ok: true, slug: GAME_CONFIG.SLUG, time: Date.now() }), {
        headers: { 'Content-Type': 'application/json' },
      });
    }

    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }

    return new Response('Bust 99 Worker Active', { status: 200 });
  },
};
