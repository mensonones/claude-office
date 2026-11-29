export function lightAt(date = new Date()) {
  const hour = date.getHours() + date.getMinutes() / 60;
  if (hour < 5 || hour >= 21) return { label: 'Noite', tint: '#162344', strength: 0.32 };
  if (hour < 8) return { label: 'Amanhecer', tint: '#9a552d', strength: 0.20 * (8 - hour) / 3 };
  if (hour >= 17) return { label: 'Entardecer', tint: '#774637', strength: 0.24 * (hour - 17) / 4 };
  return { label: 'Dia', tint: '#fff1cb', strength: 0.035 };
}

export function setupAmbience(label) {
  const refresh = () => { label.textContent = lightAt().label; };
  refresh();
  setInterval(refresh, 30_000);
}
