const stations = [
  { id: 'hotmix', name: 'Hotmix LoFi', url: 'https://streaming.hotmixradio.com/hotmix-lofi-en-mp3' },
  { id: 'chillsynth', name: 'ChillSynth FM', url: 'https://stream.nightride.fm/chillsynth.mp3' },
];
const key = 'claude-office:radio';
const ERROR_SHOWN_MS = 6000;

// Estado que o resto da página lê: o botão do topo, a janela e o radinho no mapa.
// status: 'off' | 'connecting' | 'playing' | 'error'
export const radioState = { status: 'off', station: '', muted: false };

const BARS_SVG = '<svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><rect x="1" y="5" width="2" height="6" fill="currentColor"/><rect x="5" y="2" width="2" height="9" fill="currentColor"/><rect x="9" y="6" width="2" height="5" fill="currentColor"/></svg>';

export function setupRadio() {
  const dialog = document.getElementById('office-radio');
  const open = document.getElementById('office-sound');
  const select = document.getElementById('radio-station');
  const custom = document.getElementById('radio-custom');
  const customLabel = document.getElementById('radio-custom-label');
  const volume = document.getElementById('office-volume');
  const play = document.getElementById('radio-play');
  const status = document.getElementById('radio-status');
  let audio = null;
  let timeout;
  let prefs = {};
  try { prefs = JSON.parse(localStorage.getItem(key)) || {}; } catch { /* configuração inválida */ }

  select.replaceChildren(...stations.map((station) => new Option(station.name, station.id)), new Option('Outro stream', 'custom'));
  select.value = [...stations.map((station) => station.id), 'custom'].includes(prefs.station) ? prefs.station : stations[0].id;
  custom.value = prefs.url || '';
  volume.value = prefs.volume ?? localStorage.getItem('claude-office:sound-volume') ?? 30;

  function save() {
    localStorage.setItem(key, JSON.stringify({ station: select.value, url: custom.value.trim(), volume: Number(volume.value) }));
  }

  function updateFields() {
    customLabel.hidden = custom.hidden = select.value !== 'custom';
  }

  let errorTimer;

  // Mostra o estado no botão do topo e na linha de status, e avisa o mapa.
  function setState(next, station = radioState.station) {
    clearTimeout(errorTimer);
    radioState.status = next;
    radioState.station = station;
    radioState.muted = Number(volume.value) === 0;
    open.dataset.state = next;
    status.dataset.state = next;
    open.setAttribute('aria-busy', String(next === 'connecting'));
    const label = document.createElement('span');
    if (next === 'playing') {
      open.innerHTML = BARS_SVG;
      label.textContent = radioState.muted ? `${station} (mudo)` : station;
      open.title = `Tocando ${station}. Clique para trocar de estação, mudar o volume ou parar.`;
    } else if (next === 'connecting') {
      open.replaceChildren();
      label.textContent = 'Conectando…';
      open.title = `Conectando a ${station}…`;
    } else if (next === 'error') {
      open.replaceChildren();
      label.textContent = 'Rádio falhou';
      open.title = 'Não foi possível tocar a estação. Clique para tentar outra.';
      errorTimer = setTimeout(() => { if (radioState.status === 'error') setState('off'); }, ERROR_SHOWN_MS);
    } else {
      open.replaceChildren();
      label.textContent = 'Rádio';
      open.title = 'Rádio do escritório';
    }
    open.append(label);
    window.dispatchEvent(new CustomEvent('radio-change', { detail: { ...radioState } }));
  }

  function stop(message = 'Rádio desligada.', state = 'off') {
    clearTimeout(timeout);
    const previous = audio;
    audio = null;
    if (previous) {
      previous.pause();
      previous.removeAttribute('src');
      previous.load();
    }
    play.textContent = 'Tocar';
    status.textContent = message;
    setState(state);
  }

  function start() {
    const station = stations.find((entry) => entry.id === select.value);
    let url;
    try {
      url = new URL(station?.url || custom.value.trim());
      if (url.protocol !== 'https:' || url.username || url.password) throw new Error('URL inválida');
    } catch {
      status.textContent = 'Informe um link HTTPS direto para o áudio da emissora.';
      return;
    }

    const stream = new Audio();
    audio = stream;
    stream.volume = Number(volume.value) / 100;
    const name = station?.name || 'Stream personalizado';
    status.textContent = `Conectando a ${name}…`;
    play.textContent = 'Parar';
    setState('connecting', name);
    const fail = () => {
      if (audio === stream) stop('Não foi possível tocar a estação. Tente novamente ou escolha outra.', 'error');
    };
    const wait = () => {
      if (audio !== stream) return;
      status.textContent = `Conectando a ${name}…`;
      if (radioState.status !== 'connecting') setState('connecting', name);
      clearTimeout(timeout);
      timeout = setTimeout(fail, 15_000);
    };
    stream.addEventListener('waiting', wait);
    stream.addEventListener('stalled', wait);
    stream.addEventListener('playing', () => {
      if (audio !== stream) return;
      clearTimeout(timeout);
      status.textContent = `Tocando ${name}`;
      setState('playing', name);
    });
    stream.addEventListener('error', fail);
    stream.addEventListener('ended', () => {
      if (audio === stream) stop('A transmissão terminou.');
    });
    stream.src = url.href;
    save();
    wait();
    stream.play().catch(fail);
  }

  open.addEventListener('click', () => dialog.showModal());
  play.addEventListener('click', () => audio ? stop() : start());
  select.addEventListener('change', () => {
    stop('');
    updateFields();
    save();
    if (select.value !== 'custom' || custom.value.trim()) start();
    else custom.focus();
  });
  custom.addEventListener('change', () => {
    if (select.value !== 'custom') return;
    stop('');
    save();
    start();
  });
  custom.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    custom.blur();
  });
  volume.addEventListener('input', () => {
    if (audio) audio.volume = Number(volume.value) / 100;
    save();
    // Mudo e volta do mudo aparecem no botão enquanto toca.
    const muted = Number(volume.value) === 0;
    if (radioState.status === 'playing' && muted !== radioState.muted) setState('playing');
  });
  updateFields();
  stop();
}
