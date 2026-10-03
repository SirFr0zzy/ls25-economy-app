const pinEl = document.getElementById('pin');
const msg = document.getElementById('login-msg');
const card = document.getElementById('pin-form');
let boxes = [];
let busy = false;
let lockTimer = null;

// Nur Weiterleitungen innerhalb der Seite zulassen
const next = (() => {
  const n = new URLSearchParams(location.search).get('next');
  return n && n.startsWith('/') && !n.startsWith('//') ? n : '/admin/';
})();

function build(length) {
  pinEl.innerHTML = Array.from({ length }, (_, i) =>
    `<input type="password" inputmode="numeric" pattern="[0-9]*" maxlength="1" aria-label="Ziffer ${i + 1}">`).join('');
  boxes = [...pinEl.querySelectorAll('input')];
  boxes.forEach((box, i) => {
    box.addEventListener('input', () => {
      box.value = box.value.replace(/\D/g, '').slice(-1);
      box.classList.toggle('filled', Boolean(box.value));
      if (box.value && i < boxes.length - 1) boxes[i + 1].focus();
      submitIfComplete();
    });
    box.addEventListener('keydown', (e) => {
      if (e.key === 'Backspace' && !box.value && i > 0) {
        boxes[i - 1].value = '';
        boxes[i - 1].classList.remove('filled');
        boxes[i - 1].focus();
        e.preventDefault();
      } else if (e.key === 'ArrowLeft' && i > 0) boxes[i - 1].focus();
      else if (e.key === 'ArrowRight' && i < boxes.length - 1) boxes[i + 1].focus();
    });
    box.addEventListener('paste', (e) => {
      e.preventDefault();
      const digits = (e.clipboardData.getData('text').match(/\d/g) ?? []).slice(0, boxes.length);
      digits.forEach((d, k) => { boxes[k].value = d; boxes[k].classList.add('filled'); });
      boxes[Math.min(digits.length, boxes.length - 1)].focus();
      submitIfComplete();
    });
    box.addEventListener('focus', () => box.select());
  });
}

function reset(focus = true) {
  boxes.forEach((b) => { b.value = ''; b.classList.remove('filled'); });
  if (focus) boxes[0]?.focus();
}

function setLocked(seconds) {
  clearInterval(lockTimer);
  boxes.forEach((b) => (b.disabled = seconds > 0));
  if (seconds <= 0) {
    msg.textContent = '';
    boxes[0]?.focus();
    return;
  }
  let left = seconds;
  const tick = () => {
    const m = Math.floor(left / 60), s = String(left % 60).padStart(2, '0');
    msg.textContent = `Zu viele Fehlversuche – erneut möglich in ${m}:${s}`;
    if (left-- <= 0) setLocked(0);
  };
  tick();
  lockTimer = setInterval(tick, 1000);
}

function shake() {
  card.classList.remove('shake');
  void card.offsetWidth; // Animation neu starten
  card.classList.add('shake');
}

async function submitIfComplete() {
  const pin = boxes.map((b) => b.value).join('');
  if (busy || pin.length < boxes.length) return;
  busy = true;
  try {
    const res = await fetch('/api/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin }),
    });
    const data = await res.json();
    if (res.ok) {
      card.classList.add('success');
      location.replace(next);
      return;
    }
    shake();
    reset(!data.lockedSeconds);
    if (data.lockedSeconds) setLocked(data.lockedSeconds);
    else msg.textContent = data.remaining === 1 ? 'Falsche PIN – noch 1 Versuch' : `Falsche PIN – noch ${data.remaining} Versuche`;
  } catch {
    msg.textContent = 'Server nicht erreichbar';
    reset();
  } finally {
    busy = false;
  }
}

const info = await (await fetch('/api/auth')).json();
if (info.authenticated) location.replace(next);
build(info.pinLength);
if (info.lockedSeconds) setLocked(info.lockedSeconds);
else boxes[0].focus();
