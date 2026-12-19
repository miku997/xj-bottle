/**
 * 八音盒版《Jingle Bells》+ 轻微风雪声
 * 全部用 Web Audio 实时合成，不加载任何音频文件。
 * 浏览器规定必须由用户点击后才能出声，所以 start() 只在「轻触进入」时调用。
 */

const BPM = 92;
const BEAT = 60 / BPM;
const BAR_BEATS = 4;

const CHORDS = {
    C: [48, 55, 60, 64, 67, 72], // C3 G3 C4 E4 G4 C5
    F: [53, 60, 65, 69, 72, 77], // F3 C4 F4 A4 C5 F5
    G: [55, 62, 67, 71, 74, 79], // G3 D4 G4 B4 D5 G5
};

// 每小节：chord，可选 mel: [拍, MIDI 音高, 拍长]
const BARS = [
    // 前奏 2 小节：只留琶音，像雪落下来
    { chord: 'C' },
    { chord: 'F' },
    // 主歌（第一遍）
    { chord: 'C', mel: [[0, 76, 1], [1, 76, 1], [2, 76, 2]] },
    { chord: 'C', mel: [[0, 76, 1], [1, 76, 1], [2, 76, 2]] },
    { chord: 'C', mel: [[0, 76, 1], [1, 79, 1], [2, 72, 1], [3, 74, 1]] },
    { chord: 'C', mel: [[0, 76, 3.5]] },
    { chord: 'F', mel: [[0, 77, 1], [1, 77, 1], [2, 77, 1], [3, 77, 1]] },
    { chord: 'C', mel: [[0, 77, 1], [1, 76, 1], [2, 76, 1], [3, 76, 1]] },
    { chord: 'G', mel: [[0, 76, 1], [1, 74, 1], [2, 74, 1], [3, 76, 1]] },
    { chord: 'G', mel: [[0, 74, 2], [2, 79, 2]] },
    // 主歌（第二遍）
    { chord: 'C', mel: [[0, 76, 1], [1, 76, 1], [2, 76, 2]] },
    { chord: 'C', mel: [[0, 76, 1], [1, 76, 1], [2, 76, 2]] },
    { chord: 'C', mel: [[0, 76, 1], [1, 79, 1], [2, 72, 1], [3, 74, 1]] },
    { chord: 'C', mel: [[0, 76, 3.5]] },
    { chord: 'F', mel: [[0, 77, 1], [1, 77, 1], [2, 77, 1], [3, 77, 1]] },
    { chord: 'C', mel: [[0, 77, 1], [1, 76, 1], [2, 76, 1], [3, 76, 1]] },
    { chord: 'G', mel: [[0, 79, 1], [1, 79, 1], [2, 77, 1], [3, 74, 1]] },
    { chord: 'C', mel: [[0, 72, 3.5]] },
    // 尾奏 2 小节
    { chord: 'F', outro: true },
    { chord: 'C', outro: true },
];

// 各小节的琶音型
const ARP_PATTERNS = [
    [0, 1, 2, 3, 4, 3, 2, 1],
    [0, 2, 1, 3, 2, 4, 3, 2],
    [0, 1, 3, 2, 4, 2, 3, 1],
];

const midiToFreq = (m) => 440 * Math.pow(2, (m - 69) / 12);

export class MusicBox {
    constructor() {
        this.ctx = null;
        this.started = false;
        this.muted = false;
        this.timer = 0;
        this.masterLevel = 0.82;
    }

    _createGraph() {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) throw new Error('No AudioContext');
        const ctx = new AC({ latencyHint: 'interactive' });
        this.ctx = ctx;

        // 主输出
        const master = ctx.createGain();
        master.gain.value = 0;
        master.connect(ctx.destination);

        // 混响（短而柔和的房间感）
        const convolver = ctx.createConvolver();
        const len = Math.floor(ctx.sampleRate * 2.8);
        const impulse = ctx.createBuffer(2, len, ctx.sampleRate);
        for (let ch = 0; ch < 2; ch++) {
            const d = impulse.getChannelData(ch);
            for (let i = 0; i < len; i++) {
                const t = i / len;
                d[i] = (Math.random() * 2 - 1) * Math.pow(1 - t, 2.6) * (i < 300 ? i / 300 : 1);
            }
        }
        convolver.buffer = impulse;
        const wet = ctx.createGain();
        wet.gain.value = 0.3;
        const wetFilter = ctx.createBiquadFilter();
        wetFilter.type = 'lowpass';
        wetFilter.frequency.value = 5200;
        convolver.connect(wetFilter);
        wetFilter.connect(wet);
        wet.connect(master);

        const dry = ctx.createGain();
        dry.gain.value = 0.86;

        // 音乐总线：先经过一个温和的低通，让八音盒不要太刺耳
        const musicTone = ctx.createBiquadFilter();
        musicTone.type = 'lowpass';
        musicTone.frequency.value = 7200;
        musicTone.Q.value = 0.4;
        musicTone.connect(dry);
        musicTone.connect(convolver);
        dry.connect(master);

        this.musicBus = ctx.createGain();
        this.musicBus.gain.value = 1;
        this.musicBus.connect(musicTone);

        // 风雪环境音
        const windBus = ctx.createGain();
        windBus.gain.value = 1;
        windBus.connect(master);

        const noiseBuf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 4), ctx.sampleRate);
        const nd = noiseBuf.getChannelData(0);
        let last = 0;
        for (let i = 0; i < nd.length; i++) {
            const white = Math.random() * 2 - 1;
            last = last * 0.965 + white * 0.035;
            nd[i] = last * 3.2 + white * 0.2;
        }
        const wind = ctx.createBufferSource();
        wind.buffer = noiseBuf;
        wind.loop = true;

        const low = ctx.createBiquadFilter();
        low.type = 'lowpass';
        low.frequency.value = 330;
        low.Q.value = 0.5;
        const lowGain = ctx.createGain();
        lowGain.gain.value = 0.075;
        wind.connect(low);
        low.connect(lowGain);
        lowGain.connect(windBus);

        // 缓慢起伏，像窗缝里忽近忽远的北风
        const lfo = ctx.createOscillator();
        lfo.frequency.value = 0.055;
        const lfoGain = ctx.createGain();
        lfoGain.gain.value = 0.035;
        lfo.connect(lfoGain);
        lfoGain.connect(lowGain.gain);
        lfo.start();

        const lfo2 = ctx.createOscillator();
        lfo2.frequency.value = 0.093;
        const lfo2Gain = ctx.createGain();
        lfo2Gain.gain.value = 0.018;
        lfo2.connect(lfo2Gain);
        lfo2Gain.connect(lowGain.gain);
        lfo2.start();

        // 细碎的雪粒声
        const air = ctx.createBufferSource();
        air.buffer = noiseBuf;
        air.loop = true;
        air.playbackRate.value = 1.31;
        const airFilter = ctx.createBiquadFilter();
        airFilter.type = 'bandpass';
        airFilter.frequency.value = 1650;
        airFilter.Q.value = 0.55;
        const airGain = ctx.createGain();
        airGain.gain.value = 0.011;
        wind.connect(airFilter);
        airFilter.connect(airGain);
        airGain.connect(windBus);
        wind.start();
        air.start();

        this.master = master;
        this.windBus = windBus;
    }

    async start() {
        if (!this.ctx) {
            try {
                this._createGraph();
            } catch (err) {
                console.warn('[audio] WebAudio 不可用', err);
                return;
            }
        }
        try {
            if (this.ctx.state === 'suspended') await this.ctx.resume();
        } catch (err) {
            console.warn('[audio] 无法恢复音频', err);
        }
        const now = this.ctx.currentTime;
        this.master.gain.cancelScheduledValues(now);
        this.master.gain.setValueAtTime(Math.max(0.0001, this.master.gain.value), now);
        this.master.gain.linearRampToValueAtTime(this.muted ? 0 : this.masterLevel, now + 1.6);

        if (this.started) return;
        this.started = true;
        this.barIndex = 0;
        this.nextBarTime = now + 0.45;
        this.sessionBars = 0;
        this.timer = setInterval(() => this._schedule(), 180);
        this._schedule();
    }

    _schedule() {
        if (!this.ctx || !this.started) return;
        const ctx = this.ctx;
        if (ctx.state !== 'running') return;

        // 标签页切回来时，如果已经落后太多，就把下一小节对齐到现在
        if (this.nextBarTime < ctx.currentTime - 0.25) {
            this.nextBarTime = ctx.currentTime + 0.12;
        }

        let guard = 0;
        while (this.nextBarTime < ctx.currentTime + 1.1 && guard++ < 6) {
            this._scheduleBar(this.barIndex, this.nextBarTime);
            this.nextBarTime += BAR_BEATS * BEAT;
            this.barIndex = (this.barIndex + 1) % BARS.length;
            this.sessionBars++;
        }
    }

    _scheduleBar(index, when) {
        const bar = BARS[index];
        const chord = CHORDS[bar.chord];

        // 低音：第 1 拍与第 3 拍
        const lowRoot = chord[0] - 12 >= 36 ? chord[0] - 12 : chord[0];
        this._pluck(midiToFreq(chord[0]), when, 0.052, 2.4, 'bass');
        this._pluck(midiToFreq(lowRoot), when + BEAT * 2, 0.036, 2.2, 'bass');

        // 琶音：一小节八个八分音符
        const pat = ARP_PATTERNS[index % ARP_PATTERNS.length];
        const isSparse = Boolean(bar.outro);
        for (let i = 0; i < 8; i++) {
            if (isSparse && i % 2 === 1) continue;
            const note = chord[pat[i]] + (bar.outro ? 12 : 0);
            const level = (bar.outro ? 0.03 : index < 2 ? 0.032 : 0.026) * (i === 0 ? 1.2 : 1);
            this._pluck(midiToFreq(note), when + i * BEAT * 0.5, level, 1.15, 'arp');
        }

        // 前奏和尾奏的高音小铃铛
        if (index < 2 || bar.outro) {
            const top = bar.chord === 'C' ? [84, 88, 91, 88] : [89, 84, 81, 84];
            const offs = bar.outro ? [0, 1.5, 3] : [0.5, 2, 3.5];
            offs.forEach((b, i) => {
                this._pluck(midiToFreq(top[i % top.length]), when + b * BEAT, 0.032, 1.4, 'sparkle');
            });
        }

        // 旋律
        if (bar.mel) {
            for (const [beat, midi, dur] of bar.mel) {
                this._pluck(midiToFreq(midi), when + beat * BEAT, 0.15, 0.9 + dur * 0.34, 'melody');
                // 很轻的高八度泛音，像八音盒梳齿的余韵
                this._pluck(midiToFreq(midi + 12), when + beat * BEAT + 0.012, 0.024, 0.55, 'sparkle');
            }
        }
    }

    _pluck(freq, when, level, ring, voice = 'arp') {
        const ctx = this.ctx;
        const out = this.musicBus;

        const addPartial = (ratio, gainScale, decayScale, type = 'sine', delay = 0) => {
            const osc = ctx.createOscillator();
            osc.type = type;
            osc.frequency.value = freq * ratio;
            const g = ctx.createGain();
            const start = when + delay;
            const length = Math.max(0.08, ring * decayScale);
            const peak = level * gainScale;
            g.gain.setValueAtTime(0.0001, start);
            g.gain.linearRampToValueAtTime(peak, start + 0.008);
            g.gain.exponentialRampToValueAtTime(0.0001, start + length);
            osc.connect(g);
            g.connect(out);
            osc.start(start);
            osc.stop(start + length + 0.06);
        };

        // 基音 + 八度 + 两个金属泛音
        addPartial(1, 1, 1);
        addPartial(2.004, voice === 'melody' ? 0.3 : 0.22, 0.58);
        if (voice !== 'bass') {
            addPartial(4.012, 0.085, 0.25);
            addPartial(6.03, 0.03, 0.12);
        } else {
            addPartial(2.0, 0.25, 0.45);
        }
    }

    /** 手势触发时的轻铃音，不打断旋律。 */
    chime(kind = 'open') {
        if (!this.ctx || this.ctx.state !== 'running' || !this.musicBus) return;
        const now = this.ctx.currentTime + 0.02;
        const notes = kind === 'open' ? [84, 88, 91, 96] : [91, 88, 84, 79];
        notes.forEach((m, i) => {
            this._pluck(midiToFreq(m), now + i * 0.075, 0.06 - i * 0.006, 1.6, 'sparkle');
        });
    }

    toggleMute() {
        this.muted = !this.muted;
        if (this.ctx) {
            const now = this.ctx.currentTime;
            const g = this.master.gain;
            g.cancelScheduledValues(now);
            g.setValueAtTime(Math.max(0.0001, g.value), now);
            g.linearRampToValueAtTime(this.muted ? 0 : this.masterLevel, now + 0.35);
        }
        return this.muted;
    }

    async resume() {
        if (this.ctx && this.ctx.state === 'suspended') {
            try {
                await this.ctx.resume();
            } catch (err) {
                /* 忽略：浏览器不允许趁用户不在时自动恢复 */
            }
        }
    }
}
