/* Comic slash scene transition, part of Invincible - Plus Ultra. Started from scripts/module.js by a guarded dynamic import (start() below), the
   same way as the party cards and the combat banners: nothing here needs a module.json change, so no server restart.

   ROUTE. Foundry v14 ships a registry of scene transitions, CONFIG.Canvas.sceneTransitions: each entry names a filterClass (a PIXI filter that
   receives the captured OLD frame as its input and the captured NEW frame as `targetTexture`) and a filterType. Core captures both frames on every
   client when the GM views or activates a scene, runs the filter's `progress` uniform 0 -> 1 over the scene's own transition duration, and falls
   back to "no transition" if anything throws. So this module only registers four more entries (from the top, from the bottom, from the right,
   random side) backed by a TextureTransitionFilter subclass with its own fragment shader. They appear in Scene configuration > Transition next to
   the built-ins (with duration, "active only" and the Play preview button) and play on every client. No overlay, no DOM, no stylesheet.

   THE LOOK (one authored moment, all in the shader, 0 -> 1):
     0.04-0.40  panel A, a piece of the NEW scene cut by a slanted edge, slams in from the first side (expo ease-out, the image inside lags a
                little behind its frame) with ink speed streaks; the OLD scene stays visible beside it, dimmed and shaded with halftone dots
     0.40-0.50  hold on the impact (small camera shake, a white flash)
     0.50-0.84  panel B, the other piece of the NEW scene, slams in from the opposite side along the parallel slant; the old scene is squeezed
                into a diagonal sliver between two white gutters and black ink borders, until the two edges meet
     0.84-0.95  the seam flashes, shakes, then the ink and gutter fade (all effects are exactly 0 by 0.945);
     0.95-1.00  PURE new frame (PURE in the shader; zip is pure from 0.78, triple from 0.94). The new frame is re-rendered LIVE every frame
                (see #refresh), so the hand-over to the real canvas is invisible. Invariant asserted by dev/slash-measure.js assertPureTail.
   Reduced motion (OS setting) or the client setting "plain fade only": a quick plain fade, no travel, no shake.

   SAFETY. Core wraps a failing transition and continues without it. On top of that the filter has a watchdog: it never keeps the overlay for
   more than WATCHDOG_MS (it jumps to the final frame, then ends the transition), whatever duration the scene asks for.
   World setting "Comic slash: default scene transition" (GM): a scene whose own transition is None uses it (set in memory on canvasInit only).
   Test hook: game.modules.get("invincible-plus-ultra").api.slash.preview("top" | "bottom" | "right" | "random", { progress, duration }). */
import { setting, settings, scope, atPhase } from "../sync-local.mjs";
import { t } from "./lang.mjs";
import { MOD } from "../util.mjs";

const LOG = `${MOD} (slash) |`;
export const KEY = { dflt: "slashDefault", calm: "slashCalm" };
const WATCHDOG_MS = 2500;
const DURATION = 1100;
const SIDES = ["Top", "Bottom", "Right", "Random"];
const STYLES = { slash: 1100, zip: 800, triple: 1200 };   // default durations (ms)
const IDS = { top: "slashTop", bottom: "slashBottom", right: "slashRight", random: "slashRandom" };   // slash sides (the original API names)
const LABELS = {};   // id -> label key
const VARIANT = {};  // id -> 0 top, 1 bottom, 2 right (Random is picked per transition)
const PICK = { ...IDS };   // setting value / preview name -> id
for (const st of Object.keys(STYLES)) for (const [i, side] of SIDES.entries()) {
  const id = st + side;
  LABELS[id] = st === "slash" ? `IPS.Type.${side}` : `IPS.Type.${st[0].toUpperCase() + st.slice(1)}.${side}`;
  if (i < 3) VARIANT[id] = i;
  if (st !== "slash") PICK[id] = id;
}
PICK.zip = "zipRandom"; PICK.triple = "tripleRandom";
const styleOf = (id) => (id.startsWith("zip") ? 1 : id.startsWith("triple") ? 2 : 0);
const msOf = (id) => STYLES[id.replace(/(Top|Bottom|Right|Random)$/, "")] ?? DURATION;

let runDuration = 0;   // duration (ms) the transition being played was started with (canvas.transition.run), 0 when unknown
let started = false, previewMode = false, frozenTimer = 0, restoreScene = null, lastRun = -1e9;
const hookBag = scope("slash");      // cleanup C6 (IPU-12): every Hooks.on made here, so stop() can take them off (sync-local.mjs)
const get = (key) => setting(key);      // cleanup C6 (IPU-10): the module's one settings read (sync-local.mjs)
const on = (name, fn) => hookBag.on(name, fn);
const reduced = () => { try { return !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches; } catch { return false; } };
/* GMGOVERN: the plain fade is the table's choice (slashCalm, world); what a seat may still differ in is its own safeguard: the system's
   reduced motion or Foundry's photosensitive mode gives that seat the plain fade whatever the table chose */
const photosensitive = () => settings.get("core.photosensitiveMode", false) === true;
export const calmHere = (table, seat = { reduced: reduced(), photosensitive: photosensitive() }) => table === true || !!seat.reduced || !!seat.photosensitive;

/* ---------- the shader ---------- */
function fragment(filters) {
  return `
    precision ${PIXI.Program.defaultFragmentPrecision} float;
    uniform float progress;
    uniform float style;     /* 0 slash, 1 zip, 2 triple cut */
    uniform float variant;   /* 0 top, 1 bottom, 2 right */
    uniform float aspect;
    uniform float calm;      /* 1: plain quick fade */
    uniform vec4 sceneRect;  /* the NEW scene's rectangle in screen uv (x0, y0, x1, y1) */
    uniform vec3 bgColor;    /* what the live canvas shows outside the scene */
    uniform float preview;   /* 1: tint the old frame so the effect shows over the same scene */
    uniform float speed;     /* >1 when the scene asks for more than WATCHDOG_MS: the whole effect is played faster instead of being cut */
    uniform float flash;     /* 1 normal, less when comic transitions come close together (flash safety) */
    uniform sampler2D uSampler;
    uniform sampler2D targetTexture;
    uniform vec4 tintAlpha;
    uniform mat3 filterMatrixInverse;
    uniform mat3 targetUVMatrix;
    uniform float opaque;
    uniform vec4 backgroundColor;
    varying vec2 vTextureCoord;
    varying vec2 vFilterCoord;

    const vec3 INK = vec3(0.035, 0.045, 0.085);
    const vec3 PAPER = vec3(0.985, 0.975, 0.94);
    const float SLANT = 0.42;
    const float PAD = 0.03;
    const float AA = 0.0016;

    vec2 mapFuv2Suv(in vec2 uv) { return (filterMatrixInverse * vec3(uv, 1.0)).xy; }
    vec2 mapFuv2Tuv(in vec2 uv) { return (targetUVMatrix * vec3(uv, 1.0)).xy; }
    vec4 oldFrame(in vec2 uv) { return texture2D(uSampler, clamp(mapFuv2Suv(clamp(uv, 0.0, 1.0)), 0.0, 1.0)); }
    /* Core captures the new frame over black, but the live canvas shows the scene background colour outside the scene rectangle: undrawn
       (pure black) pixels there take that colour, so tiles and tokens that sit in the padding do not flash from black to grey at the end. */
    vec4 newFrame(in vec2 uv) {
      uv = clamp(uv, 0.0, 1.0);
      vec4 c = texture2D(targetTexture, mapFuv2Tuv(uv));
      float outside = 1.0 - step(sceneRect.x, uv.x) * step(uv.x, sceneRect.z) * step(sceneRect.y, uv.y) * step(uv.y, sceneRect.w);
      float undrawn = 1.0 - step(0.02, max(c.r, max(c.g, c.b)));
      c.rgb = mix(c.rgb, bgColor, outside * undrawn);
      return c;
    }
    float hash(in float n) { return fract(sin(n * 127.1 + 311.7) * 43758.5453); }
    float easeOut(in float x) { x = clamp(x, 0.0, 1.0); return (1.0 - pow(2.0, -10.0 * x)) / (1.0 - pow(2.0, -10.0)); }
    float edge(in float d, in float w) { return smoothstep(-AA, AA, d) * (1.0 - smoothstep(w - AA, w + AA, d)); }   /* band 0..w (NB: peaks at 0.25 even for w = 0, always multiply by the ink fade) */
    float prog() { return clamp(progress * speed, 0.0, 1.0); }
    /* Every effect is exactly 0 from PURE on (asserted by dev/slash-measure.js): the last stretch is a pure new frame. */
    const float PURE = 0.95;

    vec4 slash() {
      float P = prog();
      vec2 uv0 = vFilterCoord;

      /* camera shake after each impact; the decay is multiplied by a window that reaches exactly 0 at 0.93 */
      float hitA = step(0.40, P) * exp(-(P - 0.40) * 38.0);
      float hitB = step(0.84, P) * exp(-(P - 0.84) * 30.0) * (1.0 - smoothstep(0.86, 0.93, P));
      float shake = (hitA * 0.7 + hitB) * 0.0075;
      vec2 uv = uv0 + vec2(sin(P * 210.0), cos(P * 260.0)) * shake;

      float eA = easeOut((P - 0.04) / 0.36);
      float eB = easeOut((P - 0.50) / 0.34);
      float ink = 1.0 - smoothstep(0.87, 0.945, P);

      /* frame of the slash: s runs from the first side to the opposite side, c across */
      vec2 q = vec2((uv.x - 0.5) * aspect, uv.y - 0.5);
      float s, c, L, W;
      vec2 sdir;
      if (variant < 0.5) { s = q.y + 0.5; c = q.x; L = 1.0; W = aspect; sdir = vec2(0.0, 1.0); }
      else if (variant < 1.5) { s = 0.5 - q.y; c = q.x; L = 1.0; W = aspect; sdir = vec2(0.0, -1.0); }
      else { s = aspect * 0.5 - q.x; c = q.y; L = aspect; W = 1.0; sdir = vec2(-1.0, 0.0); }

      float rough = (hash(floor(c * 90.0) + variant * 13.0) - 0.5) * 0.0045;
      float start = -(SLANT * W * 0.5 + PAD);
      float e1 = mix(start, L * 0.47, eA);   /* ends 1% past panel B's edge: no sliver of the old scene can show through the final seam */
      float e2 = mix(start, L * 0.54, eB);
      float d1 = (e1 + SLANT * c + rough) - s;           /* > 0 inside panel A */
      float d2 = s - (L - e2 + SLANT * c + rough);       /* > 0 inside panel B */

      /* the old scene: dimmed, shaded with halftone dots toward the panel edges */
      vec4 o = oldFrame(uv);
      if (preview > 0.5) o.rgb = o.bgr * 0.55;
      o.rgb *= 0.7;
      float near = min(-d1, -d2);
      float shade = (1.0 - smoothstep(0.0, 0.26, near)) * 0.85 + 0.12;
      vec2 r = mat2(0.7071, -0.7071, 0.7071, 0.7071) * q;
      float cell = 0.021;
      float dotD = length(fract(r / cell) - 0.5);
      float rad = sqrt(shade) * 0.58;
      float dotM = 1.0 - smoothstep(rad - 0.07, rad + 0.07, dotD);
      o.rgb = mix(o.rgb, INK, dotM * 0.82);
      vec3 col = o.rgb;

      /* white gutters outside both panels */
      float gw = 0.024 * ink;
      col = mix(col, PAPER, edge(-d1, gw) * ink);
      col = mix(col, PAPER, edge(-d2, gw) * ink);

      /* panel A: the new scene lagging behind its frame, ink speed streaks, ink border */
      float lagA = (1.0 - eA) * 0.03;
      vec3 pa = newFrame(uv + sdir * lagA).rgb;
      float lane = floor(c * 46.0);
      float lf = fract(c * 46.0);
      float present = step(0.42, hash(lane + variant * 7.0));
      float lw = 0.05 + 0.13 * hash(lane * 3.1);
      float lineM = (1.0 - smoothstep(lw * 0.5 - 0.03, lw * 0.5 + 0.03, abs(lf - 0.5))) * present;
      float len = 0.10 + 0.55 * hash(lane * 1.7);
      float trailA = 1.0 - smoothstep(0.0, len, d1);
      float ampA = smoothstep(0.04, 0.09, P) * (1.0 - smoothstep(0.14, 0.38, P));
      vec3 lineCol = mix(INK, PAPER, step(0.5, hash(lane * 5.3)));
      pa = mix(pa, lineCol, lineM * trailA * ampA * 0.9);
      float bw = 0.018 * ink * (0.8 + 0.4 * hash(floor(c * 60.0) + 3.0));
      pa = mix(pa, INK, edge(d1, bw) * ink);
      col = mix(col, pa, smoothstep(-AA, AA, d1));

      /* panel B */
      float lagB = (1.0 - eB) * 0.03;
      vec3 pb = newFrame(uv - sdir * lagB).rgb;
      float trailB = 1.0 - smoothstep(0.0, len, d2);
      float ampB = smoothstep(0.50, 0.55, P) * (1.0 - smoothstep(0.58, 0.82, P));
      pb = mix(pb, lineCol, lineM * trailB * ampB * 0.9);
      pb = mix(pb, INK, edge(d2, bw) * ink);
      col = mix(col, pb, smoothstep(-AA, AA, d2));

      /* impact flashes */
      col += (hitA * 0.10 + hitB * 0.30) * flash * (1.0 - col);
      return vec4(col, 1.0);
    }


    /* shared pieces for the two extra styles */
    void frame(in vec2 uv, out vec2 q, out float s, out float c, out float L, out float W, out vec2 sdir) {
      q = vec2((uv.x - 0.5) * aspect, uv.y - 0.5);
      if (variant < 0.5) { s = q.y + 0.5; c = q.x; L = 1.0; W = aspect; sdir = vec2(0.0, 1.0); }
      else if (variant < 1.5) { s = 0.5 - q.y; c = q.x; L = 1.0; W = aspect; sdir = vec2(0.0, -1.0); }
      else { s = aspect * 0.5 - q.x; c = q.y; L = aspect; W = 1.0; sdir = vec2(-1.0, 0.0); }
    }
    vec3 oldShade(in vec2 uv, in vec2 q, in float near) {
      vec4 o = oldFrame(uv);
      if (preview > 0.5) o.rgb = o.bgr * 0.55;
      o.rgb *= 0.7;
      float shade = (1.0 - smoothstep(0.0, 0.26, near)) * 0.85 + 0.12;
      vec2 r = mat2(0.7071, -0.7071, 0.7071, 0.7071) * q;
      float dotD = length(fract(r / 0.021) - 0.5);
      float rad = sqrt(shade) * 0.58;
      return mix(o.rgb, INK, (1.0 - smoothstep(rad - 0.07, rad + 0.07, dotD)) * 0.82);
    }

    /* ZIP: both panels slam in together, one ink-splat star at the seam */
    vec4 zip() {
      float P = prog();
      float hit = step(0.30, P) * exp(-(P - 0.30) * 26.0) * (1.0 - smoothstep(0.50, 0.60, P));
      vec2 uv = vFilterCoord + vec2(sin(P * 240.0), cos(P * 310.0)) * hit * 0.012;
      float ink = 1.0 - smoothstep(0.55, 0.78, P);
      vec2 q; float s, c, L, W; vec2 sdir;
      frame(uv, q, s, c, L, W, sdir);
      float ez = easeOut((P - 0.03) / 0.27);
      float e = mix(-(SLANT * W * 0.5 + PAD), L * 0.5 + 0.012, ez);   /* the two panels end overlapping: no old-scene hairline at the seam */
      float rough = (hash(floor(c * 90.0) + variant * 13.0) - 0.5) * 0.0045;
      float d1 = (e + SLANT * c + rough) - s;
      float d2 = s - (L - e + SLANT * c + rough);
      vec3 col = oldShade(uv, q, min(-d1, -d2));
      float gw = 0.03 * ink, bw = 0.02 * ink;
      col = mix(col, PAPER, max(edge(-d1, gw), edge(-d2, gw)) * ink);
      float lag = (1.0 - ez) * 0.05;
      vec3 pa = newFrame(uv + sdir * lag).rgb;
      vec3 pb = newFrame(uv - sdir * lag).rgb;
      float lane = floor(c * 40.0);
      float lm = (1.0 - smoothstep(0.03, 0.09, abs(fract(c * 40.0) - 0.5))) * step(0.4, hash(lane + variant * 5.0));
      float amp = smoothstep(0.03, 0.07, P) * (1.0 - smoothstep(0.12, 0.30, P));
      pa = mix(pa, INK, lm * (1.0 - smoothstep(0.0, 0.5, d1)) * amp * 0.9);
      pb = mix(pb, INK, lm * (1.0 - smoothstep(0.0, 0.5, d2)) * amp * 0.9);
      pa = mix(pa, INK, edge(d1, bw) * ink);
      pb = mix(pb, INK, edge(d2, bw) * ink);
      col = mix(col, pa, smoothstep(-AA, AA, d1));
      col = mix(col, pb, smoothstep(-AA, AA, d2));
      float tt = clamp((P - 0.30) / 0.30, 0.0, 1.0);
      float ang = atan(q.y, q.x);
      float tri = abs(fract(ang * 9.0 / 6.2831853 + 0.07) - 0.5) * 2.0;
      float R = (0.07 + 0.24 * easeOut(tt)) * (0.68 + 0.5 * tri);
      float rr = length(q);
      float starA = step(0.30, P) * (1.0 - smoothstep(0.50, 0.74, P));
      col = mix(col, INK, (1.0 - smoothstep(R - AA, R + AA, rr)) * starA);
      col = mix(col, PAPER, (1.0 - smoothstep(R - 0.018 - AA, R - 0.018 + AA, rr)) * starA);
      col += hit * 0.32 * flash * (1.0 - col);
      return vec4(col, 1.0);
    }

    /* TRIPLE CUT: four slanted strips of the new scene, alternating sides, one after another */
    vec4 triple() {
      float P = prog();
      float hit = step(0.52, P) * exp(-(P - 0.52) * 30.0) * (1.0 - smoothstep(0.70, 0.80, P));
      vec2 uv = vFilterCoord + vec2(sin(P * 220.0), cos(P * 280.0)) * hit * 0.008;
      float ink = 1.0 - smoothstep(0.80, 0.94, P);
      vec2 q; float s, c, L, W; vec2 sdir;
      frame(uv, q, s, c, L, W, sdir);
      float span = W + 0.2 * L;
      float x = ((c + 0.2 * s) / span + 0.5) * 4.0;
      float i = clamp(floor(x), 0.0, 3.0);
      float odd = mod(i, 2.0);
      float delay = mod(i * 3.0, 4.0) * 0.065;
      float ti = easeOut((P - 0.04 - delay) / 0.30);
      float start = -(SLANT * W * 0.5 + PAD);
      float rough = (hash(floor(c * 80.0) + i * 11.0) - 0.5) * 0.004;
      float lead = mix(start, L + SLANT * W * 0.5 + PAD, ti);
      float dEven = (lead + SLANT * c + rough) - s;
      float dOdd = s - (L - lead + SLANT * c + rough);
      float d = mix(dEven, dOdd, odd);
      float bd = min(fract(x), 1.0 - fract(x)) * span * 0.25;
      vec3 col = oldShade(uv, q, -d);
      float gw = 0.016 * ink, bw = 0.014 * ink;
      col = mix(col, PAPER, edge(-d, gw) * ink * step(0.001, ti));
      float lag = (1.0 - ti) * 0.04;
      vec3 pn = newFrame(uv + sdir * lag * mix(1.0, -1.0, odd)).rgb;
      float lane = floor(c * 44.0);
      float lm = (1.0 - smoothstep(0.03, 0.09, abs(fract(c * 44.0) - 0.5))) * step(0.45, hash(lane + i * 3.0));
      pn = mix(pn, mix(INK, PAPER, step(0.5, hash(lane * 5.3))), lm * (1.0 - smoothstep(0.0, 0.45, d)) * (1.0 - ti) * 0.9);
      pn = mix(pn, INK, edge(d, bw));
      float hf = 0.010 * ink;
      pn = mix(pn, INK, (1.0 - smoothstep(hf + bw - AA, hf + bw + AA, bd)) * ink);
      pn = mix(pn, PAPER, (1.0 - smoothstep(hf - AA, hf + AA, bd)) * ink);
      col = mix(col, pn, smoothstep(-AA, AA, d));
      col += hit * 0.30 * flash * (1.0 - col);
      return vec4(col, 1.0);
    }

    void main() {
      vec4 result;
      float P = prog();
      if (P >= PURE) result = newFrame(vFilterCoord);   /* the pure new-frame stretch: one texture read, nothing else */
      else if (P <= 0.0005) result = oldFrame(vFilterCoord);
      else if (calm > 0.5) result = mix(oldFrame(vFilterCoord), newFrame(vFilterCoord), smoothstep(0.0, 0.4, P));
      else if (style > 1.5) result = triple();
      else if (style > 0.5) result = zip();
      else result = slash();
      result *= tintAlpha;
      if (opaque > 0.5) {
        vec4 bg = backgroundColor;
        result.rgb = result.rgb + (bg.rgb * bg.a) * (1.0 - result.a);
        result.a = 1.0;
      }
      gl_FragColor = result;
    }
  `;
}

/* The new scene's rectangle in screen uv and the colour the live canvas paints outside it, read at the moment core captures the new frame. */
function liveFrame() {
  try {
    const wt = canvas.stage.worldTransform, sr = canvas.dimensions.sceneRect, sc = canvas.app.renderer.screen;
    const x0 = (wt.a * sr.x + wt.tx) / sc.width, y0 = (wt.d * sr.y + wt.ty) / sc.height;
    const x1 = (wt.a * (sr.x + sr.width) + wt.tx) / sc.width, y1 = (wt.d * (sr.y + sr.height) + wt.ty) / sc.height;
    const bg = new PIXI.Color(canvas.app.renderer.background.color).toArray().slice(0, 3);   // what the live canvas paints outside the scene
    return { sceneRect: [x0, y0, x1, y1], bgColor: bg };
  } catch { return { sceneRect: [0, 0, 1, 1], bgColor: [0, 0, 0] }; }
}

/* hunt-r5: "Random" is picked from data every seat has at the same moment (the active scene's id and its last change, which the activation
   itself writes), not from Math.random on each client: the whole table sees the panels come from the same side (SAMEPIC). -> 0..2 | null */
function sharedSide() {
  try {
    const sc = game.scenes?.active ?? canvas?.scene;
    if (!sc?.id) return null;
    const key = `${sc.id}|${sc._stats?.modifiedTime ?? ""}`;
    let h = 2166136261;
    for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 16777619);
    return (h >>> 0) % 3;
  } catch { return null; }
}

/* ---------- the filter class (built lazily: needs canvas.rendering.filters) ---------- */
function makeFilterClass() {
  const Base = foundry.canvas.rendering.filters.TextureTransitionFilter;
  return class ComicSlashFilter extends Base {
    #t0 = 0;
    #dog = 0;
    #name = "slashRight";
    #ticking = false;
    #ended = false;
    #cc = [0, 0, 0, 1];

    get type() { return this.#name; }
    set type(name) {   // core assigns the registry's filterType here: the id of the variant
      this.#name = name in LABELS ? name : "slashRight";
      this.uniforms.style = styleOf(this.#name);
      this.uniforms.variant = this.#name in VARIANT ? VARIANT[this.#name] : (previewMode ? null : sharedSide()) ?? Math.floor(Math.random() * 3);   // hunt-r5: Random picks the same side on every seat
      this.uniforms.calm = calmHere(get(KEY.calm)) ? 1 : 0;
      this.uniforms.preview = previewMode ? 1 : 0;
      Object.assign(this.uniforms, liveFrame());
      // a scene asking for more than WATCHDOG_MS gets the same effect played faster (no hard cut at the cap)
      let d = runDuration > 0 ? runDuration : Number(canvas?.scene?.transition?.duration);   // the run's own duration first (Play preview passes an unsaved one)
      if (previewMode || !(d > 0)) d = 0;
      this.uniforms.speed = d > WATCHDOG_MS ? d / WATCHDOG_MS : 1;
      // flash safety: comic flashes closer together than 1 s (a GM flipping scenes) play without the white flash
      const now = performance.now();
      this.uniforms.flash = !previewMode && now - lastRun < 1000 ? 0 : 1;
      if (!previewMode) lastRun = now;
      this.#t0 = 0; this.#ended = false;
      clearTimeout(this.#dog); this.#dog = 0;
      this.#stopRefresh();
    }

    static get defaultUniforms() {
      return { ...super.defaultUniforms, style: 0, sceneRect: [0, 0, 1, 1], bgColor: [0, 0, 0], variant: 2, aspect: 1.78, calm: 0, preview: 0, speed: 1, flash: 1 };
    }

    static _createFragmentShader() { return fragment(Base); }

    /* Is this filter still the one on the overlay? (a stale filter or timer must never touch a later transition) */
    #isCurrent() { try { return canvas?.transition?.children?.[0]?.filters?.[0] === this; } catch { return false; } }

    /* LIVE NEW FRAME. Core captures the new scene once, on the first render after the draw, and the overlay then shows that frozen picture while
       the real scene underneath keeps changing (lights fading in and animating, tokens and tiles finishing their fade, the camera settling): the
       swap at the end was a visible pop (measured: mean 4.8 / max 222, a 20 % of the screen, on the Foundry logo scene). So the captured texture is
       re-rendered from the live stage every frame, just before the app renders, over the real canvas background colour: the last filtered frame IS the
       live frame. Cost: one scene render per frame, the same as playing normally. */
    #refresh = () => {
      try {
        if (!this.#isCurrent() || !canvas.transition.visible) return this.#stopRefresh();
        const rt = this.uniforms.targetTexture;
        if (!rt?.baseTexture || !canvas.ready) return;
        const r = canvas.app.renderer, tr = canvas.transition, bg = this.uniforms.bgColor, cc = this.#cc;
        cc[0] = bg[0]; cc[1] = bg[1]; cc[2] = bg[2];
        rt.baseTexture.clearColor = cc;
        /* The stage carries a post-process filter (SMAA anti-aliasing): the overlay sprite is drawn INSIDE the stage, so it goes through that filter
           once more. A capture that already contains it is filtered twice (softer: measured mean 1.2 / max 88 against the live canvas, even at
           progress 1 and for every core transition). So the refresh renders the stage WITHOUT its filters: the overlay, filtered once on screen,
           then equals the live frame pixel for pixel. */
        const stage = canvas.stage, stageFilters = stage.filters, rootVisible = canvas.root.visible;
        tr.visible = false; canvas.root.visible = true; stage.filters = null;
        try { r.render(stage, { renderTexture: rt, clear: true }); }
        finally { stage.filters = stageFilters; tr.visible = true; canvas.root.visible = rootVisible; }
      } catch (e) { console.warn(LOG, "refresh", e); this.#stopRefresh(); }
    };
    #stopRefresh() {
      if (!this.#ticking) return;
      this.#ticking = false;
      try { canvas.app.ticker.remove(this.#refresh); } catch { /* ignore */ }
      clearTimeout(this.#dog); this.#dog = 0;
    }

    /** @inheritDoc */
    apply(filterManager, input, output, clear) {
      try {
        const target = filterManager.activeState?.target;
        if (target?.width && target?.height) this.uniforms.aspect = Math.max(0.5, Math.min(4, target.width / target.height));
        const now = performance.now();
        if (!this.#t0) {   // first frame of this run: arm the watchdog and the live refresh
          this.#t0 = now;
          clearTimeout(this.#dog);
          this.#dog = setTimeout(() => {   // last resort (a stalled filter): by now the effect is long past, the frame is the pure new one
            this.#dog = 0;
            try { if (this.#isCurrent() && !previewFrozen()) canvas.transition._reset(); } catch { /* ignore */ }
          }, WATCHDOG_MS + 150);
          if (!this.#ticking) { this.#ticking = true; canvas.app.ticker.add(this.#refresh, null, -20); }   // just before the app render (LOW, -25)
        }
        // a sped-up transition (long scene duration) is over at speed*progress = 1: end it there instead of holding the overlay
        if (!this.#ended && this.uniforms.speed > 1 && this.uniforms.progress * this.uniforms.speed >= 1 && !previewFrozen()) {
          this.#ended = true;
          setTimeout(() => { try { if (this.#isCurrent()) canvas.transition._reset(); } catch { /* ignore */ } }, 0);
        }
      } catch (e) { console.warn(LOG, "apply", e); }
      return super.apply(filterManager, input, output, clear);
    }
  };
}
const previewFrozen = () => !!frozenTimer;

/* canvas.transition.run({duration}) may differ from the saved scene duration: remember the duration of the run in progress (wrapped once on the prototype). */
const RUN_WRAPPED = Symbol.for(`${MOD}.slashRun`);
function wrapRun() {
  try {
    const proto = Object.getPrototypeOf(canvas?.transition);
    const orig = proto?.run;
    if (typeof orig !== "function" || orig[RUN_WRAPPED]) return;
    const wrapped = async function (opts, ...rest) {
      const prev = runDuration;
      runDuration = Number(opts?.duration) > 0 ? Number(opts.duration) : 0;
      try { return await orig.call(this, opts, ...rest); } finally { runDuration = prev; }
    };
    wrapped[RUN_WRAPPED] = orig;
    proto.run = wrapped;
  } catch (e) { console.warn(LOG, "wrap run", e); }
}
function unwrapRun() {
  try {
    const proto = Object.getPrototypeOf(canvas?.transition);
    if (proto?.run?.[RUN_WRAPPED]) proto.run = proto.run[RUN_WRAPPED];
  } catch { /* ignore */ }
}

/* ---------- registry ---------- */
function register() {
  const defs = CONFIG.Canvas?.sceneTransitions;
  if (!defs || !foundry.canvas?.rendering?.filters?.TextureTransitionFilter) throw new Error("scene transition registry not found");
  const Filter = makeFilterClass();
  for (const id of Object.keys(LABELS)) {
    if (defs[id]?.module === MOD) continue;
    const def = { id, filterClass: Filter, filterType: id, defaultDuration: msOf(id), module: MOD };
    Object.defineProperty(def, "label", { enumerable: true, get: () => t(LABELS[id]) });   // follows the language, evaluated when Scene configuration opens
    defs[id] = def;
  }
}
function unregister() {
  const defs = CONFIG.Canvas?.sceneTransitions;
  if (defs) for (const id of Object.keys(LABELS)) if (defs[id]?.module === MOD) delete defs[id];
}

/* ---------- the program linked before the first transition ----------
   Stall audit 2026-12-03: the first transition's first draw compiled and linked the slash program on the main thread (PIXI's generateProgram:
   400-970 ms, a 2.5 s frame). Each time a scene is ready the program is linked in the background (KHR_parallel_shader_compile, polled once a
   frame) by the shared warm-up of Moinen's AI Gen (its public api.parallaxLib.warmProgram, the one Moinen's Map Parallax uses; nothing of it
   is copied here), so the transition finds it compiled. The program is the very one core's transition draws with (filterClass.create(),
   as core makes it; PIXI keeps one Program per source). Without that module, or on a browser without the extension, nothing is warmed and
   the first transition compiles it as before. Nothing is drawn: the look is untouched. */
const AIGEN = "moinens-ai-gen", WARM_LIB = 2;      // parallaxLib version that brought warmProgram
let warmLife = 0;
function warmLib() {
  const m = game.modules?.get?.(AIGEN), p = m?.active ? m.api?.parallaxLib : null;
  return p && typeof p.load === "function" && Number(p.version) >= WARM_LIB && !(Number(p.compat) > WARM_LIB) ? p : null;
}
async function warmProgram() {
  const my = ++warmLife;
  try {
    const r = canvas?.app?.renderer, lib = warmLib();
    if (!r?.gl || !lib) return;
    const Filter = Object.values(CONFIG.Canvas?.sceneTransitions ?? {}).find((d) => d?.module === MOD)?.filterClass;
    const program = Filter?.create?.()?.program;
    if (!program || program.glPrograms?.[r.CONTEXT_UID]) return;
    const live = () => my === warmLife && started && canvas?.app?.renderer === r;
    const L = await lib.load();
    if (live()) await L.warmProgram(r, program, live, { label: `${LOG} warm` });
  } catch (e) { console.warn(LOG, "warm", e); }
}

/* ---------- settings ---------- */
function registerSettings() {
  const has = (key) => game.settings.settings.has(`${MOD}.${key}`);
  if (!has(KEY.dflt)) game.settings.register(MOD, KEY.dflt, {
    name: t("IPS.Settings.Default.Name"), hint: t("IPS.Settings.Default.Hint"), scope: "world", config: true, type: String, default: "off",
    choices: { off: t("IPS.Settings.Default.off"), ...Object.fromEntries(Object.keys(PICK).map((k) => [k, t(LABELS[PICK[k]])])) }
  });
  if (!has(KEY.calm)) game.settings.register(MOD, KEY.calm, {
    name: t("IPS.Settings.Calm.Name"), hint: t("IPS.Settings.Calm.Hint"), scope: "world", config: false, type: Boolean, default: false
  });
}

/* A scene whose own transition is None borrows the default for this one draw (in memory; the stored data and the config form are untouched). */
function lend(canvasObj) {
  try {
    const scene = canvasObj?.scene ?? canvas?.scene;
    const v = get(KEY.dflt);
    if (!scene || !PICK[v] || scene.transition?.type) return;
    scene.transition.type = PICK[v];
    restoreScene = scene;
  } catch (e) { console.warn(LOG, "default transition", e); }
}
function giveBack() {
  const scene = restoreScene;
  restoreScene = null;
  if (!scene) return;
  setTimeout(() => { try { if (scene.transition?.type in LABELS && !scene._source?.transition?.type) scene.transition.type = null; } catch { /* ignore */ } }, 0);
}

/* ---------- test hook ---------- */
export function clear() {
  clearTimeout(frozenTimer); frozenTimer = 0;
  try { canvas?.transition?._reset(); if (canvas?.root) canvas.root.visible = true; } catch { /* ignore */ }
}
/** Plays the slash over the CURRENT scene (the old frame is tinted so it shows), without changing the scene.
 *  With opts.progress (0..1) it freezes that frame instead (auto-clears after 20 s, or call api.slash.clear()). */
export async function preview(variant = "random", opts = {}) {
  if (!canvas?.ready) return false;
  const id = PICK[variant] ?? IDS.random;
  try {
    if (canvas.transition.isRunning) await canvas.transition.cancel();
    clear();
    previewMode = true;
    const duration = Math.min(Number(opts.duration) || msOf(id), WATCHDOG_MS);
    if (opts.progress == null) {
      await canvas.transition.run({ operation: async () => {}, duration, transitionType: id });
    } else {
      const tr = canvas.transition;
      tr._captureCurrentScene({});
      canvas.root.visible = false;
      await tr._captureNextScene({ transitionType: id });
      const f = tr.children?.[0]?.filters?.[0];
      if (f) f.uniforms.progress = Math.max(0, Math.min(1, Number(opts.progress)));
      frozenTimer = setTimeout(clear, 20000);
    }
    return true;
  } catch (e) { console.warn(LOG, "preview failed", e); clear(); return false; }
  finally { previewMode = false; }
}

/* ---------- start / stop (called from module.js; both idempotent) ----------
   phases = { init, setup, ready }: the Foundry start-up phases already passed when the dynamic import finished. */
export function start(phases = {}) {
  if (started) return;
  started = true;
  const run = atPhase(phases);      // cleanup C6 (IPU-18): the one phase runner (sync-local.mjs)
  run("init", () => {
    try {
      registerSettings();
      on("canvasInit", lend);
      on("canvasReady", giveBack);
      on("canvasReady", wrapRun);
      on("canvasReady", () => { warmProgram(); });
      on("aiImageGen.ready", () => { setTimeout(() => { if (canvas?.ready) warmProgram(); }, 0); });      // AI Gen's api comes after our ready (its own listener of this hook sets it)
      try { register(); } catch { /* retried at ready */ }
      run("ready", () => {
        const mod = game.modules.get(MOD);
        if (mod) mod.api = { ...(mod.api ?? {}), slash: { preview, clear, stop } };
        try { register(); } catch (e) { console.warn(LOG, "register", e); }   // idempotent
        wrapRun();
        if (canvas?.ready) warmProgram();      // the scene was ready before this area started
        console.debug(`${LOG} ready`);
      });
    } catch (e) { console.warn(LOG, "start failed", e); }
  });
}

export function stop() {
  warmLife++;      // a warm-up in flight stops at its next poll
  hookBag.dispose();
  clear();
  unwrapRun();
  unregister();
  started = false;
}
