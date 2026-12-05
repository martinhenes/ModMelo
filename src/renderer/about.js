'use strict';
// Waveform bars and version line of the About window
(() => {
  const heights = [8, 34, 22, 18, 14, 6, 12, 26, 26, 22, 38, 8, 30, 18, 10, 8, 16, 30, 30, 26, 10, 30, 14, 6, 10, 14, 22, 8, 34, 28, 26, 10, 18, 10, 12, 18, 26];
  const wave = document.getElementById('wave');
  heights.forEach((h, i) => {
    const bar = document.createElement('i');
    bar.style.height = `${h}px`;
    bar.style.animationDelay = `${-((i * 0.37) % 1.6).toFixed(2)}s`;
    wave.appendChild(bar);
  });
  const q = new URLSearchParams(location.search);
  const v = q.get('v');
  document.getElementById('ver').textContent = v ? `Version ${v}` : '';
})();
