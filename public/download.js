const downloadLink = document.getElementById('apk-download');
const copyButton = document.getElementById('copy-download');
const copyStatus = document.getElementById('copy-status');
const urlField = document.getElementById('download-url');
const downloadUrl = new URL(downloadLink.getAttribute('href'), downloadLink.dataset.publicOrigin || window.location.origin).href;

function showCopied() {
  urlField.hidden = true;
  copyStatus.textContent = '链接已复制，可在浏览器中打开下载。';
}

urlField.value = downloadUrl;
copyButton.hidden = false;

copyButton.addEventListener('click', async () => {
  copyStatus.textContent = '';
  if (navigator.clipboard) {
    try {
      await navigator.clipboard.writeText(downloadUrl);
      showCopied();
      return;
    } catch {
      // Some in-app browsers block the Clipboard API.
    }
  }

  urlField.hidden = false;
  urlField.focus();
  urlField.select();
  try {
    if (document.execCommand('copy')) {
      copyButton.focus();
      showCopied();
      return;
    }
  } catch {
    // Keep the selected URL available for the browser's copy menu.
  }

  copyStatus.textContent = '长按下方链接，选择复制。';
});

const demo = document.getElementById('demo');
const marker = demo.querySelector('.demo-marker img');
const place = document.getElementById('demo-place');
const date = document.getElementById('demo-date');
const caption = document.getElementById('demo-caption');
const rows = [...demo.querySelectorAll('.demo-photo-row')];
const controls = [...demo.querySelectorAll('[data-demo-step]')];
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
let played = false;
let transitionTimer;

function showDemo(scene, step) {
  const fuji = scene === 'fuji';
  clearTimeout(transitionTimer);
  demo.dataset.scene = scene;
  marker.src = rows[fuji ? 1 : 0].querySelector('img').src;
  place.textContent = fuji ? '富士山' : '京都';
  date.dateTime = fuji ? '2024-05-03' : '2024-04-12';
  date.textContent = fuji ? '5 月 3 日' : '4 月 12 日';
  rows.forEach((row, index) => { row.hidden = index !== Number(fuji); });
  controls.forEach(button => button.setAttribute('aria-pressed', String(button.dataset.demoStep === step)));
  caption.textContent = step === 'tap' ? '选中地点，即可浏览附近的拍摄记录。' : '照片随着日期切换，地图同步定位。';
  if (!reducedMotion.matches && typeof rows[0].animate === 'function') {
    rows[fuji ? 1 : 0].animate([{ transform: 'translateY(18px)', opacity: 0.35 }, { transform: 'translateY(0)', opacity: 1 }], { duration: 350, easing: 'ease-out' });
  }
}

function playScroll() {
  played = true;
  showDemo('kyoto', 'scroll');
  if (reducedMotion.matches) showDemo('fuji', 'scroll');
  else transitionTimer = window.setTimeout(() => showDemo('fuji', 'scroll'), 850);
}

controls[0].addEventListener('click', playScroll);
controls[1].addEventListener('click', () => {
  played = true;
  showDemo(demo.dataset.scene === 'fuji' ? 'kyoto' : 'fuji', 'tap');
});
for (const scene of ['kyoto', 'fuji']) {
  demo.querySelector('.demo-hotspot-' + scene).addEventListener('click', () => {
    played = true;
    showDemo(scene, 'tap');
  });
}
if ('IntersectionObserver' in window) {
  const observeDemo = new IntersectionObserver(([entry]) => {
    if (!entry?.isIntersecting) return;
    observeDemo.disconnect();
    if (!played && !reducedMotion.matches) playScroll();
  }, { threshold: 0.35 });
  observeDemo.observe(demo);
}
