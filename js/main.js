/**
 * 入口：
 * 封面（点任意处进全屏/全视图）→ 点瓶子推镜进瓶内 → 轻点切换圣诞树/名字 → 双指捏合缩小回瓶外。
 */
import { RoomScene } from './room.js';
import { InsideScene } from './scene3d.js';
import { MusicBox } from './audio.js';
import { GestureController } from './gesture.js';

const $ = (sel) => document.querySelector(sel);
const body = document.body;
const params = new URLSearchParams(location.search);
const DEBUG = params.has('debug');
const PREVIEW = params.get('preview') || '';
const FORCE_GATE = params.get('gate') || '';
const GDEBUG = params.has('gdebug');

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const smoothstep = (a, b, x) => {
    const t = clamp((x - a) / (b - a), 0, 1);
    return t * t * (3 - 2 * t);
};

const els = {
    app: $('#app'),
    room: $('#room'),
    scene: $('#scene'),
    flash: $('#flash'),
    brand: $('#brand'),
    cover: $('#cover'),
    startBtn: $('#start-btn'),
    bottleBtn: $('#bottle-btn'),
    nameBtn: $('#name-btn'),
    nameModal: $('#name-modal'),
    line1Input: $('#line1-input'),
    line2Input: $('#line2-input'),
    nameReset: $('#name-reset'),
    nameCancel: $('#name-cancel'),
    nameSave: $('#name-save'),
    soundBtn: $('#sound-toggle'),
    cam: $('#cam'),
    gdebugHud: $('#gdebug-hud'),
    wechatGate: $('#wechat-gate'),
    copyLink: $('#copy-link'),
    wechatContinue: $('#wechat-continue'),
    linkBox: $('#link-box'),
    fatal: $('#fatal'),
    toast: $('#toast'),
};

let phase = 'cover'; // cover | cover-armed | zooming | inside | unzooming
let room = null;
let scene3d = null;
let audio = null;
let gestureCtrl = null;
let sceneRunning = false;
let fontPromise = null;
let textReady = false;
let toastTimer = 0;
let hudTimer = 0;

const pointers = new Map();
let singleTap = null;
let pinch = null;

let wxGateOpen = false;
const previewMode = Boolean(PREVIEW);
const gateOverride = FORCE_GATE;

const DEFAULT_GREETING = { line1: '', line2: '圣诞快乐' };
const GREETING_KEY = 'xj-greeting-v2';
const LEGACY_GREETING_KEY = 'xj-greeting-v1';
let greeting = { ...DEFAULT_GREETING };

/* ------------------------------------------------------------------ */
/*  小工具                                                             */
/* ------------------------------------------------------------------ */

function toast(message) {
    if (!els.toast) return;
    els.toast.textContent = message;
    els.toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => els.toast.classList.remove('show'), 2200);
}

/** 手机竖着拿时把整个舞台旋转 90°，永远以横屏构图显示。 */
function updateStageOrientation() {
    document.documentElement.classList.toggle('rotate-stage', window.innerHeight > window.innerWidth * 1.02);
}

function showFatal(err) {
    console.error('[xiaojing] 初始化失败', err);
    if (els.fatal) {
        els.fatal.hidden = false;
        els.fatal.classList.add('show');
    }
}

/* ------------------------------------------------------------------ */
/*  第一幕：自定义圣诞树变成什么字                                       */
/* ------------------------------------------------------------------ */

function sanitizeLine(value, max = 10) {
    return [...String(value ?? '').replace(/\s+/g, ' ').trim()].slice(0, max).join('');
}

/** 读取设置：网址参数 ?name=...&wish=... 优先；其次本地保存；默认只显示「圣诞快乐」。 */
function loadGreeting() {
    let next = { ...DEFAULT_GREETING };
    try {
        let raw = localStorage.getItem(GREETING_KEY);
        if (!raw) {
            // 旧版本地缓存迁移：旧默认“许静雯 + 圣诞快乐”不再沿用，自定义过的名字保留
            const oldRaw = localStorage.getItem(LEGACY_GREETING_KEY);
            if (oldRaw) {
                const old = JSON.parse(oldRaw);
                const l1 = sanitizeLine(old?.line1 ?? '');
                const l2 = sanitizeLine(old?.line2 ?? '');
                const isOldDefault = l1 === '许静雯' && l2 === '圣诞快乐';
                if ((l1 || l2) && !isOldDefault) {
                    next = { line1: l1, line2: l2 };
                    localStorage.setItem(GREETING_KEY, JSON.stringify(next));
                }
            }
        } else {
            const saved = JSON.parse(raw);
            if (saved && typeof saved.line1 === 'string' && typeof saved.line2 === 'string') {
                const l1 = sanitizeLine(saved.line1);
                const l2 = sanitizeLine(saved.line2);
                if (l1 || l2) next = { line1: l1, line2: l2 };
            }
        }
    } catch (err) {
        /* 本地存储不可用时忽略 */
    }

    const pName = params.get('name');
    const pWish = params.get('wish');
    if (pName !== null || pWish !== null) {
        const l1 = sanitizeLine(pName ?? '');
        // 只写 ?name=张三 时自动补上“圣诞快乐”；写 ?wish= 空值就去掉祝福语
        let l2 = pName !== null && pWish === null ? '圣诞快乐' : sanitizeLine(pWish ?? '');
        if (!l1 && !l2) l2 = '圣诞快乐';
        next = { line1: l1, line2: l2 };
    }
    return next;
}

function isNameModalOpen() {
    return Boolean(els.nameModal && els.nameModal.classList.contains('show'));
}

function openNameModal() {
    if (!els.nameModal) return;
    if (phase !== 'cover' && phase !== 'cover-armed') return;
    els.line1Input.value = greeting.line1;
    els.line2Input.value = greeting.line2;
    els.nameModal.classList.add('show');
    els.nameModal.setAttribute('aria-hidden', 'false');
    body.classList.add('modal-open');
    setTimeout(() => {
        try {
            els.line1Input.focus({ preventScroll: true });
            els.line1Input.select();
        } catch (err) {
            /* 忽略：个别浏览器不支持带参数的 focus */
        }
    }, 60);
}

function closeNameModal() {
    if (!els.nameModal) return;
    els.nameModal.classList.remove('show');
    els.nameModal.setAttribute('aria-hidden', 'true');
    body.classList.remove('modal-open');
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
}

function applyGreeting(next, { persist = true } = {}) {
    greeting = { line1: sanitizeLine(next.line1), line2: sanitizeLine(next.line2) };
    if (!greeting.line1 && !greeting.line2) greeting.line2 = '圣诞快乐';
    if (persist) {
        try {
            localStorage.setItem(GREETING_KEY, JSON.stringify(greeting));
        } catch (err) {
            /* 本地存储不可用时忽略 */
        }
    }
    if (scene3d) scene3d.setGreeting(greeting.line1, greeting.line2);
}

function saveNameModal() {
    let l1 = sanitizeLine(els.line1Input.value);
    let l2 = sanitizeLine(els.line2Input.value);
    // 两行都空：只显示默认的“圣诞快乐”
    if (!l1 && !l2) l2 = '圣诞快乐';
    applyGreeting({ line1: l1, line2: l2 });
    closeNameModal();
    toast('已保存，点瓶子进去看看');
}

function resetNameModal() {
    els.line1Input.value = DEFAULT_GREETING.line1;
    els.line2Input.value = DEFAULT_GREETING.line2;
    applyGreeting({ ...DEFAULT_GREETING });
    closeNameModal();
    toast('已恢复默认');
}

/* ------------------------------------------------------------------ */
/*  遮罩（微信跳转已停用；仅保留出错提示和调试参数）                      */
/* ------------------------------------------------------------------ */

function updateGates() {
    if (!els.wechatGate) return;
    const showWx = previewMode && gateOverride === 'wechat';
    els.wechatGate.classList.toggle('show', showWx);
}

function initGate() {
    wxGateOpen = false;
    updateGates();
}

async function requestImmersive() {
    if (params.has('noimmersive')) return;
    // 桌面浏览器不强制全屏；触屏设备上进入全屏并锁定横屏（支持的话）
    if (!window.matchMedia?.('(pointer: coarse)').matches) return;
    try {
        if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
            await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
        }
    } catch (err) {
        /* iOS Safari 等不支持全屏也没关系，页面仍会自动转成横屏构图 */
    }
    try {
        if (screen.orientation?.lock) await screen.orientation.lock('landscape');
    } catch (err) {
        /* 需要用户手动打开自动旋转，或把手机横过来 */
    }
    updateGates();
}

async function copyCurrentLink() {
    const url = location.href;
    let ok = false;
    try {
        await navigator.clipboard.writeText(url);
        ok = true;
    } catch (err) {
        ok = false;
    }
    if (!ok) {
        try {
            const ta = document.createElement('textarea');
            ta.value = url;
            ta.setAttribute('readonly', '');
            ta.style.position = 'absolute';
            ta.style.left = '-9999px';
            document.body.appendChild(ta);
            ta.select();
            ta.setSelectionRange(0, url.length);
            ok = document.execCommand('copy');
            ta.remove();
        } catch (err) {
            ok = false;
        }
    }
    if (ok) {
        if (els.copyLink) els.copyLink.textContent = '链接已复制';
        toast('链接已复制');
        setTimeout(() => {
            if (els.copyLink) els.copyLink.textContent = '复制链接';
        }, 2200);
    } else {
        if (els.linkBox) {
            els.linkBox.hidden = false;
            els.linkBox.value = url;
            els.linkBox.focus();
            els.linkBox.select();
        }
        toast('请长按链接复制');
    }
}

/* ------------------------------------------------------------------ */
/*  字体与场景初始化                                                    */
/* ------------------------------------------------------------------ */

function loadFonts() {
    fontPromise = (async () => {
        try {
            await Promise.race([
                Promise.all([
                    document.fonts.load('600 282px "XJ Cute"', '圣诞快乐'),
                    document.fonts.load('400 16px "XJ Cute"', '圣诞快乐'),
                    document.fonts.load('500 24px "Fredoka"', 'MERRY CHRISTMAS'),
                ]).then(() => document.fonts.ready),
                wait(2800),
            ]);
        } catch (err) {
            /* 字体加载失败就用系统字体兜底 */
        }
        if (scene3d && !textReady) {
            scene3d.setTextFontReady();
            textReady = true;
        }
    })();
    return fontPromise;
}

async function ensureTextReady() {
    if (textReady) return;
    if (fontPromise) await Promise.race([fontPromise, wait(1200)]);
    if (scene3d && !textReady) {
        scene3d.setTextFontReady();
        textReady = true;
    }
}

function resetPointers() {
    pointers.clear();
    singleTap = null;
    pinch = null;
}

/** 仅 ?gdebug=1 时显示：左上角识别读数 + 右下角摄像头小预览。 */
function setupGestureHud() {
    if (!els.gdebugHud) return;
    body.classList.add('gdebug');
    if (params.has('novideo')) body.classList.add('gdebug-novideo');
    els.gdebugHud.hidden = false;
    const update = () => {
        if (!gestureCtrl) return;
        const d = gestureCtrl.getDebugState();
        const l = d.last || {};
        const st = d.stable || {};
        const v = d.video || {};
        els.gdebugHud.textContent = [
            `手势调试  ${d.status}  delegate:${d.delegate || '-'}  active:${d.active}`,
            `modelFrames:${d.processed} fps:${d.fps} errors:${d.errors} suppress:${d.suppress}`,
            `video: ready=${v.readyState} ${v.width}x${v.height} t=${(v.time || 0).toFixed(1)} paused=${v.paused}`,
            `hand:${l.hand ? 'yes' : 'no'} size=${(l.size || 0).toFixed(3)} ext=${(l.ext || 0).toFixed(2)} up=${l.up || 0}`,
            `cls:${l.cls || '-'} ${(l.score || 0).toFixed(2)}  openS=${(l.openScore || 0).toFixed(2)} fistS=${(l.fistScore || 0).toFixed(2)}`,
            `gesture:${l.gesture || '-'} (${l.why || '-'})  stable:${st.gesture || '-'} ${st.held || 0}ms fired=${st.fired}`,
            `phase:${phase}  mode:${scene3d ? scene3d.mode : '-'}  pointers:${pointers.size}`,
            `err: ${d.lastError || '-'}`,
        ].join('\n');
    };
    update();
    clearInterval(hudTimer);
    hudTimer = setInterval(update, 160);
}

function init() {
    updateStageOrientation();
    audio = new MusicBox();

    try {
        room = new RoomScene(els.room);
        scene3d = new InsideScene(els.scene);
    } catch (err) {
        showFatal(err);
        return;
    }

    // 恢复/读取自定义文字（必须在字体采样之前放进场景）
    greeting = loadGreeting();
    scene3d.setGreeting(greeting.line1, greeting.line2);

    gestureCtrl = new GestureController(els.cam, {
        onOpen: handleOpen,
        onFist: handleFist,
        // 默认识别先用 GPU（已在你手机上跑通过），连续出错会自动切 CPU；可用 ?gdelegate=cpu/gpu 强制对比
        preferCpu: (params.get('gdelegate') || '').toLowerCase() === 'cpu',
    });

    bindEvents();
    initGate();

    room.start();
    requestAnimationFrame(() => body.classList.add('ready'));

    // 字体加载完后再采样自定义文字的字形（默认只有“圣诞快乐”）
    loadFonts();

    // 手势模型在后台先加载；摄像头等用户第一次点击后再申请
    if (!previewMode) gestureCtrl.preload();
    if (GDEBUG) setupGestureHud();

    if (previewMode) setupPreview();

    if (params.has('diag')) {
        const d = document.createElement('pre');
        d.style.cssText = 'position:absolute;z-index:9999;left:0;top:0;margin:0;padding:8px;background:#fff;color:#000;font:16px/1.35 monospace;white-space:pre;';
        const upd = () => {
            const app = els.app, r = app.getBoundingClientRect(), cv = els.room;
            d.textContent = `iw=${innerWidth} ih=${innerHeight} dpr=${devicePixelRatio} cls=${document.documentElement.className}\nphase=${phase} app=${app.clientWidth}x${app.clientHeight} room=${cv.clientWidth}x${cv.clientHeight} bmp=${cv.width}x${cv.height}`;
        };
        upd();
        setInterval(upd, 600);
        els.app.appendChild(d);
    }

    if (DEBUG) exposeDebug();
}

function exposeDebug() {
    window.__XJ_DEBUG_LOG = true;
    window.__XJ = {
        startFullView: armCover,
        enterBottle,
        backOutside: startUnzoom,
        toggle: () => toggleByFallback(),
        setMode: (m, instant = false) => scene3d?.setMode(m, { instant }),
        finishMorph: () => scene3d?.finishMorph(),
        get state() {
            return {
                phase,
                mode: scene3d?.mode,
                morphActive: scene3d?.morphActive,
                textReady,
                audioState: audio?.ctx?.state,
                audioStarted: audio?.started,
                pointers: pointers.size,
                pinching: Boolean(pinch && pinch.done),
                armed: body.classList.contains('armed'),
                classes: body.className,
                greeting: { ...greeting },
                gesture: gestureCtrl?.status,
                gestureLast: gestureCtrl?.last,
            };
        },
        applyGreeting: (line1, line2) => applyGreeting({ line1, line2 }),
        scene3d,
        room,
        audio,
        gestureCtrl,
    };
}

/** ?preview=inside / inside-text / cover-armed / cover；只做展示，不启动音乐。 */
function setupPreview() {
    if (PREVIEW === 'cover-armed') {
        body.classList.add('armed');
        phase = 'cover-armed';
        if (DEBUG) exposeDebug();
        return;
    }
    if (!PREVIEW.startsWith('inside')) return;

    room.stop();
    els.room.style.display = 'none';
    els.flash.style.opacity = '0';
    body.classList.remove('zooming', 'unzooming');
    body.classList.add('armed', 'inside');
    phase = 'inside';
    scene3d.start();
    sceneRunning = true;
    if (PREVIEW === 'inside-text') {
        ensureTextReady().then(() => scene3d.setMode('text', { instant: true }));
    }
    if (DEBUG) exposeDebug();
}

/* ------------------------------------------------------------------ */
/*  封面两段式：先点一下进全屏/全视图，再点瓶子进瓶内                     */
/* ------------------------------------------------------------------ */

function armCover() {
    if (phase !== 'cover') return;
    phase = 'cover-armed';
    body.classList.add('armed');
    // 第一次点击就把音乐启动（浏览器要求用户手势），并尝试进入全屏/锁定横屏
    audio.start();
    // 在同一手势里申请摄像头权限；拒绝或没有摄像头也不影响点击/捏合操作
    if (gestureCtrl) gestureCtrl.startCamera();
    requestImmersive();
    if (DEBUG) console.info('[xiaojing] 全视图');
}

function enterBottle() {
    if (phase !== 'cover-armed') return;
    phase = 'zooming';
    body.classList.add('zooming');
    audio.resume();
    ensureTextReady();
    room.zoomInto({
        duration: 5600,
        onProgress: handleZoomProgress,
        onDone: handleZoomDone,
    });
}

function handleZoomProgress(p) {
    const fade = smoothstep(0.66, 0.97, p);
    els.scene.style.opacity = fade.toFixed(3);
    const sc = 1.1 - 0.1 * smoothstep(0.58, 1, p);
    els.scene.style.transform = `scale(${sc.toFixed(4)})`;

    if (!sceneRunning && fade > 0.005) {
        scene3d.start();
        sceneRunning = true;
    }

    const flashT = smoothstep(0.72, 1, p);
    const flash = Math.pow(Math.sin(Math.PI * flashT), 1.5) * 0.92;
    els.flash.style.opacity = flash.toFixed(3);
}

function handleZoomDone() {
    room.stop();
    els.room.style.display = 'none';
    els.flash.style.opacity = '0';
    els.scene.style.opacity = '';
    els.scene.style.transform = '';
    if (!sceneRunning) {
        scene3d.start();
        sceneRunning = true;
    }
    body.classList.remove('zooming');
    body.classList.add('inside');
    phase = 'inside';
    resetPointers();
    if (gestureCtrl) gestureCtrl.setActive(true);
    if (DEBUG) console.info('[xiaojing] 已进入瓶内');
}

/* ------------------------------------------------------------------ */
/*  双指捏合缩小：从瓶内（名字或圣诞树）回到瓶外全视图                     */
/* ------------------------------------------------------------------ */

function startUnzoom() {
    if (phase !== 'inside') return;
    phase = 'unzooming';
    if (gestureCtrl) gestureCtrl.setActive(false);
    resetPointers();
    body.classList.remove('inside');
    body.classList.add('unzooming');
    els.flash.style.opacity = '0';
    els.scene.style.opacity = '1';
    els.scene.style.transform = 'none';
    els.room.style.display = 'block';
    if (!sceneRunning) {
        scene3d.start();
        sceneRunning = true;
    }
    room.start();
    room.zoomOut({
        duration: 2500,
        onProgress: handleUnzoomProgress,
        onDone: handleUnzoomDone,
    });
    if (DEBUG) console.info('[xiaojing] 捏合，返回瓶外');
}

function handleUnzoomProgress(p) {
    // 瓶内 3D 世界先快速淡出，窗台镜头同时从瓶口一路缩回整只瓶子
    const fade = 1 - smoothstep(0.03, 0.52, p);
    els.scene.style.opacity = fade.toFixed(3);
    const sc = 1 - 0.1 * smoothstep(0, 0.62, p);
    els.scene.style.transform = `scale(${sc.toFixed(4)})`;

    const fT = smoothstep(0.16, 0.52, p);
    const flash = Math.pow(Math.sin(Math.PI * fT), 1.35) * 0.5;
    els.flash.style.opacity = flash.toFixed(3);
}

function handleUnzoomDone() {
    els.flash.style.opacity = '0';
    els.scene.style.opacity = '';
    els.scene.style.transform = '';
    scene3d.stop();
    sceneRunning = false;
    // 回到瓶外后，下一次进瓶总是从圣诞树开始
    scene3d.setMode('tree', { instant: true });
    body.classList.remove('unzooming');
    body.classList.add('armed');
    phase = 'cover-armed';
    resetPointers();
    // 窗台画面继续播放落雪
    if (DEBUG) console.info('[xiaojing] 已回到瓶外');
}

/* ------------------------------------------------------------------ */
/*  瓶内：轻点切换圣诞树 ⇄ 名字；双指捏合返回瓶外                         */
/* ------------------------------------------------------------------ */

function handleOpen() {
    if (phase !== 'inside') return;
    if (scene3d.mode === 'tree') {
        scene3d.setMode('text');
        audio.chime('open');
    }
}

function handleFist() {
    if (phase !== 'inside') return;
    if (scene3d.mode === 'text') {
        scene3d.setMode('tree');
        audio.chime('fist');
    }
}

function toggleByFallback() {
    if (phase !== 'inside') return;
    const next = scene3d.mode === 'tree' ? 'text' : 'tree';
    scene3d.setMode(next);
    audio.chime(next === 'text' ? 'open' : 'fist');
    // 刚用手指操作过，短暂忽略摄像头手势，避免两边互相打架
    if (gestureCtrl) gestureCtrl.suppress(800);
}

function pointerDistance() {
    const pts = [...pointers.values()];
    if (pts.length < 2) return 0;
    return Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
}

function onPointerDown(e) {
    if (phase !== 'inside') return;
    if (e.target.closest && e.target.closest('#sound-toggle')) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pointers.size === 1) {
        singleTap = { id: e.pointerId, x: e.clientX, y: e.clientY };
        pinch = null;
    } else if (pointers.size === 2) {
        // 两根手指一出现就取消“轻点切换”，开始判断是不是捏合缩小
        singleTap = null;
        pinch = { startDist: pointerDistance(), done: false };
    }
}

function onPointerMove(e) {
    const p = pointers.get(e.pointerId);
    if (!p) return;
    p.x = e.clientX;
    p.y = e.clientY;

    if (phase === 'inside' && pinch && !pinch.done && pointers.size >= 2) {
        const d = pointerDistance();
        // 两指距离从开始捏合起缩短约 38% 以上，就返回瓶外
        if (pinch.startDist > 56 && d < Math.max(30, pinch.startDist * 0.56)) {
            pinch.done = true;
            singleTap = null;
            startUnzoom();
        }
    }
}

function onPointerUp(e) {
    const had = pointers.has(e.pointerId);
    pointers.delete(e.pointerId);

    if (phase === 'inside' && singleTap && singleTap.id === e.pointerId) {
        const tap = singleTap;
        singleTap = null;
        if (had && !(pinch && pinch.done)) {
            const moved = Math.hypot(e.clientX - tap.x, e.clientY - tap.y);
            // 轻点一下：圣诞树 ⇄ 名字
            if (moved < 22) toggleByFallback();
        }
    }

    if (pointers.size < 2) pinch = null;
    if (pointers.size === 0) singleTap = null;
}

function onPointerCancel(e) {
    pointers.delete(e.pointerId);
    if (pointers.size < 2) pinch = null;
    if (pointers.size === 0) singleTap = null;
}

/* ------------------------------------------------------------------ */

function bindEvents() {
    // 第一步：任意位置点一下 → 全屏/全视图（不进入下一步）
    els.startBtn.addEventListener('click', armCover);
    // 第二步：点中瓶子 → 推镜进瓶
    els.bottleBtn.addEventListener('click', enterBottle);

    if (els.nameBtn) els.nameBtn.addEventListener('click', openNameModal);
    if (els.nameCancel) els.nameCancel.addEventListener('click', closeNameModal);
    if (els.nameSave) els.nameSave.addEventListener('click', saveNameModal);
    if (els.nameReset) els.nameReset.addEventListener('click', resetNameModal);
    if (els.nameModal) {
        els.nameModal.addEventListener('click', (e) => {
            if (e.target === els.nameModal) closeNameModal();
        });
    }
    if (els.line1Input) {
        els.line1Input.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                els.line2Input.focus();
            }
        });
    }
    if (els.line2Input) {
        els.line2Input.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                saveNameModal();
            }
        });
    }

    els.soundBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const muted = audio.toggleMute();
        els.soundBtn.classList.toggle('muted', muted);
        els.soundBtn.setAttribute('aria-label', muted ? '开启音乐' : '关闭音乐');
    });

    if (els.copyLink) els.copyLink.addEventListener('click', copyCurrentLink);
    if (els.wechatContinue) {
        els.wechatContinue.addEventListener('click', () => {
            wxGateOpen = false;
            updateGates();
        });
    }

    els.app.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerup', onPointerUp, { passive: true });
    window.addEventListener('pointercancel', onPointerCancel, { passive: true });
    window.addEventListener('blur', resetPointers);

    document.addEventListener('contextmenu', (e) => {
        if (phase === 'inside') e.preventDefault();
    });

    // iOS Safari 的页面级捏合缩放也一并拦掉
    for (const evt of ['gesturestart', 'gesturechange', 'gestureend']) {
        document.addEventListener(evt, (e) => e.preventDefault(), { passive: false });
    }

    window.addEventListener('keydown', (e) => {
        if (e.repeat) return;
        if (isNameModalOpen()) {
            if (e.key === 'Escape') closeNameModal();
            return;
        }
        if (phase === 'inside') {
            if (e.code === 'Space' || e.key === 'Enter') {
                e.preventDefault();
                toggleByFallback();
            } else if (e.key === 'Escape') {
                startUnzoom();
            }
        }
        if (e.key === 'm' || e.key === 'M') els.soundBtn.click();
    });

    document.addEventListener('visibilitychange', () => {
        if (document.hidden) {
            if (gestureCtrl) gestureCtrl.setActive(false);
            if (sceneRunning) {
                scene3d.stop();
                sceneRunning = false;
            }
        } else {
            if (phase === 'inside' && !sceneRunning) {
                scene3d.start();
                sceneRunning = true;
            }
            if (phase === 'inside' && gestureCtrl) gestureCtrl.setActive(true);
            audio.resume();
        }
    });

    let resizeRaf = 0;
    const scheduleResize = () => {
        if (resizeRaf) return;
        resizeRaf = requestAnimationFrame(() => {
            resizeRaf = 0;
            updateStageOrientation();
            if (room) room.resize();
            if (scene3d) scene3d.resize();
            updateGates();
        });
    };
    window.addEventListener('resize', scheduleResize);
    window.addEventListener('orientationchange', () => setTimeout(scheduleResize, 120));
    if (window.visualViewport) window.visualViewport.addEventListener('resize', scheduleResize);

    els.scene.addEventListener('webglcontextlost', (e) => {
        e.preventDefault();
        if (DEBUG) console.warn('[xiaojing] WebGL context lost');
    });
    els.scene.addEventListener('webglcontextrestored', () => {
        if (scene3d) scene3d.resize();
    });
}

/* ------------------------------------------------------------------ */

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
} else {
    init();
}
