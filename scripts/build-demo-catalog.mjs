// Builds lib/demo/catalog.json — the static catalogue the public demo
// account is generated from.
//
// The demo used to be a copy of a real user's history, which meant it
// vanished whenever that user did and went stale a month after it was
// seeded. Now the demo is generated from a fixed catalogue of real albums
// (ids, titles, durations and artwork looked up once from Spotify's public
// catalogue with the app's own client credentials) plus curated genres.
// The app never calls Spotify to serve the demo; it only reads the JSON.
//
// Re-run only when you want to change the demo's taste:
//
//   node --env-file=.env.local scripts/build-demo-catalog.mjs
//
// Tiers set how heavily an artist features: 1 = heavy rotation,
// 2 = regular, 3 = occasional. `season` (0 = winter … 3 = autumn) nudges
// when in the year an artist peaks, which is what gives the "genres by
// season" view something to show.

import { writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';

const W = 0, SP = 1, SU = 2, AU = 3;

/** name, tier, genres, season, albums */
const ARTISTS = [
  // ── Heavy rotation ────────────────────────────────────────────────────
  ['Khruangbin', 1, ['psychedelic soul', 'funk', 'indie'], SU, ['Con Todo El Mundo', 'Mordechai', 'A LA SALA']],
  ['Radiohead', 1, ['alternative rock', 'art rock'], AU, ['In Rainbows', 'OK Computer', 'Kid A']],
  ['Kendrick Lamar', 1, ['hip hop', 'conscious hip hop'], SP, ['To Pimp A Butterfly', 'DAMN.', 'good kid, m.A.A.d city']],
  ['Tame Impala', 1, ['psychedelic pop', 'indie'], SU, ['Currents', 'Lonerism']],
  ['Frank Ocean', 1, ['alternative r&b', 'neo soul'], SU, ['Blonde', 'channel ORANGE']],
  ['Nujabes', 1, ['jazz rap', 'instrumental hip hop'], W, ['Modal Soul', 'Metaphorical Music']],
  ['Mitski', 1, ['indie rock', 'art pop'], AU, ['Be the Cowboy', 'Puberty 2', 'The Land Is Inhospitable and So Are We']],
  ['Bon Iver', 1, ['indie folk', 'chamber pop'], W, ['For Emma, Forever Ago', 'Bon Iver']],
  ['Tyler, The Creator', 1, ['hip hop', 'alternative hip hop'], SP, ['IGOR', 'Flower Boy', 'CALL ME IF YOU GET LOST']],
  ['Fleetwood Mac', 1, ['soft rock', 'classic rock'], SP, ['Rumours', 'Tango In the Night']],
  ['Japanese Breakfast', 1, ['indie pop', 'dream pop'], SP, ['Jubilee', 'Soft Sounds from Another Planet']],
  ['SZA', 1, ['r&b', 'alternative r&b'], SU, ['Ctrl', 'SOS']],

  // ── Regular ───────────────────────────────────────────────────────────
  ['Mac DeMarco', 2, ['indie rock', 'jangle pop'], SU, ['Salad Days', 'This Old Dog']],
  ['Beach House', 2, ['dream pop', 'shoegaze'], AU, ['Bloom', 'Depression Cherry']],
  ['Thundercat', 2, ['funk', 'jazz fusion', 'neo soul'], SU, ['Drunk', 'It Is What It Is']],
  ['Anderson .Paak', 2, ['funk', 'r&b', 'hip hop'], SU, ['Malibu', 'Ventura']],
  ['Phoebe Bridgers', 2, ['indie folk', 'indie rock'], AU, ['Punisher', 'Stranger in the Alps']],
  ['The Strokes', 2, ['indie rock', 'garage rock'], SP, ['Is This It', 'The New Abnormal']],
  ['Daft Punk', 2, ['french house', 'electronic'], SU, ['Discovery', 'Random Access Memories']],
  ['Mariya Takeuchi', 2, ['city pop', 'j-pop'], SU, ['Variety']],
  ['Taeko Onuki', 2, ['city pop', 'j-pop'], SU, ['SUNSHOWER', 'MIGNONNE']],
  ['Ryuichi Sakamoto', 2, ['ambient', 'modern classical', 'electronic'], W, ['async', 'BTTB']],
  ['Yellow Magic Orchestra', 2, ['synthpop', 'electronic'], SP, ['Solid State Survivor']],
  ['Fishmans', 2, ['dream pop', 'dub'], AU, ['空中キャンプ', '宇宙 日本 世田谷']],
  ['Lamp', 2, ['shibuya-kei', 'indie pop'], SP, ['ランプ幻想', "For Lovers"]],
  ['Ichiko Aoba', 2, ['folk', 'ambient folk'], W, ['Windswept Adan', 'qp']],
  ['Miles Davis', 2, ['jazz', 'cool jazz'], W, ['Kind Of Blue', 'In A Silent Way']],
  ['John Coltrane', 2, ['jazz', 'hard bop'], W, ['A Love Supreme', 'Blue Train']],
  ['Bill Evans', 2, ['jazz', 'cool jazz'], W, ['Waltz for Debby', 'Sunday at the Village Vanguard']],
  ['BADBADNOTGOOD', 2, ['jazz', 'instrumental hip hop'], AU, ['IV', 'Talk Memory']],
  ['J Dilla', 2, ['instrumental hip hop', 'hip hop'], W, ['Donuts']],
  ['MF DOOM', 2, ['hip hop', 'underground hip hop'], AU, ['MM..FOOD', 'Operation: Doomsday']],
  ['A Tribe Called Quest', 2, ['hip hop', 'jazz rap'], SP, ['The Low End Theory', 'Midnight Marauders']],
  ['Little Simz', 2, ['hip hop', 'uk hip hop'], AU, ['Sometimes I Might Be Introvert', 'GREY Area']],
  ['Solange', 2, ['alternative r&b', 'neo soul'], SP, ['A Seat at the Table', 'When I Get Home']],
  ['Erykah Badu', 2, ['neo soul', 'r&b'], AU, ['Baduizm', "Mama's Gun"]],
  ["D'Angelo", 2, ['neo soul', 'funk'], W, ['Voodoo', 'Brown Sugar']],
  ['Stevie Wonder', 2, ['soul', 'funk', 'motown'], SU, ['Songs In The Key Of Life', 'Innervisions']],
  ['Aphex Twin', 2, ['idm', 'ambient', 'electronic'], W, ['Selected Ambient Works 85-92', 'Syro']],
  ['Boards of Canada', 2, ['idm', 'downtempo'], AU, ['Music Has The Right To Children', 'Geogaddi']],
  ['Four Tet', 2, ['electronic', 'folktronica'], SP, ['Rounds', 'There Is Love in You']],
  ['Bonobo', 2, ['downtempo', 'electronic'], AU, ['Black Sands', 'Migration']],
  ['Brian Eno', 2, ['ambient', 'art rock'], W, ['Ambient 1: Music For Airports', 'Another Green World']],
  ['Big Thief', 2, ['indie folk', 'indie rock'], AU, ['Dragon New Warm Mountain I Believe In You', 'U.F.O.F.']],
  ['Fleet Foxes', 2, ['indie folk', 'chamber pop'], AU, ['Fleet Foxes', 'Helplessness Blues']],
  ['Sufjan Stevens', 2, ['indie folk', 'chamber pop'], W, ['Carrie & Lowell', 'Illinois']],
  ['Talking Heads', 2, ['new wave', 'art punk'], SP, ['Remain in Light', 'Speaking in Tongues']],
  ['David Bowie', 2, ['art rock', 'glam rock'], SP, ['The Rise and Fall of Ziggy Stardust and the Spiders from Mars', 'Low']],
  ['Cocteau Twins', 2, ['dream pop', 'ethereal wave'], W, ['Heaven or Las Vegas', 'Treasure']],
  ['Slowdive', 2, ['shoegaze', 'dream pop'], AU, ['Souvlaki', 'Slowdive']],
  ['Men I Trust', 2, ['indie pop', 'dream pop'], SP, ['Oncle Jazz', 'Untourable Album']],
  ['Parcels', 2, ['nu-disco', 'funk', 'indie pop'], SU, ['Parcels', 'Day/Night']],
  ['Steely Dan', 2, ['yacht rock', 'jazz rock'], SU, ['Aja', "Can't Buy A Thrill"]],
  ['Kali Uchis', 2, ['r&b', 'latin pop'], SU, ['Isolation', 'Red Moon In Venus']],
  ['Steve Lacy', 2, ['alternative r&b', 'indie'], SU, ['Gemini Rights', 'Apollo XXI']],
  ['Hiatus Kaiyote', 2, ['neo soul', 'future soul'], SP, ['Choose Your Weapon', 'Mood Valiant']],
  ['Tom Misch', 2, ['neo soul', 'jazz', 'indie'], SU, ['Geography', 'What Kinda Music']],

  // ── Occasional ────────────────────────────────────────────────────────
  ['Anri', 3, ['city pop', 'j-pop'], SU, ['Timely!!']],
  ['Casiopea', 3, ['jazz fusion', 'city pop'], SU, ['MINT JAMS']],
  ['Masayoshi Takanaka', 3, ['jazz fusion', 'city pop'], SU, ['BRASILIAN SKIES', 'The Rainbow Goblins']],
  ['Hiroshi Yoshimura', 3, ['ambient', 'environmental music'], W, ['GREEN', 'Music for Nine Post Cards']],
  ['Ryo Fukui', 3, ['jazz', 'bebop'], W, ['Scenery']],
  ['toe', 3, ['math rock', 'post-rock'], AU, ['the book about my idle plot on a vague anxiety']],
  ['Alice Coltrane', 3, ['spiritual jazz', 'jazz'], W, ['Journey In Satchidananda']],
  ['Kamasi Washington', 3, ['spiritual jazz', 'jazz'], AU, ['Heaven and Earth']],
  ['Noname', 3, ['hip hop', 'neo soul'], SP, ['Room 25', 'Telefone']],
  ['Marvin Gaye', 3, ['soul', 'motown'], SP, ["What's Going On"]],
  ['Floating Points', 3, ['electronic', 'jazz'], W, ['Promises', 'Crush']],
  ['Caribou', 3, ['electronic', 'indie electronic'], SU, ['Swim', 'Our Love']],
  ['Jamie xx', 3, ['electronic', 'uk garage'], SU, ['In Colour']],
  ['Nick Drake', 3, ['folk', 'singer-songwriter'], AU, ['Pink Moon', 'Bryter Layter']],
  ['Joni Mitchell', 3, ['folk', 'singer-songwriter'], AU, ['Blue', 'Court and Spark']],
  ['The Beatles', 3, ['rock', 'classic rock'], SP, ['Abbey Road', 'Revolver']],
  ['The Cure', 3, ['post-punk', 'new wave'], AU, ['Disintegration']],
  ['my bloody valentine', 3, ['shoegaze', 'noise pop'], W, ['loveless']],
  ['Alvvays', 3, ['indie pop', 'jangle pop'], SP, ['Antisocialites', 'Blue Rev']],
  ['Arctic Monkeys', 3, ['indie rock', 'garage rock'], SP, ['AM']],
  ['Lana Del Rey', 3, ['art pop', 'dream pop'], SU, ['Norman Fucking Rockwell!']],
  ['Bad Bunny', 3, ['reggaeton', 'latin trap'], SU, ['Un Verano Sin Ti']],
  ['ROSALÍA', 3, ['flamenco pop', 'latin pop'], SU, ['MOTOMAMI']],
  ['Fela Kuti', 3, ['afrobeat', 'funk'], SU, ['Zombie', 'Expensive Shit']],
  ['Mulatu Astatke', 3, ['ethio-jazz', 'jazz'], AU, ['Mulatu Of Ethiopia']],
  ['Burna Boy', 3, ['afrobeats', 'dancehall'], SU, ['African Giant']],
  ['Massive Attack', 3, ['trip hop', 'downtempo'], W, ['Mezzanine', 'Blue Lines']],
  ['Portishead', 3, ['trip hop', 'downtempo'], W, ['Dummy']],
  ['Björk', 3, ['art pop', 'electronic'], W, ['Homogenic', 'Vespertine']],
  ['Kate Bush', 3, ['art pop', 'art rock'], AU, ['Hounds of Love']],
  ['Vampire Weekend', 3, ['indie rock', 'indie pop'], SP, ['Modern Vampires of the City']],
  ['LCD Soundsystem', 3, ['dance-punk', 'electronic'], SP, ['Sound of Silver']],
  ['The Smiths', 3, ['indie rock', 'jangle pop'], AU, ['The Queen Is Dead']],
  ['Pink Floyd', 3, ['progressive rock', 'psychedelic rock'], W, ['The Dark Side of the Moon', 'Wish You Were Here']],
  ['Clairo', 3, ['bedroom pop', 'indie pop'], SP, ['Immunity', 'Charm']],
  ['Blood Orange', 3, ['alternative r&b', 'indie'], AU, ['Negro Swan']],
  ['King Krule', 3, ['post-punk', 'jazz', 'indie'], W, ['The OOZ']],
  ['Jordan Rakei', 3, ['neo soul', 'jazz'], SP, ['Wallflower']],
  ['Snarky Puppy', 3, ['jazz fusion', 'funk'], SU, ['We Like It Here']],
  ['Sigur Rós', 3, ['post-rock', 'ambient'], W, ['Ágætis byrjun', 'Takk...']],
  ['Max Richter', 3, ['modern classical', 'ambient'], W, ['The Blue Notebooks']],
  ['Nils Frahm', 3, ['modern classical', 'ambient'], W, ['All Melody', 'Spaces']],
  ['Ólafur Arnalds', 3, ['modern classical', 'ambient'], W, ['re:member']],
];

// How many tracks to keep per artist, by tier.
const TRACK_CAP = { 1: 26, 2: 16, 3: 10 };

// ── Spotify client (client-credentials; public catalogue only) ──────────────

const id = process.env.SPOTIFY_CLIENT_ID?.trim();
const secret = process.env.SPOTIFY_CLIENT_SECRET?.trim();
if (!id || !secret) {
  console.error('SPOTIFY_CLIENT_ID / SPOTIFY_CLIENT_SECRET are required.');
  process.exit(1);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function token() {
  const res = await fetch('https://accounts.spotify.com/api/token', {
    method: 'POST',
    headers: {
      Authorization: 'Basic ' + Buffer.from(`${id}:${secret}`).toString('base64'),
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: 'grant_type=client_credentials',
  });
  if (!res.ok) throw new Error(`token request failed: ${res.status}`);
  return (await res.json()).access_token;
}

const accessToken = await token();
let calls = 0;

async function get(pathname) {
  for (let attempt = 0; attempt < 5; attempt++) {
    calls++;
    const res = await fetch('https://api.spotify.com/v1' + pathname, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (res.status === 429) {
      const wait = Number(res.headers.get('retry-after') ?? '2');
      console.log(`  rate limited — waiting ${wait}s`);
      await sleep((wait + 1) * 1000);
      continue;
    }
    if (!res.ok) return null;
    await sleep(120);
    return res.json();
  }
  return null;
}

const norm = (s) =>
  s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

// Editions we'd rather not pick when the plain album is available.
const NOISY = /(deluxe|remaster|anniversary|expanded|edition|live|remix|instrumental|commentary|demos|sessions|super|bonus|version)/i;

async function findArtist(name) {
  const data = await get(`/search?type=artist&limit=10&q=${encodeURIComponent(name)}`);
  const items = data?.artists?.items ?? [];
  return items.find((a) => norm(a.name) === norm(name)) ?? items[0] ?? null;
}

async function findAlbum(artist, albumName) {
  const want = norm(albumName);
  const score = (a) => {
    const n = norm(a.name);
    let s = 0;
    if (n === want) s += 100;
    else if (n.startsWith(want) || want.startsWith(n)) s += 60;
    else if (n.includes(want) || want.includes(n)) s += 40;
    else return -1;
    if (a.album_type === 'album') s += 10;
    if (NOISY.test(a.name) && !NOISY.test(albumName)) s -= 25;
    if (!a.artists?.some((x) => x.id === artist.id)) s -= 50;
    return s;
  };

  const q = `album:"${albumName.replace(/"/g, '')}" artist:"${artist.name.replace(/"/g, '')}"`;
  const viaSearch = await get(`/search?type=album&limit=10&q=${encodeURIComponent(q)}`);
  let candidates = viaSearch?.albums?.items ?? [];

  let best = candidates
    .map((a) => ({ a, s: score(a) }))
    .filter((x) => x.s > 0)
    .sort((x, y) => y.s - x.s)[0];

  // Search has become unreliable for some titles; fall back to walking the
  // artist's own discography.
  if (!best) {
    candidates = [];
    for (let offset = 0; offset < 60; offset += 10) {
      const page = await get(
        `/artists/${artist.id}/albums?include_groups=album&limit=10&offset=${offset}`
      );
      const pageItems = page?.items ?? [];
      candidates.push(...pageItems);
      if (pageItems.length < 10) break;
    }
    best = candidates
      .map((a) => ({ a, s: score(a) }))
      .filter((x) => x.s > 0)
      .sort((x, y) => y.s - x.s)[0];
  }
  return best?.a ?? null;
}

// ── Build ───────────────────────────────────────────────────────────────────

const artistsOut = [];
const tracksOut = [];
const seenTracks = new Set();
const misses = [];

for (const [name, tier, genres, season, albums] of ARTISTS) {
  const artist = await findArtist(name);
  if (!artist) {
    misses.push(`artist: ${name}`);
    continue;
  }

  const artistTracks = [];
  for (const albumName of albums) {
    const hit = await findAlbum(artist, albumName);
    if (!hit) {
      misses.push(`album: ${name} — ${albumName}`);
      continue;
    }
    const album = await get(`/albums/${hit.id}`);
    if (!album) {
      misses.push(`album fetch: ${name} — ${albumName}`);
      continue;
    }
    const image = album.images?.[0]?.url ?? null;
    for (const t of album.tracks?.items ?? []) {
      if (!t?.id || seenTracks.has(t.id)) continue;
      // Interludes and skits make odd-looking chart entries.
      if (t.duration_ms < 75_000) continue;
      if (!t.artists?.some((a) => a.id === artist.id)) continue;
      artistTracks.push({
        id: t.id,
        n: t.name,
        a: t.artists.map((a) => a.id),
        an: t.artists.map((a) => a.name),
        al: album.name,
        ali: album.id,
        img: image,
        d: t.duration_ms,
        p: artist.id,
      });
    }
  }

  // Keep an even spread across the albums we found rather than only the
  // first album's opening tracks.
  const cap = TRACK_CAP[tier];
  const kept = [];
  const byAlbum = new Map();
  for (const t of artistTracks) {
    if (!byAlbum.has(t.ali)) byAlbum.set(t.ali, []);
    byAlbum.get(t.ali).push(t);
  }
  const queues = [...byAlbum.values()];
  while (kept.length < cap && queues.some((q) => q.length > 0)) {
    for (const q of queues) {
      const next = q.shift();
      if (next && kept.length < cap) kept.push(next);
    }
  }

  if (kept.length === 0) {
    misses.push(`no tracks: ${name}`);
    continue;
  }
  for (const t of kept) {
    seenTracks.add(t.id);
    tracksOut.push(t);
  }
  artistsOut.push({
    id: artist.id,
    n: artist.name,
    img: artist.images?.[0]?.url ?? null,
    g: genres,
    t: tier,
    s: season,
  });
  console.log(`${artist.name.padEnd(28)} tier ${tier}  ${String(kept.length).padStart(2)} tracks`);
}

// Featured artists appear on tracks without being in the curated list; keep
// a name for them so the demo never shows a blank byline.
const known = new Set(artistsOut.map((a) => a.id));
const guests = new Map();
for (const t of tracksOut) {
  t.a.forEach((aid, i) => {
    if (!known.has(aid) && !guests.has(aid)) guests.set(aid, t.an[i]);
  });
}

const out = {
  version: 1,
  artists: artistsOut,
  guests: [...guests.entries()].map(([gid, n]) => ({ id: gid, n })),
  tracks: tracksOut,
};

const target = path.join(process.cwd(), 'lib', 'demo', 'catalog.json');
await mkdir(path.dirname(target), { recursive: true });
await writeFile(target, JSON.stringify(out));

console.log(
  `\nWrote ${target}\n${artistsOut.length} artists, ${tracksOut.length} tracks, ` +
    `${guests.size} guest artists, ${calls} API calls`
);
if (misses.length > 0) {
  console.log(`\nNot found (${misses.length}):\n  ` + misses.join('\n  '));
}
