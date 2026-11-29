const stations = [
  { id: 'hotmix', name: 'Hotmix LoFi', url: 'https://streaming.hotmixradio.com/hotmix-lofi-en-mp3' },
  { id: 'chillsynth', name: 'ChillSynth FM', url: 'https://stream.nightride.fm/chillsynth.mp3' },
];
const key = 'claude-office:radio';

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

  function stop(message = 'Rádio desligada.') {
    clearTimeout(timeout);
    const previous = audio;
    audio = null;
    if (previous) {
      previous.pause();
      previous.removeAttribute('src');
      previous.load();
    }
    open.textContent = 'Rádio';
    play.textContent = 'Tocar';
    status.textContent = message;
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
    const fail = () => {
      if (audio === stream) stop('Não foi possível tocar a estação. Tente novamente ou escolha outra.');
    };
    const wait = () => {
      if (audio !== stream) return;
      status.textContent = `Conectando a ${name}…`;
      clearTimeout(timeout);
      timeout = setTimeout(fail, 15_000);
    };
    stream.addEventListener('waiting', wait);
    stream.addEventListener('stalled', wait);
    stream.addEventListener('playing', () => {
      if (audio !== stream) return;
      clearTimeout(timeout);
      status.textContent = `Tocando ${name}`;
      open.textContent = 'Rádio ao vivo';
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
  });
  updateFields();
  stop();
}
