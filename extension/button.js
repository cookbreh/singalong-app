// Shows "Sing this" next to Like and Share when the video is a song.
// Runs inside YouTube's page, because only there the player can be asked what it plays.
{
  const NOT_A_SONG =
    /interview|\breac[ct]|behind the scenes|making of|teaser|trailer|preview|unboxing|review|podcast|vlog|tutorial|lesson|full album|playlist|carpool/i;
  // Many songs are not in the category "Music", but their titles say what they are
  const A_SONG = /\boffi[cz]i\w* .*(video|audio)|musi[ck] ?video|\blyrics?\b|\bkaraoke\b|\bM\/?V\b|\bprod\./i;

  const button = document.createElement('a');
  button.id = 'singalong';
  button.className = 'ytSpecButtonShapeNextHost ytSpecButtonShapeNextTonal ytSpecButtonShapeNextMono ytSpecButtonShapeNextSizeM';
  button.textContent = 'Sing this';
  button.title = 'Sing this song in Singalong';
  button.target = '_blank';

  // Under "Music" in the description YouTube names every song it hears. It is the song of the video if the title names it too.
  const namedInTitle = (title) =>
    [...document.querySelectorAll('ytd-watch-metadata .ytVideoAttributeViewModelTitle')]
      .map((song) => song.textContent.trim().toLowerCase())
      .some((song) => song.length > 2 && title.toLowerCase().includes(song));

  function isSong({ videoDetails: { title, lengthSeconds }, microformat }) {
    if (lengthSeconds < 60 || lengthSeconds > 900 || NOT_A_SONG.test(title)) return false; // a live stream has 0 seconds
    return microformat?.playerMicroformatRenderer?.category === 'Music' || A_SONG.test(title) || namedInTitle(title);
  }

  // YouTube changes the video without loading a new page, and redraws its buttons whenever it likes.
  // Looking twice a second covers every case and takes no measurable time.
  setInterval(() => {
    const id = location.pathname === '/watch' && new URLSearchParams(location.search).get('v');
    const video = id && document.getElementById('movie_player')?.getPlayerResponse?.();
    const row = document.querySelector('ytd-watch-metadata #owner');
    if (!row || video?.videoDetails?.videoId !== id || !isSong(video)) return button.remove();
    button.href = 'https://cookbreh.github.io/singalong-app/app/#song=' + id;
    if (button.parentNode !== row) row.append(button);
    // At the end of the channel's row it takes no room from YouTube's own buttons. From there it is only moved up to them.
    const own = row.getBoundingClientRect();
    const like = row.parentNode.querySelector('#top-level-buttons-computed')?.getBoundingClientRect() ?? own;
    const gap = Math.max(0, like.left - own.right - 8);
    button.style.left = gap + 'px';
    button.style.top = gap && (like.top + like.bottom - own.top - own.bottom) / 2 + 'px';
    button.classList.toggle('narrow', row.parentNode.offsetWidth < 760);
  }, 500);
}
