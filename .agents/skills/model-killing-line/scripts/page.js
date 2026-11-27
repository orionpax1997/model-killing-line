// Browser interactions. build.mjs inlines this file after the page markup and tooltip helpers.
const tabList = document.querySelector('.report-rail [role="tablist"]');
const tabs = Array.from(tabList.querySelectorAll('[role="tab"]'));
const picker = document.querySelector('.board-picker');
const boardSelect = picker.querySelector('select');
const leaderboards = document.getElementById('leaderboards');

function selectTab(selected) {
  const returnToChart = leaderboards.getBoundingClientRect().bottom <= 0;
  boardSelect.value = selected.id;
  for (const tab of tabs) {
    const active = tab === selected;
    tab.setAttribute('aria-selected', String(active));
    tab.tabIndex = active ? 0 : -1;
    document.getElementById(tab.getAttribute('aria-controls')).hidden = !active;
  }
  if (returnToChart) leaderboards.scrollIntoView({ block: 'start' });
}

const narrowLayout = matchMedia('(max-width: 760px)');
function switchBoardControl() {
  const narrow = narrowLayout.matches;
  const focused = document.activeElement;
  tabList.hidden = narrow;
  picker.hidden = !narrow;
  if (narrow && tabs.includes(focused)) boardSelect.focus({ preventScroll: true });
  if (!narrow && focused === boardSelect) document.getElementById(boardSelect.value)?.focus({ preventScroll: true });
}
narrowLayout.addEventListener('change', switchBoardControl);
switchBoardControl();
boardSelect.addEventListener('change', () => selectTab(document.getElementById(boardSelect.value)));
for (const tab of tabs) tab.addEventListener('click', () => selectTab(tab));
tabList.addEventListener('keydown', (event) => {
  const index = tabs.indexOf(event.target);
  if (index < 0) return;

  const targets = {
    Home: 0,
    End: tabs.length - 1,
    ArrowUp: (index - 1 + tabs.length) % tabs.length,
    ArrowDown: (index + 1) % tabs.length,
  };
  const target = tabs[targets[event.key]];
  if (!target) return;
  event.preventDefault();
  selectTab(target);
  target.focus();
});

for (const rankings of document.querySelectorAll('.rankings')) {
  const search = rankings.querySelector('input[type="search"]');
  const toggle = rankings.querySelector('.frontier-filter');
  const count = rankings.querySelector('.result-count');
  const empty = rankings.querySelector('.table-empty');
  const rows = Array.from(rankings.querySelectorAll('tbody tr'), (element) => ({
    element,
    name: element.querySelector('.model a')?.textContent.toLowerCase() ?? '',
  }));
  const formatCount = new Intl.NumberFormat('zh-CN');

  function filterRows() {
    const query = search.value.trim().toLowerCase();
    const frontierOnly = toggle.getAttribute('aria-pressed') === 'true';
    let visible = 0;
    for (const { element, name } of rows) {
      const show = name.includes(query) && (!frontierOnly || element.hasAttribute('data-frontier'));
      element.hidden = !show;
      if (show) visible++;
    }
    empty.hidden = visible > 0;
    count.textContent = formatCount.format(visible) + ' / ' + formatCount.format(rows.length) + ' 条记录';
  }

  rankings.querySelector('.table-controls').hidden = false;
  search.addEventListener('input', filterRows);
  toggle.addEventListener('click', () => {
    toggle.setAttribute('aria-pressed', String(toggle.getAttribute('aria-pressed') !== 'true'));
    filterRows();
  });
  rankings.querySelector('tbody').addEventListener('click', (event) => {
    if (event.target.closest('a') || window.getSelection()?.type === 'Range') return;
    const url = event.target.closest('tr')?.dataset.url;
    if (url) window.open(url, '_blank', 'noopener');
  });
}

const reportDate = document.getElementById('stale-date').dateTime;
const reportAge = (Date.now() - Date.parse(reportDate)) / 86400000;
if (reportAge > 15) document.getElementById('stale-tip').hidden = false;

function bindTip(svgId, cardId, tipId, format) {
  const chart = document.getElementById(svgId);
  const card = document.getElementById(cardId);
  const tip = document.getElementById(tipId);
  const zoom = card.parentElement.querySelector('.chart-zoom');
  let activePoint = null;

  zoom.hidden = false;
  zoom.addEventListener('click', () => {
    const expanded = card.classList.toggle('is-zoomed');
    zoom.setAttribute('aria-pressed', String(expanded));
    zoom.textContent = expanded ? '缩小图表' : '放大图表';
    hideTip();
  });

  function hideTip() {
    activePoint = null;
    tip.classList.remove('show');
  }

  function showTip(point, event) {
    if (activePoint !== point) {
      activePoint = point;
      tip.innerHTML = format({ el: point, logo: LOGO_MAP[point.dataset.logo] ?? null });
      tip.classList.add('show');
    }
    const gap = 12;
    const width = tip.offsetWidth;
    const height = tip.offsetHeight;
    const toRight = event.clientX + gap + width <= window.innerWidth;
    const below = event.clientY + gap + height <= window.innerHeight;
    const left = toRight ? event.clientX + gap : event.clientX - gap - width;
    const top = below ? event.clientY + gap : event.clientY - gap - height;
    tip.style.left = Math.max(8, Math.min(left, window.innerWidth - width - 8)) + 'px';
    tip.style.top = Math.max(8, Math.min(top, window.innerHeight - height - 8)) + 'px';
  }

  chart.addEventListener('pointermove', (event) => {
    if (event.pointerType === 'touch') return;
    const point = event.target.closest('[data-model]');
    if (point) showTip(point, event);
    else hideTip();
  });
  chart.addEventListener('pointerleave', hideTip);
  // Direct listeners let mobile hit testing target the point as well as nearby SVG links.
  for (const point of chart.querySelectorAll('[data-model]')) {
    point.addEventListener('click', (event) => showTip(point, event));
  }
  card.addEventListener('scroll', hideTip, { passive: true });
  window.addEventListener('scroll', hideTip, { passive: true });
  window.addEventListener('resize', hideTip);
  document.addEventListener('pointerdown', (event) => {
    if (!chart.contains(event.target)) hideTip();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') hideTip();
  });
}
