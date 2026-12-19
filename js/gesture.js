/**
 * 可选的手势识别：张开手掌 → 名字；握拳 → 圣诞树。
 * - 使用本地 MediaPipe GestureRecognizer（不上传视频、不依赖外部 CDN）。
 * - 只在瓶内“激活”；瓶外、切换过程中、手指触碰屏幕后会暂停/抑制，避免误触。
 * - 识别只负责给场景发 open / fist，轻点和双指捏合兜底始终有效。
 */

const WASM_PATH = new URL('../vendor/mediapipe/wasm', import.meta.url).href;
const MODEL_PATH = new URL('../vendor/mediapipe/hand_landmarker.task', import.meta.url).href;
const BUNDLE_PATH = new URL('../vendor/mediapipe/vision_bundle.mjs', import.meta.url).href;

const HOLD_MS = 600;      // 手势需要稳定保持的时间：比 0.48 秒稳一点，又不会像 0.9 秒那么慢
const GAP_MS = 600;       // 允许的偶发丢帧间隔
const MIN_STABLE_FRAMES = 3; // 至少连续 3 帧都识别成同一个手势才算数
const INTERVAL_MS = 72;   // 约 13 帧/秒，给 3D 渲染留性能
const MIN_HAND_SIZE = 0.04;

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

/**
 * 综合 21 个手部关键点（几何比例）与内置手势分类器，输出 open / fist / null。
 */
export function analyzeResult(result, aspect = 4 / 3) {
    const lm = result?.landmarks?.[0];
    const empty = {
        gesture: null, hand: false, ext: 0, up: 0, cls: null, score: 0,
        openScore: 0, fistScore: 0, size: 0, why: 'no-hand',
    };
    if (!lm) return empty;

    const p = (i) => ({ x: lm[i].x * aspect, y: lm[i].y });
    const wrist = p(0);
    const middleMcp = p(9);
    const handSize = dist(wrist, middleMcp);
    if (!Number.isFinite(handSize) || handSize < MIN_HAND_SIZE) {
        return { ...empty, size: handSize, why: 'too-small' };
    }

    const tips = [8, 12, 16, 20];
    const pips = [6, 10, 14, 18];
    let sum = 0;
    let up = 0;
    for (let i = 0; i < 4; i++) {
        const tip = p(tips[i]);
        const pip = p(pips[i]);
        const dTip = dist(tip, wrist);
        const dPip = dist(pip, wrist);
        sum += dTip;
        if (dTip > dPip * 1.12) up++;
    }
    const ext = sum / 4 / handSize;

    const cats = result?.gestures?.[0] || [];
    let cls = null;
    let score = 0;
    let openScore = 0;
    let fistScore = 0;
    for (const c of cats) {
        const name = c?.categoryName || '';
        const s = c?.score || 0;
        if (name === 'Open_Palm') openScore = Math.max(openScore, s);
        if (name === 'Closed_Fist') fistScore = Math.max(fistScore, s);
        if (s > score) {
            score = s;
            cls = name;
        }
    }

    let gesture = null;
    let why = '';

    // 1) 分类器置信度高，并且几何特征不矛盾
    if (openScore >= 0.55 && ext >= 1.28) {
        gesture = 'open';
        why = 'classifier';
    } else if (fistScore >= 0.55 && ext <= 1.72) {
        gesture = 'fist';
        why = 'classifier';
    }
    // 2) 分类器中等置信度，几何特征也明显偏向某一边
    else if (openScore >= 0.34 && ext >= 1.40) {
        gesture = 'open';
        why = 'classifier+geometry';
    } else if (fistScore >= 0.34 && ext <= 1.52) {
        gesture = 'fist';
        why = 'classifier+geometry';
    }
    // 3) 纯几何兜底：手侧着、光线差时分类器可能给不出结果
    else if (ext >= 1.72 || (up >= 4 && ext >= 1.50)) {
        gesture = 'open';
        why = 'geometry';
    } else if ((ext <= 1.20 && up <= 1) || (ext <= 1.30 && up === 0)) {
        gesture = 'fist';
        why = 'geometry';
    }

    return { gesture, hand: true, ext, up, cls, score, openScore, fistScore, size: handSize, why };
}

export class GestureController {
    constructor(video, { onOpen, onFist, preferCpu = false } = {}) {
        this.video = video;
        this.onOpen = onOpen || (() => {});
        this.onFist = onFist || (() => {});
        this.preferCpu = Boolean(preferCpu);

        this.recognizer = null;
        this.vision = null;
        this.delegate = '';
        this.stream = null;
        this.status = 'idle'; // idle | loading-model | model-ready | requesting-camera | camera-ready | running | denied | camera-error | model-error | unsupported
        this.lastError = '';
        this.active = false;
        this.running = false; // 摄像头循环是否已启动
        this.cameraReady = false;
        this.raf = 0;
        this.lastDetect = 0;
        this.lastVideoTime = -1;
        this.lastPlayCheck = 0;
        this.processed = 0;
        this.fpsWindow = [];
        this.errors = 0;
        this.fallbackBusy = false;
        this.preloadPromise = null;
        this.suppressUntil = 0;
        this.cooldownUntil = 0;

        this.last = analyzeResult(null);
        this.stable = { gesture: null, since: 0, lastSeen: 0, fired: false, frames: 0 };

        // 方便调试页显示
        this.video.addEventListener?.('loadedmetadata', () => {
            this.lastError = '';
        });
    }

    _setStatus(status) {
        this.status = status;
    }

    async _makeRecognizer(delegate) {
        const mod = await import(BUNDLE_PATH);
        if (!this.vision) this.vision = await mod.FilesetResolver.forVisionTasks(WASM_PATH);
        // 只用更轻的 HandLandmarker（21 个关键点），张开/握拳由几何比例判定，速度比完整的手势分类模型更快
        const options = {
            baseOptions: { modelAssetPath: MODEL_PATH, delegate },
            runningMode: 'VIDEO',
            numHands: 1,
            minHandDetectionConfidence: 0.35,
            minHandPresenceConfidence: 0.35,
            minTrackingConfidence: 0.35,
        };
        return mod.HandLandmarker.createFromOptions(this.vision, options);
    }

    /** 提前下载/初始化模型，不需要摄像头权限。 */
    preload() {
        if (this.recognizer) return Promise.resolve(true);
        if (this.preloadPromise) return this.preloadPromise;
        this._setStatus('loading-model');
        this.preloadPromise = (async () => {
            try {
                let rec;
                const first = this.preferCpu ? 'CPU' : 'GPU';
                const second = this.preferCpu ? 'GPU' : 'CPU';
                try {
                    rec = await this._makeRecognizer(first);
                    this.delegate = first;
                } catch (err) {
                    this.lastError = first + ': ' + (err?.message || err);
                    rec = await this._makeRecognizer(second);
                    this.delegate = second;
                }
                this.recognizer = rec;
                this.errors = 0;
                this._setStatus(this.cameraReady ? 'running' : 'model-ready');
                return true;
            } catch (err) {
                this.lastError = 'MODEL: ' + (err?.message || err);
                this._setStatus('model-error');
                this.preloadPromise = null;
                return false;
            }
        })();
        return this.preloadPromise;
    }

    /** 必须在点击事件里调用，才会弹摄像头授权。 */
    async startCamera() {
        if (this.cameraReady && this.stream) return true;
        if (!navigator.mediaDevices?.getUserMedia) {
            this._setStatus('unsupported');
            this.lastError = 'no getUserMedia';
            return false;
        }
        this._setStatus('requesting-camera');
        this.lastError = '';

        let stream = null;
        try {
            stream = await navigator.mediaDevices.getUserMedia({
                audio: false,
                video: {
                    facingMode: { ideal: 'user' },
                    width: { ideal: 360 },
                    height: { ideal: 270 },
                    frameRate: { ideal: 15, max: 24 },
                },
            });
        } catch (firstErr) {
            try {
                stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: true });
            } catch (err) {
                this.lastError = (firstErr?.name || 'Error') + ' / ' + (err?.name || 'Error');
                this._setStatus(firstErr?.name === 'NotAllowedError' || err?.name === 'NotAllowedError' ? 'denied' : 'camera-error');
                return false;
            }
        }

        this.stream = stream;
        const video = this.video;
        video.srcObject = stream;
        video.muted = true;
        video.playsInline = true;
        video.setAttribute('playsinline', '');
        try {
            await video.play();
        } catch (err) {
            this.lastError = 'play: ' + (err?.message || err);
        }

        this.cameraReady = true;
        this.running = true;
        this.lastDetect = 0;
        this.lastVideoTime = -1;
        this.lastPlayCheck = 0;
        this._resetStable();
        this._setStatus(this.recognizer ? 'running' : 'camera-ready');
        if (!this.raf) this.raf = requestAnimationFrame(this._loop);
        // 模型没加载完就继续在后台加载
        this.preload();
        return true;
    }

    setActive(value) {
        const next = Boolean(value);
        if (this.active === next) return;
        this.active = next;
        this._resetStable();
        // 刚进瓶内时给一点缓冲，等画面稳定后再接受手势
        if (next) this.suppressUntil = performance.now() + 250;
    }

    /** 用户刚用轻点/捏合操作过时，短暂忽略手势，避免互相打架。 */
    suppress(ms = 1100) {
        this.suppressUntil = performance.now() + ms;
        this._resetStable();
    }

    _resetStable() {
        this.stable.gesture = null;
        this.stable.since = 0;
        this.stable.lastSeen = 0;
        this.stable.fired = false;
        this.stable.frames = 0;
    }

    async _fallbackToCpu() {
        if (this.fallbackBusy || this.delegate === 'CPU') return;
        this.fallbackBusy = true;
        this.lastError = 'switching to CPU';
        try {
            if (this.recognizer && this.recognizer.close) this.recognizer.close();
        } catch (err) {
            /* ignore */
        }
        this.recognizer = null;
        try {
            const rec = await this._makeRecognizer('CPU');
            this.recognizer = rec;
            this.delegate = 'CPU';
            this.errors = 0;
            this.lastVideoTime = -1;
            this._resetStable();
            this._setStatus(this.cameraReady ? 'running' : 'model-ready');
            this.lastError = '';
        } catch (err) {
            this.lastError = 'CPU fallback: ' + (err?.message || err);
            this._setStatus('model-error');
            this.preloadPromise = null;
        }
        this.fallbackBusy = false;
    }

    _loop = (now) => {
        if (!this.running) return;
        this.raf = requestAnimationFrame(this._loop);

        const video = this.video;
        if (!video || !this.cameraReady) return;

        // 某些手机浏览器会把几乎不可见的 video 暂停；定期确保它还在播放
        if (video.paused && now - this.lastPlayCheck > 900) {
            this.lastPlayCheck = now;
            video.play().catch(() => {});
        }

        if (!this.active) {
            this._resetStable();
            this.lastVideoTime = -1;
            return;
        }
        if (!this.recognizer || video.readyState < 2 || !video.videoWidth) return;
        if (now - this.lastDetect < INTERVAL_MS) return;
        if (video.currentTime === this.lastVideoTime) return;

        this.lastDetect = now;
        this.lastVideoTime = video.currentTime;

        let result;
        try {
            result = this.recognizer.detectForVideo(video, now);
            this.errors = 0;
        } catch (err) {
            this.errors++;
            this.lastError = 'infer: ' + (err?.message || err);
            if (this.errors >= 4) this._fallbackToCpu();
            return;
        }

        this.processed++;
        this.fpsWindow.push(now);
        while (this.fpsWindow.length && now - this.fpsWindow[0] > 1000) this.fpsWindow.shift();

        const aspect = video.videoWidth && video.videoHeight ? video.videoWidth / video.videoHeight : 4 / 3;
        const info = analyzeResult(result, aspect);
        this.last = info;
        this._feed(info.gesture, now);
    };

    _feed(gesture, now) {
        const st = this.stable;
        if (!gesture) {
            if (st.gesture && now - st.lastSeen > GAP_MS) {
                st.gesture = null;
                st.since = now;
                st.fired = false;
                st.frames = 0;
            }
            return;
        }
        if (st.gesture === gesture) {
            st.lastSeen = now;
            st.frames++;
            // 必须同时满足：稳定时间够长、连续帧数够多、不在触摸抑制/冷却期内
            if (
                !st.fired &&
                st.frames >= MIN_STABLE_FRAMES &&
                now - st.since >= HOLD_MS &&
                now >= this.suppressUntil &&
                now >= this.cooldownUntil
            ) {
                st.fired = true;
                // 触发后给 0.7 秒冷却，避免手还在动就立刻反向切换
                this.cooldownUntil = now + 700;
                try {
                    if (gesture === 'open') this.onOpen();
                    else if (gesture === 'fist') this.onFist();
                } catch (err) {
                    this.lastError = 'callback: ' + (err?.message || err);
                }
            }
        } else {
            st.gesture = gesture;
            st.since = now;
            st.lastSeen = now;
            st.fired = false;
            st.frames = 1;
        }
    }

    getDebugState() {
        const v = this.video || {};
        const now = performance.now();
        return {
            status: this.status,
            delegate: this.delegate,
            active: this.active,
            processed: this.processed,
            fps: this.fpsWindow.length,
            video: {
                readyState: v.readyState ?? 0,
                paused: Boolean(v.paused),
                width: v.videoWidth || 0,
                height: v.videoHeight || 0,
                time: v.currentTime || 0,
            },
            last: this.last,
            stable: {
                gesture: this.stable.gesture,
                held: this.stable.since ? Math.max(0, Math.round(now - this.stable.since)) : 0,
                fired: this.stable.fired,
            },
            suppress: Math.max(0, Math.round(this.suppressUntil - now)),
            errors: this.errors,
            lastError: this.lastError,
        };
    }
}
