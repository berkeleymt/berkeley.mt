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
})();
