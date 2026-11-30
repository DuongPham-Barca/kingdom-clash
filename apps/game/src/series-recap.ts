import type { Team } from './battle-scene';

type HpMoment = { tick: number; red_hp: number; blue_hp: number };
type Highlight = { slot: number; team: Team; deficit: number; behind: HpMoment; ahead: HpMoment };
type Award = { name: string; team: Team; points: number };
type Awards = { tactician: Award | null; supporter: Award | null };

export type SeriesSnapshot = {
  id: number;
  slot: number;
  attempt: number;
  red_wins: number;
  blue_wins: number;
  winner: Team | null;
  games: { slot: number; winner: Team }[];
  draws: [number, number, number];
  highlight: Highlight | null;
  awards: Awards | null;
  recap: { outcome: Team | 'draw'; highlight: Highlight | null; awards: Awards; remaining_seconds: number } | null;
};

const teamNames: Record<Team, string> = { red: 'Hỏa Quốc', blue: 'Thủy Quốc' };
const $ = (id: string) => document.getElementById(id)!;
const panel = $('series-recap');
let displayedRecap = '';

function put(id: string, value: string | number) {
  const element = $(id);
  const text = String(value);
  if (element.textContent !== text) element.textContent = text;
}

function renderAwards(awards: Awards) {
  const entries = new Map<string, { team: Team; badges: string[] }>();
  if (awards.tactician) {
    const { name, team, points } = awards.tactician;
    entries.set(name, { team, badges: ['Điều quân nổi bật · ' + points] });
  }
  if (awards.supporter) {
    const { name, team, points } = awards.supporter;
    const badge = 'Hỗ trợ nổi bật · ' + points;
    const entry = entries.get(name);
    if (entry) entry.badges.push(badge);
    else entries.set(name, { team, badges: [badge] });
  }
  const list = $('recap-awards');
  list.hidden = entries.size === 0;
  list.replaceChildren(...Array.from(entries, ([name, entry]) => {
    const item = document.createElement('li');
    item.className = entry.team;
    const label = document.createElement('strong');
    label.textContent = name;
    const badges = document.createElement('span');
    badges.textContent = entry.badges.join(' / ');
    item.append(label, badges);
    return item;
  }));
}

function renderMoment(prefix: string, moment: HpMoment) {
  const seconds = Math.floor(moment.tick / 10);
  const minutes = String(Math.floor(seconds / 60)).padStart(2, '0');
  const rest = String(seconds % 60).padStart(2, '0');
  put(prefix + '-time', minutes + ':' + rest);
  put(prefix + '-hp', moment.red_hp + '–' + moment.blue_hp + ' HP');
}

function renderHighlight(series: SeriesSnapshot, highlight: Highlight | null) {
  const decision = series.winner ? series.games.at(-1) : undefined;
  $('recap-highlight').hidden = !highlight && !decision;
  $('recap-moments').hidden = !highlight;
  if (highlight) {
    put('recap-highlight-title', 'Pha lật kèo');
    put('recap-highlight-subtitle',
      'Trận ' + highlight.slot + ' · ' + teamNames[highlight.team] + ' từng bị dẫn ' + highlight.deficit + ' HP');
    renderMoment('recap-behind', highlight.behind);
    renderMoment('recap-ahead', highlight.ahead);
  } else if (decision) {
    put('recap-highlight-title', 'Trận chốt loạt');
    put('recap-highlight-subtitle', 'Trận ' + decision.slot + ' · ' + teamNames[decision.winner]);
  }
}

export function showSeries(series: SeriesSnapshot | undefined, paused: boolean) {
  $('series-score').hidden = !series;
  $('series-retry').hidden = !series || series.attempt === 1;
  panel.hidden = !series?.recap;
  if (!series) {
    displayedRecap = '';
    return;
  }
  put('series-score', series.red_wins + '–' + series.blue_wins);
  const { recap, winner } = series;
  if (!recap) {
    displayedRecap = '';
    return;
  }
  const next = winner ? 'Loạt mới' : recap.outcome === 'draw' ? 'Đánh lại' : 'Trận tiếp theo';
  put('recap-countdown', (paused ? 'Tạm dừng · ' : '') + next + ' sau ' + recap.remaining_seconds + ' giây');
  const recapId = [series.id, series.slot, series.attempt].join('/');
  if (recapId === displayedRecap) return;
  displayedRecap = recapId;
  panel.dataset.winner = winner ?? recap.outcome;
  panel.dataset.final = String(!!winner);
  put('series-recap-label', winner ? 'KẾT QUẢ LOẠT' : 'TRẬN ' + series.slot + '/3');
  put('series-title', winner ? teamNames[winner] + ' thắng loạt' :
    recap.outcome === 'draw' ? 'Hòa trận' : teamNames[recap.outcome] + ' thắng trận');
  put('recap-red-wins', series.red_wins);
  put('recap-blue-wins', series.blue_wins);

  const list = $('recap-games');
  list.hidden = !winner;
  list.replaceChildren(...series.games.map(game => {
    const item = document.createElement('li');
    item.className = game.winner;
    const draws = series.draws[game.slot - 1];
    item.textContent = 'Trận ' + game.slot + ' · ' + teamNames[game.winner] +
      (draws ? ' · ' + draws + ' lần hòa' : '');
    return item;
  }));
  renderHighlight(series, winner ? series.highlight : recap.highlight);
  renderAwards((winner ? series.awards : null) ?? recap.awards);
}
