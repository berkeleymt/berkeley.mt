// Live schedule card on the home page. Marks the current row "Now", the following one "Next",
// and earlier rows as past, using the schedule's Pacific date and 24-hour times.
(() => {
  const TZ = "America/Los_Angeles";
  const fmt = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const pacNow = () => { const p = Object.fromEntries(fmt.formatToParts(new Date()).map(x => [x.type, x.value])); return { day: `${p.year}-${p.month}-${p.day}`, hm: `${p.hour}:${p.minute}` }; };
  function mark(el) {
    const { day, hm } = pacNow(), date = el.dataset.date, rows = [...el.querySelectorAll(":scope > ol > li")];
    const t = day < date ? "00:00" : day > date ? "99:99" : hm;
    let next = null;
    rows.forEach(r => {
      const past = t >= r.dataset.end, now = !past && t >= r.dataset.start;
      r.classList.toggle("past", past); r.classList.toggle("now", now); r.classList.remove("next");
      if (!past && !now && !next) next = r;
    });
    if (next) next.classList.add("next");
    el.dataset.state = day === date && rows.some(r => r.classList.contains("now")) ? "live" : day > date ? "over" : "";
  }
  const run = () => document.querySelectorAll(".lsched").forEach(mark);
  run(); setInterval(run, 30e3);

  // The alert shows live.berkeley.mt's newest update (/updates/latest.json), refreshed every minute.
  const text = (s) => new DOMParser().parseFromString(s || "", "text/html").documentElement.textContent.trim();
  const clock = new Intl.DateTimeFormat("en-US", { timeZone: TZ, hour: "numeric", minute: "2-digit" });
  async function latest(a) {
    try {
      const res = await fetch(a.dataset.latest, { cache: "no-store" });
      if (!res.ok) return;
      const u = await res.json(), title = text(u.title);
      if (!title) { a.hidden = true; return; }
      a.querySelector("strong").textContent = /[.!?:]$/.test(title) ? title : `${title}.`;
      a.querySelector(".b").textContent = text(u.body);
      const t = a.querySelector("time"), d = new Date(u.date);
      if (isNaN(d)) t.textContent = ""; else { t.dateTime = u.date; t.textContent = `Posted ${clock.format(d)} PT`; }
      if (/^https:\/\/live\.berkeley\.mt\//.test(u.url || "")) a.href = u.url;
      a.classList.toggle("urgent", u.urgent === true);
      a.querySelector("i").className = `bi ${u.urgent === true ? "bi-exclamation-triangle-fill" : "bi-megaphone-fill"}`;
      a.hidden = false;
    } catch { /* keep whatever is showing */ }
  }
  const refresh = () => document.querySelectorAll(".lsched [data-latest]").forEach(latest);
  refresh(); setInterval(refresh, 60e3);
})();
