// Run in this folder's parent: node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  guessSong,
  isBy,
  linkedList,
  linkedVideo,
  listOfVideo,
  isOfSong,
  isSameSong,
  parseLyrics,
  pickLyrics,
  searchesFor,
} from '../app/titles.js';

const video = (title, author = 'Croatia Records') => ({ title, author });
// An answer of lrclib.net, as lyrics.js passes it on. difference: seconds longer than the video.
const answer = (artist, title, plain, { timed = true, difference = 0 } = {}) => {
  return { artist, title, plain, text: timed ? `[00:01.00]${plain}` : plain, timed, difference };
};

test('reads pasted links', () => {
  const list = 'PLFgquLnL59alCl_2TQvOiD5Vgm1hCaGSI';
  const playlists = [
    `https://www.youtube.com/playlist?list=${list}`,
    `https://youtube.com/playlist?list=${list}&si=Ab-c_123`,
    `https://m.youtube.com/playlist?app=desktop&list=${list}`,
    `https://music.youtube.com/playlist?list=${list}&feature=shared`,
    `www.youtube.com/watch?list=${list}`,
  ];
  for (const link of playlists) assert.deepEqual([linkedVideo(link), linkedList(link)], [undefined, list], link);
  const videos = [
    'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    `https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=${list}&index=3`,
    `https://www.youtube.com/watch?list=${list}&v=dQw4w9WgXcQ`,
    'https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=RDdQw4w9WgXcQ&start_radio=1',
    `https://youtu.be/dQw4w9WgXcQ?si=x&list=${list}`,
    'https://music.youtube.com/watch?v=dQw4w9WgXcQ&list=RDAMVMdQw4w9WgXcQ',
    'https://www.youtube.com/shorts/dQw4w9WgXcQ',
  ];
  for (const link of videos) assert.deepEqual([linkedVideo(link), linkedList(link)], ['dQw4w9WgXcQ', undefined], link);
  for (const link of ['https://www.youtube.com/', 'https://www.youtube.com/playlist?list=', `https://example.com/playlist?list=${list}`])
    assert.deepEqual([linkedVideo(link), linkedList(link)], [undefined, undefined], link);
});

test('reads line times', () => {
  const lines = parseLyrics('[ar:Ceca]\n[offset:+500]\n[00:10.50]Prvi <00:11.00>red\n[00:20.00][1:05]Refren\n[00:30]\nno time');
  assert.deepEqual(lines, [
    { t: 10, text: 'Prvi red' },
    { t: 19.5, text: 'Refren' },
    { t: 29.5, text: '' },
    { t: 64.5, text: 'Refren' },
  ]);
  assert.deepEqual(parseLyrics('Only\ntext'), []);
});

test('finds singer and song in the titles of videos', () => {
  const titles = [
    ['CECA - KUKAVICA - (OFFICIAL VIDEO 1993) HD', 'Ceca', 'CECA', 'KUKAVICA'],
    ['VOYAGE X BRESKVICA - HOLLYWOOD (OFFICIAL VIDEO) Prod. by Popov', 'Voyage', 'VOYAGE X BRESKVICA', 'HOLLYWOOD'],
    ['MILAN STANKOVIC - EGO FEAT. JALA BRAT & BUBA CORELLI (OFFICIAL VIDEO)', 'IDJVideos.TV', 'MILAN STANKOVIC', 'EGO'],
    ['Riblja Corba - Kada padne noc (Upomoc) + Tekst', 'Dzek DzEK', 'Riblja Corba', 'Kada padne noc'],
    ['Kad Si Rekla Da Me Voliš', 'Dino Merlin - Topic', 'Dino Merlin', 'Kad Si Rekla Da Me Voliš'],
    ['Tamo daleko - srpska pesma', 'Srpske pesme', '', 'Tamo daleko'],
    ['Drake - Karaoke', 'Drake', 'Drake', 'Karaoke'],
    ['Emina - Karaoke', 'Karaoke Balkan', 'Karaoke Balkan', 'Emina'],
    ['Klapa s Mora - Mižerja (Croatia) 2013 Eurovision Song Contest', 'Eurovision Song Contest', 'Klapa s Mora', 'Mižerja'],
    ['Kim Petras - Sweet Spot', 'Kim Petras', 'Kim Petras', 'Sweet Spot'],
    ['Lana Del Rey - Video Games', 'Lana Del Rey', 'Lana Del Rey', 'Video Games'],
  ];
  for (const [title, author, artist, track] of titles) {
    const guess = guessSong({ title, author });
    assert.deepEqual([guess.artist, guess.track], [artist, track], title);
  }
  assert.ok(isSameSong('Ceca - Kukavica (Live, Ušće)', video('Цеца - Кукавица')));
  assert.ok(!isSameSong('Ceca - Beograd', video('Ceca - Kukavica')));
  assert.ok(isSameSong('Kad bi znala kako ti je lepo – Plavi orkestar', video('Plavi orkestar - Kad bi znala kako ti je lijepo')));
  const saved = (title, artist) => ({ name: `${title} – ${artist}`, artist, text: 'la la' });
  assert.ok(isOfSong(saved('Kukavica (Live)', 'Neko drugi'), video('Цеца - Кукавица')));
  assert.ok(isOfSong(saved('Kad bi znala kako ti je lepo', 'Plavi orkestar'), video('Plavi orkestar - Kad bi znala kako ti je lijepo')));
  assert.ok(!isOfSong(saved('I Love, I Love', 'Dar Williams'), video('Nina Badrić - Dar')));
});

test('asks for the other spellings of a name', () => {
  assert.deepEqual(searchesFor(video('Jala Brat & Buba Corelli - Mafia')), [
    { track_name: 'Mafia', artist_name: 'Jala Brat' },
    { q: 'Jala Brat Mafia' },
    { q: 'Mafia' },
  ]);
  const first = (title) => Object.values(searchesFor(video(title))[0]);
  assert.deepEqual(first('Djordje Balasevic - Ringispil'), ['Ringispil', 'Balasevic']);
  assert.deepEqual(first('Kaliopi - Rodjeni'), ['Rođeni', 'Kaliopi']);
  assert.deepEqual(first('Šaban Šaulić - Dođi da ostarimo zajedno'), ['da ostarimo zajedno', 'Šaban Šaulić']);
  assert.deepEqual(first('Senidah - Slađana'), ['Sladjana', 'Senidah']);
  assert.deepEqual(first('Цеца - Кукавица'), ['kukavica', 'ceca']);
});

test('takes the lyrics of this song, not of a neighbour', () => {
  const song = video('Crvena jabuka - Tamo gdje ljubav počinje');
  const right = answer('Crvena Jabuka', 'Tamo gde ljubav počinje', 'Sjeti li te dah ljeta', { timed: false });
  const wrong = answer('Crvena Jabuka', 'Na oluje navikli smo', 'Zar smo samo stvoreni');
  assert.equal(pickLyrics([wrong, right], song).text, right.text);
  assert.equal(pickLyrics([wrong], song), null);
  const exact = answer('Crvena Jabuka', 'Tamo gdje ljubav počinje', 'Sjeti li te dah ljeta', { timed: false });
  assert.equal(pickLyrics([answer('Crvena Jabuka', 'Gdje ljubav počinje', 'la la'), exact], song).title, exact.title);
  assert.equal(pickLyrics([answer('Dečije pesme', 'Deda Mile ima farmu', 'Deda Mile')], video('Kad si srećan - Dečije pesme')), null);

  assert.ok(pickLyrics([answer('Dorde Balasevic', 'Ringišpil', 'Curi od jutros')], video('Djordje Balasevic - Ringispil')).timed);

  // Of the same song: with times, then the closest length. Short names of singers count too.
  const lutka = [{ timed: false }, { difference: 40 }, { difference: 2 }].map((how) =>
    answer('S.A.R.S.', 'Lutka (Live)', 'Ko mi tebe uze', how),
  );
  assert.equal(pickLyrics(lutka, video('S.A.R.S. - Lutka')).difference, 2);
  for (const [singer, name] of [
    ['U2', 'One'],
    ['AC/DC', 'Thunderstruck'],
    ['a-ha', 'Take On Me'],
  ]) {
    assert.ok(pickLyrics([answer(singer, name, 'la la')], video(`${singer} - ${name} (Official Video)`)).timed, singer);
    assert.ok(pickLyrics([answer(singer, name, 'la la')], video(`${name} - ${singer}`)).timed, 'the other way round');
  }
});

test('with another singer it shows only the text, and nothing if several songs have this name', () => {
  const dilbere = (artist) => answer(artist, 'Moj dilbere', 'Moj dilbere kud se šećeš');
  const folk = [dilbere('Hanka Paldum'), dilbere('Toše Proeski')];
  const { text, timed } = pickLyrics(folk, video('Zaim Imamović - Moj dilbere', 'Sevdah'));
  assert.deepEqual([text, timed], ['Moj dilbere kud se šećeš', false]);
  assert.equal(pickLyrics(folk.slice(1), video('Zaim Imamović - Moj dilbere', 'Sevdah')), null);
  // One other singer is enough only for a long name: there are several songs called "Moja prva ljubav"
  const by = (name) => pickLyrics([answer('Đorđe Balašević', name, 'Tad još nisam ništa znao')], video('Haustor - ' + name));
  assert.equal(by('Moja prva ljubav'), null);
  assert.equal(by('Kad sam pošao na Bembašu').timed, false);

  // Newer songs of the same name have one singer each
  const daleko = ['Danica Crnogorčević', 'Serbian Urban Music Ensemble'].map((who) => answer(who, 'Tamo daleko', 'Daleko od mora'));
  const newer = [answer('Van Gogh', 'Tamo daleko', 'Ti si uvek ispod sna'), answer('Alen Islamović', 'Tamo daleko', 'Ima jedan topli dom')];
  assert.equal(pickLyrics([...newer, ...daleko], video('Tamo daleko - srpska pesma', 'Srpske pesme')).text, 'Daleko od mora');
  assert.equal(pickLyrics(newer, video('Tamo daleko - srpska pesma', 'Srpske pesme')), null);
  assert.ok(pickLyrics([answer('Paraf', 'Narodna pjesma', 'la la')], video('Paraf - Narodna pjesma')).timed);

  const hello = [answer('Adele', 'Hello', 'Hello, it is me'), answer('Lionel Richie', 'Hello', 'Hello, is it me you are looking for')];
  assert.equal(pickLyrics(hello, video('Marija - Hello', 'Marija')), null);
  assert.equal(pickLyrics(hello, video('Hello', 'Marija')), null);

  // No singer in the title: then the length decides
  const ours = (difference) => [answer('Thompson', 'Lijepa li si', 'Lijepa li si kad se sjetim', { difference })];
  assert.equal(pickLyrics(ours(-15), video('Lijepa li si')).timed, true);
  assert.equal(pickLyrics(ours(-90), video('Lijepa li si')), null);
  assert.equal(pickLyrics(ours(0), video('Lijepa')), null);
});

test('songs to sing after a song: the same singer is found, and the list in the link', () => {
  const channel = { title: 'Mrtvo more', author: 'Svetlana Ceca Raznatović' };
  assert.ok(isBy(channel, 'Ceca'));
  assert.ok(isBy(video('Baja Mali Knindza - Oras (LIVE)'), 'Baja Mali Knindža'));
  assert.ok(!isBy(video('BRESKVICA - SREĆAN PUT', 'TOXIC MUSIC'), 'Voyage x Breskvica'));
  assert.ok(!isBy(video('Tamo daleko'), '')); // nobody is named
  assert.equal(listOfVideo('https://youtu.be/dQw4w9WgXcQ?list=PL123'), 'PL123');
  assert.equal(listOfVideo('https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=RDdQw4w9WgXcQ&start_radio=1'), 'RDdQw4w9WgXcQ');
  assert.equal(listOfVideo('https://youtu.be/dQw4w9WgXcQ'), undefined);
});

test('a singer who is named twice', () => {
  const { artist, track } = guessSong(
    video('The Beatles - The Beatles - Hey Jude (Official Music Video) [Remastered 2015]', 'TheBeatlesVEVO'),
  );
  assert.deepEqual([artist, track], ['The Beatles', 'Hey Jude']);
});
