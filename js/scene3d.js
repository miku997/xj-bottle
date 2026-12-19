/**
 * 瓶内世界 · Three.js
 * 金色粒子圣诞树 ⇄ 粒子拼成的自定义文字（默认「圣诞快乐」）
 * 背景：深空、星尘、飘雪、散景光斑；Bloom 让金色发光。
 */
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

const TAU = Math.PI * 2;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const damp = (rate, dt) => 1 - Math.exp(-rate * dt);

const CAMERA = { fov: 42, z: 49 };
const TREE = { height: 28.6, radius: 10.3, tiers: 10 };
const TREE_TOP = TREE.height / 2;
const TREE_BOTTOM = -TREE.height / 2;
// 文字放在画面中线略偏下，把上方留给那颗金色五角星（参考第二张图）
const TEXT_CENTER_Y = 0.25;

const QUALITY = {
    high: { particles: 28000, snow: 0, stars: 1700, bokeh: 0, pixelRatio: 2 },
    medium: { particles: 17000, snow: 0, stars: 1100, bokeh: 0, pixelRatio: 1.5 },
    low: { particles: 12000, snow: 0, stars: 800, bokeh: 0, pixelRatio: 1.2 },
};

export function detectQuality() {
    const forced = new URLSearchParams(location.search).get('quality');
    if (forced && Object.prototype.hasOwnProperty.call(QUALITY, forced)) return forced;
    const coarse = window.matchMedia?.('(pointer: coarse)').matches;
    const cores = navigator.hardwareConcurrency || 4;
    const mem = navigator.deviceMemory || 4;
    if (coarse && (cores <= 4 || mem <= 4)) return 'low';
    if (coarse) return 'medium';
    if (cores <= 4) return 'medium';
    return 'high';
}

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

/* ------------------------------------------------------------------ */
/*  Shaders                                                           */
/* ------------------------------------------------------------------ */

const POINT_VERT = /* glsl */ `
attribute vec3 aColor;
attribute float aSize;
attribute float aPhase;
uniform float uTime;
uniform float uPixelRatio;
uniform float uSizeScale;
uniform float uTextMix;
uniform float uTwinkle;
uniform float uTimeScale;
varying vec3 vColor;
varying float vAlpha;

void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;

    float depthScale = 50.0 / max(6.0, -mv.z);
    float tw = 1.0 - uTwinkle * (0.20 + 0.24 * sin(uTime * 1.65 + aPhase * 6.28318 + position.y * 0.8));
    float baseSize = mix(aSize, min(aSize, 1.45) * 1.15, uTextMix);
    float pulse = 1.0 + (1.0 - uTextMix) * 0.09 * sin(uTime * 2.0 + aPhase * 13.0);
    gl_PointSize = max(1.0, baseSize * uSizeScale * pulse * uPixelRatio * depthScale);

    vec3 col = aColor;
    vec3 textCol = mix(aColor, vec3(1.0, 0.92, 0.76), 0.52) * 1.22;
    col = mix(col, textCol, uTextMix);

    vColor = col * mix(0.9, 1.28, uTextMix);
    vAlpha = mix(1.0, tw, uTimeScale);
}
`;

const POINT_FRAG = /* glsl */ `
varying vec3 vColor;
varying float vAlpha;

void main() {
    vec2 p = gl_PointCoord - 0.5;
    float d = length(p);
    if (d > 0.5) discard;

    float core = exp(-d * d * 34.0);
    float halo = pow(1.0 - d * 2.0, 2.1);
    float intensity = (core * 1.05 + halo * 0.36) * vAlpha;
    gl_FragColor = vec4(vColor * intensity, 1.0);
}
`;

/* ------------------------------------------------------------------ */
/*  Textures                                                          */
/* ------------------------------------------------------------------ */

function makeRadialTexture(stops, size = 128) {
    const c = document.createElement('canvas');
    c.width = c.height = size;
    const x = c.getContext('2d');
    const g = x.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    for (const [p, col] of stops) g.addColorStop(p, col);
    x.fillStyle = g;
    x.fillRect(0, 0, size, size);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
}

/* ------------------------------------------------------------------ */
/*  Palette                                                           */
/* ------------------------------------------------------------------ */

function linearColor(hex) {
    const c = new THREE.Color(hex);
    return [c.r, c.g, c.b];
}

const PALETTE = {
    gold: { c: linearColor(0xffbd4d), w: 0.28 },
    light: { c: linearColor(0xffdc92), w: 0.24 },
    amber: { c: linearColor(0xff922b), w: 0.18 },
    deep: { c: linearColor(0xc96b1d), w: 0.11 },
    cream: { c: linearColor(0xfff2d2), w: 0.15 },
    ice: { c: linearColor(0xe8f1ff), w: 0.04 },
};
const PALETTE_KEYS = Object.keys(PALETTE);

function pickColor(rnd, options) {
    // options：可选的调色板键列表，等概率取一个
    const key = options[Math.floor(rnd() * options.length)];
    return PALETTE[key].c;
}

function makeStarTexture() {
    const size = 256;
    const c = document.createElement('canvas');
    c.width = c.height = size;
    const x = c.getContext('2d');
    const h = size / 2;

    // 很淡的外晕
    const glow = x.createRadialGradient(h, h, 20, h, h, h);
    glow.addColorStop(0, 'rgba(255, 214, 120, 0.45)');
    glow.addColorStop(0.42, 'rgba(255, 176, 66, 0.14)');
    glow.addColorStop(0.8, 'rgba(255, 150, 40, 0.025)');
    glow.addColorStop(1, 'rgba(255, 150, 40, 0)');
    x.fillStyle = glow;
    x.fillRect(0, 0, size, size);

    // 明黄色的五角星
    x.beginPath();
    for (let i = 0; i < 10; i++) {
        const a = (i * Math.PI) / 5 - Math.PI / 2;
        const rr = i % 2 === 0 ? 84 : 35;
        const px = h + Math.cos(a) * rr;
        const py = h + Math.sin(a) * rr;
        if (i === 0) x.moveTo(px, py);
        else x.lineTo(px, py);
    }
    x.closePath();
    const starGrad = x.createRadialGradient(h - 14, h - 16, 4, h, h, 86);
    starGrad.addColorStop(0, 'rgba(255, 252, 222, 1)');
    starGrad.addColorStop(0.42, 'rgba(255, 226, 110, 1)');
    starGrad.addColorStop(0.9, 'rgba(255, 184, 52, 1)');
    starGrad.addColorStop(1, 'rgba(245, 154, 30, 1)');
    x.fillStyle = starGrad;
    x.fill();
    x.strokeStyle = 'rgba(255, 246, 200, 0.72)';
    x.lineWidth = 2.2;
    x.stroke();

    const core = x.createRadialGradient(h, h, 0, h, h, 28);
    core.addColorStop(0, 'rgba(255, 255, 240, 0.75)');
    core.addColorStop(1, 'rgba(255, 240, 180, 0)');
    x.fillStyle = core;
    x.beginPath();
    x.arc(h, h, 28, 0, Math.PI * 2);
    x.fill();

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
}

/* ------------------------------------------------------------------ */
/*  Particle tree geometry                                            */
/* ------------------------------------------------------------------ */

function buildTreeTargets(count) {
    const rnd = mulberry32(20251225);
    const tree = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);
    const sizes = new Float32Array(count);
    const phases = new Float32Array(count);
    const H = TREE.height;
    const R = TREE.radius;
    const tiers = TREE.tiers;

    // 树顶的五角星也由粒子组成：变名字时这些粒子会跟着一起散开、汇入文字
    const starCount = Math.round(count * 0.032);
    const starCenterY = TREE_TOP + 1.1;
    const starOuter = 2.15;
    const starInner = 0.92;
    const starVerts = [];
    for (let k = 0; k < 10; k++) {
        const ang = -Math.PI / 2 + (k * Math.PI) / 5;
        const rad = k % 2 === 0 ? starOuter : starInner;
        starVerts.push([Math.cos(ang) * rad, Math.sin(ang) * rad]);
    }

    for (let i = 0; i < count; i++) {
        const i3 = i * 3;
        let x, y, z, size, pal;

        if (i < starCount) {
            // 在五角星的十个三角形里均匀取点
            const tri = Math.floor(rnd() * 10);
            const v1 = starVerts[tri];
            const v2 = starVerts[(tri + 1) % 10];
            const r1 = Math.sqrt(rnd());
            const r2 = rnd();
            const b1 = 1 - r1;
            const b2 = r1 * (1 - r2);
            const b3 = r1 * r2;
            x = v1[0] * b2 + v2[0] * b3 + (rnd() - 0.5) * 0.045;
            y = starCenterY + v1[1] * b2 + v2[1] * b3 + (rnd() - 0.5) * 0.045;
            z = 0.22 + (rnd() - 0.5) * 0.3;
            size = 0.86 + rnd() * 0.82;
            if (rnd() < 0.09) size += 0.75;
            pal = ['cream', 'light', 'cream', 'gold', 'light', 'ice'];
        } else {
            const roll = rnd();

            if (roll < 0.56) {
                // 一层层下垂的枝条
                const k = Math.floor(Math.pow(rnd(), 0.72) * tiers);
                const h = (k + 0.10 + rnd() * 0.72) / tiers;
                const rMax = R * Math.pow(h + 0.035, 1.0) * (0.92 + 0.08 * Math.sin(k * 2.17 + 0.8));
                const branches = 13 + Math.floor(h * 16);
                const b = Math.floor(rnd() * branches);
                const a = (b / branches) * TAU + k * 0.43 + (rnd() - 0.5) * 0.08;
                const s = 0.07 + Math.pow(rnd(), 0.62) * 0.94;
                const r = rMax * s * (0.96 + rnd() * 0.07);
                const droop = (0.2 + 0.9 * h) * s * s * 1.35;
                x = Math.cos(a) * r;
                z = Math.sin(a) * r * 0.95;
                y = TREE_TOP - h * H - droop + (rnd() - 0.5) * 0.22;
                if (s > 0.80) {
                    size = 1.08 + rnd() * 1.32;
                    pal = ['gold', 'light', 'gold', 'cream', 'gold'];
                } else {
                    size = 0.48 + rnd() * 0.64;
                    pal = ['gold', 'amber', 'light', 'amber', 'gold'];
                }
            } else if (roll < 0.82) {
                // 三条发亮的螺旋灯带
                const h = Math.pow(rnd(), 0.93);
                const strand = i % 3;
                const a = h * TAU * 3.05 + (strand * TAU) / 3 + 0.36 + (rnd() - 0.5) * 0.025;
                const rMax = R * Math.pow(h + 0.035, 1.0) * 0.992;
                const jitter = 1 + (rnd() - 0.5) * 0.04;
                x = Math.cos(a) * rMax * jitter;
                z = Math.sin(a) * rMax * jitter * 0.95;
                y = TREE_TOP - h * H + (rnd() - 0.5) * 0.26;
                const big = rnd() < 0.11;
                size = big ? 1.65 + rnd() * 1.15 : 0.82 + rnd() * 0.78;
                pal = big ? ['cream', 'light', 'gold'] : ['cream', 'gold', 'light', 'light'];
            } else if (roll < 0.955) {
                // 树身内部：让整棵树有体积、不空洞
                const h = Math.pow(rnd(), 0.48);
                const a = rnd() * TAU;
                const rMax = R * Math.pow(h + 0.03, 1.0) * 0.93;
                const r = rMax * Math.sqrt(rnd());
                x = Math.cos(a) * r;
                z = Math.sin(a) * r;
                y = TREE_TOP - h * H + (rnd() - 0.5) * 0.5;
                size = 0.36 + rnd() * 0.46;
                pal = ['amber', 'deep', 'deep', 'gold', 'amber'];
            } else {
                // 挂在树上的大颗“星尘灯”
                const h = 0.08 + Math.pow(rnd(), 0.8) * 0.88;
                const a = rnd() * TAU;
                const rMax = R * Math.pow(h + 0.03, 1.0) * 0.955;
                x = Math.cos(a) * rMax;
                z = Math.sin(a) * rMax * 0.94;
                y = TREE_TOP - h * H + (rnd() - 0.5) * 0.4;
                size = 2.0 + rnd() * 2.2;
                pal = rnd() < 0.24 ? ['ice', 'cream', 'light'] : ['cream', 'light', 'gold', 'cream'];
            }
        }

        tree[i3] = x;
        tree[i3 + 1] = y;
        tree[i3 + 2] = z;

        const col = pickColor(rnd, pal);
        colors[i3] = col[0];
        colors[i3 + 1] = col[1];
        colors[i3 + 2] = col[2];
        sizes[i] = size;
        phases[i] = rnd();
    }

    return { tree, colors, sizes, phases, starCount };
}

/* ------------------------------------------------------------------ */
/*  Scene                                                             */
/* ------------------------------------------------------------------ */

export class InsideScene {
    constructor(canvas, { onReady } = {}) {
        this.canvas = canvas;
        this.tierName = detectQuality();
        this.tier = QUALITY[this.tierName];
        this.onReady = onReady;

        this.mode = 'tree';
        this.morphTime = 0;
        this.morphActive = false;
        this.time = 0;
        this.last = 0;
        this.running = false;
        this.raf = 0;
        this.textReady = false;
        this.textSamples = null;
        this.textAspect = 1.8;
        this.greeting = { line1: '', line2: '圣诞快乐' };

        this._initRenderer();
        this._initWorld();
        this._initTree();
        this._initTexturesAndSprites();
        this._initParticles();
        this._initSnow();
        this._initStars();
        this._initBokeh();

        this.composer = this._initPost();
        this.resize();
        // 先渲染一帧，避免第一次显示时是黑屏
        this.update(0.016);
        this.composer.render();
    }

    _initRenderer() {
        this.renderer = new THREE.WebGLRenderer({
            canvas: this.canvas,
            antialias: false,
            alpha: false,
            powerPreference: 'high-performance',
            stencil: false,
            // ?shot=1 时保留绘制缓冲，仅用于自动截图验收
            preserveDrawingBuffer: new URLSearchParams(location.search).has('shot'),
        });
        this.renderer.setClearColor(0x02030a, 1);
        this.renderer.outputColorSpace = THREE.SRGBColorSpace;
        this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
        this.renderer.toneMappingExposure = 1.02;
    }

    _initWorld() {
        this.scene = new THREE.Scene();
        this.scene.background = new THREE.Color(0x02030a);
        this.camera = new THREE.PerspectiveCamera(CAMERA.fov, 16 / 9, 0.1, 300);
        this.camera.position.set(0, 0, CAMERA.z);
        this.camera.lookAt(0, 0, 0);

        // 中心两团很淡的星云氛围
        const nebBlue = new THREE.Sprite(
            new THREE.SpriteMaterial({
                map: makeRadialTexture([
                    [0, 'rgba(94, 130, 214, 0.36)'],
                    [0.35, 'rgba(58, 86, 160, 0.16)'],
                    [0.72, 'rgba(26, 42, 96, 0.04)'],
                    [1, 'rgba(10, 16, 40, 0)'],
                ]),
                transparent: true,
                opacity: 0.28,
                blending: THREE.AdditiveBlending,
                depthWrite: false,
                depthTest: false,
            })
        );
        nebBlue.position.set(-3, 3, -46);
        nebBlue.scale.set(92, 62, 1);
        nebBlue.renderOrder = -10;
        this.scene.add(nebBlue);
        this.nebBlue = nebBlue;

        this.warmHalo = new THREE.Sprite(
            new THREE.SpriteMaterial({
                map: makeRadialTexture([
                    [0, 'rgba(255, 176, 82, 0.34)'],
                    [0.32, 'rgba(255, 146, 64, 0.15)'],
                    [0.68, 'rgba(196, 92, 36, 0.04)'],
                    [1, 'rgba(80, 30, 10, 0)'],
                ]),
                transparent: true,
                opacity: 0.34,
                blending: THREE.AdditiveBlending,
                depthWrite: false,
                depthTest: false,
            })
        );
        this.warmHalo.position.set(0, -1.5, -24);
        this.warmHalo.scale.set(46, 46, 1);
        this.warmHalo.renderOrder = -9;
        this.scene.add(this.warmHalo);
    }

    _initTree() {
        const { tree, colors, sizes, phases, starCount } = buildTreeTargets(this.tier.particles);
        const count = this.tier.particles;
        this.count = count;
        this.starCount = starCount;
        this.posTree = tree;
        this.current = new Float32Array(tree);
        this.posText = new Float32Array(count * 3);
        this.burst = new Float32Array(count * 3);
        this.swirl = new Float32Array(count * 3);
        this.swirlGroup = new Uint8Array(count);
        this.rnd = mulberry32(99123);

        this.treeGroup = new THREE.Group();
        this.treeGroup.position.y = 0;
        this.scene.add(this.treeGroup);

        const geo = new THREE.BufferGeometry();
        this.posAttr = new THREE.BufferAttribute(this.current, 3);
        this.posAttr.setUsage(THREE.DynamicDrawUsage);
        geo.setAttribute('position', this.posAttr);
        geo.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));
        geo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
        geo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
        geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 80);

        this.uniforms = {
            uTime: { value: 0 },
            uPixelRatio: { value: 1 },
            uSizeScale: { value: 1.18 },
            uTextMix: { value: 0 },
            uTwinkle: { value: 0.65 },
            uTimeScale: { value: 1 },
        };
        const mat = new THREE.ShaderMaterial({
            uniforms: this.uniforms,
            vertexShader: POINT_VERT,
            fragmentShader: POINT_FRAG,
            transparent: true,
            depthWrite: false,
            depthTest: true,
            blending: THREE.AdditiveBlending,
        });
        this.points = new THREE.Points(geo, mat);
        this.points.frustumCulled = false;
        this.points.renderOrder = 3;
        this.treeGroup.add(this.points);
    }

    _initTexturesAndSprites() {
        // 树顶的五角星：外层是清晰星形，底下藏着一团星形粒子；变名字时星形先淡出，粒子一起飞走
        this.starSprite = new THREE.Sprite(
            new THREE.SpriteMaterial({
                map: makeStarTexture(),
                transparent: true,
                opacity: 1,
                blending: THREE.AdditiveBlending,
                depthWrite: false,
                depthTest: false,
            })
        );
        this.starSprite.position.set(0, TREE_TOP + 1.12, 0.3);
        this.starSprite.scale.set(4.9, 4.9, 1);
        this.starSprite.renderOrder = 6;
        this.treeGroup.add(this.starSprite);

        const smallGlow = makeRadialTexture([
            [0, 'rgba(255, 244, 214, 0.75)'],
            [0.28, 'rgba(255, 214, 140, 0.46)'],
            [0.62, 'rgba(255, 176, 82, 0.12)'],
            [1, 'rgba(255, 150, 50, 0)'],
        ]);
        this.topGlow = new THREE.Sprite(
            new THREE.SpriteMaterial({
                map: smallGlow,
                transparent: true,
                opacity: 0.22,
                blending: THREE.AdditiveBlending,
                depthWrite: false,
                depthTest: false,
            })
        );
        this.topGlow.position.set(0, TREE_TOP + 1.12, 0);
        this.topGlow.scale.set(4.9, 4.9, 1);
        this.topGlow.renderOrder = 5;
        this.treeGroup.add(this.topGlow);
    }

    _initParticles() {
        // 预留给后续扩展：目前树与文字共用同一组粒子。
    }

    _initSnow() {
        const count = this.tier.snow;
        const rnd = mulberry32(4455);
        this.snowCount = count;
        this.snowData = [];
        const pos = new Float32Array(count * 3);
        const col = new Float32Array(count * 3);
        const sizes = new Float32Array(count);
        const phases = new Float32Array(count);

        const snowColors = [
            [0.82, 0.89, 1.0],
            [0.90, 0.94, 1.0],
            [1.0, 0.93, 0.80],
            [0.72, 0.83, 1.0],
        ];

        for (let i = 0; i < count; i++) {
            const z = -28 + rnd() * 54;
            const spreadW = 34 + Math.abs(z) * 0.42;
            const spreadH = 20 + Math.abs(z) * 0.34;
            const s = {
                x0: (rnd() - 0.5) * 2 * spreadW,
                y: (rnd() - 0.5) * 2 * spreadH,
                z,
                speed: 0.22 + rnd() * 0.62,
                drift: 0.15 + rnd() * 0.55,
                phase: rnd() * TAU,
                rangeH: spreadH * 2.1,
                rangeW: spreadW * 1.1,
            };
            this.snowData.push(s);
            pos[i * 3] = s.x0;
            pos[i * 3 + 1] = s.y;
            pos[i * 3 + 2] = z;
            const c = snowColors[Math.floor(rnd() * snowColors.length)];
            col[i * 3] = c[0];
            col[i * 3 + 1] = c[1];
            col[i * 3 + 2] = c[2];
            sizes[i] = 0.42 + Math.pow(rnd(), 2.2) * 1.65;
            phases[i] = rnd();
        }

        const geo = new THREE.BufferGeometry();
        this.snowPosAttr = new THREE.BufferAttribute(pos, 3);
        this.snowPosAttr.setUsage(THREE.DynamicDrawUsage);
        geo.setAttribute('position', this.snowPosAttr);
        geo.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
        geo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
        geo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
        geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 100);

        this.snowUniforms = {
            uTime: { value: 0 },
            uPixelRatio: { value: 1 },
            uSizeScale: { value: 0.9 },
            uTextMix: { value: 0 },
            uTwinkle: { value: 0.15 },
            uTimeScale: { value: 0 },
        };
        const mat = new THREE.ShaderMaterial({
            uniforms: this.snowUniforms,
            vertexShader: POINT_VERT,
            fragmentShader: POINT_FRAG,
            transparent: true,
            depthWrite: false,
            depthTest: true,
            blending: THREE.AdditiveBlending,
        });
        this.snow = new THREE.Points(geo, mat);
        this.snow.frustumCulled = false;
        this.snow.renderOrder = 2;
        this.scene.add(this.snow);
    }

    _initStars() {
        const count = this.tier.stars;
        const rnd = mulberry32(7878);
        const pos = new Float32Array(count * 3);
        const col = new Float32Array(count * 3);
        const sizes = new Float32Array(count);
        const phases = new Float32Array(count);
        const cols = [
            [0.78, 0.86, 1.0],
            [0.92, 0.95, 1.0],
            [1.0, 0.86, 0.64],
            [0.62, 0.76, 1.0],
        ];
        for (let i = 0; i < count; i++) {
            const z = -62 + rnd() * 68;
            const spreadW = 32 + Math.abs(z) * 0.55;
            const spreadH = 18 + Math.abs(z) * 0.42;
            pos[i * 3] = (rnd() - 0.5) * 2 * spreadW;
            pos[i * 3 + 1] = (rnd() - 0.5) * 2 * spreadH;
            pos[i * 3 + 2] = z;
            const c = cols[Math.floor(rnd() * cols.length)];
            col[i * 3] = c[0];
            col[i * 3 + 1] = c[1];
            col[i * 3 + 2] = c[2];
            sizes[i] = 0.28 + Math.pow(rnd(), 3.0) * 1.3;
            phases[i] = rnd();
        }
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
        geo.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
        geo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
        geo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
        geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 120);

        this.starUniforms = {
            uTime: { value: 0 },
            uPixelRatio: { value: 1 },
            uSizeScale: { value: 1.0 },
            uTextMix: { value: 0 },
            uTwinkle: { value: 0.72 },
            uTimeScale: { value: 1 },
        };
        const mat = new THREE.ShaderMaterial({
            uniforms: this.starUniforms,
            vertexShader: POINT_VERT,
            fragmentShader: POINT_FRAG,
            transparent: true,
            depthWrite: false,
            depthTest: true,
            blending: THREE.AdditiveBlending,
        });
        this.stars = new THREE.Points(geo, mat);
        this.stars.frustumCulled = false;
        this.stars.renderOrder = 1;
        this.scene.add(this.stars);
    }

    _initBokeh() {
        this.bokeh = [];
        const rnd = mulberry32(5150);
        const warmTex = makeRadialTexture([
            [0, 'rgba(255, 196, 110, 0.85)'],
            [0.32, 'rgba(255, 160, 74, 0.38)'],
            [0.7, 'rgba(255, 130, 50, 0.08)'],
            [1, 'rgba(255, 120, 40, 0)'],
        ]);
        const coolTex = makeRadialTexture([
            [0, 'rgba(128, 166, 255, 0.7)'],
            [0.4, 'rgba(80, 112, 210, 0.24)'],
            [0.75, 'rgba(40, 60, 150, 0.05)'],
            [1, 'rgba(20, 30, 90, 0)'],
        ]);
        for (let i = 0; i < this.tier.bokeh; i++) {
            const warm = rnd() < 0.55;
            const mat = new THREE.SpriteMaterial({
                map: warm ? warmTex : coolTex,
                transparent: true,
                opacity: (warm ? 0.05 : 0.045) + rnd() * 0.06,
                blending: THREE.AdditiveBlending,
                depthWrite: false,
                depthTest: true,
            });
            const sp = new THREE.Sprite(mat);
            const z = -30 + rnd() * 26;
            sp.position.set((rnd() - 0.5) * 74, (rnd() - 0.5) * 42, z);
            const size = 2.6 + rnd() * 6.5;
            sp.scale.set(size, size, 1);
            sp.userData = {
                baseX: sp.position.x,
                baseY: sp.position.y,
                baseO: mat.opacity,
                phase: rnd() * TAU,
                speed: 0.1 + rnd() * 0.25,
                ampX: 0.6 + rnd() * 1.4,
                ampY: 0.4 + rnd() * 1.0,
            };
            sp.renderOrder = 0;
            this.bokeh.push(sp);
            this.scene.add(sp);
        }
    }

    _initPost() {
        const composer = new EffectComposer(this.renderer);
        composer.addPass(new RenderPass(this.scene, this.camera));
        this.bloomPass = new UnrealBloomPass(new THREE.Vector2(1280, 720), 0.72, 0.5, 0.2);
        composer.addPass(this.bloomPass);
        composer.addPass(new OutputPass());
        return composer;
    }

    /* --------------------------- 文字采样 --------------------------- */

    setTextFontReady() {
        this._buildTextMask();
    }

    /** 自定义圣诞树要变成的字：两行都可留空，至少会保留一行；都空时只显示“圣诞快乐”。 */
    setGreeting(line1, line2) {
        const clean = (value, max = 10) =>
            [...String(value ?? '').replace(/\s+/g, ' ').trim()].slice(0, max).join('');
        let a = clean(line1);
        let b = clean(line2);
        if (!a && !b) b = '圣诞快乐';
        this.greeting = { line1: a, line2: b };
        if (this.textReady) {
            this._buildTextMask();
            if (this.mode === 'text' && !this.morphActive) this.finishMorph();
        }
    }

    _buildTextMask() {
        const canvas = document.createElement('canvas');
        const W = 1600;
        const H = 920;
        canvas.width = W;
        canvas.height = H;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        ctx.fillStyle = '#000';
        ctx.fillRect(0, 0, W, H);
        ctx.fillStyle = '#fff';
        ctx.textBaseline = 'alphabetic';
        ctx.textAlign = 'left';

        const line1 = (this.greeting.line1 || '').trim();
        const line2 = (this.greeting.line2 || '').trim();
        let rows;
        if (line1 && line2) {
            // 两行：第一行（名字）大字，第二行（祝福语）小一号
            rows = [
                { text: line1, base: 300, maxW: 1260, baseline: 366, trackRatio: 0.12 },
                { text: line2, base: 174, maxW: 1060, baseline: 682, trackRatio: 0.16 },
            ];
        } else {
            // 只留一行（名字或祝福语）：当成主标题放大显示
            const single = line1 || line2 || '圣诞快乐';
            rows = [{ text: single, base: 340, maxW: 1320, baseline: 512, trackRatio: 0.12 }];
        }

        const fontFor = (size) => `400 ${size}px "XJ Cute", "PingFang SC", "Microsoft YaHei", sans-serif`;

        for (const row of rows) {
            const chars = [...row.text];
            if (!chars.length) continue;
            let size = row.base;
            ctx.font = fontFor(size);
            let widths = chars.map((ch) => ctx.measureText(ch).width);
            let tracking = row.trackRatio * size;
            let total = widths.reduce((a, b) => a + b, 0) + tracking * (chars.length - 1);
            // 字数多时自动缩小字号，保证一行放得下
            if (total > row.maxW) {
                size = Math.max(88, size * (row.maxW / total));
                ctx.font = fontFor(size);
                widths = chars.map((ch) => ctx.measureText(ch).width);
                tracking = row.trackRatio * size;
                total = widths.reduce((a, b) => a + b, 0) + tracking * (chars.length - 1);
            }
            let x = (W - total) / 2;
            for (let i = 0; i < chars.length; i++) {
                ctx.fillText(chars[i], x, row.baseline);
                x += widths[i] + tracking;
            }
        }

        const img = ctx.getImageData(0, 0, W, H).data;
        let minX = W, maxX = 0, minY = H, maxY = 0;
        const step = 3;
        const raw = [];
        for (let y = 0; y < H; y += step) {
            for (let x = 0; x < W; x += step) {
                if (img[(y * W + x) * 4] > 128) {
                    raw.push(x, y);
                    if (x < minX) minX = x;
                    if (x > maxX) maxX = x;
                    if (y < minY) minY = y;
                    if (y > maxY) maxY = y;
                }
            }
        }
        if (!raw.length) return;

        const contentW = maxX - minX + step;
        const contentH = maxY - minY + step;
        const cx = (minX + maxX) / 2;
        const cy = (minY + maxY) / 2;
        const samples = [];
        for (let i = 0; i < raw.length; i += 2) {
            samples.push({
                u: (raw[i] - cx) / contentW,
                v: -(raw[i + 1] - cy) / contentH,
            });
        }
        // 打乱采样点，粒子不足或过剩时都能均匀铺开
        for (let i = samples.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [samples[i], samples[j]] = [samples[j], samples[i]];
        }
        this.textSamples = samples;
        this.textAspect = contentW / contentH;
        this.textReady = true;
        this._layoutText();
    }

    _layoutText() {
        if (!this.textReady) return;
        const samples = this.textSamples;
        const n = samples.length;
        const aspect = this.camera.aspect;
        const visH = 2 * CAMERA.z * Math.tan(THREE.MathUtils.degToRad(CAMERA.fov / 2));
        const visW = visH * aspect;
        const wide = visW / visH > 1.95;

        // 名字阶段星星已经化成粒子，文字可以大方地居中铺开
        const maxH = visH * (wide ? 0.68 : 0.64);
        const maxW = visW * (wide ? 0.72 : 0.78);
        let textH = Math.min(maxH, maxW / this.textAspect);
        let textW = textH * this.textAspect;
        const centerY = TEXT_CENTER_Y;
        const rnd = this.rnd;
        const arr = this.posText;
        const count = this.count;
        const jitterW = (textW / 900) * 0.42;
        const jitterH = (textH / 470) * 0.42;

        for (let i = 0; i < count; i++) {
            const i3 = i * 3;
            if (i % 29 === 0) {
                // 5% 的粒子不拼字，散在文字周围做金粉，让文字像从星尘里浮出来
                const a = i * 2.39996;
                const rr = 0.52 + rnd() * 0.5;
                arr[i3] = Math.cos(a) * textW * rr + (rnd() - 0.5) * 2;
                arr[i3 + 1] = centerY + Math.sin(a) * textH * rr * 0.72 + (rnd() - 0.5) * 1.6;
                arr[i3 + 2] = -12 + rnd() * 18;
            } else {
                const s = samples[i % n];
                arr[i3] = s.u * textW + (rnd() - 0.5) * 2 * jitterW;
                arr[i3 + 1] = centerY + s.v * textH + (rnd() - 0.5) * 2 * jitterH;
                arr[i3 + 2] = (rnd() - 0.5) * 0.34;
            }
        }
    }

    /* --------------------------- 交互/状态 --------------------------- */

    resize() {
        const w = this.canvas.clientWidth || window.innerWidth;
        const h = this.canvas.clientHeight || window.innerHeight;
        const pr = Math.min(window.devicePixelRatio || 1, this.tier.pixelRatio);
        this.renderer.setPixelRatio(pr);
        this.renderer.setSize(w, h, false);
        this.composer.setPixelRatio(pr);
        this.composer.setSize(w, h);
        this.camera.aspect = w / h;
        this.camera.updateProjectionMatrix();

        const pixelRatio = this.renderer.getPixelRatio();
        this.uniforms.uPixelRatio.value = pixelRatio;
        this.snowUniforms.uPixelRatio.value = pixelRatio;
        this.starUniforms.uPixelRatio.value = pixelRatio;

        // 粒子尺寸跟着画面高度走：手机横屏高度小，粒子更细小，才不会糊成一团亮光
        const sizeScale = clamp(h / 720, 0.62, 1.12);
        this.uniforms.uSizeScale.value = 1.1 * sizeScale;

        if (this.textReady) {
            this._layoutText();
            // 横竖屏切换后，静止的文字要贴回新的排版位置
            if (this.mode === 'text' && !this.morphActive) this.finishMorph();
        }
    }

    start() {
        if (this.running) return;
        this.running = true;
        this.last = performance.now();
        this.raf = requestAnimationFrame(this._loop);
    }

    stop() {
        this.running = false;
        cancelAnimationFrame(this.raf);
    }

    setMode(mode, { instant = false } = {}) {
        if (mode !== 'tree' && mode !== 'text') return;
        if (this.mode === mode && !instant) return;
        this.mode = mode;
        if (instant) {
            this.current.set(mode === 'text' ? this.posText : this.posTree);
            this.posAttr.needsUpdate = true;
            this.morphActive = false;
            this.morphTime = 5;
            this.uniforms.uTextMix.value = mode === 'text' ? 1 : 0;
            if (mode === 'text') this.treeGroup.rotation.y = 0;
            this._syncAttachments();
            return;
        }
        this._startMorph(mode);
    }

    toggleMode() {
        const next = this.mode === 'tree' ? 'text' : 'tree';
        this.setMode(next);
        return next;
    }

    _startMorph(mode) {
        const rnd = this.rnd;
        const cur = this.current;
        const burst = this.burst;
        const swirl = this.swirl;
        const n = this.count;
        const isToText = mode === 'text';
        const center = isToText ? this.posTree : this.posText;

        // 把树的角度收回到离 0 最近的位置，避免转到一半再倒转一大圈
        if (isToText) {
            const y = this.treeGroup.rotation.y;
            this.treeGroup.rotation.y = y - Math.round(y / TAU) * TAU;
        }

        for (let i = 0; i < n; i++) {
            const i3 = i * 3;
            // 以当前形态的中心为原点做向外爆散
            let dx = cur[i3];
            let dy = cur[i3 + 1];
            let dz = cur[i3 + 2];
            const len = Math.hypot(dx, dy, dz) || 1;
            dx /= len; dy /= len; dz /= len;

            const rr = rnd();
            const mag = (isToText ? 4.0 : 3.4) * (0.35 + rr * rr * 1.15);
            // 放射 + 少量随机方向
            const jx = (rnd() - 0.5) * 0.9;
            const jy = (rnd() - 0.5) * 0.9;
            const jz = (rnd() - 0.5) * 0.9;
            burst[i3] = (dx + jx) * mag;
            burst[i3 + 1] = (dy + jy) * mag * 0.85;
            burst[i3 + 2] = (dz + jz) * mag;

            // 切向旋转（主要绕 Y 轴），形成星云旋入的感觉
            const sw = (0.5 + rnd()) * 1.5;
            swirl[i3] = -dz * sw;
            swirl[i3 + 1] = (rnd() - 0.5) * sw * 0.55;
            swirl[i3 + 2] = dx * sw;
            this.swirlGroup[i] = i % 7;
        }

        this.morphTime = 0;
        this.morphActive = true;
        this.uniforms.uTwinkle.value = isToText ? 0.34 : 0.65;
        this._modeRnd = rnd;
        // 用 mode 作为唯一真源；中心变量仅用于可读性
        void center;
    }

    _syncAttachments() {
        const text = this.mode === 'text';
        // 文字阶段不保留完整星星：星形淡出，组成它的粒子已经汇入名字
        this.starSprite.material.opacity = text ? 0 : 1;
        this.starSprite.visible = !text;
        this.starSprite.scale.set(4.9, 4.9, 1);
        this.topGlow.material.opacity = text ? 0 : 0.2;
        this.topGlow.visible = !text;
        this.warmHalo.material.opacity = text ? 0.18 : 0.34;
        this.nebBlue.material.opacity = text ? 0.22 : 0.28;
        this.uniforms.uTwinkle.value = text ? 0.32 : 0.65;
    }

    _loop = (now) => {
        if (!this.running) return;
        const dt = Math.min((now - this.last) / 1000, 0.05);
        this.last = now;
        this.update(dt);
        this.composer.render();
        this.raf = requestAnimationFrame(this._loop);
    };

    update(dt) {
        this.time += dt;
        this.uniforms.uTime.value = this.time;
        this.snowUniforms.uTime.value = this.time;
        this.starUniforms.uTime.value = this.time;

        this._updateMorph(dt);
        this._updateSprites(dt);
        this._updateSnow(dt);
        this._updateBokeh(dt);
    }

    _updateMorph(dt) {
        const isText = this.mode === 'text';
        if (this.morphActive) {
            this.morphTime += dt;
            const t = this.morphTime;
            const target = isText ? this.posText : this.posTree;
            const burst = this.burst;
            const swirl = this.swirl;
            const cur = this.current;
            const n = this.count;

            const env = Math.exp(-2.25 * t);
            // 为了让回树时依然有聚拢的弹性感，最后在 0.9 秒内自然收束
            const k = damp(isText ? 2.55 : 2.35, dt);
            const sw = new Array(7);
            for (let g = 0; g < 7; g++) sw[g] = Math.sin(t * 2.65 + g * 0.9) * env;

            for (let i = 0; i < n; i++) {
                const i3 = i * 3;
                const sv = sw[this.swirlGroup[i]] * 0.85;
                const tx = target[i3] + burst[i3] * env + swirl[i3] * sv;
                const ty = target[i3 + 1] + burst[i3 + 1] * env + swirl[i3 + 1] * sv;
                const tz = target[i3 + 2] + burst[i3 + 2] * env + swirl[i3 + 2] * sv;
                cur[i3] += (tx - cur[i3]) * k;
                cur[i3 + 1] += (ty - cur[i3 + 1]) * k;
                cur[i3 + 2] += (tz - cur[i3 + 2]) * k;
            }
            this.posAttr.needsUpdate = true;

            if (t > 3.9) {
                cur.set(target);
                this.posAttr.needsUpdate = true;
                this.morphActive = false;
            }
        }

        // 文字与树之间的颜色/亮度过渡
        const wantMix = isText ? 1 : 0;
        this.uniforms.uTextMix.value += (wantMix - this.uniforms.uTextMix.value) * damp(2.2, dt);

        // 树的朝向：拼字时把树转到正面，回树后重新缓慢旋转
        const rot = this.treeGroup.rotation;
        if (isText) {
            rot.y += (0 - rot.y) * damp(2.7, dt);
            rot.x += (0 - rot.x) * damp(2.7, dt);
        } else {
            const speed = this.morphActive ? 0.025 : 0.058;
            rot.y += speed * dt;
            rot.x += (Math.sin(this.time * 0.17) * 0.025 - rot.x) * damp(0.8, dt);
        }
    }

    _updateSprites(dt) {
        const isText = this.mode === 'text';
        // 变名字时星形立刻淡出（粒子同时炸开）；回树时等粒子基本聚拢后再淡入星形
        const showStar = !isText && (!this.morphActive || this.morphTime > 1.25);
        const ss = this.starSprite.material;
        ss.opacity += ((showStar ? 1 : 0) - ss.opacity) * damp(showStar ? 5.5 : 11.0, dt);
        this.starSprite.visible = ss.opacity > 0.012;
        if (this.starSprite.visible) {
            const pulse = 1 + 0.04 * Math.sin(this.time * 2.3);
            this.starSprite.scale.set(4.9 * pulse, 4.9 * pulse, 1);
        }

        const tg = this.topGlow.material;
        tg.opacity += ((isText ? 0 : 0.2) - tg.opacity) * damp(5.0, dt);
        this.topGlow.visible = tg.opacity > 0.004;
        if (this.topGlow.visible) {
            this.topGlow.scale.setScalar(4.9 * (0.95 + 0.06 * Math.sin(this.time * 1.7 + 1.2)));
        }
        const wh = this.warmHalo.material;
        wh.opacity += ((isText ? 0.18 : 0.34) - wh.opacity) * damp(2.0, dt);
        const nb = this.nebBlue.material;
        nb.opacity += ((isText ? 0.22 : 0.28) - nb.opacity) * damp(1.6, dt);
    }

    _updateSnow(dt) {
        const arr = this.snowPosAttr.array;
        for (let i = 0; i < this.snowCount; i++) {
            const s = this.snowData[i];
            const i3 = i * 3;
            let y = arr[i3 + 1] - s.speed * dt;
            if (y < -s.rangeH / 2) y += s.rangeH;
            arr[i3 + 1] = y;
            arr[i3] = s.x0 + Math.sin(this.time * 0.35 + s.phase) * s.drift * 2.4 + Math.sin(this.time * 0.13 + s.phase * 1.7) * 0.5;
            arr[i3 + 2] = s.z + Math.cos(this.time * 0.2 + s.phase) * 0.5;
        }
        this.snowPosAttr.needsUpdate = true;
    }

    _updateBokeh(dt) {
        for (const sp of this.bokeh) {
            const u = sp.userData;
            sp.position.x = u.baseX + Math.sin(this.time * u.speed + u.phase) * u.ampX;
            sp.position.y = u.baseY + Math.cos(this.time * u.speed * 0.8 + u.phase) * u.ampY;
            sp.material.opacity = u.baseO * (0.82 + 0.18 * Math.sin(this.time * u.speed * 1.7 + u.phase));
        }
    }

    /** 给测试和收尾用：直接跳到变形完成。 */
    finishMorph() {
        if (!this.morphActive) return;
        const target = this.mode === 'text' ? this.posText : this.posTree;
        this.current.set(target);
        this.posAttr.needsUpdate = true;
        this.morphActive = false;
        this.morphTime = 5;
        this.uniforms.uTextMix.value = this.mode === 'text' ? 1 : 0;
        this._syncAttachments();
        if (this.mode === 'text') this.treeGroup.rotation.set(0, 0, 0);
    }
}
