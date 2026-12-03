/* Landing page: fills in the club name, tagline and year from config.js. */
applyBranding();

{
  const [mainName, ...rest] = CONFIG.CLUB_NAME.trim().split(/\s+/);
  document.getElementById("heroMain").textContent = mainName;
  document.getElementById("heroWord").textContent = mainName;
  const sub = document.getElementById("heroSub");
  if (rest.length) sub.textContent = rest.join(" ");
  else sub.hidden = true;
  document.getElementById("year").textContent = new Date().getFullYear();
}
