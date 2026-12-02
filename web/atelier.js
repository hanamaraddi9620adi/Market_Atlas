import {$, money, timeLabel} from './common.js';

const stops = {
  room: {
    label: 'Studio overview', title: ['The trading', 'studio.'],
    description: 'A personal workspace for charting, screening and replaying the Indian equity market.',
    action: 'Explore the desk', focus: [55, 51], scale: 1,
  },
  desk: {
    label: 'Chart desk', title: ['The chart', 'desk.'],
    description: 'Study price and volume, draw on a chart, or compare two instruments side by side in time.',
    action: 'Open charts', view: 'chart', focus: [65, 58], scale: 1.65,
  },
  wall: {
    label: 'Research wall', title: ['The research', 'wall.'],
    description: 'Scan the NSE universe for strength and weakness, then follow the move into its sector.',
    action: 'Open scanner', view: 'scanner', focus: [49, 36], scale: 1.85,
  },
  archive: {
    label: 'Session archive', title: ['The session', 'archive.'],
    description: 'Return to a recorded session and move through the market one closed candle at a time.',
    action: 'Open replay', view: 'replay', focus: [92, 73], scale: 2,
  },
};
const locations = Object.keys(stops);

// Trace the actual shot so the drawing and the photographic reveal share the same contours.
function traceImage(image, canvas) {
  const width = Math.min(1200, image.naturalWidth);
  if (!width) return;
  const height = Math.round(width * image.naturalHeight / image.naturalWidth);
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', {willReadFrequently: true});
  if (!ctx) return;
  ctx.drawImage(image, 0, 0, width, height);
  const sheet = ctx.getImageData(0, 0, width, height);
  const pixels = sheet.data;
  const gray = new Uint8Array(width * height);
  for (let i = 0; i < gray.length; i++) {
    const p = i * 4;
    gray[i] = pixels[p] * .30 + pixels[p+1] * .59 + pixels[p+2] * .11;
  }
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const p = i * 4;
      let edge = 0;
      if (x > 0 && x < width-1 && y > 0 && y < height-1) {
        const dx = gray[i-width+1] + 2*gray[i+1] + gray[i+width+1] - gray[i-width-1] - 2*gray[i-1] - gray[i+width-1];
        const dy = gray[i+width-1] + 2*gray[i+width] + gray[i+width+1] - gray[i-width-1] - 2*gray[i-width] - gray[i-width+1];
        edge = Math.min(218, Math.max(0, (Math.abs(dx)+Math.abs(dy)-24)*1.35));
      }
      pixels[p] = 13 + edge;
      pixels[p+1] = 21 + edge * .96;
      pixels[p+2] = 22 + edge * .85;
      pixels[p+3] = 255;
    }
  }
  ctx.putImageData(sheet, 0, 0);
  // The drawing register is fixed to the artwork and travels with the camera.
  ctx.strokeStyle = 'rgba(157,187,175,.18)';
  ctx.lineWidth = .7;
  ctx.beginPath();
  for (let x = 0; x < width; x += 72) {
    for (let y = 0; y < height; y += 72) {
      ctx.moveTo(x-3, y); ctx.lineTo(x+3, y); ctx.moveTo(x, y-3); ctx.lineTo(x, y+3);
    }
  }
  ctx.stroke();
}

export function createAtelier(openView, state) {
  const root = $('atelier');
  const motionQuery = matchMedia('(prefers-reduced-motion: reduce)');
  const copies = new Map();
  let scene = 'room', active = false, traced = false, introPlayed = false, blueprint = false;
  let preference = localStorage.getItem('atlas-studio-motion');
  let moveFrame = 0, textAnimation, lastWheel = 0, entryAnimation;
  const canMove = () => preference !== 'off' && !motionQuery.matches;
  const dust = root.querySelector('.at-dust');
  for (let i=0; i<16; i++) {
    const mote=document.createElement('i');
    mote.style.setProperty('--x', (43+(i*19)%55)+'%');
    mote.style.setProperty('--y', (11+(i*23)%72)+'%');
    mote.style.setProperty('--duration',(8+i%6)+'s');
    mote.style.animationDelay=(-i*2.73)+'s';
    dust.append(mote);
  }

  function readout() {
    const board = state.board;
    let text = '';
    if (scene === 'desk') {
      const row = board?.rows.find(r => r.symbol === state.symbol);
      if (row) text = row.symbol+'   '+money(row.price)+'   ·   '+timeLabel(board.as_of)+' IST';
    } else if (scene === 'wall' && board?.breadth) {
      text = board.breadth.up+' advancing   /   '+board.breadth.down+' declining';
    } else if (scene === 'archive' && board) {
      text = board.day+'   ·   '+board.max_minute+' minutes available';
    }
    $('at-readout').textContent = text;
    $('at-readout').hidden = !text;
  }

  function setMotion() {
    root.classList.toggle('at-still', !canMove());
    $('at-motion').setAttribute('aria-pressed', String(canMove()));
    $('at-motion').setAttribute('aria-label', canMove() ? 'Pause studio motion' : 'Enable studio motion');
    $('at-motion').title = motionQuery.matches ? 'Motion reduced by your device' : $('at-motion').getAttribute('aria-label');
    $('at-motion').disabled = motionQuery.matches;
    $('at-motion').firstElementChild.textContent = canMove() ? 'Ⅱ' : '▷';
    if (!canMove()) {
      entryAnimation?.cancel();
      textAnimation?.cancel();
      resetPointer();
    }
  }
  function reveal() {
    if (!active || !traced || introPlayed) return;
    introPlayed = true;
    if (canMove() && !blueprint && scene === 'room') {
      entryAnimation = $('at-drawing').animate(
        [{opacity:1,clipPath:'inset(0 0 0 0)',offset:0},
         {opacity:1,clipPath:'inset(0 0 0 0)',offset:.18},
         {opacity:.74,clipPath:'inset(0 62% 0 0)',offset:.73},
         {opacity:0,clipPath:'inset(0 100% 0 0)',offset:1}],
        {duration:1850,easing:'cubic-bezier(.35,.08,.28,1)'}
      );
    }
  }
  function prepare(image, canvas) {
    const ready = () => {
      if (canvas.dataset.traced || !image.naturalWidth) return;
      traceImage(image, canvas);
      canvas.dataset.traced = 'true';
      if (image === $('at-photo')) {traced = true; reveal();}
    };
    if (image.complete) ready(); else image.addEventListener('load', ready, {once:true});
  }
  function loadDetail(id) {
    let layer = copies.get(id);
    if (layer) return layer;
    layer = document.createElement('div');
    layer.className = 'at-detail-image';
    const image = new Image();
    image.alt = ''; image.decoding = 'async';
    const canvas = document.createElement('canvas');
    layer.append(image, canvas);
    root.querySelector('.at-camera').append(layer);
    copies.set(id, layer);
    image.addEventListener('load', () => {
      if (blueprint) prepare(image, canvas);
      layer.classList.toggle('at-current', active && scene === id);
    }, {once:true});
    image.src = '/assets/studio-' + id + '.webp';
    return layer;
  }
  function select(id, animateText = true) {
    if (!Object.hasOwn(stops, id)) return;
    scene = id;
    const stop = stops[id];
    root.dataset.scene = id;
    root.style.setProperty('--fx', stop.focus[0]+'%');
    root.style.setProperty('--fy', stop.focus[1]+'%');
    root.style.setProperty('--zoom', stop.scale);
    if (id !== 'room') {
      entryAnimation?.cancel();
      loadDetail(id);
    }
    for (const [key,layer] of copies) {
      const visible = key === id && layer.firstChild.complete && layer.firstChild.naturalWidth > 0;
      layer.classList.toggle('at-current', visible);
      if (visible && blueprint) prepare(layer.firstChild, layer.lastChild);
    }
    $('at-section').textContent = stop.label;
    const emphasis = document.createElement('em');
    emphasis.textContent = stop.title[1];
    $('at-heading').replaceChildren(stop.title[0],document.createElement('br'),emphasis);
    $('at-description').textContent = stop.description;
    readout();
    $('at-enter').firstChild.textContent = stop.action+' ';
    root.querySelectorAll('.at-stops button').forEach(b => {
      if (b.dataset.stop === id) b.setAttribute('aria-current','step');
      else b.removeAttribute('aria-current');
    });
    if (animateText && canMove()) {
      textAnimation?.cancel();
      textAnimation = $('at-copy').animate([{opacity:.2,transform:'translateY(12px)'},{opacity:1,transform:'none'}],{duration:460,easing:'ease-out'});
    }
  }
  function step(n) {
    const next = locations.indexOf(scene)+n;
    if (next >= 0 && next < locations.length) select(locations[next]);
  }
  root.addEventListener('click', e => {
    const b = e.target.closest('[data-stop]');
    if (b && b.dataset.stop !== scene) select(b.dataset.stop);
  });
  $('at-enter').onclick = () => stops[scene].view ? openView(stops[scene].view) : select('desk');
  $('at-blueprint').onclick = () => {
    entryAnimation?.cancel();
    blueprint = !blueprint;
    const layer = copies.get(scene);
    if (blueprint && layer) prepare(layer.firstChild,layer.lastChild);
    root.classList.toggle('at-plan',blueprint);
    $('at-blueprint').setAttribute('aria-pressed',String(blueprint));
  };
  $('at-motion').onclick = () => {
    preference = canMove() ? 'off' : 'on';
    localStorage.setItem('atlas-studio-motion',preference);
    setMotion();
  };
  motionQuery.addEventListener('change',setMotion);
  function resetPointer() {
    cancelAnimationFrame(moveFrame); moveFrame = 0;
    root.style.setProperty('--px','0px'); root.style.setProperty('--py','0px');
  }
  root.addEventListener('pointermove', e => {
    if (!active || !canMove() || e.pointerType !== 'mouse' || moveFrame) return;
    moveFrame = requestAnimationFrame(() => {
      moveFrame = 0;
      const rect=root.getBoundingClientRect();
      root.style.setProperty('--px', ((e.clientX-rect.left)/rect.width*2-1)*5+'px');
      root.style.setProperty('--py', ((e.clientY-rect.top)/rect.height*2-1)*4+'px');
    });
  });
  root.addEventListener('pointerleave',resetPointer);
  let touch;
  root.addEventListener('touchstart', e => {
    touch = e.touches.length === 1 ? [e.touches[0].clientX,e.touches[0].clientY] : null;
  },{passive:true});
  root.addEventListener('touchcancel', () => { touch = null; });
  root.addEventListener('touchend', e => {
    if (!touch || !e.changedTouches.length) return;
    const point = e.changedTouches[0];
    const dx = point.clientX - touch[0], dy = point.clientY - touch[1];
    touch = null;
    if (Math.abs(dx) > 55 && Math.abs(dx) > Math.abs(dy)*2) step(dx<0?1:-1);
  },{passive:true});
  root.addEventListener('wheel', e => {
    if (innerHeight < 590 || innerWidth < 760 || e.ctrlKey || Math.abs(e.deltaY)<12 || Math.abs(e.deltaX)>Math.abs(e.deltaY)) return;
    const now=performance.now();
    if (now-lastWheel>240) step(Math.sign(e.deltaY));
    lastWheel=now;
  },{passive:true});
  document.addEventListener('keydown', e => {
    if (!active || document.querySelector('dialog[open]') || e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key==='ArrowRight' || e.key==='ArrowLeft') {
      e.preventDefault(); step(e.key==='ArrowRight'?1:-1);
    }
  });
  function positionPins() {
    if (!active) return;
    const width = root.clientWidth, height = root.clientHeight;
    const img = $('at-photo');
    const aspect = img.naturalWidth / img.naturalHeight || 16/9;
    const w = Math.max(width,height*aspect), h = w/aspect;
    const positions = {desk:[.66,.545], wall:[.53,.32], archive:[.895,.695]};
    for (const b of root.querySelectorAll('.at-pin')) {
      const [x,y] = positions[b.dataset.stop];
      b.style.left = ((width-w)/2+w*x)+'px';
      b.style.top = ((height-h)/2+h*y)+'px';
    }
  }
  new ResizeObserver(positionPins).observe(root);
  $('at-photo').addEventListener('load',positionPins);
  setMotion();
  return {
    readout,
    show(value) {
      if (active === value) return;
      active = value;
      if (active) {
        select('room',false);
        prepare($('at-photo'),$('at-drawing'));
        positionPins();
        reveal();
      } else {
        entryAnimation?.cancel(); textAnimation?.cancel();
        resetPointer();
      }
    },
  };
}
