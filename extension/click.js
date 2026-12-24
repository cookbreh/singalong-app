// The button is a plain link. With this it opens in the Singalong tab that is already there.
document.addEventListener('click', (e) => {
  if (!e.target.closest('#singalong') || e.ctrlKey || e.metaKey || e.shiftKey) return;
  document.querySelector('#movie_player video')?.pause();
  chrome.runtime.sendMessage(location.href);
  e.preventDefault(); // last: after an update of the extension the line above fails, and the link still works
});
