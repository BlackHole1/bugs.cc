/**
 * The theme switch as a skin of small square scales: every block of the page
 * turns over on its own, at its own moment, and the other theme is on its
 * back (Mystique changing in X-Men). Only the two themes' own colours are
 * used, with neutral light and shade on them: no tint.
 *
 * Three layers, all inside one same-document view transition
 * (ThemeMenu.astro starts it, global.css styles its pseudo-elements):
 *
 * 1. The browser's two snapshots of the page, old below and new above. They
 *    are the faces of the blocks, so a turning block carries real text.
 * 2. A mask on the new snapshot that says which blocks have turned. It is a
 *    sprite sheet with one pixel per block and one frame per step, side by
 *    side, scaled up with `image-rendering: pixelated` and moved by a
 *    `steps()` animation, which is also the clock of the whole effect. CSS
 *    cannot read a live canvas as a mask, hence the sheet.
 * 3. A WebGL canvas over both that draws the turn itself: what shows around
 *    a block as it narrows and the light on its face. A block changes face
 *    in the mask exactly when this layer draws it edge on, so the swap is
 *    never seen.
 *
 * `prepareFlip()` does the slow part (the sheet, the shader) and is called
 * when the menu opens; it returns `null` where WebGL is missing, and the
 * theme then changes at once.
 */

/** Length of the whole change, in ms (`--flip-duration` in global.css). */
const DURATION = 500;
/** Time one block takes to turn over. */
const TURN = 200;
/** Steps of the mask: one per frame at 60 Hz. */
const STEPS = 30;
/** Block size in CSS pixels; a very wide window gets larger ones (`MAX_SHEET`). */
const BLOCK = 4;
/** Widest image every GPU we care about takes as one texture, in pixels. */
const MAX_SHEET = 16384;
/**
 * What decides when a block turns: pure chance, which patch of the page it
 * is in (neighbours go roughly together), and how far it is from the button.
 */
const ORDER = { chance: 0.5, patch: 0.3, distance: 0.2 };
/** Width of a patch, in blocks. */
const PATCH = 32;

const VERTEX = `#version 300 es
void main() {
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

const FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D blocks; // r: step at which the block is edge on
uniform float height;     // canvas height, device pixels
uniform float size;       // block size, device pixels
uniform float now;        // ms
uniform bool toDark;      // the old face is the light one
out vec4 color;

const float PI = 3.14159265;
const float DEPTH = 0.22; // strength of the perspective

void main() {
  vec2 p = vec2(gl_FragCoord.x, height - gl_FragCoord.y) / size;
  vec4 block = texelFetch(blocks, ivec2(p), 0);
  float edgeOn = block.r * 255.0 * ${(DURATION / STEPS).toFixed(4)};
  float t = (now - edgeOn) / ${TURN.toFixed(1)}; // -0.5 flat, 0 edge on, 0.5 flat again
  color = vec4(0.0);
  if (abs(t) >= 0.5) return;

  float angle = smoothstep(-0.5, 0.5, t) * PI;
  float s = sin(angle);
  float c = abs(cos(angle));
  // The top edge comes towards the reader, over and down.
  float lean = t < 0.0 ? s : -s;

  // Where this pixel falls on the turned block, in -1..1 on each axis.
  vec2 q = (fract(p) * 2.0 - 1.0) * (1.0 + DEPTH * s);
  float v = q.y / max(c - q.y * lean * DEPTH, 1e-3);
  float u = q.x * (1.0 + v * lean * DEPTH);
  float aa = 2.0 / size;
  float face = (1.0 - smoothstep(1.0 - aa, 1.0 + aa, abs(u)))
    * (1.0 - smoothstep(1.0 - aa / max(c, 0.05), 1.0 + aa / max(c, 0.05), abs(v)))
    * step(0.04, c);
  if (s < 0.02) face = 1.0;

  // A light face darkens as it turns away, a dark one catches some light: both
  // meet in grey at the edge. Behind the blocks it is a little darker than
  // the dark page.
  bool light = toDark == (t < 0.0);
  vec4 lit = light ? vec4(0.0, 0.0, 0.0, s * 0.45) : vec4(s * 0.3); // premultiplied
  vec4 behind = vec4(vec3(0.02), 1.0);
  color = mix(behind, lit, face);
}`;

/** The steps at which the first and the last block are edge on. */
const FIRST = Math.ceil((TURN / 2 / DURATION) * STEPS);
const LAST = Math.floor((1 - TURN / 2 / DURATION) * STEPS);
/** Frames of the sheet: none turned, then one for each step from first to last. */
const FRAMES = LAST - FIRST + 2;

interface Renderer {
  canvas: HTMLCanvasElement;
  load: (blocks: Uint8Array, cols: number, rows: number) => void;
  draw: (now: number, size: number, toDark: boolean) => void;
}

export interface Flip {
  /** The decoded mask; held so the browser does not drop it before it is used. */
  image: HTMLImageElement;
  /** Put the canvas on the page and the mask in the styles; call in the transition's callback. */
  mount: () => void;
  /** Draw until the transition ends; call once it is `ready`. */
  run: (toDark: boolean) => void;
  /** Take everything off the page again. */
  unmount: () => void;
}

const createRenderer = (): Renderer | null => {
  const canvas = document.createElement('canvas');
  canvas.className = 'theme-flip';
  canvas.setAttribute('aria-hidden', 'true');
  const gl = canvas.getContext('webgl2', { antialias: false, depth: false, stencil: false });
  if (!gl) return null;

  const program = gl.createProgram();
  for (const [type, source] of [
    [gl.VERTEX_SHADER, VERTEX],
    [gl.FRAGMENT_SHADER, FRAGMENT],
  ] as const) {
    const shader = gl.createShader(type);
    if (!shader) return null;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    console.warn('theme-flip:', gl.getProgramInfoLog(program));
    return null;
  }
  // oxlint-disable-next-line react-hooks/rules-of-hooks -- a WebGL call
  gl.useProgram(program);
  const uniform = (name: string) => gl.getUniformLocation(program, name);
  const height = uniform('height');
  const block = uniform('size');
  const time = uniform('now');
  const direction = uniform('toDark');
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);

  return {
    canvas,
    load: (blocks, cols, rows) => {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, cols, rows, 0, gl.RGBA, gl.UNSIGNED_BYTE, blocks);
    },
    draw: (now, size, toDark) => {
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.uniform1f(height, canvas.height);
      gl.uniform1f(block, size);
      gl.uniform1f(time, now);
      gl.uniform1i(direction, Number(toDark));
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
  };
};

const smooth = (x: number) => x * x * (3 - 2 * x);
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

const BUCKETS = 1024;

/** When each block turns, 0..1, as a mix of the three parts of `ORDER`. */
const turnOrder = (cols: number, rows: number, originX: number, originY: number): Float32Array => {
  // Value noise: random heights on a coarse grid, smoothly joined.
  const gridCols = Math.ceil(cols / PATCH) + 2;
  const grid = Float32Array.from({ length: gridCols * (Math.ceil(rows / PATCH) + 2) }, () =>
    Math.random(),
  );
  const at = (x: number, y: number) => grid[y * gridCols + x] ?? 0;
  const reach = Math.hypot(Math.max(originX, cols - originX), Math.max(originY, rows - originY));

  const order = new Float32Array(cols * rows);
  let low = Infinity;
  let high = -Infinity;
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const gx = Math.floor(x / PATCH);
      const gy = Math.floor(y / PATCH);
      const fx = smooth(x / PATCH - gx);
      const patch = mix(
        mix(at(gx, gy), at(gx + 1, gy), fx),
        mix(at(gx, gy + 1), at(gx + 1, gy + 1), fx),
        smooth(y / PATCH - gy),
      );
      const distance = Math.hypot(x - originX, y - originY) / reach;
      const value = ORDER.chance * Math.random() + ORDER.patch * patch + ORDER.distance * distance;
      order[y * cols + x] = value;
      low = Math.min(low, value);
      high = Math.max(high, value);
    }
  }
  // A sum of chances bunches in the middle. Half way to an even spread, the
  // change starts and ends with the clock and still swells in between.
  // (Ranks from a histogram: sorting this many blocks would hold up the menu.)
  const bucket = (value: number) => Math.round(((value - low) / (high - low)) * (BUCKETS - 1));
  const ranks = new Float32Array(BUCKETS);
  for (const value of order) ranks[bucket(value)]! += 1 / order.length;
  for (let i = 1; i < BUCKETS; i++) ranks[i]! += ranks[i - 1]!;
  return order.map((value) => ((value - low) / (high - low) + (ranks[bucket(value)] ?? 0)) / 2);
};

/**
 * The smallest size from `BLOCK` up whose sheet fits in a texture and that is
 * a whole number of device pixels too, where the zoom allows: the browser
 * rounds a mask in CSS pixels and the canvas is drawn in device pixels, and a
 * seam shows where they disagree.
 */
const blockSize = (width: number, dpr: number): number => {
  const least = Math.max(BLOCK, Math.ceil((width * FRAMES) / (MAX_SHEET - FRAMES)));
  for (let size = least; size < least + 4; size++) {
    if (Math.abs(size * dpr - Math.round(size * dpr)) < 0.01) return size;
  }
  return least;
};

let renderer: Renderer | null | undefined;
let prepared: { key: string; flip: Promise<Flip | null> } | undefined;

const build = async (trigger: Element, width: number, height: number, dpr: number) => {
  renderer ??= createRenderer();
  if (!renderer) return null;
  const { canvas, load, draw } = renderer;

  const size = blockSize(width, dpr);
  const device = size * dpr;
  const cols = Math.ceil(width / size);
  const rows = Math.ceil(height / size);
  const box = trigger.getBoundingClientRect();
  const order = turnOrder(
    cols,
    rows,
    (box.left + box.width / 2) / size,
    (box.top + box.height / 2) / size,
  );

  const blocks = new Uint8Array(cols * rows * 4);
  // Frame 0 is empty (the old page), the last one full (the new one).
  const sheet = new ImageData(cols * FRAMES, rows);
  const pixels = new Uint32Array(sheet.data.buffer);
  order.forEach((value, i) => {
    const step = Math.round(FIRST + value * (LAST - FIRST));
    blocks[i * 4] = step;
    const inRow = i % cols;
    const start = (i - inRow) * FRAMES + inRow;
    for (let frame = step - FIRST + 1; frame < FRAMES; frame++) {
      pixels[start + frame * cols] = 0xffffffff;
    }
  });

  const sheetCanvas = document.createElement('canvas');
  sheetCanvas.width = sheet.width;
  sheetCanvas.height = sheet.height;
  const context = sheetCanvas.getContext('2d');
  if (!context) return null;
  context.putImageData(sheet, 0, 0);
  // Decoded ahead, so the mask is there in the first frame.
  const blob = await new Promise<Blob | null>((resolve) => sheetCanvas.toBlob(resolve));
  if (!blob) return null;
  const url = URL.createObjectURL(blob);
  const image = new Image();
  image.src = url;
  try {
    await image.decode();
  } catch {
    URL.revokeObjectURL(url);
    return null;
  }

  // On `::view-transition`, so only the pseudo-elements under it inherit them.
  const sheetStyle = new CSSStyleSheet();
  sheetStyle.replaceSync(`:root[data-theme-switch]::view-transition {
    --flip-mask: url(${url});
    --flip-duration: ${DURATION}ms;
    --flip-size: ${cols * FRAMES * size}px ${rows * size}px;
  }
  @keyframes theme-flip {
    from, ${((FIRST - 1) / STEPS) * 100}% {
      mask-position: var(--flip-x, 0) var(--flip-y, 0);
      animation-timing-function: steps(${FRAMES - 1});
    }
    ${(LAST / STEPS) * 100}%, to {
      mask-position: calc(var(--flip-x, 0px) - ${cols * (FRAMES - 1) * size}px) var(--flip-y, 0);
    }
  }`);
  let frame = 0;

  return {
    image,
    mount: () => {
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      load(blocks, cols, rows);
      document.adoptedStyleSheets.push(sheetStyle);
      document.body.append(canvas);
    },
    run: (toDark) => {
      // On phones the snapshot starts above the viewport (behind the address
      // bar): the browser placed the canvas, the mask has to follow it.
      const { transform } = getComputedStyle(
        document.documentElement,
        '::view-transition-group(theme-flip)',
      );
      const { e, f } = new DOMMatrix(transform === 'none' ? '' : transform);
      const rule = sheetStyle.cssRules[0] as CSSStyleRule;
      rule.style.setProperty('--flip-x', `${e}px`);
      rule.style.setProperty('--flip-y', `${f}px`);
      const clock = document
        .getAnimations()
        .find((animation) => (animation as CSSAnimation).animationName === 'theme-flip');
      if (!clock) return;
      const tick = () => {
        draw(Number(clock.currentTime ?? 0), device, toDark);
        frame = requestAnimationFrame(tick);
      };
      tick();
    },
    unmount: () => {
      cancelAnimationFrame(frame);
      canvas.remove();
      document.adoptedStyleSheets = document.adoptedStyleSheets.filter((s) => s !== sheetStyle);
    },
  } satisfies Flip;
};

/** The flip for the viewport as it is now; the same one until that changes. */
export const prepareFlip = (trigger: Element): Promise<Flip | null> => {
  const dpr = Math.min(window.devicePixelRatio, 3);
  const key = [innerWidth, innerHeight, dpr].join();
  if (prepared?.key !== key) {
    // The sheet of another window size is not needed again.
    void prepared?.flip.then((old) => old && URL.revokeObjectURL(old.image.src));
    prepared = { key, flip: build(trigger, innerWidth, innerHeight, dpr).catch(() => null) };
  }
  return prepared.flip;
};
