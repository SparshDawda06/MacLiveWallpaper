// Runs the real script from Resources/index.html with the real three.js, and replaces only
// the screen (WebGL renderer, canvas, clock). It checks behaviour, not colours or sizes,
// so a restyle does not break it. It cannot check that the shaders compile on a GPU.
//
// Run: node Checks/visualizer_check.js [path/to/index.html]
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const resources = path.join(__dirname, '..', 'Resources');
const page = process.argv[2] || path.join(resources, 'index.html');

function start() {
    const drawn = [];        // text drawn since the last clearRect
    const renders = [];      // render target of each renderer.render call
    const listeners = {};
    let nextFrame = null;
    let target = null;
    let now = 0;

    const context2d = {
        createRadialGradient: () => ({ addColorStop() {} }),
        clearRect() { drawn.length = 0; },
        fillText(text) { drawn.push(text); },
        fillRect() {}, scale() {},
    };
    const canvas = () => ({ style: {}, width: 0, height: 0, getContext: () => context2d });

    const w = {
        console, innerWidth: 1600, innerHeight: 900, devicePixelRatio: 2,
        navigator: { userAgent: '' },
        document: { body: { appendChild() {} }, createElement: canvas, createElementNS: canvas },
        requestAnimationFrame(callback) { nextFrame = callback; },
        addEventListener(name, callback) { listeners[name] = callback; },
    };
    w.window = w.self = w;
    vm.createContext(w);
    vm.runInContext(fs.readFileSync(path.join(resources, 'three.min.js'), 'utf8'), w);
    w.THREE = Object.assign({}, w.THREE, {
        WebGLRenderer: class {
            constructor() { this.domElement = canvas(); }
            setSize(width, height) { this.size = [width, height]; w.rendererSize = this.size; }
            setPixelRatio() {}
            setRenderTarget(value) { target = value; }
            render(scene, camera) {
                scene.updateMatrixWorld();
                renders.push({ target, camera });
            }
        },
        Clock: class { getElapsedTime() { return now; } },
    });

    const html = fs.readFileSync(page, 'utf8');
    const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
    assert.ok(scripts.length, 'the page has no inline script');
    scripts.forEach((script) => vm.runInContext(script, w));

    return {
        w, drawn, renders, listeners,
        frame(seconds = 1 / 60) {
            now += seconds;
            renders.length = 0;
            const callback = nextFrame;
            nextFrame = null;
            assert.ok(callback, 'the animation loop stopped');
            callback();
        },
    };
}

const checks = {
    'draws the world first, then the lens on the screen'() {
        const v = start();
        v.frame();
        assert.strictEqual(v.renders.length, 2);
        assert.ok(v.renders[0].target, 'the world must go to the off-screen texture');
        assert.strictEqual(v.renders[1].target, null, 'the lens must go to the screen');
    },
    'hides the lyrics in silence, shows them with sound, hides them again'() {
        const v = start();
        v.frame();
        assert.deepStrictEqual(v.drawn, []);
        for (let i = 0; i < 20; i++) { v.w.updateAudio(new Array(32).fill(0.8)); v.frame(); }
        assert.strictEqual(v.drawn.length, 1);
        for (let i = 0; i < 40; i++) { v.w.updateAudio(new Array(32).fill(0)); v.frame(); }
        assert.deepStrictEqual(v.drawn, []);
    },
    'moves to the next words on a beat, but not on every frame'() {
        const v = start();
        const seen = [];
        for (let i = 0; i < 120; i++) {  // two seconds of loud sound
            v.w.updateAudio(new Array(32).fill(1));
            v.frame();
            if (v.drawn[0] !== seen[seen.length - 1]) seen.push(v.drawn[0]);
        }
        assert.ok(seen.length >= 3 && seen.length <= 7, `${seen.length} changes in two seconds`);
    },
    'accepts missing, short and long audio data'() {
        const v = start();
        for (const data of [undefined, null, [], [0.9], new Array(16).fill(0.9), new Array(500).fill(0.9)]) {
            v.w.updateAudio(data);
            v.frame();
        }
        assert.strictEqual(v.drawn.length, 1);
    },
    'follows a change of screen size'() {
        const v = start();
        v.w.innerWidth = 1000;
        v.w.innerHeight = 1000;
        v.listeners.resize();
        v.frame();
        assert.deepStrictEqual([...v.w.rendererSize], [1000, 1000]);
        assert.strictEqual(v.renders[0].camera.aspect, 1);
        assert.strictEqual(v.renders[0].target.width, 2000);
    },
};

let failed = 0;
for (const [name, check] of Object.entries(checks)) {
    try {
        check();
        console.log(`ok    ${name}`);
    } catch (error) {
        failed++;
        console.log(`FAIL  ${name}\n      ${error.message}`);
    }
}
process.exit(failed ? 1 : 0);
