/**
 * 开场 · 雪夜窗台与玻璃景观瓶
 * 全部用 Canvas 2D 程序化绘制：没有外部图片，放大运镜时也保持清晰。
 * 坐标约定：x 以画面中心为 0，y 以画面顶部为 0，设计高度固定 900。
 */

const TAU = Math.PI * 2;
const DESIGN_H = 900;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const smoothstep = (a, b, x) => {
    const t = clamp((x - a) / (b - a), 0, 1);
    return t * t * (3 - 2 * t);
};

/** 稳定随机数，保证每次打开窗外的雪和松树位置一致。 */
function mulberry32(seed) {
    let a = seed >>> 0;
    return () => {
        a |= 0;
        a = (a + 0x6d2b79f5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

function makeGlowSprite(size, stops) {
    const c = document.createElement('canvas');
    c.width = c.height = size;
    const x = c.getContext('2d');
    const g = x.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    for (const [p, col] of stops) g.addColorStop(p, col);
    x.fillStyle = g;
    x.fillRect(0, 0, size, size);
    return c;
}

function makeSparkSprite(size = 128) {
    const c = document.createElement('canvas');
    c.width = c.height = size;
    const x = c.getContext('2d');
    const h = size / 2;
    // 十字星芒
    const g = x.createRadialGradient(h, h, 0, h, h, h);
    g.addColorStop(0, 'rgba(255,250,232,1)');
    g.addColorStop(0.12, 'rgba(255,224,160,0.95)');
    g.addColorStop(0.36, 'rgba(255,190,90,0.28)');
    g.addColorStop(1, 'rgba(255,180,80,0)');
    x.fillStyle = g;
    x.fillRect(0, 0, size, size);
    x.globalCompositeOperation = 'lighter';
    x.strokeStyle = 'rgba(255,235,190,0.7)';
    x.lineCap = 'round';
    for (const [len, w] of [[0.92, 2.2], [0.55, 1.4]]) {
        x.lineWidth = w;
        x.beginPath();
        x.moveTo(h * (1 - len), h);
        x.lineTo(h * (1 + len), h);
        x.moveTo(h, h * (1 - len * 0.82));
        x.lineTo(h, h * (1 + len * 0.82));
        x.stroke();
    }
    return c;
}

function roundRectPath(ctx, x, y, w, h, r) {
    const rr = Math.min(r, Math.abs(w) / 2, Math.abs(h) / 2);
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.lineTo(x + w - rr, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
    ctx.lineTo(x + w, y + h - rr);
    ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
    ctx.lineTo(x + rr, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
    ctx.lineTo(x, y + rr);
    ctx.quadraticCurveTo(x, y, x + rr, y);
    ctx.closePath();
}

/** 玻璃瓶外轮廓（钟形玻璃罩 + 顶部玻璃球钮）。 */
function jarPath(ctx) {
    ctx.beginPath();
    ctx.moveTo(-114, 704);
    ctx.bezierCurveTo(-145, 644, -150, 577, -143, 512);
    ctx.bezierCurveTo(-135, 431, -98, 368, -45, 346);
    ctx.lineTo(-40, 326);
    ctx.lineTo(-40, 316);
    ctx.lineTo(40, 316);
    ctx.lineTo(40, 326);
    ctx.lineTo(45, 346);
    ctx.bezierCurveTo(98, 368, 135, 431, 143, 512);
    ctx.bezierCurveTo(150, 577, 145, 644, 114, 704);
    ctx.closePath();
}

function interiorPath(ctx) {
    ctx.beginPath();
    ctx.moveTo(-108, 697);
    ctx.bezierCurveTo(-137, 638, -142, 577, -135, 515);
    ctx.bezierCurveTo(-128, 437, -92, 377, -40, 354);
    ctx.lineTo(40, 354);
    ctx.bezierCurveTo(92, 377, 128, 437, 135, 515);
    ctx.bezierCurveTo(142, 577, 137, 638, 108, 697);
    ctx.closePath();
}

export class RoomScene {
    constructor(canvas) {
        this.canvas = canvas;
        this.ctx = canvas.getContext('2d');
        this.halfW = 800;
        this.W = 1600;
        this.H = 900;
        this.dpr = 1;
        this.time = 0;
        this.zoom = 1;
        this.zoomCenterY = 522;
        this.running = false;
        this.raf = 0;
        this.last = 0;
        this.mode = 'cover'; // cover | zoom
        this.zoomState = null;

        this.sprites = {
            gold: makeGlowSprite(64, [
                [0, 'rgba(255,252,240,1)'],
                [0.16, 'rgba(255,226,162,0.95)'],
                [0.42, 'rgba(255,176,76,0.34)'],
                [1, 'rgba(255,150,40,0)'],
            ]),
            cream: makeGlowSprite(64, [
                [0, 'rgba(255,255,255,1)'],
                [0.2, 'rgba(255,244,218,0.88)'],
                [0.5, 'rgba(255,214,150,0.22)'],
                [1, 'rgba(255,190,110,0)'],
            ]),
            amber: makeGlowSprite(64, [
                [0, 'rgba(255,236,196,0.95)'],
                [0.22, 'rgba(255,180,92,0.8)'],
                [0.55, 'rgba(255,136,48,0.2)'],
                [1, 'rgba(255,120,32,0)'],
            ]),
            snow: makeGlowSprite(48, [
                [0, 'rgba(255,255,255,0.95)'],
                [0.3, 'rgba(226,240,255,0.62)'],
                [0.65, 'rgba(190,220,255,0.14)'],
                [1, 'rgba(180,210,255,0)'],
            ]),
            spark: makeSparkSprite(128),
        };

        this._seedStatic();
        this.resize();
    }

    resize() {
        // 用画布自身的布局尺寸：手机竖握时舞台会被整体旋转 90°，尺寸与 window 相反
        const w = this.canvas.clientWidth || window.innerWidth;
        const h = this.canvas.clientHeight || window.innerHeight;
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        this.dpr = dpr;
        this.canvas.width = Math.round(w * dpr);
        this.canvas.height = Math.round(h * dpr);
        this.halfW = (w / h) * (DESIGN_H / 2);
        this.W = this.halfW * 2;
        this.H = DESIGN_H;
    }

    _seedStatic() {
        const rnd = mulberry32(20251225);
        // 窗外雪：远、中、近三层
        this.outsideSnow = Array.from({ length: 165 }, () => {
            const z = Math.pow(rnd(), 1.6);
            return {
                x: (rnd() - 0.5) * 1080,
                y: rnd() * 700,
                r: lerp(1.1, 5.2, z),
                speed: lerp(18, 44, z) * (0.8 + rnd() * 0.5),
                drift: lerp(6, 22, rnd()),
                phase: rnd() * TAU,
                alpha: lerp(0.35, 0.9, rnd()),
                z,
            };
        });

        // 窗外的星星
        this.stars = Array.from({ length: 86 }, () => ({
            x: (rnd() - 0.5) * 1000,
            y: rnd() * 390,
            r: 0.7 + rnd() * 1.5,
            phase: rnd() * TAU,
            speed: 0.5 + rnd() * 1.4,
            alpha: 0.35 + rnd() * 0.55,
        }));

        // 窗外的雪岭与松林
        this.pines = Array.from({ length: 22 }, () => {
            const x = (rnd() - 0.5) * 1040;
            const h = 60 + rnd() * 150;
            return {
                x,
                base: 646 + rnd() * 12,
                h,
                w: h * (0.28 + rnd() * 0.14),
                layer: rnd() > 0.55 ? 0 : 1,
                alpha: 0.55 + rnd() * 0.35,
            };
        }).sort((a, b) => b.layer - a.layer);

        // 瓶内雪
        this.insideSnow = Array.from({ length: 64 }, () => ({
            x: (rnd() - 0.5) * 240,
            y: 350 + rnd() * 345,
            r: 0.8 + rnd() * 2.2,
            speed: 7 + rnd() * 16,
            drift: 4 + rnd() * 10,
            phase: rnd() * TAU,
            alpha: 0.3 + rnd() * 0.55,
        }));

        // 瓶内背景小星
        this.insideStars = Array.from({ length: 54 }, () => ({
            x: (rnd() - 0.5) * 238,
            y: 382 + rnd() * 280,
            r: 0.6 + rnd() * 1.1,
            phase: rnd() * TAU,
            speed: 0.6 + rnd() * 1.2,
            alpha: 0.25 + rnd() * 0.45,
        }));

        // 瓶内金色粒子树
        this.miniTree = this._buildMiniTree(900);

        // 室外飘落的亮片
        this.glints = Array.from({ length: 20 }, () => ({
            x: (rnd() - 0.5) * 640,
            y: 220 + rnd() * 480,
            r: 2 + rnd() * 5,
            phase: rnd() * TAU,
            speed: 0.35 + rnd() * 0.9,
            alpha: 0.15 + rnd() * 0.35,
        }));

        // 窗前微尘光斑（只在较宽的屏幕外侧出现）
        this.bokeh = Array.from({ length: 14 }, () => ({
            x: (rnd() - 0.5) * 1900,
            y: 80 + rnd() * 560,
            r: 18 + rnd() * 42,
            phase: rnd() * TAU,
            speed: 0.2 + rnd() * 0.5,
            alpha: 0.04 + rnd() * 0.08,
            warm: rnd() > 0.3,
        }));
    }

    _buildMiniTree(count) {
        const rnd = mulberry32(8848);
        const R = 101;
        const top = 388;
        const base = 686;
        const height = base - top;
        const items = [];
        const push = (x, y, size, kind, alpha = 1) => {
            items.push({
                x,
                y,
                size,
                kind,
                alpha,
                phase: rnd() * TAU,
                speed: 1.2 + rnd() * 2.6,
            });
        };

        for (let i = 0; i < count; i++) {
            const roll = rnd();
            if (roll < 0.62) {
                // 分层枝条：越往下越宽，枝梢微微下垂
                const tier = Math.floor(Math.pow(rnd(), 0.72) * 9);
                const h = (tier + 0.18 + rnd() * 0.62) / 9;
                const y = top + h * height;
                const rMax = R * Math.pow(h + 0.04, 0.98);
                const branch = Math.floor(rnd() * (14 + tier * 2));
                const sectors = 14 + tier * 2;
                const a = (branch / sectors) * TAU + (rnd() - 0.5) * 0.15 + tier * 0.37;
                const s = 0.12 + Math.pow(rnd(), 0.62) * 0.92;
                const r = rMax * s;
                const droop = s * s * (5 + rnd() * 5);
                const x = Math.cos(a) * r;
                const yy = y + droop + (rnd() - 0.5) * 3.0;
                const tip = s > 0.82;
                const kind = tip ? (rnd() < 0.5 ? 'cream' : 'gold') : (rnd() < 0.25 ? 'amber' : 'gold');
                push(x, yy, tip ? 1.35 + rnd() * 1.55 : 0.72 + rnd() * 1.15, kind, 0.55 + rnd() * 0.45);
            } else if (roll < 0.82) {
                // 两圈发亮的螺旋彩带
                const h = Math.pow(rnd(), 0.92);
                const dir = rnd() < 0.5 ? 1 : -1;
                const turns = 2.4;
                const a = dir * h * TAU * turns + (dir > 0 ? 0.3 : 2.1) + (rnd() - 0.5) * 0.06;
                const r = R * Math.pow(h + 0.035, 0.98) * (0.965 + (rnd() - 0.5) * 0.035);
                push(
                    Math.cos(a) * r,
                    top + h * height + (rnd() - 0.5) * 1.4,
                    1.25 + rnd() * 1.4,
                    rnd() < 0.55 ? 'cream' : 'gold',
                    0.85 + rnd() * 0.15
                );
            } else {
                // 树身内部的柔和体积感
                const h = 1 - Math.sqrt(1 - rnd());
                const rMax = R * Math.pow(h + 0.03, 0.98) * 0.88;
                const a = rnd() * TAU;
                const r = rMax * Math.pow(rnd(), 0.65);
                push(
                    Math.cos(a) * r,
                    top + h * height + (rnd() - 0.5) * 4,
                    0.6 + rnd() * 0.85,
                    'amber',
                    0.32 + rnd() * 0.3
                );
            }
        }
        return items;
    }

    setZoom(zoom) {
        this.zoom = zoom;
    }

    reset() {
        this.zoom = 1;
        this.mode = 'cover';
        this.zoomState = null;
    }

    start() {
        if (this.running) return;
        this.running = true;
        this.last = performance.now();
        this.raf = requestAnimationFrame(this._frame);
    }

    stop() {
        this.running = false;
        cancelAnimationFrame(this.raf);
    }

    /** 镜头推入瓶中。 */
    zoomInto({ duration = 5200, onProgress, onDone } = {}) {
        const target = (this.halfW + 30) / 143;
        this.mode = 'zoom';
        this.zoomStart = performance.now();
        this.zoomDuration = duration;
        this.zoomTarget = target;
        this.zoomOnProgress = onProgress;
        this.zoomOnDone = onDone;
        this.start();
    }

    /** 反向镜头：从瓶内缩小回到窗台上的完整瓶子（双指捏合返回瓶外）。 */
    zoomOut({ duration = 2600, onProgress, onDone } = {}) {
        this.mode = 'zoomout';
        this.zoomStart = performance.now();
        this.zoomDuration = duration;
        this.zoom = (this.halfW + 30) / 143;
        this.zoomOnProgress = onProgress;
        this.zoomOnDone = onDone;
        this.start();
    }

    _frame = (now) => {
        if (!this.running) return;
        const dt = Math.min((now - this.last) / 1000, 0.05);
        this.last = now;
        this.time += dt;

        let progress = null;
        if (this.mode === 'zoom') {
            const p = clamp((now - this.zoomStart) / this.zoomDuration, 0, 1);
            progress = p;
            // 屏幕旋转或进入全屏后尺寸可能变化，目标缩放每帧按当前宽度重算
            const target = (this.halfW + 30) / 143;
            this.zoomTarget = target;
            // 慢进、加速、再轻缓收住
            const eased = p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;
            this.zoom = lerp(1, target, eased);
            if (this.zoomOnProgress) this.zoomOnProgress(p, eased);
            if (p >= 1) {
                this.mode = 'done';
                if (this.zoomOnDone) this.zoomOnDone();
            }
        } else if (this.mode === 'zoomout') {
            const p = clamp((now - this.zoomStart) / this.zoomDuration, 0, 1);
            const target = (this.halfW + 30) / 143;
            const eased = p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;
            this.zoom = lerp(target, 1, eased);
            if (this.zoomOnProgress) this.zoomOnProgress(p, eased);
            if (p >= 1) {
                // 回到完整封面后继续播放窗台上的落雪
                this.zoom = 1;
                this.mode = 'cover';
                const done = this.zoomOnDone;
                this.zoomOnDone = null;
                if (done) done();
            }
        }

        this.draw();
        if (this.mode === 'done') {
            this.stop();
            return;
        }
        this.raf = requestAnimationFrame(this._frame);
    };

    draw() {
        const ctx = this.ctx;
        const { halfW } = this;
        // 画布坐标已经是物理像素（canvas.width/height 里含 dpr），这里不能再乘一次 dpr
        const w = this.canvas.width;
        const h = this.canvas.height;

        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, w, h);
        ctx.fillStyle = '#05070c';
        ctx.fillRect(0, 0, w, h);

        const baseScale = h / DESIGN_H;
        const cx = w / 2;

        // 设计坐标：x 以中心为 0，y ∈ [0, 900]
        ctx.setTransform(baseScale, 0, 0, baseScale, cx, 0);
        ctx.translate(0, this.zoomCenterY);
        ctx.scale(this.zoom, this.zoom);
        ctx.translate(0, -this.zoomCenterY);

        const t = this.time;
        const zoomed = this.zoom > 1.35;

        this._drawBackdrop(ctx, t, halfW);
        this._drawWindow(ctx, t, halfW);
        this._drawCurtains(ctx, halfW);
        this._drawFrame(ctx, halfW);
        this._drawSill(ctx, t, halfW, zoomed);
        const decorX = Math.max(330, Math.min(halfW - 130, 452));
        this._drawPineSprig(ctx, -decorX, 742, 0.9, t);
        this._drawCandle(ctx, decorX, 742, t);
        this._drawBottle(ctx, t);

        // 暗角与画面下方压暗（固定在屏幕上，不随镜头缩放）
        ctx.setTransform(baseScale, 0, 0, baseScale, cx, 0);
        const vg = ctx.createRadialGradient(0, 470, 190, 0, 470, Math.max(halfW + 260, 760));
        vg.addColorStop(0, 'rgba(0,0,0,0)');
        vg.addColorStop(0.62, 'rgba(0,0,0,0.16)');
        vg.addColorStop(1, 'rgba(0,0,0,0.72)');
        ctx.fillStyle = vg;
        ctx.fillRect(-halfW - 40, -10, this.W + 80, DESIGN_H + 20);

        const topShade = ctx.createLinearGradient(0, 0, 0, 190);
        topShade.addColorStop(0, 'rgba(0,0,0,0.5)');
        topShade.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = topShade;
        ctx.fillRect(-halfW - 40, -10, this.W + 80, 200);

        this._drawForegroundBokeh(ctx, t, halfW);
    }

    _drawBackdrop(ctx, t, halfW) {
        // 室内暗墙
        const wall = ctx.createLinearGradient(0, 0, 0, 900);
        wall.addColorStop(0, '#0b1018');
        wall.addColorStop(0.55, '#10151d');
        wall.addColorStop(1, '#080b10');
        ctx.fillStyle = wall;
        ctx.fillRect(-halfW - 30, -20, this.W + 60, 940);

        // 窗后散出的冷光
        const cold = ctx.createRadialGradient(0, 360, 100, 0, 360, Math.max(760, halfW + 180));
        cold.addColorStop(0, 'rgba(66, 102, 152, 0.22)');
        cold.addColorStop(0.5, 'rgba(32, 56, 92, 0.09)');
        cold.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = cold;
        ctx.fillRect(-halfW - 30, -20, this.W + 60, 940);

        // 两侧墙上的暖色灯影
        const warmL = ctx.createRadialGradient(-halfW - 80, 280, 0, -halfW - 80, 280, 360);
        warmL.addColorStop(0, 'rgba(255, 152, 84, 0.16)');
        warmL.addColorStop(1, 'rgba(255, 152, 84, 0)');
        ctx.fillStyle = warmL;
        ctx.fillRect(-halfW - 360, -40, 700, 700);

        const warmR = ctx.createRadialGradient(halfW + 40, 520, 0, halfW + 40, 520, 330);
        warmR.addColorStop(0, 'rgba(255, 177, 88, 0.11)');
        warmR.addColorStop(1, 'rgba(255, 177, 88, 0)');
        ctx.fillStyle = warmR;
        ctx.fillRect(halfW - 300, 220, 650, 650);
    }

    _drawWindow(ctx, t, halfW) {
        const wx = 500;
        const wy0 = -40;
        const wy1 = 648;

        ctx.save();
        ctx.beginPath();
        ctx.rect(-wx, wy0, wx * 2, wy1 - wy0);
        ctx.clip();

        // 雪夜天空：靠近地平线被白雪映亮
        const sky = ctx.createLinearGradient(0, wy0, 0, 640);
        sky.addColorStop(0, '#050f1f');
        sky.addColorStop(0.28, '#0b1f39');
        sky.addColorStop(0.52, '#173555');
        sky.addColorStop(0.7, '#294a6c');
        sky.addColorStop(0.86, '#42658b');
        sky.addColorStop(1, '#57799d');
        ctx.fillStyle = sky;
        ctx.fillRect(-wx, wy0, wx * 2, wy1 - wy0);

        // 月亮与月晕
        const moonX = 236;
        const moonY = 82;
        const moonGlow = ctx.createRadialGradient(moonX, moonY, 8, moonX, moonY, 210);
        moonGlow.addColorStop(0, 'rgba(226, 238, 255, 0.34)');
        moonGlow.addColorStop(0.36, 'rgba(160, 190, 230, 0.15)');
        moonGlow.addColorStop(1, 'rgba(100, 140, 200, 0)');
        ctx.fillStyle = moonGlow;
        ctx.fillRect(moonX - 230, moonY - 230, 460, 460);

        ctx.fillStyle = 'rgba(224, 236, 252, 0.86)';
        ctx.beginPath();
        ctx.arc(moonX, moonY, 29, 0, TAU);
        ctx.fill();
        const moonShade = ctx.createRadialGradient(moonX - 12, moonY - 12, 2, moonX, moonY, 32);
        moonShade.addColorStop(0, 'rgba(255,255,255,0.55)');
        moonShade.addColorStop(0.65, 'rgba(210,228,252,0.12)');
        moonShade.addColorStop(1, 'rgba(120,152,205,0.22)');
        ctx.fillStyle = moonShade;
        ctx.beginPath();
        ctx.arc(moonX, moonY, 29, 0, TAU);
        ctx.fill();

        // 薄云
        const cloud = ctx.createLinearGradient(-wx, 0, wx, 0);
        cloud.addColorStop(0, 'rgba(150, 180, 220, 0)');
        cloud.addColorStop(0.35, 'rgba(100, 134, 180, 0.16)');
        cloud.addColorStop(0.7, 'rgba(75, 108, 156, 0.08)');
        cloud.addColorStop(1, 'rgba(90, 122, 172, 0)');
        ctx.fillStyle = cloud;
        ctx.beginPath();
        ctx.ellipse(-80, 128, 380, 34, -0.03, 0, TAU);
        ctx.fill();
        ctx.fillStyle = 'rgba(70, 100, 146, 0.1)';
        ctx.beginPath();
        ctx.ellipse(260, 190, 280, 26, 0.02, 0, TAU);
        ctx.fill();

        // 上半部分的星星（越靠近雪地越亮，星星越淡）
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        for (const s of this.stars) {
            if (s.y > 330) continue;
            const a = s.alpha * (0.55 + 0.35 * Math.sin(t * s.speed + s.phase)) * Math.max(0, 1 - s.y / 330);
            ctx.globalAlpha = a;
            ctx.fillStyle = '#e2edff';
            ctx.beginPath();
            ctx.arc(s.x, s.y, s.r, 0, TAU);
            ctx.fill();
        }
        ctx.restore();

        // 远处的雪山：一整片亮白的雪
        const drawHill = (yBase, amp, phase, topCol, botCol, alpha) => {
            ctx.beginPath();
            ctx.moveTo(-wx, 652);
            for (let x = -wx; x <= wx; x += 16) {
                const y = yBase
                    - Math.sin((x + phase) * 0.0042) * amp
                    - Math.sin((x - phase * 0.5) * 0.011) * amp * 0.3;
                ctx.lineTo(x, y);
            }
            ctx.lineTo(wx, 652);
            ctx.closePath();
            const g = ctx.createLinearGradient(0, yBase - amp, 0, 652);
            g.addColorStop(0, topCol);
            g.addColorStop(1, botCol);
            ctx.fillStyle = g;
            ctx.globalAlpha = alpha;
            ctx.fill();
            ctx.globalAlpha = 1;

            // 山脊上的亮边
            ctx.beginPath();
            for (let x = -wx; x <= wx; x += 16) {
                const y = yBase
                    - Math.sin((x + phase) * 0.0042) * amp
                    - Math.sin((x - phase * 0.5) * 0.011) * amp * 0.3;
                if (x === -wx) ctx.moveTo(x, y);
                else ctx.lineTo(x, y);
            }
            ctx.strokeStyle = 'rgba(224, 238, 252, 0.24)';
            ctx.lineWidth = 2.4;
            ctx.stroke();
        };
        drawHill(536, 32, 120, '#7896b8', '#2c4969', 0.96);
        drawHill(578, 24, 410, '#9fbbd7', '#40607f', 0.98);

        // 山坳里的小镇灯火（隔着雪雾，只留一点暖）
        const rnd = mulberry32(770);
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        const townGlow = ctx.createRadialGradient(300, 566, 2, 300, 566, 100);
        townGlow.addColorStop(0, 'rgba(255, 196, 120, 0.22)');
        townGlow.addColorStop(1, 'rgba(255, 196, 120, 0)');
        ctx.fillStyle = townGlow;
        ctx.fillRect(170, 460, 260, 210);
        for (let i = 0; i < 10; i++) {
            ctx.fillStyle = `rgba(255, 206, 138, ${0.36 + rnd() * 0.3})`;
            ctx.beginPath();
            ctx.arc(242 + rnd() * 120, 568 + rnd() * 12, 1.1 + rnd() * 1.2, 0, TAU);
            ctx.fill();
        }
        ctx.restore();

        // 雪压枝头的松树
        for (const p of this.pines) {
            if (Math.abs(p.x) < 138) continue; // 中间留给玻璃瓶
            this._drawSnowPine(ctx, p.x, p.base, p.h, p.w, p.layer);
        }

        // 窗外积雪：厚厚的一层，压到玻璃下沿
        const driftGrad = ctx.createLinearGradient(0, 566, 0, 652);
        driftGrad.addColorStop(0, '#c3d8ea');
        driftGrad.addColorStop(0.45, '#9ebad6');
        driftGrad.addColorStop(1, '#5d7fa2');
        ctx.fillStyle = driftGrad;
        ctx.beginPath();
        ctx.moveTo(-wx, 654);
        ctx.lineTo(-wx, 606);
        ctx.bezierCurveTo(-446, 584, -372, 586, -304, 604);
        ctx.bezierCurveTo(-230, 624, -160, 618, -96, 600);
        ctx.bezierCurveTo(-30, 582, 28, 616, 92, 618);
        ctx.bezierCurveTo(164, 620, 220, 580, 296, 590);
        ctx.bezierCurveTo(366, 600, 432, 592, wx, 612);
        ctx.lineTo(wx, 654);
        ctx.closePath();
        ctx.fill();

        // 雪堆的亮边与阴影
        ctx.strokeStyle = 'rgba(216, 232, 247, 0.5)';
        ctx.lineWidth = 4;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(-wx + 12, 606);
        ctx.bezierCurveTo(-446, 584, -372, 586, -304, 604);
        ctx.bezierCurveTo(-230, 624, -160, 618, -96, 600);
        ctx.bezierCurveTo(-30, 582, 28, 616, 92, 618);
        ctx.bezierCurveTo(164, 620, 220, 580, 296, 590);
        ctx.bezierCurveTo(366, 600, 432, 592, wx - 12, 612);
        ctx.stroke();
        ctx.strokeStyle = 'rgba(38, 68, 104, 0.35)';
        ctx.lineWidth = 7;
        ctx.beginPath();
        ctx.moveTo(-wx + 14, 632);
        ctx.bezierCurveTo(-360, 616, -240, 636, -150, 630);
        ctx.bezierCurveTo(-40, 624, 60, 642, 160, 632);
        ctx.bezierCurveTo(280, 620, 390, 622, wx - 14, 634);
        ctx.stroke();

        // 雪地反光弄亮整个窗口
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        const snowLight = ctx.createLinearGradient(0, 360, 0, 648);
        snowLight.addColorStop(0, 'rgba(140, 180, 230, 0)');
        snowLight.addColorStop(0.65, 'rgba(140, 180, 230, 0.035)');
        snowLight.addColorStop(1, 'rgba(150, 190, 235, 0.07)');
        ctx.fillStyle = snowLight;
        ctx.fillRect(-wx, 340, wx * 2, 310);
        ctx.restore();

        // 窗外飘雪
        for (const s of this.outsideSnow) {
            const y = ((s.y + t * s.speed) % 700) - 20;
            const x = s.x + Math.sin(t * 0.45 + s.phase) * s.drift + Math.sin(t * 0.13 + s.phase * 2) * 5;
            ctx.globalAlpha = Math.min(1, s.alpha * 1.05);
            const size = s.r * (3.1 + s.z * 3.0);
            if (s.r > 2.6) {
                ctx.drawImage(this.sprites.snow, x - size / 2, y - size / 2, size, size);
            } else {
                ctx.fillStyle = 'rgba(246, 250, 255, 0.96)';
                ctx.beginPath();
                ctx.arc(x, y, s.r, 0, TAU);
                ctx.fill();
            }
        }
        ctx.globalAlpha = 1;

        // 玻璃上的冰花与反光
        const frostL = ctx.createRadialGradient(-wx, 650, 20, -wx, 650, 280);
        frostL.addColorStop(0, 'rgba(200, 222, 246, 0.22)');
        frostL.addColorStop(1, 'rgba(196, 220, 250, 0)');
        ctx.fillStyle = frostL;
        ctx.fillRect(-wx, 350, 360, 310);
        const frostR = ctx.createRadialGradient(wx, 650, 20, wx, 650, 290);
        frostR.addColorStop(0, 'rgba(200, 222, 246, 0.2)');
        frostR.addColorStop(1, 'rgba(196, 220, 250, 0)');
        ctx.fillStyle = frostR;
        ctx.fillRect(wx - 360, 350, 360, 310);

        ctx.globalCompositeOperation = 'lighter';
        const glassSheen = ctx.createLinearGradient(-wx, 0, wx, 0);
        glassSheen.addColorStop(0, 'rgba(190, 215, 255, 0.05)');
        glassSheen.addColorStop(0.2, 'rgba(214, 232, 252, 0.12)');
        glassSheen.addColorStop(0.3, 'rgba(255,255,255,0.04)');
        glassSheen.addColorStop(0.68, 'rgba(255,255,255,0)');
        glassSheen.addColorStop(0.86, 'rgba(190, 214, 246, 0.06)');
        glassSheen.addColorStop(1, 'rgba(190, 215, 255, 0)');
        ctx.fillStyle = glassSheen;
        ctx.beginPath();
        ctx.moveTo(-430, wy0);
        ctx.lineTo(-250, wy0);
        ctx.lineTo(-120, 650);
        ctx.lineTo(-330, 650);
        ctx.closePath();
        ctx.fill();
        ctx.beginPath();
        ctx.moveTo(250, wy0);
        ctx.lineTo(330, wy0);
        ctx.lineTo(438, 650);
        ctx.lineTo(352, 650);
        ctx.closePath();
        ctx.fillStyle = 'rgba(190, 214, 246, 0.045)';
        ctx.fill();
        ctx.globalCompositeOperation = 'source-over';

        ctx.restore();
    }

    /** 雪压枝头的松树：深色树身上盖一层厚厚的白雪。 */
    _drawSnowPine(ctx, x, baseY, h, w, layer) {
        const tiers = 4;
        const dark = layer === 1 ? 'rgba(18, 42, 68, 0.94)' : 'rgba(38, 68, 100, 0.78)';
        const snowTop = layer === 1 ? 'rgba(186, 208, 232, 0.9)' : 'rgba(136, 166, 196, 0.72)';
        const snowShade = layer === 1 ? 'rgba(104, 136, 174, 0.8)' : 'rgba(92, 124, 160, 0.62)';

        // 树干
        ctx.fillStyle = layer === 1 ? '#1d344c' : '#315574';
        ctx.fillRect(x - Math.max(1.4, w * 0.04), baseY - h * 0.12, Math.max(2.8, w * 0.08), h * 0.12);

        for (let i = 0; i < tiers; i++) {
            const y0 = baseY - h + (i / tiers) * h * 0.72;
            const tierW = w * (0.38 + (i / tiers) * 0.72);
            const nextY = baseY - h + ((i + 1) / tiers) * h * 0.72 + h * 0.08;

            // 深色树身（露出在雪下面）
            ctx.fillStyle = dark;
            ctx.beginPath();
            ctx.moveTo(x, y0 + h * 0.05);
            ctx.lineTo(x - tierW * 0.48, nextY);
            ctx.lineTo(x + tierW * 0.48, nextY);
            ctx.closePath();
            ctx.fill();

            // 盖在上面的厚雪
            const capBase = y0 + (nextY - y0) * 0.8;
            ctx.fillStyle = snowTop;
            ctx.beginPath();
            ctx.moveTo(x, y0);
            ctx.lineTo(x - tierW * 0.42, capBase);
            ctx.quadraticCurveTo(x - tierW * 0.27, capBase + h * 0.045, x - tierW * 0.13, capBase - h * 0.012);
            ctx.quadraticCurveTo(x, capBase + h * 0.04, x + tierW * 0.13, capBase - h * 0.012);
            ctx.quadraticCurveTo(x + tierW * 0.27, capBase + h * 0.045, x + tierW * 0.42, capBase);
            ctx.closePath();
            ctx.fill();

            // 雪檐下的淡蓝阴影
            ctx.strokeStyle = snowShade;
            ctx.lineWidth = Math.max(1.2, h * 0.012);
            ctx.lineCap = 'round';
            ctx.beginPath();
            ctx.moveTo(x - tierW * 0.36, capBase + h * 0.006);
            ctx.quadraticCurveTo(x - tierW * 0.18, capBase + h * 0.03, x, capBase + h * 0.012);
            ctx.quadraticCurveTo(x + tierW * 0.18, capBase + h * 0.03, x + tierW * 0.36, capBase + h * 0.006);
            ctx.stroke();
        }

        // 树脚被雪埋住
        ctx.fillStyle = snowTop;
        ctx.beginPath();
        ctx.ellipse(x, baseY + 1, w * 0.42, h * 0.035, 0, 0, TAU);
        ctx.fill();
    }

    _drawCurtains(ctx, halfW) {
        // 只在较宽屏幕两侧出现；窄屏也可留下一点布边
        for (const side of [-1, 1]) {
            const inner = side * 518;
            const outer = side * (halfW + 40);
            const w = Math.abs(outer - inner);
            if (w < 38) continue;

            ctx.save();
            ctx.beginPath();
            ctx.moveTo(inner, -20);
            const steps = 7;
            for (let i = 1; i <= steps; i++) {
                const yy = -20 + (i / steps) * 700;
                const wave = Math.sin(i * 1.6 + side) * 10;
                ctx.lineTo(inner + side * (12 + wave), yy);
            }
            ctx.lineTo(outer, 680);
            ctx.lineTo(outer, -20);
            ctx.closePath();
            ctx.clip();

            // 帘布底色：深墨绿丝绒
            const cloth = ctx.createLinearGradient(inner, 0, outer, 0);
            cloth.addColorStop(0, '#16232a');
            cloth.addColorStop(0.35, '#0e181d');
            cloth.addColorStop(0.75, '#0a1216');
            cloth.addColorStop(1, '#070c10');
            ctx.fillStyle = cloth;
            ctx.fillRect(Math.min(inner, outer) - 40, -30, w + 80, 760);

            // 竖向褶皱
            const folds = Math.max(3, Math.round(w / 42));
            for (let i = 0; i <= folds; i++) {
                const px = inner + side * (i / folds) * w;
                const grad = ctx.createLinearGradient(px - 24, 0, px + 24, 0);
                grad.addColorStop(0, 'rgba(0,0,0,0)');
                grad.addColorStop(0.45, 'rgba(0,0,0,0.3)');
                grad.addColorStop(0.6, 'rgba(126, 160, 166, 0.08)');
                grad.addColorStop(1, 'rgba(0,0,0,0)');
                ctx.fillStyle = grad;
                ctx.fillRect(px - 24, -20, 48, 720);
            }

            // 靠窗一侧的暖色边光
            const edge = ctx.createLinearGradient(inner, 0, inner + side * 80, 0);
            edge.addColorStop(0, 'rgba(255, 196, 132, 0.13)');
            edge.addColorStop(1, 'rgba(255, 196, 132, 0)');
            ctx.fillStyle = edge;
            ctx.fillRect(Math.min(inner, inner + side * 80), -20, 80, 720);
            ctx.restore();
        }
    }

    _drawFrame(ctx, halfW) {
        const wx = 500;
        const wy1 = 648;
        const wood = (x0, y0, x1, y1) => {
            const g = ctx.createLinearGradient(x0, y0, x1, y1);
            g.addColorStop(0, '#2b1d16');
            g.addColorStop(0.45, '#1b1210');
            g.addColorStop(1, '#0d0908');
            return g;
        };

        // 内侧阴影（玻璃投在框上的暗边）
        const innerShadow = ctx.createLinearGradient(0, 0, 0, 150);
        innerShadow.addColorStop(0, 'rgba(0,0,0,0.75)');
        innerShadow.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = innerShadow;
        ctx.fillRect(-wx, -40, wx * 2, 70);

        // 左右立柱
        ctx.fillStyle = wood(-wx - 30, 0, -wx, 0);
        ctx.fillRect(-wx - 30, -40, 30, wy1 + 40);
        ctx.fillStyle = wood(wx, 0, wx + 30, 0);
        ctx.fillRect(wx, -40, 30, wy1 + 40);

        // 横梁
        ctx.fillStyle = wood(0, 118, 0, 148);
        ctx.fillRect(-wx, 118, wx * 2, 30);
        // 竖梃
        ctx.fillStyle = wood(-185, 0, -165, 0);
        ctx.fillRect(-186, -40, 21, wy1 + 40);
        ctx.fillStyle = wood(165, 0, 185, 0);
        ctx.fillRect(165, -40, 21, wy1 + 40);
        // 底部横档
        ctx.fillStyle = wood(0, 632, 0, 660);
        ctx.fillRect(-wx - 30, 632, wx * 2 + 60, 28);

        // 框上的细高光
        ctx.strokeStyle = 'rgba(255, 210, 150, 0.15)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(-wx + 2, 0);
        ctx.lineTo(-wx + 2, 630);
        ctx.moveTo(wx - 2, 0);
        ctx.lineTo(wx - 2, 630);
        ctx.moveTo(-wx, 120);
        ctx.lineTo(wx, 120);
        ctx.moveTo(-164, -30);
        ctx.lineTo(-164, 630);
        ctx.moveTo(164, -30);
        ctx.lineTo(164, 630);
        ctx.stroke();

        // 木纹
        ctx.strokeStyle = 'rgba(0,0,0,0.26)';
        ctx.lineWidth = 1;
        for (const x of [-488, -478, 474, 486]) {
            ctx.beginPath();
            ctx.moveTo(x, 0);
            ctx.bezierCurveTo(x + 3, 180, x - 3, 390, x + 2, 628);
            ctx.stroke();
        }
        for (const x of [-176, 176]) {
            ctx.beginPath();
            ctx.moveTo(x, 0);
            ctx.bezierCurveTo(x + 2, 210, x - 2, 420, x, 628);
            ctx.stroke();
        }
    }

    _drawSill(ctx, t, halfW, zoomed) {
        const backY = 654;
        const frontY = 760;
        const far = halfW + 70;

        // 窗外透进来的冷光落在台面上
        const top = ctx.createLinearGradient(0, backY, 0, frontY);
        top.addColorStop(0, '#2b3a4b');
        top.addColorStop(0.12, '#352a24');
        top.addColorStop(0.55, '#2a1b14');
        top.addColorStop(1, '#170e0b');
        ctx.fillStyle = top;
        ctx.beginPath();
        ctx.moveTo(-halfW - 30, backY);
        ctx.lineTo(halfW + 30, backY);
        ctx.lineTo(far, frontY);
        ctx.lineTo(-far, frontY);
        ctx.closePath();
        ctx.fill();

        // 木纹
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(-halfW - 30, backY);
        ctx.lineTo(halfW + 30, backY);
        ctx.lineTo(far, frontY);
        ctx.lineTo(-far, frontY);
        ctx.closePath();
        ctx.clip();
        const rnd = mulberry32(3344);
        for (let i = 0; i < 10; i++) {
            const yy = backY + 10 + i * 10 + rnd() * 5;
            ctx.strokeStyle = `rgba(0,0,0,${0.12 + rnd() * 0.1})`;
            ctx.lineWidth = 1 + rnd();
            ctx.beginPath();
            ctx.moveTo(-halfW - 40, yy);
            ctx.bezierCurveTo(-halfW * 0.4, yy + 4, halfW * 0.3, yy - 4, halfW + 40, yy + 2);
            ctx.stroke();
        }
        ctx.restore();

        // 瓶子在台面上的暖光池
        const pool = ctx.createRadialGradient(0, 720, 10, 0, 720, 330);
        pool.addColorStop(0, 'rgba(255, 187, 98, 0.3)');
        pool.addColorStop(0.32, 'rgba(255, 164, 76, 0.13)');
        pool.addColorStop(0.68, 'rgba(255, 140, 60, 0.04)');
        pool.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        ctx.fillStyle = pool;
        ctx.fillRect(-350, 610, 700, 220);
        ctx.restore();

        // 台面前沿高光
        ctx.fillStyle = 'rgba(255, 198, 130, 0.17)';
        ctx.fillRect(-far, frontY - 3, far * 2, 2.5);
        ctx.fillStyle = 'rgba(0,0,0,0.38)';
        ctx.fillRect(-far, frontY, far * 2, 8);

        // 台面正面
        const face = ctx.createLinearGradient(0, frontY, 0, 900);
        face.addColorStop(0, '#1a100c');
        face.addColorStop(0.4, '#120b09');
        face.addColorStop(1, '#070505');
        ctx.fillStyle = face;
        ctx.fillRect(-far, frontY + 6, far * 2, 160);

        // 正面嵌板线条
        ctx.strokeStyle = 'rgba(255, 205, 150, 0.06)';
        ctx.lineWidth = 2;
        ctx.strokeRect(-halfW * 0.62, frontY + 38, halfW * 1.24, 96);
        ctx.strokeStyle = 'rgba(0,0,0,0.45)';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(-far, frontY + 28);
        ctx.lineTo(far, frontY + 28);
        ctx.stroke();

        // 瓶底的阴影
        ctx.save();
        ctx.fillStyle = 'rgba(0,0,0,0.5)';
        ctx.beginPath();
        ctx.ellipse(0, 735, 196, 27, 0, 0, TAU);
        ctx.fill();
        ctx.restore();
    }

    _drawPineSprig(ctx, x, y, scale, t) {
        ctx.save();
        ctx.translate(x, y);
        ctx.scale(scale, scale);
        ctx.rotate(-0.08);

        // 松枝
        const branches = [
            { dx: -86, dy: -18, bend: -26 },
            { dx: -28, dy: -44, bend: -12 },
            { dx: 18, dy: -70, bend: 8 },
        ];
        for (const b of branches) {
            ctx.strokeStyle = '#2d2a1b';
            ctx.lineWidth = 3.2;
            ctx.lineCap = 'round';
            ctx.beginPath();
            ctx.moveTo(0, 12);
            ctx.quadraticCurveTo(b.dx * 0.55, b.dy * 0.3 + b.bend, b.dx, b.dy);
            ctx.stroke();

            const n = 20;
            for (let i = 0; i < n; i++) {
                const u = i / (n - 1);
                const px = (1 - u) * (1 - u) * 0 + 2 * (1 - u) * u * (b.dx * 0.55) + u * u * b.dx;
                const py = 12 + 2 * (1 - u) * u * (b.dy * 0.3 + b.bend - 12) + u * u * (b.dy - 12) + (1 - u) * 0;
                const side = i % 2 === 0 ? 1 : -1;
                const len = 16 + Math.sin(u * 3.14) * 12;
                const ang = Math.atan2(b.dy - 12, b.dx) + side * (0.88 + Math.sin(i) * 0.12);
                ctx.strokeStyle = i % 3 === 0 ? '#2f5a4a' : '#1d4035';
                ctx.lineWidth = 2.2;
                ctx.beginPath();
                ctx.moveTo(px, py);
                ctx.lineTo(px + Math.cos(ang) * len, py + Math.sin(ang) * len);
                ctx.stroke();
            }
        }
        // 红果与金珠
        const berries = [
            [-62, -26, 7.5],
            [-36, -38, 6.5],
            [8, -58, 7.2],
            [-88, -8, 5.5],
        ];
        for (const [bx, by, br] of berries) {
            const g = ctx.createRadialGradient(bx - br * 0.3, by - br * 0.35, 0.5, bx, by, br);
            g.addColorStop(0, '#ffb59a');
            g.addColorStop(0.3, '#d94d3c');
            g.addColorStop(1, '#651711');
            ctx.fillStyle = g;
            ctx.beginPath();
            ctx.arc(bx, by, br, 0, TAU);
            ctx.fill();
        }
        for (const [gx, gy] of [[-112, 2], [-42, -8], [32, -44]]) {
            ctx.save();
            ctx.globalCompositeOperation = 'lighter';
            ctx.globalAlpha = 0.85;
            ctx.drawImage(this.sprites.gold, gx - 14, gy - 14, 28, 28);
            ctx.restore();
        }
        ctx.restore();
    }

    _drawCandle(ctx, x, y, t) {
        ctx.save();
        ctx.translate(x, y);

        const flicker = 0.86 + 0.14 * Math.sin(t * 8.3) * Math.sin(t * 2.1 + 0.7);
        // 暖光晕
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        const halo = ctx.createRadialGradient(0, -66, 2, 0, -66, 90);
        halo.addColorStop(0, `rgba(255, 198, 112, ${0.26 * flicker})`);
        halo.addColorStop(0.4, `rgba(255, 152, 66, ${0.1 * flicker})`);
        halo.addColorStop(1, 'rgba(255, 130, 40, 0)');
        ctx.fillStyle = halo;
        ctx.fillRect(-100, -170, 200, 200);
        ctx.restore();

        // 玻璃烛杯
        const cup = ctx.createLinearGradient(-21, 0, 21, 0);
        cup.addColorStop(0, 'rgba(255, 196, 128, 0.28)');
        cup.addColorStop(0.2, 'rgba(255, 225, 180, 0.2)');
        cup.addColorStop(0.55, 'rgba(255, 170, 92, 0.18)');
        cup.addColorStop(1, 'rgba(80, 42, 24, 0.34)');
        ctx.fillStyle = cup;
        roundRectPath(ctx, -19, -46, 38, 52, 8);
        ctx.fill();
        // 蜡烛
        const wax = ctx.createLinearGradient(0, -44, 0, -8);
        wax.addColorStop(0, '#ffe8ba');
        wax.addColorStop(0.25, '#f3c57c');
        wax.addColorStop(1, '#a86834');
        ctx.fillStyle = wax;
        roundRectPath(ctx, -13, -38, 26, 38, 5);
        ctx.fill();
        // 烛芯与火焰
        ctx.strokeStyle = '#2a170d';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(0, -38);
        ctx.lineTo(0, -48);
        ctx.stroke();
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        const flame = ctx.createRadialGradient(0, -59, 1, 0, -59, 17);
        flame.addColorStop(0, 'rgba(255,255,245,1)');
        flame.addColorStop(0.25, 'rgba(255,225,140,0.95)');
        flame.addColorStop(0.6, 'rgba(255,146,54,0.42)');
        flame.addColorStop(1, 'rgba(255,120,30,0)');
        ctx.fillStyle = flame;
        ctx.beginPath();
        ctx.ellipse(0, -59, 10 * flicker, 16 * flicker, 0, 0, TAU);
        ctx.fill();
        ctx.restore();
        // 杯口高光
        ctx.strokeStyle = 'rgba(255, 235, 205, 0.38)';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.ellipse(0, -45, 19, 4.5, 0, 0, TAU);
        ctx.stroke();
        ctx.strokeStyle = 'rgba(255, 240, 220, 0.3)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(-13, -34);
        ctx.lineTo(-13, -2);
        ctx.stroke();
        ctx.restore();
    }

    _drawBottle(ctx, t) {
        // 瓶外光晕
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        const glow = ctx.createRadialGradient(0, 520, 30, 0, 520, 310);
        glow.addColorStop(0, 'rgba(255, 184, 96, 0.18)');
        glow.addColorStop(0.42, 'rgba(255, 157, 72, 0.075)');
        glow.addColorStop(1, 'rgba(255, 130, 50, 0)');
        ctx.fillStyle = glow;
        ctx.fillRect(-330, 200, 660, 650);
        ctx.restore();

        // 木质底座
        this._drawBottleBase(ctx);

        // 瓶内
        ctx.save();
        interiorPath(ctx);
        ctx.clip();
        this._drawBottleInterior(ctx, t);
        ctx.restore();

        // 玻璃罩外层反光
        this._drawGlass(ctx, t);

        // 顶部玻璃球钮
        this._drawStopper(ctx);
    }

    _drawBottleBase(ctx) {
        const yTop = 704;
        const yBot = 736;
        const rx = 154;

        // 底座侧面
        const side = ctx.createLinearGradient(0, yTop, 0, yBot + 18);
        side.addColorStop(0, '#4a2d1c');
        side.addColorStop(0.35, '#2d1a11');
        side.addColorStop(0.8, '#1a0f0b');
        side.addColorStop(1, '#0b0605');
        ctx.fillStyle = side;
        ctx.beginPath();
        ctx.ellipse(0, yTop, rx, 22, 0, 0, Math.PI);
        ctx.lineTo(-rx, yBot);
        ctx.ellipse(0, yBot, rx, 22, 0, Math.PI, 0, true);
        ctx.closePath();
        ctx.fill();

        // 底座顶面
        const top = ctx.createLinearGradient(-rx, 0, rx, 0);
        top.addColorStop(0, '#3d2418');
        top.addColorStop(0.32, '#6e452c');
        top.addColorStop(0.5, '#855737');
        top.addColorStop(0.68, '#5e3b26');
        top.addColorStop(1, '#2d1a12');
        ctx.fillStyle = top;
        ctx.beginPath();
        ctx.ellipse(0, yTop, rx, 22, 0, 0, TAU);
        ctx.fill();

        // 高光边
        ctx.strokeStyle = 'rgba(255, 211, 150, 0.32)';
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.ellipse(0, yTop, rx - 2, 20.5, 0, Math.PI * 0.04, Math.PI * 0.96);
        ctx.stroke();
        ctx.strokeStyle = 'rgba(40, 20, 12, 0.9)';
        ctx.lineWidth = 5;
        ctx.beginPath();
        ctx.ellipse(0, yTop + 3, rx - 6, 18, 0, Math.PI * 0.1, Math.PI * 0.9);
        ctx.stroke();

        // 底座前沿的暖色反光
        ctx.strokeStyle = 'rgba(255, 184, 96, 0.2)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.ellipse(0, yBot, rx - 2, 21, 0, Math.PI * 0.1, Math.PI * 0.9);
        ctx.stroke();
    }

    _drawBottleInterior(ctx, t) {
        // 瓶内夜空
        const sky = ctx.createRadialGradient(0, 505, 20, 0, 520, 245);
        sky.addColorStop(0, '#182036');
        sky.addColorStop(0.45, '#0b1020');
        sky.addColorStop(0.82, '#05070f');
        sky.addColorStop(1, '#03040a');
        ctx.fillStyle = sky;
        ctx.fillRect(-160, 300, 320, 420);

        // 星云
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        const neb1 = ctx.createRadialGradient(-58, 480, 0, -58, 480, 120);
        neb1.addColorStop(0, 'rgba(52, 82, 142, 0.2)');
        neb1.addColorStop(1, 'rgba(52, 82, 142, 0)');
        ctx.fillStyle = neb1;
        ctx.fillRect(-180, 350, 250, 260);
        const neb2 = ctx.createRadialGradient(64, 570, 0, 64, 570, 110);
        neb2.addColorStop(0, 'rgba(128, 78, 40, 0.13)');
        neb2.addColorStop(1, 'rgba(128, 78, 40, 0)');
        ctx.fillStyle = neb2;
        ctx.fillRect(-50, 450, 230, 250);
        ctx.restore();

        // 瓶内小星
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        for (const s of this.insideStars) {
            ctx.globalAlpha = s.alpha * (0.55 + 0.45 * Math.sin(t * s.speed + s.phase));
            ctx.fillStyle = '#dfeaff';
            ctx.beginPath();
            ctx.arc(s.x, s.y, s.r, 0, TAU);
            ctx.fill();
        }
        ctx.restore();

        // 底部的雪坡
        // 瓶内不下雪，也不做雪地：只留树底的一圈暖光
        // 树底的一圈暖光
        const floorGlow = ctx.createRadialGradient(0, 686, 2, 0, 686, 92);
        floorGlow.addColorStop(0, 'rgba(255, 190, 108, 0.3)');
        floorGlow.addColorStop(1, 'rgba(255, 170, 80, 0)');
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        ctx.fillStyle = floorGlow;
        ctx.beginPath();
        ctx.ellipse(0, 690, 110, 26, 0, 0, TAU);
        ctx.fill();
        ctx.restore();

        // 金色粒子树
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        // 整棵树的柔光
        const treeGlow = ctx.createRadialGradient(0, 545, 24, 0, 545, 165);
        treeGlow.addColorStop(0, 'rgba(255, 186, 98, 0.22)');
        treeGlow.addColorStop(0.55, 'rgba(255, 160, 72, 0.08)');
        treeGlow.addColorStop(1, 'rgba(255, 140, 50, 0)');
        ctx.fillStyle = treeGlow;
        ctx.fillRect(-180, 360, 360, 370);

        for (const p of this.miniTree) {
            const tw = 0.72 + 0.28 * Math.sin(t * p.speed + p.phase);
            const sz = p.size * (p.kind === 'amber' ? 4.6 : 5.4) * (0.9 + 0.12 * tw);
            ctx.globalAlpha = p.alpha * tw;
            const spr = this.sprites[p.kind];
            ctx.drawImage(spr, p.x - sz / 2, p.y - sz / 2, sz, sz);
        }
        ctx.globalAlpha = 1;

        // 树顶星
        const starPulse = 0.86 + 0.14 * Math.sin(t * 2.1);
        const ss = 118 * starPulse;
        ctx.globalAlpha = 0.95;
        ctx.drawImage(this.sprites.spark, -ss / 2, 370 - ss / 2, ss, ss);
        const smallSpark = 46;
        ctx.globalAlpha = 0.7;
        ctx.drawImage(this.sprites.cream, -smallSpark / 2, 370 - smallSpark / 2, smallSpark, smallSpark);
        ctx.globalAlpha = 1;
        ctx.restore();

        // 瓶内靠近玻璃的暗角
        const vig = ctx.createRadialGradient(0, 525, 80, 0, 525, 205);
        vig.addColorStop(0, 'rgba(0,0,0,0)');
        vig.addColorStop(0.75, 'rgba(0,0,0,0.12)');
        vig.addColorStop(1, 'rgba(0,0,0,0.55)');
        ctx.fillStyle = vig;
        ctx.fillRect(-150, 320, 300, 400);
    }

    _drawGlass(ctx, t) {
        // 玻璃整体：很淡的冷色 + 左侧厚边高光
        ctx.save();
        jarPath(ctx);
        ctx.clip();

        const glass = ctx.createLinearGradient(-145, 0, 145, 0);
        glass.addColorStop(0, 'rgba(186, 216, 255, 0.16)');
        glass.addColorStop(0.1, 'rgba(186, 216, 255, 0.05)');
        glass.addColorStop(0.32, 'rgba(255, 255, 255, 0.012)');
        glass.addColorStop(0.72, 'rgba(255, 255, 255, 0)');
        glass.addColorStop(0.93, 'rgba(186, 216, 255, 0.06)');
        glass.addColorStop(1, 'rgba(186, 216, 255, 0.13)');
        ctx.fillStyle = glass;
        ctx.fillRect(-160, 300, 320, 420);

        // 左侧长条反射
        ctx.globalCompositeOperation = 'lighter';
        const sheen = ctx.createLinearGradient(-138, 0, -70, 0);
        sheen.addColorStop(0, 'rgba(230, 242, 255, 0.34)');
        sheen.addColorStop(1, 'rgba(230, 242, 255, 0)');
        ctx.strokeStyle = sheen;
        ctx.lineWidth = 9;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(-118, 629);
        ctx.bezierCurveTo(-134, 592, -136, 549, -130, 516);
        ctx.stroke();

        ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.moveTo(-122, 620);
        ctx.bezierCurveTo(-134, 586, -136, 554, -132, 526);
        ctx.stroke();

        // 肩部的小高光
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.28)';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(-104, 429);
        ctx.bezierCurveTo(-92, 405, -74, 386, -54, 374);
        ctx.stroke();

        // 右侧细高光
        ctx.strokeStyle = 'rgba(220, 236, 255, 0.22)';
        ctx.lineWidth = 3.5;
        ctx.beginPath();
        ctx.moveTo(131, 588);
        ctx.bezierCurveTo(133, 557, 130, 532, 123, 511);
        ctx.stroke();

        // 玻璃上的窗格斜向反光
        ctx.fillStyle = 'rgba(212, 230, 255, 0.055)';
        ctx.beginPath();
        ctx.moveTo(36, 330);
        ctx.lineTo(92, 330);
        ctx.lineTo(-18, 708);
        ctx.lineTo(-70, 708);
        ctx.closePath();
        ctx.fill();
        ctx.restore();

        // 外轮廓
        ctx.save();
        jarPath(ctx);
        const outline = ctx.createLinearGradient(-120, 330, 120, 700);
        outline.addColorStop(0, 'rgba(224, 238, 255, 0.42)');
        outline.addColorStop(0.45, 'rgba(190, 215, 245, 0.16)');
        outline.addColorStop(1, 'rgba(214, 232, 255, 0.36)');
        ctx.strokeStyle = outline;
        ctx.lineWidth = 2.4;
        ctx.stroke();
        // 内侧的细亮边
        ctx.strokeStyle = 'rgba(255,255,255,0.07)';
        ctx.lineWidth = 7;
        ctx.stroke();
        ctx.restore();
    }

    _drawStopper(ctx) {
        // 瓶颈处的玻璃环
        ctx.save();
        const collar = ctx.createLinearGradient(-42, 0, 42, 0);
        collar.addColorStop(0, 'rgba(196, 222, 255, 0.42)');
        collar.addColorStop(0.3, 'rgba(240, 248, 255, 0.16)');
        collar.addColorStop(0.7, 'rgba(170, 202, 240, 0.1)');
        collar.addColorStop(1, 'rgba(196, 222, 255, 0.32)');
        ctx.fillStyle = collar;
        roundRectPath(ctx, -45, 306, 90, 16, 8);
        ctx.fill();
        ctx.strokeStyle = 'rgba(232, 244, 255, 0.38)';
        ctx.lineWidth = 1.8;
        ctx.stroke();
        // 瓶颈
        const neck = ctx.createLinearGradient(-40, 0, 40, 0);
        neck.addColorStop(0, 'rgba(200, 224, 255, 0.26)');
        neck.addColorStop(0.5, 'rgba(220, 236, 255, 0.05)');
        neck.addColorStop(1, 'rgba(200, 224, 255, 0.2)');
        ctx.fillStyle = neck;
        ctx.fillRect(-39, 318, 78, 40);
        ctx.strokeStyle = 'rgba(220, 236, 255, 0.28)';
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.moveTo(-40, 318);
        ctx.lineTo(-40, 356);
        ctx.moveTo(40, 318);
        ctx.lineTo(40, 356);
        ctx.stroke();

        // 玻璃球钮
        const ball = ctx.createRadialGradient(-8, 278, 2, 0, 288, 24);
        ball.addColorStop(0, 'rgba(255, 255, 255, 0.6)');
        ball.addColorStop(0.3, 'rgba(205, 228, 255, 0.24)');
        ball.addColorStop(0.75, 'rgba(120, 158, 210, 0.13)');
        ball.addColorStop(1, 'rgba(210, 230, 255, 0.34)');
        ctx.fillStyle = ball;
        ctx.beginPath();
        ctx.arc(0, 288, 23, 0, TAU);
        ctx.fill();
        ctx.strokeStyle = 'rgba(232, 244, 255, 0.42)';
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.62)';
        ctx.lineWidth = 3;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.arc(0, 288, 16, Math.PI * 1.06, Math.PI * 1.42);
        ctx.stroke();
        ctx.restore();
    }

    _drawForegroundBokeh(ctx, t, halfW) {
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        for (const b of this.bokeh) {
            if (Math.abs(b.x) > halfW - 80) continue;
            const x = b.x + Math.sin(t * b.speed + b.phase) * 16;
            const y = b.y + Math.cos(t * b.speed * 0.7 + b.phase) * 12;
            const r = b.r * (0.8 + 0.2 * Math.sin(t * b.speed * 0.6 + b.phase));
            const g = ctx.createRadialGradient(x, y, 0, x, y, r);
            if (b.warm) {
                g.addColorStop(0, `rgba(255, 196, 120, ${b.alpha})`);
                g.addColorStop(0.55, `rgba(255, 160, 80, ${b.alpha * 0.4})`);
                g.addColorStop(1, 'rgba(255, 140, 60, 0)');
            } else {
                g.addColorStop(0, `rgba(160, 200, 255, ${b.alpha})`);
                g.addColorStop(1, 'rgba(120, 160, 230, 0)');
            }
            ctx.fillStyle = g;
            ctx.beginPath();
            ctx.arc(x, y, r, 0, TAU);
            ctx.fill();
        }

        // 瓶外飘浮的细小金屑
        for (const gl of this.glints) {
            const x = gl.x + Math.sin(t * gl.speed + gl.phase) * 28;
            const y = gl.y + Math.cos(t * gl.speed * 0.8 + gl.phase) * 20;
            const sz = gl.r * (3.2 + 0.8 * Math.sin(t * 1.4 + gl.phase));
            const pulse = 0.5 + 0.5 * Math.sin(t * gl.speed + gl.phase * 2);
            ctx.globalAlpha = gl.alpha * pulse;
            ctx.drawImage(this.sprites.gold, x - sz / 2, y - sz / 2, sz, sz);
        }
        ctx.restore();
    }
}
