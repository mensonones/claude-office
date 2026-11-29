const soundKey = 'claude-office:sound-volume';

export function lightAt(date = new Date()) {
  const hour = date.getHours() + date.getMinutes() / 60;
  if (hour < 5 || hour >= 21) return { label: 'Noite', tint: '#162344', strength: 0.32 };
  if (hour < 8) return { label: 'Amanhecer', tint: '#9a552d', strength: 0.20 * (8 - hour) / 3 };
  if (hour >= 17) return { label: 'Entardecer', tint: '#774637', strength: 0.24 * (hour - 17) / 4 };
  return { label: 'Dia', tint: '#fff1cb', strength: 0.035 };
}

export function setupAmbience(button, label, volume) {
  let audio;
  let gain;
  let enabled = false;
  let level = Number(localStorage.getItem(soundKey) ?? 30);
  level = Number.isFinite(level) ? Math.max(0, Math.min(100, level)) : 30;
  volume.value = level;

  function update() {
    button.setAttribute('aria-pressed', String(enabled));
    if (gain) gain.gain.setTargetAtTime(enabled && !document.hidden ? level / 100 * 0.12 : 0, audio.currentTime, 0.08);
  }

  button.addEventListener('click', async () => {
    button.disabled = true;
    try {
      if (!audio) {
        audio = new AudioContext();
        gain = audio.createGain();
        gain.gain.value = 0;
        gain.connect(audio.destination);
        const noise = audio.createBuffer(1, audio.sampleRate * 3, audio.sampleRate);
        const samples = noise.getChannelData(0);
        let smoothed = 0;
        for (let i = 0; i < samples.length; i++) {
          smoothed = smoothed * 0.97 + (Math.random() * 2 - 1) * 0.03;
          samples[i] = smoothed * Math.min(1, i / 320, (samples.length - i - 1) / 320);
        }
        const source = audio.createBufferSource();
        source.buffer = noise;
        source.loop = true;
        source.connect(gain);
        source.start();
      }
      if (!enabled) await audio.resume();
      enabled = !enabled;
      button.title = enabled ? 'Desligar o som ambiente' : 'Ligar o som ambiente';
    } catch {
      button.title = 'O navegador não disponibilizou áudio.';
    } finally {
      button.disabled = false;
      update();
    }
  });

  volume.addEventListener('input', () => {
    level = Number(volume.value);
    localStorage.setItem(soundKey, String(level));
    update();
  });
  document.addEventListener('visibilitychange', update);
  const refresh = () => { label.textContent = lightAt().label; };
  refresh();
  setInterval(refresh, 30_000);
}
