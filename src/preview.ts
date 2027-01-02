/**
 * Preview mode: a build with EXPO_PUBLIC_PREVIEW_SESSION=1 starts already
 * signed in, with a local stand-in user. Only the Codemagic screenshot
 * workflow sets it. A normal build never sees it.
 */
import type { Session } from './api';

export const PREVIEW_MODE = (process.env.EXPO_PUBLIC_PREVIEW_SESSION || '') === '1';

/** Screenshot build that starts on the empty home screen instead of a demo chat. */
export const PREVIEW_EMPTY = (process.env.EXPO_PUBLIC_PREVIEW_EMPTY || '') === '1';

const FAR_FUTURE = '2999-01-01T00:00:00.000Z';

export const PREVIEW_SESSION: Session = {
  token: 'preview',
  expiresAt: FAR_FUTURE,
  user: { id: 'preview', name: 'Dasgar', phone: '', email: 'preview@zen.app', provider: 'phone' },
};

/**
 * A big raw HTML page with no code fences, like the output Smith gave for
 * "Make slither.io clone". Preview builds use it to test code cards offline.
 */
export const PREVIEW_RAW_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Slither Clone</title>
<style>
  * { margin: 0; padding: 0; box-sizing: border-box; }
  html, body { width: 100%; height: 100%; overflow: hidden; background: #0b1020; }
  body { font-family: -apple-system, Arial, sans-serif; color: #ffffff; }
  canvas { display: block; width: 100vw; height: 100vh; }
  #hud {
    position: fixed;
    top: 16px;
    left: 16px;
    padding: 10px 16px;
    border-radius: 12px;
    background: rgba(15, 23, 42, 0.75);
    border: 1px solid rgba(255, 255, 255, 0.12);
    font-size: 14px;
    font-weight: 600;
  }
  #hud span { color: #22c55e; }
  #menu {
    position: fixed;
    inset: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 18px;
    background: radial-gradient(circle at center, rgba(34, 197, 94, 0.18), rgba(11, 16, 32, 0.94));
    text-align: center;
  }
  #menu h1 { font-size: 42px; letter-spacing: 1px; }
  #menu p { color: #94a3b8; max-width: 320px; line-height: 1.5; }
  #play {
    margin-top: 8px;
    padding: 14px 42px;
    border: 0;
    border-radius: 999px;
    background: #22c55e;
    color: #052e16;
    font-size: 18px;
    font-weight: 700;
    cursor: pointer;
  }
  #play:hover { background: #4ade80; }
</style>
</head>
<body>
<canvas id="game"></canvas>
<div id="hud">Score <span id="score">0</span> &middot; Length <span id="length">10</span></div>
<div id="menu">
  <h1>SLITHER CLONE</h1>
  <p>Move the mouse or drag to steer. Eat the glowing food and grow. Do not hit the walls or yourself.</p>
  <button id="play">Play</button>
</div>
<script>
(function () {
  'use strict';
  var canvas = document.getElementById('game');
  var ctx = canvas.getContext('2d');
  var scoreEl = document.getElementById('score');
  var lengthEl = document.getElementById('length');
  var menu = document.getElementById('menu');
  var playBtn = document.getElementById('play');
  var W = 0, H = 0, running = false, lastTime = 0;
  var pointer = { x: 0, y: 0 };
  var snake = { x: 0, y: 0, angle: 0, speed: 170, radius: 16, path: [], length: 10 };
  var foods = [];

  function resize() {
    W = canvas.width = window.innerWidth;
    H = canvas.height = window.innerHeight;
  }

  function makeFood() {
    return {
      x: 40 + Math.random() * (W - 80),
      y: 40 + Math.random() * (H - 80),
      r: 9,
      color: 'hsl(' + Math.floor(Math.random() * 360) + ', 85%, 60%)'
    };
  }

  function reset() {
    snake.x = W / 2;
    snake.y = H / 2;
    snake.angle = 0;
    snake.length = 10;
    snake.path = [];
    for (var i = 0; i < 160; i++) snake.path.push({ x: snake.x, y: snake.y });
    foods = [];
    for (var f = 0; f < 26; f++) foods.push(makeFood());
    scoreEl.textContent = '0';
    lengthEl.textContent = '10';
  }

  function update(dt) {
    var target = Math.atan2(pointer.y - snake.y, pointer.x - snake.x);
    var diff = Math.atan2(Math.sin(target - snake.angle), Math.cos(target - snake.angle));
    snake.angle += diff * Math.min(1, dt * 6);
    snake.x += Math.cos(snake.angle) * snake.speed * dt;
    snake.y += Math.sin(snake.angle) * snake.speed * dt;
    if (snake.x < 0 || snake.x > W || snake.y < 0 || snake.y > H) {
      reset();
      return;
    }
    snake.path.unshift({ x: snake.x, y: snake.y });
    while (snake.path.length > snake.length * 14) snake.path.pop();
    for (var i = foods.length - 1; i >= 0; i--) {
      var dx = foods[i].x - snake.x;
      var dy = foods[i].y - snake.y;
      if (Math.sqrt(dx * dx + dy * dy) < snake.radius + foods[i].r) {
        snake.length += 1;
        scoreEl.textContent = String(Number(scoreEl.textContent) + 10);
        lengthEl.textContent = String(snake.length);
        foods.splice(i, 1);
        foods.push(makeFood());
      }
    }
  }

  function draw() {
    ctx.fillStyle = '#0b1020';
    ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.08)';
    ctx.lineWidth = 1;
    for (var gx = 0; gx < W; gx += 40) { ctx.beginPath(); ctx.moveTo(gx, 0); ctx.lineTo(gx, H); ctx.stroke(); }
    for (var gy = 0; gy < H; gy += 40) { ctx.beginPath(); ctx.moveTo(0, gy); ctx.lineTo(W, gy); ctx.stroke(); }
    for (var i = 0; i < foods.length; i++) {
      ctx.beginPath();
      ctx.arc(foods[i].x, foods[i].y, foods[i].r, 0, Math.PI * 2);
      ctx.fillStyle = foods[i].color;
      ctx.shadowColor = foods[i].color;
      ctx.shadowBlur = 16;
      ctx.fill();
      ctx.shadowBlur = 0;
    }
    for (var p = snake.path.length - 1; p >= 0; p -= 2) {
      var r = snake.radius * (1 - p / (snake.length * 14)) * 0.95 + 4;
      ctx.beginPath();
      ctx.arc(snake.path[p].x, snake.path[p].y, r, 0, Math.PI * 2);
      ctx.fillStyle = p < 4 ? '#4ade80' : '#22c55e';
      ctx.fill();
    }
    ctx.beginPath();
    ctx.arc(snake.x, snake.y, snake.radius, 0, Math.PI * 2);
    ctx.fillStyle = '#86efac';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(snake.x + Math.cos(snake.angle) * 8, snake.y + Math.sin(snake.angle) * 8, 4, 0, Math.PI * 2);
    ctx.fillStyle = '#052e16';
    ctx.fill();
  }

  function frame(time) {
    if (!running) return;
    var dt = Math.min(0.05, (time - lastTime) / 1000 || 0);
    lastTime = time;
    update(dt);
    draw();
    requestAnimationFrame(frame);
  }

  function start() {
    resize();
    reset();
    pointer.x = snake.x + 100;
    pointer.y = snake.y;
    menu.style.display = 'none';
    running = true;
    lastTime = performance.now();
    requestAnimationFrame(frame);
  }

  window.addEventListener('resize', resize);
  window.addEventListener('pointermove', function (e) { pointer.x = e.clientX; pointer.y = e.clientY; });
  window.addEventListener('touchmove', function (e) {
    if (e.touches.length) { pointer.x = e.touches[0].clientX; pointer.y = e.touches[0].clientY; }
  }, { passive: true });
  playBtn.addEventListener('click', start);
  resize();
  draw();
})();
</script>
</body>
</html>

Save this as index.html and open it in a browser.`;

/** Local answer for preview builds, so simulator tests work with no server. */
export function previewAnswerFor(prompt: string): string {
  return /slither|snake|game|html|clone|website|page|app/i.test(prompt)
    ? PREVIEW_RAW_HTML
    : 'Hi! How can I help you today?';
}

declare const process: { env: Record<string, string | undefined> };
